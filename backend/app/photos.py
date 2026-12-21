"""Profile pictures. People upload their own; HR and IT may set anyone's. Pictures stored in AD (thumbnailPhoto) are imported by the
AD sync unless the person uploaded their own. Pictures are only ever read from AD, never written back.

Uploads arrive as the ORIGINAL picture plus the adjustments chosen in the photo editor (zoom, position, rotation, flip, brightness,
contrast, colour). The server renders the final 512 px square with Pillow. (The browser used to shrink pictures on a canvas, but
privacy browsers such as Brave scramble canvas read-back, which stored noise instead of the photo.)"""
import base64, hashlib, io, math, re
from datetime import datetime, timezone

from PIL import Image, ImageEnhance, ImageOps
try:
    import pillow_heif; pillow_heif.register_heif_opener()      # iPhone HEIC pictures
except Exception:                                                # pragma: no cover
    pass
Image.MAX_IMAGE_PIXELS = 60_000_000                              # refuse decompression bombs (60 MP covers any phone camera)

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session as DB

from . import authz
from .auth import audit, current
from .db import get_db
from .models import ProfilePhoto

router = APIRouter(prefix="/api")
MAX = 200_000
SIG = {b"\xff\xd8\xff": "image/jpeg", b"\x89PNG": "image/png", b"RIFF": "image/webp"}


def sniff(b: bytes) -> str | None:
    for s, m in SIG.items():
        if b.startswith(s):
            return m if m != "image/webp" or b[8:12] == b"WEBP" else None
    return None


def import_from_ad(db: DB, username: str, data: bytes | None):
    """Called by the AD sync for every person (data = thumbnailPhoto bytes or None). Never replaces an uploaded picture."""
    row = db.get(ProfilePhoto, username)
    if not data:
        if row and row.source == "ad":
            db.delete(row)                       # removed in AD -> removed here
        return
    mime = sniff(data)
    if not mime or len(data) > MAX or (row and row.source == "upload"):
        return
    sha = hashlib.sha1(data).hexdigest()
    if row and row.sha == sha:
        return
    if row:
        row.data, row.mime, row.sha, row.updated_at = data, mime, sha, datetime.now(timezone.utc)
    else:
        db.add(ProfilePhoto(username=username, data=data, mime=mime, sha=sha, source="ad"))


def versions(db: DB) -> dict:
    """username -> short version string for cache-busting in <img src>."""
    return {u: s[:8] for u, s in db.execute(select(ProfilePhoto.username, ProfilePhoto.sha)).all()}


@router.get("/people/{username}/photo")
def get_photo(username: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    r = db.get(ProfilePhoto, username.lower()[:128])
    if not r:
        raise HTTPException(404, "No photo")
    return Response(r.data, media_type=r.mime, headers={"Cache-Control": "private, max-age=86400", "ETag": f'"{r.sha}"', "X-Content-Type-Options": "nosniff"})


class Adjust(BaseModel):
    """What the person set in the editor. Geometry is in the editor's square frame of `view` CSS pixels: the picture first covers
    the frame (shorter side = view), is then scaled by `zoom`, rotated `rot` degrees clockwise about its centre (flipped first when
    `flip`), and its centre sits `x`,`y` px from the frame's centre. bright/contrast/sat: 1 = unchanged (same as CSS filters)."""
    view: float = 280; zoom: float = 1; x: float = 0; y: float = 0; rot: float = 0; flip: bool = False
    bright: float = 1; contrast: float = 1; sat: float = 1


class PhotoIn(BaseModel):
    data: str                                    # a data: URL or plain base64 of the original picture (JPEG / PNG / WebP / HEIC)
    adjust: Adjust | None = None

OUT = 512
IN_MAX = 12_000_000


def render(b: bytes, a: Adjust) -> bytes:
    """Original picture + editor adjustments -> 512 px square JPEG."""
    try:
        im = Image.open(io.BytesIO(b)); im.load()
    except Image.DecompressionBombError:
        raise HTTPException(413, "That picture is too large.")
    except Exception:
        raise HTTPException(422, "That picture couldn't be read. Use a JPEG, PNG, WebP or HEIC photo.")
    im = ImageOps.exif_transpose(im)             # phone photos: honour the camera orientation, like the browser preview does
    if im.mode not in ("RGB", "RGBA"):
        im = im.convert("RGBA" if "A" in im.getbands() else "RGB")
    if im.mode == "RGBA":                        # transparent PNGs on white
        bg = Image.new("RGB", im.size, "white"); bg.paste(im, mask=im.split()[3]); im = bg
    if not all(math.isfinite(v) for v in (a.view, a.zoom, a.rot, a.x, a.y, a.bright, a.contrast, a.sat)):
        raise HTTPException(422, "Invalid adjustment number.")
    view = min(max(a.view, 80), 2000); zoom = min(max(a.zoom, 1), 8); rot = max(-360, min(360, a.rot))
    k = OUT / view
    s = (view / min(im.size)) * zoom * k         # picture px -> output px
    w, h = max(1, round(im.width * s)), max(1, round(im.height * s))
    if w * h > 40_000_000:
        raise HTTPException(422, "That zoom is too far for this picture.")
    if a.flip:
        im = ImageOps.mirror(im)
    im = im.resize((w, h), Image.LANCZOS)
    if rot % 360:
        im = im.rotate(-rot, resample=Image.BICUBIC, expand=True, fillcolor="white")
    out = Image.new("RGB", (OUT, OUT), "white")
    cx, cy = OUT / 2 + max(-4000, min(4000, a.x)) * k, OUT / 2 + max(-4000, min(4000, a.y)) * k
    out.paste(im, (round(cx - im.width / 2), round(cy - im.height / 2)))
    for f, v in ((ImageEnhance.Brightness, a.bright), (ImageEnhance.Contrast, a.contrast), (ImageEnhance.Color, a.sat)):
        v = min(max(v, 0.2), 3)
        if abs(v - 1) > 0.005:
            out = f(out).enhance(v)
    buf = io.BytesIO(); out.save(buf, "JPEG", quality=88, optimize=True, progressive=True)
    return buf.getvalue()


def _set(db: DB, p: authz.Principal, username: str, body: PhotoIn):
    raw = body.data.split(",", 1)[1] if body.data.startswith("data:") else body.data
    try:
        b = base64.b64decode(raw, validate=True)
    except Exception:
        raise HTTPException(422, "That isn't a valid picture.")
    if len(b) > IN_MAX:
        raise HTTPException(413, "The picture is too big (12 MB max).")
    b = render(b, body.adjust or Adjust())       # old clients sent a ready square: this just re-encodes it
    mime = "image/jpeg"
    sha = hashlib.sha1(b).hexdigest()
    row = db.get(ProfilePhoto, username)
    if row:
        row.data, row.mime, row.sha, row.source, row.updated_at = b, mime, sha, "upload", datetime.now(timezone.utc)
    else:
        db.add(ProfilePhoto(username=username, data=b, mime=mime, sha=sha, source="upload"))
    audit(db, p.username, "photo.set", username)
    db.commit()
    return {"ok": True, "v": sha[:8]}


def _may_edit_other(p: authz.Principal, username: str = "") -> bool:
    from . import hr
    return p.superadmin or p.role == "admin" or (hr.is_hr(p) and bool(username) and hr.hr_covers(p, username))


@router.put("/me/photo")
def set_mine(body: PhotoIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    return _set(db, p, p.username.lower(), body)


@router.put("/people/{username}/photo")
def set_other(username: str, body: PhotoIn, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _may_edit_other(p, username) and username.lower() != p.username.lower():
        raise HTTPException(403, "Only the person, HR or IT can change a picture.")
    if not re.match(r"^[a-z][a-z0-9._-]{1,63}$", username.lower()):
        raise HTTPException(422, "Bad username.")
    return _set(db, p, username.lower(), body)


@router.delete("/people/{username}/photo")
def del_photo(username: str, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not _may_edit_other(p, username) and username.lower() != p.username.lower():
        raise HTTPException(403, "Only the person, HR or IT can remove a picture.")
    r = db.get(ProfilePhoto, username.lower())
    if r:
        audit(db, p.username, "photo.remove", username.lower()); db.delete(r); db.commit()
    return {"ok": True}

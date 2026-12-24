"""KILO Store: the apps IT puts in the repository folder (settings.json "store"), for phones and PCs.

The files are read by tools/repo/nexus-store-sync (root, reads the folder, works out name/version/icon/kind, keeps the copy on the update server)
and end up as rows of store_apps. This module only shows them, lets the store's owners edit how they are offered, and hands out the files:
  * people (session): the list, the icon, the file (phones install the APK with Android's own installer),
  * PCs (their device secret, winctl): the Windows list and file; the PC's agent installs, because staff are not administrators.
An app may be limited to divisions; somebody else never sees it. Nothing a person sends chooses a path or a command line."""
import re

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import JSON, BigInteger, Boolean, DateTime, Integer, String, Text, select
from sqlalchemy.orm import Mapped, Session as DB, mapped_column

from nexus_settings import S

from . import authz, divs, teams
from .auth import audit, client_ip, current
from .db import Base, get_db
from .models import now

router = APIRouter(prefix="/api/store")
# settings.json "store": {"folder": what people see as its address, e.g. a share, "owners": [user names]}. Superadmins are always owners.


def folder() -> str:
    return str((S.data.get("store") or {}).get("folder") or "/srv/nexus-store")


# how each kind of Windows installer is told to run without questions; "other" waits until an owner says how
SILENT = {"msi": "/qn /norestart", "inno": "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /SP- /ALLUSERS", "nsis": "/S", "burn": "/quiet /norestart",
          "installshield": '/s /v"/qn /norestart"', "squirrel": "--silent", "online": "/silent /install", "portable": "", "other": ""}


class StoreApp(Base):
    __tablename__ = "store_apps"
    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    key: Mapped[str] = mapped_column(String(200), unique=True)       # android:<package> or windows:<product>
    platform: Mapped[str] = mapped_column(String(10), index=True)
    name: Mapped[str] = mapped_column(String(120), default="")
    title: Mapped[str] = mapped_column(String(120), default="")      # an owner's own name for it
    about: Mapped[str] = mapped_column(Text, default="")
    publisher: Mapped[str] = mapped_column(String(160), default="")
    package: Mapped[str] = mapped_column(String(200), default="")    # Android package / MSI product code
    version: Mapped[str] = mapped_column(String(60), default="")
    version_code: Mapped[int] = mapped_column(BigInteger, default=0)
    min_sdk: Mapped[int] = mapped_column(Integer, default=0)
    abis: Mapped[str] = mapped_column(String(80), default="")
    kind: Mapped[str] = mapped_column(String(16), default="")
    scope: Mapped[str] = mapped_column(String(8), default="pc")      # pc = for everyone on the PC, user = installs into the person's own profile
    args: Mapped[str] = mapped_column(String(300), default="")       # an owner's own switches; empty = the usual ones of that kind
    size: Mapped[int] = mapped_column(BigInteger, default=0)
    sha256: Mapped[str] = mapped_column(String(64), default="")
    signer: Mapped[str] = mapped_column(String(160), default="")
    src: Mapped[str] = mapped_column(String(400), default="")        # name in the folder
    icon: Mapped[str] = mapped_column(Text, default="")              # PNG, base64
    divisions: Mapped[list] = mapped_column(JSON, default=list)      # empty = everyone
    hidden: Mapped[bool] = mapped_column(Boolean, default=False)
    gone: Mapped[bool] = mapped_column(Boolean, default=False)       # its file left the folder
    problem: Mapped[str] = mapped_column(String(300), default="")
    added_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)
    updated_at: Mapped[object] = mapped_column(DateTime(timezone=True), default=now)


def is_owner(p) -> bool:
    u = (p.username or "").lower()
    return u in authz.superadmins() or u in {str(x).lower() for x in (S.data.get("store") or {}).get("owners") or []}


def ready(a: StoreApp) -> bool:
    """Can it be offered? A Windows installer nobody told us how to run quietly is not."""
    return not a.gone and not a.problem and bool(a.sha256) and (a.platform == "android" or a.kind != "other" or bool(a.args.strip()))


def _for(a: StoreApp, scope) -> bool:
    return not a.divisions or scope is None or bool({(x or "").lower() for x in a.divisions} & scope)


def visible(db: DB, p, platform: str = "") -> list[StoreApp]:
    scope = divs.scope(p)
    q = select(StoreApp).order_by(StoreApp.name)
    if platform:
        q = q.where(StoreApp.platform == platform)
    return [a for a in db.scalars(q) if ready(a) and not a.hidden and _for(a, scope)]


def out(a: StoreApp, owner=False) -> dict:
    d = {"id": a.id, "platform": a.platform, "name": a.title or a.name, "about": a.about, "publisher": a.publisher, "package": a.package, "version": a.version,
         "version_code": a.version_code, "min_sdk": a.min_sdk, "abis": a.abis, "kind": a.kind, "scope": a.scope, "size": a.size, "sha256": a.sha256,
         "icon": f"/api/store/{a.id}/icon?v={a.sha256[:8]}" if a.icon else "", "updated": a.updated_at.isoformat() if a.updated_at else ""}
    if owner:
        d |= {"title": a.title, "file_name": a.name, "src": a.src, "args": a.args, "usual_args": SILENT.get(a.kind, ""), "signer": a.signer, "divisions": a.divisions or [],
              "hidden": a.hidden, "gone": a.gone, "problem": a.problem, "ready": ready(a)}
    return d


@router.get("")
def listing(platform: str = "", manage: bool = False, p=Depends(current), db: DB = Depends(get_db)):
    if platform not in ("", "android", "windows"):
        raise HTTPException(400, "Unknown kind of device.")
    owner = is_owner(p)
    if manage and owner:
        rows = [a for a in db.scalars(select(StoreApp).order_by(StoreApp.name)) if not platform or a.platform == platform]
    else:
        rows = visible(db, p, platform)
    return {"owner": owner, "folder": folder() if owner else "", "items": [out(a, manage and owner) for a in rows]}


def _get(db: DB, p, aid: int) -> StoreApp:
    a = db.get(StoreApp, aid)
    if not a or not (is_owner(p) or (ready(a) and not a.hidden and _for(a, divs.scope(p)))):
        raise HTTPException(404, "That app is not in the store.")
    return a


@router.get("/{aid}/icon")
def icon(aid: int, p=Depends(current), db: DB = Depends(get_db)):
    import base64
    a = _get(db, p, aid)
    if not a.icon:
        raise HTTPException(404, "No picture.")
    return Response(base64.b64decode(a.icon), media_type="image/png", headers={"Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff"})


def _send(a: StoreApp) -> Response:
    ext = "apk" if a.platform == "android" else "msi" if a.kind == "msi" else "exe"
    name = re.sub(r"[^A-Za-z0-9._-]+", "-", f"{a.title or a.name}-{a.version}").strip("-.")[:100] or "app"
    return Response(status_code=200, headers={"X-Accel-Redirect": f"/_nexus_store/{a.sha256}.{ext}", "Content-Disposition": f'attachment; filename="{name}.{ext}"', "Cache-Control": "private, no-store",
                                              "Content-Type": "application/vnd.android.package-archive" if ext == "apk" else "application/octet-stream", "X-Content-Type-Options": "nosniff"})


@router.get("/{aid}/file")
def file(aid: int, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    a = _get(db, p, aid)
    if not a.sha256 or a.gone:
        raise HTTPException(404, "That app is not in the store.")
    audit(db, p.username, "store.download", a.key, {"name": a.name, "version": a.version}, client_ip(req))
    db.commit()
    return _send(a)


class Edit(BaseModel):
    title: str = Field("", max_length=120)
    about: str = Field("", max_length=2000)
    kind: str = Field("", max_length=16)
    scope: str = Field("pc", pattern="^(pc|user)$")
    args: str = Field("", max_length=300, pattern=r"^[^\r\n\x00&|<>^%]*$")
    divisions: list[str] = Field(default_factory=list, max_length=60)
    hidden: bool = False


@router.put("/{aid}")
def edit(aid: int, b: Edit, req: Request, p=Depends(current), db: DB = Depends(get_db)):
    if not is_owner(p):
        raise HTTPException(403, "Only the store's owners can change this.")
    a = db.get(StoreApp, aid)
    if not a:
        raise HTTPException(404, "That app is not in the store.")
    if set(b.divisions) - set(teams.division_keys()):
        raise HTTPException(400, "Unknown division.")
    if a.platform == "windows" and b.kind and a.kind != "msi":
        if b.kind not in SILENT or b.kind == "msi":
            raise HTTPException(400, "Unknown kind of installer.")
        a.kind = b.kind
    a.title, a.about, a.scope, a.args, a.divisions, a.hidden = b.title.strip(), b.about.strip(), b.scope, b.args.strip(), sorted(set(b.divisions)), b.hidden
    audit(db, p.username, "store.edit", a.key, b.model_dump(), client_ip(req))
    db.commit()
    return out(a, True)


# ------------------------------------------------------------------ PCs (called by winctl after it knows which PC asks)
def pc_apps(db: DB, division: str) -> list[StoreApp]:
    return [a for a in db.scalars(select(StoreApp).where(StoreApp.platform == "windows").order_by(StoreApp.name)) if ready(a) and not a.hidden and _for(a, {(division or "").lower()})]


def pc_list(db: DB, division: str) -> dict:
    return {"items": [{"id": a.id, "name": a.title or a.name, "version": a.version, "size": a.size, "sha256": a.sha256, "kind": a.kind, "scope": a.scope, "product": a.package if a.kind == "msi" else "",
                       "args": a.args or SILENT.get(a.kind, ""), "ext": "msi" if a.kind == "msi" else "exe"} for a in pc_apps(db, division)]}


def pc_file(db: DB, division: str, aid: int) -> StoreApp:
    a = next((x for x in pc_apps(db, division) if x.id == aid), None)
    if not a:
        raise HTTPException(404, "That app is not offered to this PC.")
    return a


# ------------------------------------------------------------------ what KILO knows about the store (fixed rules, like kilopeople)
STORE = re.compile(r"\b(kilo ?store|app ?store|play ?store|software store|store apps?|apps? (?:in|on|from) (?:the |our )?(?:kilo |nexus )?(?:store|repo(?:sitory)?)|(?:app |our |the |nexus )repo(?:sitory)?)\b", re.I)
APPS = re.compile(r"\b(?:which|what|list|show|any|all)\b.{0,30}\b(?:apps?|programs?|software)\b.{0,40}\b(?:install|available|download|get|have|offer)", re.I)
GET = re.compile(r"\b(store|install|download|get|update|uninstall|remove|available|version|have|need|want|where|what is|about)\b", re.I)
ADD = re.compile(r"\b(add|put|publish|upload|copy|place)\b", re.I)
PLACE = {"android": "Android", "windows": "Windows"}
HOW = {"android": "On an Android phone: open KILO Store in the KILO-Workspace app and press Install.", "windows": "On a Windows PC: open KILO Store in KILO-Shell and press Install. No administrator password is needed."}


INSTALL = re.compile(r"\b(store|install|download|uninstall|update|version|app|program|software)\b", re.I)


def _named(rows: list[StoreApp], q: str, store=False) -> list[StoreApp]:
    low = " " + re.sub(r"[^a-z0-9+#]+", " ", q.lower()) + " "
    hit = []
    for a in rows:
        for n in {a.title, a.name}:
            words = re.sub(r"[^a-z0-9+#]+", " ", (n or "").lower()).split()
            cut = next((i for i, w in enumerate(words) if i and re.fullmatch(r"v?\d+|x64|x86|bits?|setup|installer|edition", w)), len(words))       # "7-Zip 24.09 (x64)" -> 7 zip
            short = [w for w in words[:cut] if w not in ("for", "android", "windows", "app", "the")]
            # "Phone" or "Office" is also an ordinary word: one word alone counts only when the question is about apps
            if short and (f" {' '.join(short)} " in low and (len(short) > 1 or store or INSTALL.search(q)) or (store or INSTALL.search(q)) and len(short[0]) > 3 and f" {short[0]} " in low):
                hit.append(a)
                break
    return hit


def kilo(db: DB, p, q: str) -> str:
    """An answer about the store's apps, or "" when the question is about something else."""
    store = bool(STORE.search(q))
    if store and ADD.search(q) and re.search(r"\b(app|apps|apk|exe|msi|files?|it|something|programs?|software)\b", q, re.I) and not re.search(r"\bget\b", q, re.I):
        if is_owner(p):
            return (f"Copy the .apk, .exe or .msi file into the **KILO Store** folder in your file manager ({folder()}). It appears in [[/store]] about a minute later. "
                    "A newer version of an app replaces the older one, and taking the file out of the folder withdraws the app. The app stays on devices that already have it.")
        return "New apps are added to KILO Store by IT. Tell them which app you need with a ticket: [[/tickets]]."
    general = store or bool(APPS.search(q))
    if not general and not GET.search(q):
        return ""
    rows = visible(db, p)
    named = _named(rows, q, store)
    if named:
        lines = []
        for a in named[:5]:
            lines.append(f"**{a.title or a.name}** for {PLACE[a.platform]}: version {a.version or 'not stated'}, {max(1, round(a.size / 1e6))} MB" + (f", made by {a.publisher}" if a.publisher else ""))
            if a.about:
                lines.append(a.about[:400])
        lines += [HOW[x] for x in sorted({a.platform for a in named})]
        return "\n".join(["Yes, it's in KILO Store: [[/store]]", *lines])
    if not general:
        return ""
    if not rows:
        return "KILO Store is where our company apps for Android and Windows are kept: [[/store]]. There are no apps for you in it yet. If you need one, send IT a ticket: [[/tickets]]."
    res = ["KILO Store has our company apps for Android and Windows: [[/store]]"]
    for k in ("android", "windows"):
        r = [a for a in rows if a.platform == k]
        if r:
            res += [f"**{PLACE[k]}**"] + [f"- {a.title or a.name} {a.version}".rstrip() for a in r[:25]] + ([f"- and {len(r) - 25} more"] if len(r) > 25 else [])
    return "\n".join([*res, "Open the store on the phone or PC you want the app on, and press Install."])

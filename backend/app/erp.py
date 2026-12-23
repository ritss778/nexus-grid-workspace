"""ERP remote desktops: which sites someone may open, the browser session (Guacamole) and the .rdp files."""
import html, json
from urllib.parse import quote

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, Response, StreamingResponse
from sqlalchemy.orm import Session as DB

from nexus_settings import S
from . import authz, config
from .auth import audit, client_ip, current
from .db import get_db

router = APIRouter(prefix="/api/erp")
ENGINE = "http://127.0.0.1:8201/erp/"
def site_groups():
    """division key -> its staff groups (lower case): who may open that division's business apps."""
    return {d["key"]: {g.lower() for g in d.get("groups", [])} for d in S.structure.get("divisions", [])}


def allowed(p: authz.Principal):
    """Same rule as the old portal: IT and owners every site, staff their own, site admins the sites they belong to."""
    if p.superadmin or p.role in ("admin", "viewer"):
        return list(site_groups())
    if not authz.can(p, "feature:erp_web"):
        return []
    return [s for s, gs in site_groups().items() if p.division == s or gs & p.groups]


def _engine(route, user, **q):
    r = httpx.get(ENGINE + route, params=q, timeout=20, headers={"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-User": user})
    if r.status_code != 200:
        raise HTTPException(r.status_code, r.json().get("error", "ERP helper failed"))
    return r.json()


@router.get("/catalog")
def catalog(p: authz.Principal = Depends(current)):
    sites = allowed(p)
    cat = _engine("catalog", p.username)
    return {"sites": [{"key": k, **cat[k]} for k in sites if k in cat]}


@router.get("/web")
def web(req: Request, site: str = "", app: str = "", p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    from . import switches
    if not switches.on("erp_web", db):
        raise HTTPException(503, "ERP in the browser is switched off by IT for now.")
    sites = allowed(p)
    pick = [site] if site else sites
    if not pick or any(s not in sites for s in pick):
        raise HTTPException(403, "This remote desktop is not assigned to your account.")
    blob = _engine("guac", p.username, sites=",".join(pick), app=app)["blob"]
    audit(db, p.username, "erp.web", ",".join(pick) + (f"/{app}" if app else ""), ip=client_ip(req))
    db.commit()
    url = "/guacamole/#/?data=" + quote(blob, safe="")
    return HTMLResponse("<!doctype html><meta charset=utf-8><title>Opening the ERP…</title><body style='background:#05060b;color:#aaa;font-family:sans-serif'>Opening the ERP…"
                        "<script>try{['GUAC_AUTH_TOKEN','GUAC_HISTORY'].forEach(function(k){localStorage.removeItem(k)})}catch(e){}"
                        f"location.replace({json.dumps(url)});</script>", headers={"Cache-Control": "no-store"})


@router.get("/rdp")
def rdp(req: Request, site: str, app: str = "", variant: str = "office", p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    from . import switches
    if not switches.on("erp_files", db):
        raise HTTPException(503, "ERP app downloads are switched off by IT for now.")
    if site not in allowed(p):
        raise HTTPException(403, "This remote desktop is not assigned to your account.")
    f = _engine("rdp", p.username, sites=site, app=app, variant=variant)
    audit(db, p.username, "erp.rdp", f"{site}/{app or 'desktop'}-{variant}", ip=client_ip(req))
    db.commit()
    return Response(f["content"].encode("utf-8"), media_type="application/x-rdp",
                    headers={"Content-Disposition": f'attachment; filename="{html.escape(f["filename"])}"'})


# ---------------------------------------------------------------- the staff Downloads page (files IT publishes + ERP app files)
def _audience(p: authz.Principal):
    return "admin" if p.superadmin or p.role in ("admin", "viewer") else "general"


@router.get("/downloads")
def downloads(p: authz.Principal = Depends(current)):
    if not authz.can(p, "feature:downloads_page"):
        raise HTTPException(403, "Downloads are not enabled for your account.")
    lst = httpx.get("http://127.0.0.1:8201/userfiles/list", params={"role": _audience(p)}, timeout=20, headers={"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-User": p.username})
    files = [{**f, "url": f"/app/api/erp/downloads/{f['id']}"} for f in (lst.json().get("files", []) if lst.status_code == 200 else [])]
    from . import switches
    if switches.on("erp_files"):
        cat = _engine("catalog", p.username)
        for k in allowed(p):
            s = cat.get(k, {})
            for a in s.get("apps", []):
                for v, where in (("remote", "outside the office (slow connections)"), ("office", "in the office")):
                    files.append({"id": f"{k}-{a['key']}-{v}", "title": f"{a['label']} — {where}", "filename": f"{a['label'].replace(' ', '-')}-{v.title()}.rdp",
                                  "category": "Remote desktop", "size": 0, "builtin": True, "url": f"/app/api/erp/rdp?site={k}&app={a['key']}&variant={v}",
                                  "description": f"Opens only {a['alias']} on {s.get('host')}. Printers, drives, USB and clipboard come along."})
            if not s.get("apps"):
                files.append({"id": f"{k}-desktop", "title": f"{s.get('label', k)} ERP — Remote Desktop", "filename": f"{s.get('conn', k)}.rdp", "category": "Remote desktop",
                              "size": 0, "builtin": True, "url": f"/app/api/erp/rdp?site={k}", "description": "Always asks for your Windows password."})
    return {"files": files}


@router.get("/downloads/{fid}")
def download_file(fid: str, req: Request, p: authz.Principal = Depends(current), db: DB = Depends(get_db)):
    if not authz.can(p, "feature:downloads_page"):
        raise HTTPException(403)
    c = httpx.Client(timeout=httpx.Timeout(60, read=120))
    try:
        r = c.send(c.build_request("GET", "http://127.0.0.1:8201/userfiles/file", params={"id": fid, "role": _audience(p)},
                                   headers={"X-Engine-Key": config.ENGINE_KEY, "X-Nexus-User": p.username}), stream=True)
        if r.status_code != 200:
            raise HTTPException(r.status_code, "File not found.")
        name = r.headers.get("x-filename", "download").replace('"', "")
        audit(db, p.username, "download", name, ip=client_ip(req))
        db.commit()
    except BaseException:
        c.close()
        raise

    def body():                      # passed on piece by piece: installers are over 100 MB
        try:
            yield from r.iter_raw(1 << 18)
        finally:
            r.close(); c.close()
    head = {"Content-Disposition": f'attachment; filename="{name}"', "X-Content-Type-Options": "nosniff"}
    if r.headers.get("content-length"):
        head["Content-Length"] = r.headers["content-length"]
    return StreamingResponse(body(), media_type="application/octet-stream", headers=head)

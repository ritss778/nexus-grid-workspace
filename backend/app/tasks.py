"""Tasks & boards — each person's projects and tasks (Vikunja, container 144) inside the dashboard.
The dashboard has already signed the person in with single sign-on; it asks the token broker on the Vikunja container for a short-lived token for THAT person
and calls Vikunja as them, so people only ever see and change what Vikunja lets them: their own tasks and projects shared with them."""
import html, re, threading, time
from datetime import datetime

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import or_, select
from sqlalchemy.orm import Session as DB

from . import authz, gw
from .auth import audit, current
from .db import get_db
from .models import User
import os

router = APIRouter(prefix="/api/tasks")
_http = httpx.Client(timeout=20)
_tok = {}                     # username -> (token, expires)
_lk = threading.Lock()


def _env(k, d=""):
    return os.environ.get(k, d)


def _token(p, fresh=False):
    with _lk:
        t = _tok.get(p.username)
        if t and not fresh and t[1] - time.time() > 60:
            return t[0]
    try:
        r = _http.post(_env("VIKUNJA_BROKER_URL") + "/", json={"username": p.username, "email": p.email or "", "name": p.name or ""}, headers={"X-Broker-Key": _env("VIKUNJA_BROKER_KEY")})
    except Exception:
        raise HTTPException(502, "Tasks are not answering.")
    if r.status_code != 200:
        raise HTTPException(502, "Tasks could not sign you in.")
    j = r.json()
    with _lk:
        _tok[p.username] = (j["token"], j["expires"])
    return j["token"]


def vk(p, method, path, **kw):
    if not (_env("VIKUNJA_BROKER_URL") and _env("VIKUNJA_BROKER_KEY")):
        raise HTTPException(503, "Tasks are not connected yet.")
    for attempt in (0, 1):
        r = gw.call("tasks", method, path, params=kw.get("params"), json=kw.get("json"), headers={"X-Forward-Authorization": "Bearer " + _token(p, attempt == 1)})
        if r.status_code == 401 and attempt == 0:
            continue
        break
    if r.status_code in (403, 404):
        raise HTTPException(r.status_code, "Not found, or you don't have access.")
    if r.status_code >= 400:
        try:
            msg = r.json().get("message") or ""
        except Exception:
            msg = ""
        raise HTTPException(400 if r.status_code < 500 else 502, msg[:200] or "Tasks said no.")
    return r.json() if r.content else {}


def _text(h):
    if "<" not in (h or ""):
        return h or ""
    t = re.sub(r"<br\s*/?>|</p>|</li>|</h[1-6]>", "\n", h)
    return re.sub(r"\n{3,}", "\n\n", html.unescape(re.sub(r"<[^>]+>", "", t))).strip()


def _html(t):
    return "".join(f"<p>{html.escape(x)}</p>" for x in (t or "").strip().split("\n") if x.strip())


def _date(s):
    return None if not s or s.startswith("0001") else s


def _task(t, pn=None):
    return {"id": t["id"], "title": t["title"], "done": bool(t.get("done")), "due": _date(t.get("due_date")), "priority": t.get("priority", 0), "project_id": t["project_id"],
            "project": (pn or {}).get(t["project_id"], ""), "bucket_id": t.get("bucket_id", 0), "ref": t.get("identifier", ""), "desc": _text(t.get("description", "")),
            "labels": [{"title": l["title"], "color": l.get("hex_color", "")} for l in (t.get("labels") or [])], "people": [{"username": a["username"], "name": a.get("name") or a["username"]} for a in (t.get("assignees") or [])],
            "done_at": _date(t.get("done_at")), "created": t.get("created", ""), "comments": t.get("comment_count", 0)}


def _guard(p):
    if not authz.can(p, "tab:home"):
        raise HTTPException(403, "You don't have access to this.")


def _projects(p):
    ps = vk(p, "GET", "/projects", params={"per_page": 200, "is_archived": "false"})
    return [{"id": x["id"], "title": x["title"], "parent": x.get("parent_project_id", 0), "color": x.get("hex_color", ""), "mine": (x.get("owner") or {}).get("username") == p.username,
             "owner": (x.get("owner") or {}).get("name") or (x.get("owner") or {}).get("username", ""), "favorite": bool(x.get("is_favorite"))} for x in ps if x["id"] > 0]


@router.get("/overview")
def overview(p=Depends(current)):
    _guard(p)
    projects = _projects(p)
    pn = {x["id"]: x["title"] for x in projects}
    mine = vk(p, "GET", "/tasks", params={"filter": "done = false", "sort_by": "due_date", "order_by": "asc", "per_page": 100})
    tasks = [_task(t, pn) for t in mine]
    now = datetime.now().astimezone()

    def late(t):
        try:
            return t["due"] and datetime.fromisoformat(t["due"]) < now
        except Exception:
            return False
    return {"projects": projects, "tasks": tasks, "counts": {"open": len(tasks), "late": sum(1 for t in tasks if late(t)), "today": sum(1 for t in tasks if t["due"] and t["due"][:10] == now.date().isoformat()),
                                                        "projects": len(projects)}}


@router.get("/project/{pid}")
def project(pid: int, done: bool = False, p=Depends(current)):
    _guard(p)
    pr = vk(p, "GET", f"/projects/{pid}")
    views = vk(p, "GET", f"/projects/{pid}/views")
    kan = next((v["id"] for v in views if v["view_kind"] == "kanban"), 0)
    lst = next((v["id"] for v in views if v["view_kind"] == "list"), 0)
    pn = {pid: pr["title"]}
    rows = vk(p, "GET", f"/projects/{pid}/views/{lst}/tasks", params={"per_page": 200, "sort_by": "done", "order_by": "asc"}) if lst else []
    out = {"id": pid, "title": pr["title"], "description": _text(pr.get("description", "")), "can_edit": True, "view": kan, "tasks": [_task(t, pn) for t in rows], "buckets": []}
    if kan:
        for b in vk(p, "GET", f"/projects/{pid}/views/{kan}/tasks", params={"per_page": 100}):
            out["buckets"].append({"id": b["id"], "title": b["title"], "tasks": [_task(t, pn) for t in (b.get("tasks") or [])]})
    try:
        out["shared"] = [{"username": u["username"], "name": u.get("name") or u["username"], "right": u.get("permission", 0)} for u in vk(p, "GET", f"/projects/{pid}/users")]
    except HTTPException:
        out["shared"] = []
    return out


class NewTask(BaseModel):
    project_id: int
    title: str = Field(min_length=1, max_length=250)
    desc: str = Field(default="", max_length=8000)
    due: str | None = None
    priority: int = Field(default=0, ge=0, le=5)


@router.post("/task")
def create(b: NewTask, p=Depends(current), db: DB = Depends(get_db)):
    _guard(p)
    body = {"title": b.title.strip(), "description": _html(b.desc), "priority": b.priority}
    if b.due:
        body["due_date"] = b.due
    t = vk(p, "PUT", f"/projects/{b.project_id}/tasks", json=body)
    audit(db, p.username, "tasks.create", str(t["id"])); db.commit()
    return _task(t)


class Edit(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=250)
    desc: str | None = Field(default=None, max_length=8000)
    done: bool | None = None
    due: str | None = None
    clear_due: bool = False
    priority: int | None = Field(default=None, ge=0, le=5)
    bucket_id: int | None = None
    view: int | None = None


@router.post("/task/{tid}")
def edit(tid: int, b: Edit, p=Depends(current)):
    _guard(p)
    cur = vk(p, "GET", f"/tasks/{tid}")
    if b.title is not None:
        cur["title"] = b.title.strip()
    if b.desc is not None:
        cur["description"] = _html(b.desc)
    if b.done is not None:
        cur["done"] = b.done
    if b.due:
        cur["due_date"] = b.due
    if b.clear_due:
        cur["due_date"] = "0001-01-01T00:00:00Z"
    if b.priority is not None:
        cur["priority"] = b.priority
    t = vk(p, "POST", f"/tasks/{tid}", json=cur)
    if b.bucket_id and b.view:
        vk(p, "POST", f"/projects/{cur['project_id']}/views/{b.view}/buckets/{b.bucket_id}/tasks", json={"task_id": tid})
    return _task(t)


@router.delete("/task/{tid}")
def remove(tid: int, p=Depends(current), db: DB = Depends(get_db)):
    _guard(p)
    vk(p, "DELETE", f"/tasks/{tid}")
    audit(db, p.username, "tasks.delete", str(tid)); db.commit()
    return {"ok": True}


class NewProject(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    parent: int = 0


@router.post("/project")
def new_project(b: NewProject, p=Depends(current)):
    _guard(p)
    r = vk(p, "PUT", "/projects", json={"title": b.title.strip(), **({"parent_project_id": b.parent} if b.parent else {})})
    return {"id": r["id"], "title": r["title"]}


class AssignIn(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    remove: bool = False


@router.post("/task/{tid}/assign")
def assign(tid: int, b: AssignIn, p=Depends(current), db: DB = Depends(get_db)):
    """Assign (or unassign) a person. They must already be able to see the project (Vikunja's own rule)."""
    _guard(p)
    who = b.username.strip().lower()
    t = vk(p, "GET", f"/tasks/{tid}")
    if b.remove:
        a = next((x for x in (t.get("assignees") or []) if (x.get("username") or "").lower() == who), None)
        if a:
            vk(p, "DELETE", f"/tasks/{tid}/assignees/{a['id']}")
    else:
        hits = vk(p, "GET", "/users", params={"s": who}) or []
        u = next((x for x in hits if (x.get("username") or "").lower() == who), None)
        if not u:
            raise HTTPException(404, "That person hasn't opened Boards yet, or can't see this project. Share the project with them first.")
        vk(p, "PUT", f"/tasks/{tid}/assignees", json={"user_id": u["id"]})
    audit(db, p.username, "tasks.assign", f"{tid} {'-' if b.remove else '+'}{who}"); db.commit()
    return _task(vk(p, "GET", f"/tasks/{tid}"))


@router.get("/people")
def people(q: str = Query("", max_length=60), p=Depends(current), db: DB = Depends(get_db)):
    _guard(p)
    if len(q.strip()) < 2:
        return []
    like = f"%{q.strip().lower()}%"
    rows = db.scalars(select(User).where(User.enabled, or_(User.display_name.ilike(like), User.username.ilike(like))).order_by(User.display_name).limit(12))
    return [{"username": u.username, "name": u.display_name, "title": u.title or ""} for u in rows if u.username != p.username]


class Share(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    right: int = Field(default=1, ge=0, le=2)        # 0 view, 1 edit, 2 admin


@router.post("/project/{pid}/share")
def share(pid: int, b: Share, p=Depends(current), db: DB = Depends(get_db)):
    _guard(p)
    u = db.scalar(select(User).where(User.username == b.username.lower(), User.enabled))
    if not u:
        raise HTTPException(404, "No such person.")
    # make sure they exist in Tasks (the broker creates the account the first time), then share
    try:
        _http.post(_env("VIKUNJA_BROKER_URL") + "/", json={"username": u.username, "email": u.email or "", "name": u.display_name or ""}, headers={"X-Broker-Key": _env("VIKUNJA_BROKER_KEY")})
    except Exception:
        raise HTTPException(502, "Tasks are not answering.")
    vk(p, "PUT", f"/projects/{pid}/users", json={"username": u.username, "permission": b.right})
    audit(db, p.username, "tasks.share", f"{pid}:{u.username}"); db.commit()
    return {"ok": True}


@router.delete("/project/{pid}/share/{username}")
def unshare(pid: int, username: str, p=Depends(current)):
    _guard(p)
    if not re.fullmatch(r"[A-Za-z0-9._-]+", username) or username in (".", ".."):
        raise HTTPException(400, "Invalid username.")
    vk(p, "DELETE", f"/projects/{pid}/users/{username}")
    return {"ok": True}


class Quick(BaseModel):
    title: str = Field(min_length=1, max_length=250)
    desc: str = Field(default="", max_length=8000)
    due: str | None = None


@router.post("/quick")
def quick(b: Quick, p=Depends(current), db: DB = Depends(get_db)):
    """Used by other pages (incidents, runbooks, tickets…): a task in the person's Inbox with a note saying where it came from."""
    _guard(p)
    inbox = next(iter(_projects(p)), None)
    if not inbox:
        raise HTTPException(502, "Tasks has no project for you yet.")
    t = vk(p, "PUT", f"/projects/{inbox['id']}/tasks", json={"title": b.title.strip(), "description": _html(b.desc), **({"due_date": b.due} if b.due else {})})
    audit(db, p.username, "tasks.quick", str(t["id"])); db.commit()
    return {"id": t["id"], "project": inbox["title"]}


class Assist(BaseModel):
    text: str = Field(min_length=3, max_length=4000)
    mode: str = Field(default="clear", pattern="^(clear|steps|short)$")


_MODES = {"clear": "Rewrite the note below so it is clear and polite, in the same language. Keep every fact. Return only the rewritten note.",
          "steps": "Turn the note below into a short numbered checklist of concrete steps, in the same language. Return only the checklist.",
          "short": "Summarise the note below in one or two short sentences, in the same language. Return only the summary."}
_ai_last = {}


@router.post("/assist")
def assist(b: Assist, p=Depends(current)):
    """A small helper from the private AI container: tidy, break into steps, or shorten a task note. Nothing leaves the office."""
    _guard(p)
    if time.time() - _ai_last.get(p.username, 0) < 3:
        raise HTTPException(429, "Give the assistant a moment.")
    _ai_last[p.username] = time.time()
    r = gw.call("ollama", "POST", "/api/generate", json={"model": os.environ.get("NEXUS_LLM_MODEL", "qwen2.5:3b-instruct"), "prompt": _MODES[b.mode] + "\n\n---\n" + b.text.strip(), "stream": False,
                                                       "options": {"temperature": 0.2, "num_predict": 400, "num_thread": int(os.environ.get("NEXUS_LLM_THREADS", "16"))}})
    if r.status_code != 200:
        raise HTTPException(502, "The assistant is not available right now.")
    return {"text": (r.json().get("response") or "").strip()[:4000]}

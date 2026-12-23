"""Device consoles by division (22 Dec 2026, owner: divisions are fully separated): Windows MDM, tablets, IP scanner.

The MDM engine behind /api/console/mdm knows every PC of every division. Dashboard admins keep that view; everyone else goes
through this gate: lists hold only their own PCs, an action on any other PC is refused, and anything that reaches across
divisions (policies, labels, device groups, estate-wide lists) is for admins only. Unknown routes are refused, so a new
engine route stays closed until it is added here.

Which PCs are "own" comes from devices._scoped (Snipe-IT company, else sign-in domain or server name). PCs nobody has placed yet
are shown only to the IT department's site admins, who support them until they are linked in Assets."""
import json

from fastapi import HTTPException

from . import devices, teams

OTHER = "That computer belongs to another division, or isn't linked to your company yet."
ESTATE = "This changes or shows things for every division, so only the dashboard admins can use it."

# GET routes that show nothing about a single PC
_GET_OPEN = {"state", "audit"}
_LISTS_OPEN = {"policies", "queries", "scripts", "script", "enroll", "mesh_agent"}
_GET_NODE = {"mesh/ps", "mesh/services", "mesh/info", "mesh/events"}                      # ?id=<mesh node>
# POST route -> body keys that name its target PCs
_POST_FLEET = {"fleet/refetch": ("id",), "fleet/delete": ("id",), "fleet/query": ("id",), "fleet/script/run": ("host_ids",)}
_POST_NODE = {"mesh/session": ("id",), **{r: ("nodeid",) for r in ("mesh/fs", "mesh/edit", "mesh/delete", "mesh/pskill", "mesh/service", "mesh/openurl",
                                                                  "mesh/notes", "mesh/share", "mesh/share/remove")},
              **{r: ("nodeids",) for r in ("mesh/power", "mesh/toast", "mesh/run", "mesh/msgbox")}}
_POST_NEW_ONLY = {"fleet/savedquery/save", "fleet/script/upload"}                        # adding is fine, changing a shared one is not
_POST_OPEN = {"refresh", "mesh/invite"}


class Scope:
    def __init__(self, p):
        self.all = bool(p.superadmin or p.role == "admin" or not teams.divisions())
        self.me = p.username.lower()
        if self.all:
            return
        it = p.role == "siteadmin" and teams.in_it(p.groups)
        win = devices._scoped(devices._load()[0], p, unplaced_ok=it)[0]["win"]
        self.keys = {str(w["key"]) for w in win}
        self.fleet = {str(w["fleet"]["id"]) for w in win if w.get("fleet")}
        self.nodes = {w["mesh"]["id"] for w in win if w.get("mesh")}

    @staticmethod
    def _ids(body, keys):
        out = []
        for k in keys:
            v = body.get(k)
            out += v if isinstance(v, list) else [v]
        return [str(x) for x in out if x not in (None, "")]

    def _need(self, ids, own):
        if not ids or not set(ids) <= own:
            raise HTTPException(403, OTHER)

    def check(self, method, route, query, body):
        """Raise 403 unless this call stays within the person's own PCs."""
        if self.all:
            return
        if method == "GET":
            if route in _GET_OPEN or route in ("devices", "overview"):
                return
            if route == "device":
                f, n = query.getlist("fleet"), query.getlist("mesh")
                if not f and not n:
                    raise HTTPException(403, OTHER)
                if f:
                    self._need(f, self.fleet)
                if n:
                    self._need(n, self.nodes)
                return
            if route in _GET_NODE:
                return self._need(query.getlist("id"), self.nodes)
            if route == "list" and set(query.getlist("kind")) <= _LISTS_OPEN and query.get("kind"):
                return
            raise HTTPException(403, ESTATE)
        if route in _POST_FLEET:
            return self._need(self._ids(body, _POST_FLEET[route]), self.fleet)
        if route in _POST_NODE:
            return self._need(self._ids(body, _POST_NODE[route]), self.nodes)
        if route in _POST_OPEN or (route in _POST_NEW_ONLY and not body.get("id")):
            return
        raise HTTPException(403, ESTATE)

    def trim(self, route, content: bytes) -> bytes:
        """Keep only the person's own PCs in the lists."""
        if self.all or route not in ("devices", "overview", "audit"):
            return content
        d = json.loads(content)
        if route == "audit":                                   # the log names every division's PCs: people see what they did themselves
            return json.dumps(_own_log(d, self.me)).encode()
        if route == "devices":
            d["devices"] = [x for x in d.get("devices") or [] if str(x.get("key")) in self.keys]
            d["groups"] = []
            return json.dumps(d).encode()
        rows = [w for w in devices._load()[0]["win"] if str(w["key"]) in self.keys]
        fl = [w["fleet"] for w in rows if w.get("fleet")]
        ms = [w["mesh"] for w in rows if w.get("mesh")]
        names = {}
        for f in fl:
            names[f.get("os") or "Unknown"] = names.get(f.get("os") or "Unknown", 0) + 1
        d["counts"] = {"total": len(rows), "online": sum(1 for w in rows if w.get("online")), "fleet": len(fl),
                       "fleet_online": sum(1 for f in fl if f.get("status") == "online"), "mesh": len(ms), "mesh_online": sum(1 for m in ms if m.get("online")),
                       "both": sum(1 for w in rows if w.get("fleet") and w.get("mesh")), "mdm_on": sum(1 for f in fl if (f.get("mdm") or "").startswith("On")),
                       "issues": sum(1 for f in fl if f.get("issues")), "low_disk": sum(1 for f in fl if (f.get("disk_free_pct") or 100) < 15),
                       "vulnerable_software": None}
        d["os_versions"] = [{"name": k, "hosts": v} for k, v in sorted(names.items(), key=lambda x: -x[1])][:8]
        d["activities"] = []                                   # Fleet's activity feed names other divisions' PCs
        return json.dumps(d).encode()


def _own_log(rows, me):
    return [r for r in rows if str(r.get("actor") or "").lower() == me] if isinstance(rows, list) else rows


class TabletScope:
    """Android tablets (Headwind). Hidden: every tablet whose Snipe-IT record belongs to a company outside the person's own.
    Tablets nobody has linked yet stay visible to the people who manage tablets, so daily work goes on until they are linked."""

    def __init__(self, p, db):
        self.all = bool(p.superadmin or p.role == "admin" or not teams.divisions())
        self.me = p.username.lower()
        self.foreign, self.ids = set(), set()
        if self.all:
            return
        from . import assets as A, personal
        reach = personal.Reach(db, p)
        owner = {h["serial"].lower(): h["company_id"] for h in A._rows("hardware") if h["serial"]}
        self.rows = devices._load()[0]["and"]
        for t in self.rows:
            sn = str(t.get("serial") or "").lower()
            if sn in owner and owner[sn] not in reach.ids:
                self.foreign.add(str(t.get("number")))
                self.ids.add(str(t.get("id")))

    def check(self, method, route, query, body):
        if self.all or not self.foreign:
            return
        named = [str(x) for k in ("number", "device", "deviceNumber") for x in query.getlist(k)]
        ids = query.getlist("id") if route == "device" else []
        for k in ("number", "numbers"):
            v = body.get(k)
            named += [str(x) for x in (v if isinstance(v, list) else [v]) if x not in (None, "")]
        if route in ("device/update", "device/delete"):
            ids.append(str(body.get("id")))
        if set(named) & self.foreign or {str(i) for i in ids} & self.ids:
            raise HTTPException(403, "That tablet belongs to another division.")

    def _clean(self, v):
        """Drop every list entry that names a hidden tablet, wherever it sits in the answer."""
        if isinstance(v, list):
            return [self._clean(x) for x in v if not (isinstance(x, dict) and any(isinstance(y, str) and any(n in y for n in self.foreign) for y in x.values()))]
        if isinstance(v, dict):
            return {k: self._clean(x) for k, x in v.items()}
        return v

    def trim(self, route, content: bytes) -> bytes:
        if self.all:
            return content
        if route == "audit":
            return json.dumps(_own_log(json.loads(content), self.me)).encode()
        if not self.foreign:
            return content
        d = self._clean(json.loads(content))
        if route == "overview" and isinstance(d.get("counts"), dict):
            own = [t for t in self.rows if str(t.get("number")) not in self.foreign]
            d["counts"].update(total=len(own), online=sum(bool(t.get("online")) for t in own), offline=sum(t.get("status") == "red" for t in own),
                               stale=sum(t.get("status") == "yellow" for t in own), kiosk=sum(bool(t.get("kiosk")) for t in own),
                               low_battery=sum(1 for t in own if t.get("battery") is not None and t["battery"] < 20))
        return json.dumps(d).encode()


class ScanScope:
    """IP scanner of the head-office network, which every division shares. The IT department sees all of it; other site admins and
    owners see the addresses of their own PCs."""

    def __init__(self, p):
        self.all = bool(p.superadmin or p.role == "admin" or not teams.divisions() or (p.role == "siteadmin" and teams.in_it(p.groups)))
        self.me = p.username.lower()
        if not self.all:
            win = devices._scoped(devices._load()[0], p)[0]["win"]
            self.ips = {(w.get("fleet") or {}).get("ip") for w in win} - {None, ""}

    def check(self, method, route, query, body):
        if not self.all and method == "POST" and route in ("ports", "label", "forget") and str(body.get("ip")) not in self.ips:
            raise HTTPException(403, "That address isn't one of your own PCs.")

    def trim(self, route, content: bytes) -> bytes:
        if self.all or route not in ("overview", "audit"):
            return content
        d = json.loads(content)
        if route == "audit":
            return json.dumps(_own_log(d, self.me)).encode()
        d["hosts"] = [h for h in d.get("hosts") or [] if h.get("ip") in self.ips]
        d["counts"] = {"up": sum(1 for h in d["hosts"] if h.get("up")), "known": len(d["hosts"]), "new24": sum(1 for h in d["hosts"] if h.get("new")),
                       "unlabelled": sum(1 for h in d["hosts"] if h.get("up") and not h.get("label"))}
        return json.dumps(d).encode()


def for_area(area, p, db):
    """The gate for a console, or None when it holds nothing divisional."""
    return Scope(p) if area == "mdm" else TabletScope(p, db) if area == "android" else ScanScope(p) if area == "netscan" else None

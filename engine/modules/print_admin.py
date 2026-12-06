# NEXUS-GRID WORKSPACE (Ritesh Vyas)
# Author: Ritesh Vyas — designed, written and maintained by Ritesh Vyas.
# Copyright (c) 2026 NEXUS-GRIDS. All rights reserved. Author: Ritesh Vyas.
# Unauthorised copying, redistribution or reuse of this file, in whole or in part, is not permitted.
"""Printers console — the office printers and the print server (CUPS).

Everything speaks IPP (the standard printing protocol), so no drivers or vendor tools are needed here:
  · each network printer directly: model, state and warnings, toner / ink levels, page count, firmware, its web page
  · the print server (when installed): queues (shared through Samba as \\\\dc\\<name> and over IPP), jobs, pause / resume,
    accept / reject, add a printer driverless (IPP Everywhere), remove, set location, cancel or purge jobs, test page
  · install a print-server queue on Windows PCs through Fleet (Microsoft IPP Class Driver — no driver downloads)
Printers are found from the monitoring probes, the IP scanner and the print server. Print-server admin uses a dedicated
account in /etc/nexus-grid/credentials/print.env (CUPS_URL, CUPS_USER, CUPS_PASS) written by the print-server installer."""
from consoles import S as _NS  # installation settings (NEXUS-GRID)
import base64, ipaddress, json, re, ssl, struct, threading, time, urllib.error, urllib.request
from concurrent.futures import ThreadPoolExecutor
from consoles import ConsoleError, Cache, env_file, need

cache = Cache(45)
NAME_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
# printers must be on a private (RFC 1918) network
VENDOR = re.compile(r"brother|epson|canon|kyocera|ricoh|xerox|hewlett|hp inc|konica|sharp|lexmark|zebra|toshiba tec|pantum|oki|samsung elec", re.I)
PRINT_SERVER_HOST = (__import__("urllib.parse").parse.urlparse(_NS.get("printers", "CUPS_URL")).hostname or "")

# ================================================================== a small IPP client (RFC 8010/8011)
T_INT, T_BOOL, T_ENUM = 0x21, 0x22, 0x23
T_TEXT, T_NAME, T_KEYWORD, T_URI, T_CHARSET, T_LANG, T_MIME = 0x41, 0x42, 0x44, 0x45, 0x47, 0x48, 0x49
OP = {"print": 0x0002, "cancel_job": 0x0008, "get_jobs": 0x000A, "get_attrs": 0x000B, "pause": 0x0010, "resume": 0x0011, "purge": 0x0012,
      "cups_printers": 0x4002, "cups_add": 0x4003, "cups_delete": 0x4004, "cups_accept": 0x4008, "cups_reject": 0x4009}
STATUS_OK = 0x00FF


def _attr(tag, name, values):
    out = b""
    for i, v in enumerate(values if isinstance(values, list) else [values]):
        n = name.encode() if i == 0 else b""
        if tag in (T_INT, T_ENUM):
            val = struct.pack(">i", int(v))
        elif tag == T_BOOL:
            val = b"\x01" if v else b"\x00"
        else:
            val = str(v).encode()
        out += struct.pack(">BH", tag, len(n)) + n + struct.pack(">H", len(val)) + val
    return out


def _request(op, uri, op_attrs=(), group=None, group_attrs=(), data=b""):
    body = struct.pack(">BBHI", 2, 0, OP[op], int(time.time() * 1000) & 0x7FFFFFFF) + b"\x01"
    body += _attr(T_CHARSET, "attributes-charset", "utf-8") + _attr(T_LANG, "attributes-natural-language", "en")
    body += _attr(T_URI, "printer-uri" if "/jobs/" not in uri else "job-uri", uri) + _attr(T_NAME, "requesting-user-name", "nexus-dashboard")
    for a in op_attrs:
        body += _attr(*a)
    if group:
        body += bytes([group])
        for a in group_attrs:
            body += _attr(*a)
    return body + b"\x03" + data


def _parse(buf):
    status = struct.unpack(">H", buf[2:4])[0]
    i, groups, cur, last, depth = 8, [], None, None, 0
    while i < len(buf):
        tag = buf[i]; i += 1
        if tag == 0x03:
            break
        if tag < 0x10:                                   # new attribute group
            cur = {"_tag": tag}; groups.append(cur); last = None; continue
        nl = struct.unpack(">H", buf[i:i + 2])[0]; i += 2
        name = buf[i:i + nl].decode("utf-8", "replace"); i += nl
        vl = struct.unpack(">H", buf[i:i + 2])[0]; i += 2
        raw = buf[i:i + vl]; i += vl
        if tag == 0x34:                                  # collections: skipped (not needed here)
            depth += 1; continue
        if tag == 0x37:
            depth -= 1; continue
        if depth or tag == 0x4A:
            continue
        if tag in (T_INT, T_ENUM) and vl == 4:
            v = struct.unpack(">i", raw)[0]
        elif tag == T_BOOL:
            v = raw != b"\x00"
        elif tag in (0x10, 0x12, 0x13):                  # unsupported / unknown / no-value
            v = None
        elif tag == 0x33 and vl == 8:
            v = struct.unpack(">ii", raw)
        else:
            v = raw.decode("utf-8", "replace")
        if cur is None:
            continue
        if name:
            last = name; cur[name] = v
        elif last:                                       # additional value of the previous attribute
            cur[last] = (cur[last] if isinstance(cur[last], list) else [cur[last]]) + [v]
    return status, groups


def _ctx():
    c = ssl.create_default_context(); c.check_hostname = False; c.verify_mode = ssl.CERT_NONE   # printers & CUPS use self-signed certs (LAN only)
    return c


def ipp(url, op, uri=None, op_attrs=(), group=None, group_attrs=(), data=b"", auth=None, timeout=6):
    req = urllib.request.Request(url, data=_request(op, uri or url.replace("https://", "ipps://").replace("http://", "ipp://"), op_attrs, group, group_attrs, data),
                                 headers={"Content-Type": "application/ipp"}, method="POST")
    if auth:
        req.add_header("Authorization", "Basic " + base64.b64encode(f"{auth[0]}:{auth[1]}".encode()).decode())
    try:
        with urllib.request.urlopen(req, timeout=timeout, context=_ctx() if url.startswith("https") else None) as r:
            status, groups = _parse(r.read())
    except urllib.error.HTTPError as e:
        if e.code == 401:
            raise ConsoleError("The print server refused the dashboard's admin account.", 502)
        if e.code == 426:
            raise ConsoleError("TLS required", 426)
        raise ConsoleError(f"{url.split('/')[2]} answered HTTP {e.code}.", 502)
    except (urllib.error.URLError, OSError) as e:
        raise ConsoleError(f"{url.split('/')[2]} didn't answer ({getattr(e, 'reason', e)}).", 503)
    if status > STATUS_OK and status != 0x0406:          # 0x0406 = not found (e.g. no jobs)
        msg = next((g.get("status-message") for g in groups if g.get("status-message")), "") or f"status 0x{status:04x}"
        raise ConsoleError(f"IPP error: {msg}", 502)
    return groups


def _l(v):
    return v if isinstance(v, list) else [] if v is None else [v]


# ================================================================== the printers on the network
def _probe_targets():
    """Printers the monitoring already watches (Prometheus blackbox job, kind=printer) + IP-scanner hits by vendor/label."""
    out = {}
    try:
        txt = open("/etc/prometheus/prometheus.yml").read()
        for m in re.finditer(r'targets:\s*\["([0-9.]+)"\]\s*\n\s*labels:\s*\{\s*device:\s*"([^"]+)",\s*kind:\s*"printer"', txt):
            out[m.group(1)] = {"ip": m.group(1), "label": m.group(2), "source": "monitoring"}
    except OSError:
        pass
    try:
        hosts = json.load(open("/var/lib/dash-portal/netscan.json")).get("hosts", {})
        for ip, h in hosts.items():
            s = " ".join(str(h.get(k) or "") for k in ("vendor", "label", "name"))
            if VENDOR.search(s) or re.search(r"printer|print", s, re.I):
                out.setdefault(ip, {"ip": ip, "label": h.get("label") or h.get("name") or f"{h.get('vendor') or 'Printer'} {ip}", "source": "ip scanner"})
                out[ip]["mac"] = h.get("mac")
    except (OSError, ValueError):
        pass
    for ip, v in _labels().items():
        out.setdefault(ip, {"ip": ip, "source": "added here"})["label"] = v
    return out


LABELS = "/var/lib/dash-portal/printers.json"


def _labels():
    try:
        return json.load(open(LABELS)).get("labels", {})
    except (OSError, ValueError):
        return {}


def _save_labels(d):
    import os
    os.makedirs("/var/lib/dash-portal", exist_ok=True)
    json.dump({"labels": d}, open(LABELS + ".tmp", "w")); os.replace(LABELS + ".tmp", LABELS)


ATTRS = ["printer-make-and-model", "printer-state", "printer-state-reasons", "printer-state-message", "printer-name", "printer-info", "printer-location",
         "marker-names", "marker-levels", "marker-colors", "marker-types", "marker-low-levels", "printer-uuid", "printer-firmware-string-version",
         "printer-more-info", "printer-impressions-completed", "printer-up-time", "color-supported", "sides-supported", "printer-device-id",
         "document-format-supported", "printer-uri-supported"]
STATE = {3: "idle", 4: "printing", 5: "stopped"}


def _printer(ip):
    """Ask one printer directly over IPP (tries the usual paths)."""
    last, scheme = None, "http"
    for path in ("ipp/print", "ipp", "", "printer"):
        for _ in range(2):
            try:
                g = ipp(f"{scheme}://{ip}:631/{path}", "get_attrs", op_attrs=[(T_KEYWORD, "requested-attributes", ATTRS)], timeout=4)
                a = next((x for x in g if x.get("_tag") == 0x04), {})
                if a:
                    r = _shape(a, ip, path)
                    r["scheme"] = scheme
                    return r
                break
            except ConsoleError as e:
                last = str(e)
                if getattr(e, "code", 0) == 426 and scheme == "http":   # printer insists on encrypted IPP (ipps)
                    scheme = "https"; continue
                break
        if last and "didn't answer" in last:
            break
    return {"ip": ip, "up": False, "error": last or "no IPP"}


def _shape(a, ip, path=""):
    names, levels = _l(a.get("marker-names")), _l(a.get("marker-levels"))
    colors, types, lows = _l(a.get("marker-colors")), _l(a.get("marker-types")), _l(a.get("marker-low-levels"))
    markers = [{"name": n, "level": levels[i] if i < len(levels) else None, "color": colors[i] if i < len(colors) else "",
                "type": types[i] if i < len(types) else "", "low": lows[i] if i < len(lows) else None} for i, n in enumerate(names)]
    reasons = [r for r in _l(a.get("printer-state-reasons")) if r and r != "none"]
    did = a.get("printer-device-id") or ""
    serial = (re.search(r"SN:([^;]+)", did) or [None, ""])[1]
    return {"ip": ip, "up": True, "path": path, "model": a.get("printer-make-and-model") or "", "state": STATE.get(a.get("printer-state"), "unknown"),
            "reasons": reasons, "message": a.get("printer-state-message") or "", "markers": markers, "pages": a.get("printer-impressions-completed"),
            "firmware": a.get("printer-firmware-string-version") or "", "uuid": (a.get("printer-uuid") or "").replace("urn:uuid:", ""), "serial": serial,
            "color": bool(a.get("color-supported")), "duplex": any("two-sided" in s for s in _l(a.get("sides-supported"))),
            "web": a.get("printer-more-info") or f"http://{ip}/", "location": a.get("printer-location") or "", "info": a.get("printer-info") or "",
            "formats": _l(a.get("document-format-supported"))[:12], "everywhere": "image/pwg-raster" in _l(a.get("document-format-supported")) or "image/urf" in _l(a.get("document-format-supported"))}


# ================================================================== the print server (CUPS on the DC)
def _srv():
    e = env_file("print.env")
    if not e.get("CUPS_URL"):
        return None
    return e["CUPS_URL"].rstrip("/"), (e.get("CUPS_USER", ""), e.get("CUPS_PASS", ""))


def _queues():
    s = _srv()
    if not s:
        return None, "The print server isn't installed yet."
    url, auth = s
    try:
        g = ipp(url + "/", "cups_printers", op_attrs=[(T_KEYWORD, "requested-attributes", ATTRS + ["device-uri", "printer-is-shared", "printer-is-accepting-jobs", "queued-job-count", "printer-type"])], auth=auth)
    except ConsoleError as e:
        return None, str(e)
    out = []
    for a in g:
        if a.get("_tag") != 0x04 or not a.get("printer-name"):
            continue
        q = _shape(a, "", "")
        dev = str(a.get("device-uri") or "")
        q.update(name=a["printer-name"], device=re.sub(r"//[^@/]*@", "//", dev), ip=(re.search(r"//([0-9.]+)", dev) or [None, ""])[1],
                 shared=bool(a.get("printer-is-shared")), accepting=bool(a.get("printer-is-accepting-jobs")), jobs=a.get("queued-job-count") or 0,
                 smb=f"\\\\{PRINT_SERVER_HOST.split('.')[0]}\\{a['printer-name']}", ipp=f"http://{PRINT_SERVER_HOST}:631/printers/{a['printer-name']}")
        out.append(q)
    return out, None


def _jobs():
    s = _srv()
    if not s:
        return []
    url, auth = s
    try:
        g = ipp(url + "/", "get_jobs", op_attrs=[(T_KEYWORD, "which-jobs", "not-completed"), (T_BOOL, "my-jobs", False),
                                                 (T_KEYWORD, "requested-attributes", ["job-id", "job-name", "job-state", "job-originating-user-name", "job-printer-uri", "time-at-creation", "job-k-octets", "job-impressions-completed", "job-state-reasons"])], auth=auth)
    except ConsoleError:
        return []
    jst = {3: "pending", 4: "held", 5: "printing", 6: "stopped", 7: "cancelled", 8: "aborted", 9: "completed"}
    return [{"id": a["job-id"], "name": a.get("job-name") or "", "state": jst.get(a.get("job-state"), "?"), "user": a.get("job-originating-user-name") or "",
             "printer": str(a.get("job-printer-uri") or "").rsplit("/", 1)[-1], "created": a.get("time-at-creation"), "kb": a.get("job-k-octets"),
             "reasons": [r for r in _l(a.get("job-state-reasons")) if r != "none"]} for a in g if a.get("_tag") == 0x02 and a.get("job-id")]


def overview(q=None):
    def load():
        targets = _probe_targets()
        queues, qerr = _queues()
        for qq in queues or []:
            if qq.get("ip"):
                targets.setdefault(qq["ip"], {"ip": qq["ip"], "label": qq["name"], "source": "print server"})
        with ThreadPoolExecutor(8) as ex:
            live = dict(zip(targets, ex.map(_printer, list(targets))))
        printers = []
        for ip, t in sorted(targets.items(), key=lambda kv: tuple(int(x) for x in kv[0].split("."))):
            p = {**t, **live[ip]}
            if t.get("source") == "ip scanner" and not p.get("up"):
                continue                                  # a vendor match that doesn't speak IPP is probably a laptop, not a printer
            p["id"] = ip
            p["name"] = t.get("label") or p.get("model") or ip
            p["queue"] = next((qq["name"] for qq in queues or [] if qq.get("ip") == ip), None)
            low = [m["name"] for m in p.get("markers", []) if isinstance(m.get("level"), int) and 0 <= m["level"] <= max(10, m.get("low") or 0)]
            p["low"] = low
            printers.append(p)
        jobs = _jobs()
        return {"printers": printers, "queues": queues or [], "jobs": jobs, "server": {"installed": bool(_srv()), "reachable": queues is not None, "error": qerr, "host": PRINT_SERVER_HOST},
                "counts": {"printers": len(printers), "online": sum(1 for p in printers if p.get("up")), "low": sum(1 for p in printers if p["low"]),
                           "queues": len(queues or []), "jobs": len(jobs), "problems": sum(1 for p in printers if not p.get("up") or p.get("state") == "stopped")}}
    return cache.get("ov", load)


GET_ROUTES = {"overview": overview}


# ================================================================== actions
def _need_srv():
    s = _srv()
    if not s:
        raise ConsoleError("Install the print server first (see the Print server tab).")
    return s


def _ip(v):
    try:
        ip = ipaddress.ip_address(str(v).strip())
    except ValueError:
        raise ConsoleError("That isn't an IP address.")
    if not (ip.is_private and not ip.is_loopback and not ip.is_link_local):
        raise ConsoleError("Only printers on the office network.")
    return str(ip)


def _qname(v):
    v = re.sub(r"[^A-Za-z0-9_-]+", "-", str(v or "").strip()).strip("-")[:64]
    if not NAME_RE.match(v or ""):
        raise ConsoleError("Queue name: letters, numbers, - and _ only.")
    return v


def add_queue(ctx, b):
    """Add a network printer to the print server, driverless (IPP Everywhere), shared to Windows through Samba."""
    url, auth = _need_srv()
    ip = _ip(need(b, "ip")[0])
    name = _qname(b.get("name") or f"printer-{ip.split('.')[-1]}")
    live = _printer(ip)
    if not live.get("up"):
        raise ConsoleError(f"{ip} doesn't answer over IPP — is it switched on? (Printers without IPP can be added with a JetDirect socket by IT.)")
    dev = f"{'ipps' if live.get('scheme') == 'https' else 'ipp'}://{ip}:631/{live.get('path') or 'ipp/print'}"
    attrs = [(T_URI, "device-uri", dev), (T_TEXT, "printer-info", str(b.get("info") or live.get("model") or name)[:120]),
             (T_TEXT, "printer-location", str(b.get("location") or "")[:120]), (T_BOOL, "printer-is-shared", True), (T_BOOL, "printer-is-accepting-jobs", True),
             (T_ENUM, "printer-state", 3)]
    ipp(url + "/admin/", "cups_add", uri=f"ipp://localhost/printers/{name}", op_attrs=[(T_NAME, "ppd-name", "everywhere")], group=0x04, group_attrs=attrs, auth=auth, timeout=60)
    ipp(url + "/admin/", "cups_accept", uri=f"ipp://localhost/printers/{name}", auth=auth)
    ipp(url + "/admin/", "resume", uri=f"ipp://localhost/printers/{name}", auth=auth)
    ctx.audit("print.queue.add", name, ip=ip, model=live.get("model"))
    cache.clear()
    return {"ok": True, "name": name, "message": f"Added {name}. Windows: \\\\{PRINT_SERVER_HOST.split('.')[0]}\\{name}"}


def edit_queue(ctx, b):
    url, auth = _need_srv()
    name = _qname(need(b, "name")[0])
    attrs = []
    if "info" in b:
        attrs.append((T_TEXT, "printer-info", str(b["info"])[:120]))
    if "location" in b:
        attrs.append((T_TEXT, "printer-location", str(b["location"])[:120]))
    if "shared" in b:
        attrs.append((T_BOOL, "printer-is-shared", bool(b["shared"])))
    if attrs:
        ipp(url + "/admin/", "cups_add", uri=f"ipp://localhost/printers/{name}", group=0x04, group_attrs=attrs, auth=auth)
    ctx.audit("print.queue.edit", name, **{k: b[k] for k in ("info", "location", "shared") if k in b})
    cache.clear()
    return {"ok": True}


def delete_queue(ctx, b):
    url, auth = _need_srv()
    name = _qname(need(b, "name")[0])
    ipp(url + "/admin/", "cups_delete", uri=f"ipp://localhost/printers/{name}", auth=auth)
    ctx.audit("print.queue.delete", name)
    cache.clear()
    return {"ok": True}


def queue_state(ctx, b):
    url, auth = _need_srv()
    name, do = _qname(need(b, "name")[0]), b.get("do")
    op = {"pause": "pause", "resume": "resume", "accept": "cups_accept", "reject": "cups_reject", "purge": "purge"}.get(do)
    if not op:
        raise ConsoleError("Unknown action.")
    ipp(url + ("/admin/" if op.startswith("cups") else f"/printers/{name}"), op, uri=f"ipp://localhost/printers/{name}", auth=auth)
    ctx.audit(f"print.queue.{do}", name)
    cache.clear()
    return {"ok": True}


def cancel_job(ctx, b):
    url, auth = _need_srv()
    jid = int(need(b, "id")[0])
    ipp(url + "/jobs/", "cancel_job", uri=f"ipp://localhost/jobs/{jid}", auth=auth)
    ctx.audit("print.job.cancel", jid, printer=b.get("printer"))
    cache.clear()
    return {"ok": True}


def _test_pdf(title):
    """A one-page PDF test sheet (no external tools)."""
    lines = [title, "", "NEXUS-GRID dashboard test page", time.strftime("%Y-%m-%d %H:%M"), "", "If you can read this, the printer works.", "",
             "Grey ramp:"]
    txt = "BT /F1 22 Tf 60 760 Td 28 TL " + " ".join(f"({l.replace('(', '[').replace(')', ']').replace(chr(92), '/')}) Tj T*" for l in lines) + " ET "
    boxes = " ".join(f"{g / 10:.1f} g {60 + g * 48} 470 44 44 re f" for g in range(10))
    stream = (txt + boxes + " 0 g 60 400 m 535 400 l S").encode()
    objs = [b"<< /Type /Catalog /Pages 2 0 R >>", b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>",
            b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream", b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    out, offs = b"%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offs.append(len(out)); out += b"%d 0 obj\n" % i + o + b"\nendobj\n"
    x = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objs) + 1) + b"".join(b"%010d 00000 n \n" % o for o in offs)
    return out + b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (len(objs) + 1, x)


def test_page(ctx, b):
    """Through the print-server queue when there is one, otherwise straight to the printer (if it takes PDF)."""
    if b.get("queue"):
        url, auth = _need_srv()
        name = _qname(b["queue"])
        ipp(url + f"/printers/{name}", "print", uri=f"ipp://localhost/printers/{name}", op_attrs=[(T_NAME, "job-name", "NEXUS-GRID test page"), (T_MIME, "document-format", "application/pdf")],
            data=_test_pdf(f"Queue {name}"), auth=auth, timeout=30)
        where = name
    else:
        ip = _ip(need(b, "ip")[0])
        live = _printer(ip)
        if "application/pdf" not in live.get("formats", []):
            raise ConsoleError("This printer doesn't take PDF directly — add it to the print server first, then print the test page from its queue.")
        ipp(f"{live.get('scheme') or 'http'}://{ip}:631/{live.get('path') or 'ipp/print'}", "print", op_attrs=[(T_NAME, "job-name", "NEXUS-GRID test page"), (T_MIME, "document-format", "application/pdf")],
            data=_test_pdf(f"Printer {ip}"), timeout=30)
        where = ip
    ctx.audit("print.testpage", where)
    return {"ok": True, "message": f"Test page sent to {where}."}


def label(ctx, b):
    """Name a printer (or add one by IP so the console keeps an eye on it)."""
    ip = _ip(need(b, "ip")[0])
    d = _labels()
    nm = str(b.get("label") or "").strip()[:80]
    if nm:
        d[ip] = nm
    else:
        d.pop(ip, None)
    _save_labels(d)
    ctx.audit("print.label", ip, label=nm)
    cache.clear()
    return {"ok": True}


PS_ADD = r'''$ErrorActionPreference = "Stop"
$url = "__URL__"; $name = "__NAME__"
if (Get-Printer -Name $name -ErrorAction SilentlyContinue) { "Already installed: $name"; exit 0 }
try { Add-Printer -Name $name -IppURL $url; "Installed $name ($url) with the Microsoft IPP Class Driver" }
catch { "IPP install failed ($_) - trying the shared printer \\__SRV__\__QUEUE__"; Add-Printer -ConnectionName "\\__SRV__\__QUEUE__"; "Installed \\__SRV__\__QUEUE__" }
if ("__DEFAULT__" -eq "1") { (Get-CimInstance Win32_Printer -Filter "Name='$name'") | Invoke-CimMethod -MethodName SetDefaultPrinter | Out-Null; "Set as default (for the signed-in user only when run per user)" }
'''


def deploy(ctx, b):
    """Install a print-server queue on Windows PCs through Fleet (names comma separated, or 'all')."""
    _need_srv()
    name = _qname(need(b, "queue")[0])
    import mdm_admin
    f = mdm_admin.Fleet()
    want = [x.strip().lower() for x in re.split(r"[,\s]+", str(b.get("pcs") or "")) if x.strip()]
    if not want:
        raise ConsoleError("Type one or more PC names (or all).")
    hosts = [h for h in f.api("GET", "/hosts?per_page=500").get("hosts", []) if h.get("platform") == "windows"]
    pick = hosts if want == ["all"] else [h for h in hosts if (h.get("hostname") or "").split(".")[0].lower() in want or (h.get("computer_name") or "").lower() in want]
    if not pick:
        raise ConsoleError("None of those names is a Windows PC in Fleet.")
    script = (PS_ADD.replace("__URL__", f"http://{PRINT_SERVER_HOST}:631/printers/{name}").replace("__NAME__", name).replace("__SRV__", PRINT_SERVER_HOST.split(".")[0])
              .replace("__QUEUE__", name).replace("__DEFAULT__", "1" if b.get("default") else "0"))
    ok, bad = [], []
    for h in pick[:200]:
        try:
            f.api("POST", "/scripts/run", {"host_id": h["id"], "script_contents": script}); ok.append(h.get("hostname"))
        except Exception as e:
            bad.append(f"{h.get('hostname')}: {str(e)[:80]}")
    ctx.audit("print.deploy", name, pcs=len(ok), failed=len(bad))
    return {"ok": True, "message": f"Installing {name} on {len(ok)} PC(s)" + (f"; {len(bad)} failed: " + "; ".join(bad[:5]) if bad else "") + ". Results show in Windows MDM → script runs."}


POST_ROUTES = {"add_queue": add_queue, "edit_queue": edit_queue, "delete_queue": delete_queue, "queue_state": queue_state, "cancel_job": cancel_job,
               "test_page": test_page, "label": label, "deploy": deploy, "refresh": lambda ctx, b: (cache.clear(), {"ok": True})[1]}


def _keep_warm():
    """The printers are asked over SNMP (a few seconds). Keep the answer fresh in the background so the console opens instantly instead of showing empty cards."""
    import time
    def run():
        time.sleep(20)
        while True:
            try:
                overview({})
            except Exception:
                pass
            time.sleep(40)
    threading.Thread(target=run, daemon=True, name="print-warm").start()


_keep_warm()

"""IT toolbox — small read-only network checks for IT staff: ping, TCP port test and DNS lookup against addresses on the company LAN.
Targets are limited to private (RFC1918) addresses and never the dashboard host itself, so it cannot be used to probe the internet or loopback services."""
import ipaddress, socket, subprocess, time

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import authz
from .auth import current

router = APIRouter(prefix="/api/tools")
_last = {}


def _guard(p):
    if not (p.superadmin or authz.can(p, "feature:estate")):
        raise HTTPException(403, "You don't have access to this.")
    t = time.time()
    if t - _last.get(p.username, 0) < 0.8:
        raise HTTPException(429, "Slow down a little.")
    _last[p.username] = t


def _own_ips():
    """This server's own addresses: never a target (it would let a check reach services that only listen locally)."""
    import subprocess
    try:
        return set(subprocess.run(["hostname", "-I"], capture_output=True, text=True, timeout=3).stdout.split())
    except Exception:
        return set()


def _resolve(host):
    host = host.strip()[:253]
    try:
        infos = socket.getaddrinfo(host, None, socket.AF_INET)
    except Exception:
        raise HTTPException(400, "That name or address does not resolve.")
    ip = ipaddress.ip_address(infos[0][4][0])
    if not ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_multicast or ip.is_unspecified or ip.is_reserved or str(ip) in _own_ips():
        raise HTTPException(400, "Only other addresses on the company network can be checked (private ranges, not this server).")
    return str(ip)


class In(BaseModel):
    host: str = Field(min_length=1, max_length=253)
    port: int | None = Field(default=None, ge=1, le=65535)


@router.post("/ping")
def ping(b: In, p=Depends(current)):
    _guard(p)
    ip = _resolve(b.host)
    r = subprocess.run(["ping", "-c", "3", "-W", "1", ip], capture_output=True, text=True, timeout=10)
    return {"ip": ip, "ok": r.returncode == 0, "out": r.stdout[-600:]}


@router.post("/port")
def port(b: In, p=Depends(current)):
    _guard(p)
    if not b.port:
        raise HTTPException(400, "Give a port number.")
    ip = _resolve(b.host)
    t0 = time.time()
    try:
        with socket.create_connection((ip, b.port), timeout=2.5):
            ok, why = True, "open"
    except Exception as ex:
        ok, why = False, type(ex).__name__.replace("Error", "").lower() or "closed"
    return {"ip": ip, "port": b.port, "ok": ok, "why": why, "ms": round((time.time() - t0) * 1000)}


@router.post("/dns")
def dns(b: In, p=Depends(current)):
    _guard(p)
    try:
        infos = socket.getaddrinfo(b.host.strip()[:253], None)
    except Exception:
        return {"ok": False, "addrs": []}
    addrs = sorted({i[4][0] for i in infos})
    try:
        rev = socket.gethostbyaddr(addrs[0])[0] if addrs else ""
    except Exception:
        rev = ""
    return {"ok": True, "addrs": addrs, "reverse": rev}

"""Between a person's browser and the phone system: passes the signalling on and refuses what that person may not do.

nginx has already asked the dashboard (backend/app/phone.py, gate): the headers X-Phone-Line and X-Phone-May are set by nginx, never by the
browser. The rules are applied to everything the browser sends:
  * it signs in and calls only as its own line;
  * a new call, or a transfer, goes only to a number in X-Phone-May (own division and common staff) or to one of the few service codes below.
    Listening in on others (*54, *55, *56), picking up others' calls (**, *8) and paging are therefore never possible;
  * messages the rules can't read for certain are refused, not guessed.
Listens on 127.0.0.1 only. Knows no passwords. Nothing about calls is written down here."""
import asyncio
import logging
import os
import re
import secrets
import ssl
from urllib.parse import unquote

from websockets.asyncio.client import connect
from websockets.asyncio.server import serve
from websockets.exceptions import ConnectionClosed

PBX = os.environ.get("PBX_WS", "wss://pbx.example.com:8089/ws")          # credentials/phones.env
SERVICE = {"*97", "*77", "*78"}                       # own voicemail, do not disturb on and off
METHODS = {"REGISTER", "INVITE", "ACK", "BYE", "CANCEL", "REFER", "INFO", "UPDATE", "PRACK", "OPTIONS", "NOTIFY"}
SHORT = {"f": "from", "t": "to", "i": "call-id", "m": "contact", "r": "refer-to", "v": "via", "b": "referred-by"}
START = re.compile(r"^([A-Z]+) (sips?:[^\s]+) SIP/2\.0$")
REPLY = re.compile(r"^SIP/2\.0 \d{3} ")
URI = re.compile(r"^sips?:([^@;?:\s<>]+)@([^;?\s<>]+)", re.I)
TAG = re.compile(r";\s*tag\s*=", re.I)


def head(msg: str):
    """(start line, {header: [values]}) or None when it can't be read for certain."""
    top = msg.split("\r\n\r\n", 1)[0]
    if len(msg) > 65000 or "\0" in msg or re.search(r"(?<!\r)\n|\r(?!\n)", top):
        return None
    lines = top.split("\r\n")
    out: dict[str, list[str]] = {}
    for ln in lines[1:]:
        if ln[:1] in (" ", "\t") or ":" not in ln:              # folded lines are how one hides a second meaning
            return None
        k, v = ln.split(":", 1)
        k = k.strip().lower()
        out.setdefault(SHORT.get(k, k), []).append(v.strip())
    return lines[0], out


def user_of(value: str) -> str | None:
    """The number in a header like  "Name" <sip:101@pbx.example.com>;tag=x"""
    v = re.sub(r'"(?:[^"\\]|\\.)*"', "", value).strip()
    if "<" in v:
        if v.count("<") != 1 or v.count(">") != 1 or v.index(">") < v.index("<"):
            return None
        v = v[v.index("<") + 1:v.index(">")]
    m = URI.match(v)
    return unquote(m.group(1)) if m else None


def allowed(msg: str, line: str, may: set[str]) -> str:
    """'' = pass it on, otherwise why not."""
    h = head(msg)
    if h is None:
        return "unreadable"
    first, hd = h
    if REPLY.match(first):
        return ""
    m = START.match(first)
    if not m or m.group(1) not in METHODS:
        return "not possible here"
    if any(len(hd.get(k, [])) != 1 for k in ("from", "to", "call-id", "cseq")):
        return "unreadable"
    method, target = m.groups()
    if hd["cseq"][0].split()[-1:] != [method]:
        return "unreadable"
    if method == "REGISTER":
        return "" if user_of(hd["from"][0]) == line and user_of(hd["to"][0]) == line else "not your line"
    ok = may | SERVICE
    if "replaces" in hd or "join" in hd:
        return "not possible here"
    if method == "REFER":
        to = hd.get("refer-to", [])
        if len(to) != 1 or "?" in to[0] or user_of(to[0]) not in ok:
            return "this number is not available to you"
    if not TAG.search(hd["to"][0]) and method not in ("ACK", "CANCEL"):          # outside a call that already exists (the PBX refuses made-up ones)
        if user_of(hd["from"][0]) != line:
            return "not your line"
        if method not in ("INVITE", "OPTIONS"):
            return "not possible here"
        u = URI.match(target)
        if not u or unquote(u.group(1)) not in ok or user_of(hd["to"][0]) not in ok:
            return "this number is not available to you"
    return ""


def refusal(msg: str, why: str) -> str | None:
    h = head(msg)
    if h is None or REPLY.match(h[0]) or h[0].startswith("ACK "):
        return None
    hd = h[1]
    if any(k not in hd for k in ("via", "from", "to", "call-id", "cseq")):
        return None
    to = hd["to"][0] if TAG.search(hd["to"][0]) else hd["to"][0] + ";tag=" + secrets.token_hex(5)
    return "\r\n".join([f"SIP/2.0 403 {why[:60].capitalize()}", *(f"Via: {v}" for v in hd["via"]), f"From: {hd['from'][0]}", f"To: {to}", f"Call-ID: {hd['call-id'][0]}",
                        f"CSeq: {hd['cseq'][0]}", "Content-Length: 0", "", ""])


async def handle(ws):
    line = ws.request.headers.get("X-Phone-Line", "")
    may = {x for x in ws.request.headers.get("X-Phone-May", "").split(",") if re.fullmatch(r"\d{2,6}", x)}
    if not re.fullmatch(r"\d{2,6}", line):
        await ws.close(1008, "no line")
        return
    tls = ssl.create_default_context()
    tls.check_hostname = False
    tls.verify_mode = ssl.CERT_NONE                    # the phone system's own certificate, office network only
    try:
        async with connect(PBX, ssl=tls, subprotocols=["sip"], max_size=70000, open_timeout=8, ping_interval=None, compression=None, proxy=None) as pbx:
            async def up():
                async for m in ws:
                    t = m if isinstance(m, str) else m.decode("utf-8", "replace")
                    if not t.strip():                  # keep-alive
                        await pbx.send(t)
                        continue
                    why = allowed(t, line, may)
                    if not why:
                        await pbx.send(t)
                    elif (r := refusal(t, why)):
                        await ws.send(r)

            async def down():
                async for m in pbx:
                    await ws.send(m if isinstance(m, str) else m.decode("utf-8", "replace"))
            jobs = [asyncio.create_task(up()), asyncio.create_task(down())]
            _, rest = await asyncio.wait(jobs, return_when=asyncio.FIRST_COMPLETED)
            for j in rest:
                j.cancel()
            await asyncio.gather(*jobs, return_exceptions=True)
    except (OSError, TimeoutError, ConnectionClosed):
        await ws.close(1013, "phone system away")


async def main():
    async with serve(handle, "127.0.0.1", 8210, subprotocols=["sip"], max_size=70000, ping_interval=25, ping_timeout=25, compression=None, server_header=None):
        await asyncio.get_running_loop().create_future()


if __name__ == "__main__":
    logging.basicConfig(level=logging.WARNING)
    asyncio.run(main())

"""Internal service addresses → the addresses people use (published names), so every link the workspace shows works
from anywhere. Built from each module's settings (an internal *_URL next to its PUBLIC_URL) plus settings.json
"public_urls" ([[internal origin, published origin], …]).

Property of NEXUS-GRIDS · Author: Ritesh Vyas"""
import os
import re
import sys

sys.path.insert(0, os.environ.get("NEXUS_COMMON", "/opt/nexus-grid/common"))
from nexus_settings import S  # noqa: E402


def _origin(u):
    m = re.match(r"^(https?://[^/?#]+)", (u or "").strip())
    return m.group(1) if m else ""


def _pairs():
    out = []
    for mid in S.catalog:
        vals = S.mod(mid) if S.enabled(mid) else {}
        pub = _origin(vals.get("PUBLIC_URL", ""))
        if not pub:
            continue
        for k, v in vals.items():
            o = _origin(v) if k.endswith("_URL") and k != "PUBLIC_URL" else ""
            if o and o != pub:
                out.append((o, pub))
    out += [(a, b) for a, b in (S.data.get("public_urls") or []) if a and b]
    return sorted(set(out), key=lambda x: -len(x[0]))         # longest first


PUBLIC = _pairs()
_MAP = dict(PUBLIC)
_RX = re.compile("|".join(re.escape(a) for a, _ in PUBLIC) + r"(?=[/?#\"'\s]|$)") if PUBLIC else None


def pub(text):
    """Rewrite every internal origin in a URL or a block of text/JSON to its published name."""
    if not text or "://" not in text or _RX is None:
        return text
    return _RX.sub(lambda m: _MAP[m.group(0)], text)

"""Encryption at rest for personal data (20 Dec 2026).

One 32-byte master key (/etc/nexus-grid/credentials/nexus-data.key, loaded by systemd as a credential; the owner keeps an offline copy).
Fields: AES-256-GCM with a key derived for this purpose. Stored text looks like 'enc1:<base64>' and files start with b'GENC1';
values written before encryption was switched on are read as they are, so old and new rows can live side by side.
Backups use the same master key through /usr/local/sbin/nexus-crypt (a different derived key)."""
import base64, json, os

from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.hkdf import HKDF
from sqlalchemy import LargeBinary, Text
from sqlalchemy.types import TypeDecorator

_DIR = os.environ.get("CREDENTIALS_DIRECTORY", "/etc/nexus-grid/credentials")
_PFX, _BPFX = "enc1:", b"GENC1"
_aes = None


def master_key() -> bytes:
    for p in (os.path.join(_DIR, "nexus-data.key"), "/etc/nexus-grid/credentials/nexus-data.key"):
        try:
            k = base64.b64decode(open(p).read().strip())
            if len(k) == 32:
                return k
        except OSError:
            continue
    raise RuntimeError("The data encryption key is missing (nexus-data.key).")


def derive(info: bytes) -> bytes:
    return HKDF(algorithm=hashes.SHA256(), length=32, salt=None, info=info).derive(master_key())


def _a() -> AESGCM:
    global _aes
    if _aes is None:
        _aes = AESGCM(derive(b"nexus-fields-v1"))
    return _aes


def enc_bytes(b: bytes) -> bytes:
    n = os.urandom(12)
    return _BPFX + n + _a().encrypt(n, b, _BPFX)


def dec_bytes(b: bytes) -> bytes:
    if not b or not b.startswith(_BPFX):
        return b                                     # written before encryption was switched on
    b = b[len(_BPFX):]
    return _a().decrypt(b[:12], b[12:], _BPFX)


def enc_text(s: str) -> str:
    return _PFX + base64.b64encode(enc_bytes(s.encode())).decode()


def dec_text(s: str) -> str:
    if not s or not s.startswith(_PFX):
        return s
    return dec_bytes(base64.b64decode(s[len(_PFX):])).decode()


class EncText(TypeDecorator):
    """Text that is stored encrypted. Empty stays empty (nothing to hide, and 'is it filled in' checks keep working)."""
    impl = Text
    cache_ok = True

    def process_bind_param(self, v, dialect):
        return enc_text(v) if v else v

    def process_result_value(self, v, dialect):
        return dec_text(v) if v else v


class EncBytes(TypeDecorator):
    impl = LargeBinary
    cache_ok = True

    def process_bind_param(self, v, dialect):
        return enc_bytes(bytes(v)) if v else v

    def process_result_value(self, v, dialect):
        return dec_bytes(bytes(v)) if v else v


class EncJSON(TypeDecorator):
    """A JSON value stored as encrypted text."""
    impl = Text
    cache_ok = True

    def process_bind_param(self, v, dialect):
        return None if v is None else enc_text(json.dumps(v, separators=(",", ":")))

    def process_result_value(self, v, dialect):
        if v is None:
            return None
        if isinstance(v, (dict, list)):
            return v
        return json.loads(dec_text(v))

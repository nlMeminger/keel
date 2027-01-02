import base64
import hashlib

from cryptography.fernet import Fernet, MultiFernet

from app.config import settings


def _fernet_for(key: str) -> Fernet:
    """Derives a valid 32-byte Fernet key from a configured key — the config value itself
    just needs to be a long random secret, not literally Fernet-formatted already."""
    digest = hashlib.sha256(key.encode()).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def _fernet() -> MultiFernet:
    """Encrypts with encryption_key, and decrypts with it or, during a key switch, with
    encryption_key_previous."""
    keys = [settings.encryption_key]
    if settings.encryption_key_previous:
        keys.append(settings.encryption_key_previous)
    return MultiFernet([_fernet_for(key) for key in keys])


def encrypt(value: str) -> str:
    """Reversible encryption for secrets the app must decrypt and reuse (e.g. Plaid's
    access_token) — never for secrets that only ever need verification, see hash_token."""
    return _fernet().encrypt(value.encode()).decode()


def decrypt(value: str) -> str:
    return _fernet().decrypt(value.encode()).decode()


def reencrypt(value: str) -> str:
    """Returns an encrypted value encrypted again with the current encryption_key, whichever
    of the two keys it was encrypted with before."""
    return _fernet().rotate(value.encode()).decode()

"""
Passphrase-based encryption for backup files
============================================

Backups of ``notes.db`` hold every note, including sensitive ones, and often end up in cloud
storage. This module encrypts a backup file with a passphrase so that only someone who knows
the passphrase can read it. It protects the *backup files*; the live ``notes.db`` itself stays
unencrypted (encrypting the live database would need SQLCipher and is out of scope).

Format of an encrypted file (``*.db.enc``), all integers big endian::

    magic       8 bytes   b"SYNBKENC"
    version     1 byte    1
    kdf         1 byte    1 = scrypt
    n_log2      1 byte    scrypt cost, N = 2**n_log2 (default 15)
    r           1 byte    scrypt block size (default 8)
    p           1 byte    scrypt parallelism (default 1)
    salt        16 bytes  random per file
    nonce_pre   4 bytes   random per file
    chunk_size  4 bytes   plaintext bytes per chunk (default 1 MiB)
    chunks...             each ``AES-256-GCM(plaintext chunk)`` = ciphertext + 16 byte tag

* Key: ``scrypt(NFKC(passphrase), salt)`` -> 32 bytes, derived again for every file.
* Nonce of chunk ``i``: ``nonce_pre || i`` (8 byte counter), unique per chunk and per file.
* Associated data of chunk ``i``: the whole header, the counter and a flag that is 1 only for
  the last chunk. A wrong passphrase, a flipped bit, a reordered or removed chunk and a
  truncated file therefore all fail authentication instead of producing garbage.
* Streaming: memory use is one chunk, not the whole backup.

The passphrase is never logged, never put into an exception message and never returned by an
API. Key handling (where the passphrase lives for scheduled backups) is in
``app/services/backup_service.py``.
"""
import hashlib
import os
import struct
import unicodedata
from typing import BinaryIO, Optional, Tuple

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.scrypt import Scrypt

from app.db_backup import BackupError

MAGIC = b"SYNBKENC"
VERSION = 1
KDF_SCRYPT = 1
DEFAULT_N_LOG2 = 15  # 32 MiB, well under a second
DEFAULT_R = 8
DEFAULT_P = 1
DEFAULT_CHUNK_SIZE = 1024 * 1024
TAG_SIZE = 16
SALT_SIZE = 16
NONCE_PREFIX_SIZE = 4
_HEADER = struct.Struct(">8sBBBBB16s4sI")
HEADER_SIZE = _HEADER.size

# Limits applied to untrusted headers so a crafted file cannot demand absurd memory or time.
_MAX_N_LOG2 = 20
_MAX_R = 16
_MAX_P = 4
_MAX_CHUNK_SIZE = 16 * 1024 * 1024
_MIN_CHUNK_SIZE = 16

MIN_PASSPHRASE_LENGTH = 10


class WrongPassphraseOrDamaged(BackupError):
    """Authentication failed: wrong passphrase, or the file is damaged or was modified."""


def normalise_passphrase(passphrase: str) -> bytes:
    if not isinstance(passphrase, str) or not passphrase:
        raise BackupError("a passphrase is required")
    return unicodedata.normalize("NFKC", passphrase).encode("utf-8")


def _derive_key(passphrase: bytes, salt: bytes, n_log2: int, r: int, p: int) -> bytes:
    return Scrypt(salt=salt, length=32, n=2 ** n_log2, r=r, p=p).derive(passphrase)


def _aad(header: bytes, counter: int, final: bool) -> bytes:
    return header + struct.pack(">QB", counter, 1 if final else 0)


def _nonce(prefix: bytes, counter: int) -> bytes:
    return prefix + struct.pack(">Q", counter)


def is_encrypted_file(path: str) -> bool:
    """True when the file starts with the encrypted-backup magic bytes."""
    try:
        with open(path, "rb") as handle:
            return handle.read(len(MAGIC)) == MAGIC
    except OSError:
        return False


def _read_full(handle: BinaryIO, size: int) -> bytes:
    """Read exactly ``size`` bytes unless the file ends first."""
    parts = []
    remaining = size
    while remaining > 0:
        block = handle.read(remaining)
        if not block:
            break
        parts.append(block)
        remaining -= len(block)
    return b"".join(parts)


def encrypt_file(
    source: str,
    dest: str,
    passphrase: str,
    chunk_size: int = DEFAULT_CHUNK_SIZE,
    n_log2: int = DEFAULT_N_LOG2,
) -> str:
    """
    Encrypt ``source`` into ``dest`` (written in place, so callers use a temp name and rename).

    Returns the SHA-256 hex digest of the plaintext so the caller can compare it with what
    ``decrypt_file`` / ``verify_encrypted`` produce.
    """
    if not (_MIN_CHUNK_SIZE <= chunk_size <= _MAX_CHUNK_SIZE):
        raise BackupError("invalid chunk size")
    secret = normalise_passphrase(passphrase)
    salt = os.urandom(SALT_SIZE)
    prefix = os.urandom(NONCE_PREFIX_SIZE)
    header = _HEADER.pack(MAGIC, VERSION, KDF_SCRYPT, n_log2, DEFAULT_R, DEFAULT_P, salt, prefix, chunk_size)
    aead = AESGCM(_derive_key(secret, salt, n_log2, DEFAULT_R, DEFAULT_P))
    digest = hashlib.sha256()
    try:
        with open(source, "rb") as src, open(dest, "wb") as out:
            out.write(header)
            counter = 0
            current = _read_full(src, chunk_size)
            while True:
                upcoming = _read_full(src, chunk_size) if len(current) == chunk_size else b""
                final = not upcoming
                digest.update(current)
                out.write(aead.encrypt(_nonce(prefix, counter), current, _aad(header, counter, final)))
                if final:
                    break
                current = upcoming
                counter += 1
            out.flush()
            os.fsync(out.fileno())
    except OSError as exc:
        raise BackupError(f"could not encrypt {os.path.basename(source)}: {exc}") from exc
    return digest.hexdigest()


def _read_header(handle: BinaryIO) -> Tuple[bytes, int, int, int, bytes, bytes, int]:
    header = _read_full(handle, HEADER_SIZE)
    if len(header) < HEADER_SIZE:
        raise BackupError("not an encrypted Bublex backup (file too short)")
    magic, version, kdf, n_log2, r, p, salt, prefix, chunk_size = _HEADER.unpack(header)
    if magic != MAGIC:
        raise BackupError("not an encrypted Bublex backup")
    if version != VERSION or kdf != KDF_SCRYPT:
        raise BackupError(f"unsupported encrypted backup format (version {version}, kdf {kdf})")
    if not (1 <= n_log2 <= _MAX_N_LOG2 and 1 <= r <= _MAX_R and 1 <= p <= _MAX_P):
        raise BackupError("encrypted backup header has unreasonable key derivation settings")
    if not (_MIN_CHUNK_SIZE <= chunk_size <= _MAX_CHUNK_SIZE):
        raise BackupError("encrypted backup header has an unreasonable chunk size")
    return header, n_log2, r, p, salt, prefix, chunk_size


def decrypt_file(source: str, dest: Optional[str], passphrase: str) -> str:
    """
    Authenticate and decrypt ``source`` into ``dest`` (``None`` = authenticate only, write nothing).

    Returns the SHA-256 hex digest of the plaintext. Raises ``WrongPassphraseOrDamaged`` when
    any chunk fails authentication (wrong passphrase, damaged, modified or truncated file)
    and ``BackupError`` for other problems. On failure a partly written ``dest`` is removed.
    """
    secret = normalise_passphrase(passphrase)
    digest = hashlib.sha256()
    out = None
    try:
        with open(source, "rb") as src:
            header, n_log2, r, p, salt, prefix, chunk_size = _read_header(src)
            aead = AESGCM(_derive_key(secret, salt, n_log2, r, p))
            if dest is not None:
                out = open(dest, "wb")
            counter = 0
            current = _read_full(src, chunk_size + TAG_SIZE)
            if not current:
                raise WrongPassphraseOrDamaged("encrypted backup has no data (truncated file)")
            while True:
                upcoming = _read_full(src, chunk_size + TAG_SIZE) if len(current) == chunk_size + TAG_SIZE else b""
                final = not upcoming
                try:
                    plain = aead.decrypt(_nonce(prefix, counter), current, _aad(header, counter, final))
                except InvalidTag:
                    raise WrongPassphraseOrDamaged(
                        "wrong passphrase, or the backup file is damaged or was modified"
                    ) from None
                digest.update(plain)
                if out is not None:
                    out.write(plain)
                if final:
                    break
                current = upcoming
                counter += 1
            if out is not None:
                out.flush()
                os.fsync(out.fileno())
    except BackupError:
        _discard(out, dest)
        raise
    except OSError as exc:
        _discard(out, dest)
        raise BackupError(f"could not read encrypted backup {os.path.basename(source)}: {exc}") from exc
    if out is not None:
        out.close()
    return digest.hexdigest()


def _discard(handle: Optional[BinaryIO], path: Optional[str]) -> None:
    if handle is not None:
        try:
            handle.close()
        except OSError:
            pass
    if path:
        try:
            os.remove(path)
        except OSError:
            pass


def verify_encrypted(path: str, passphrase: str, expected_sha256: Optional[str] = None) -> str:
    """Authenticate every chunk of an encrypted backup; optionally compare the plaintext digest."""
    digest = decrypt_file(path, None, passphrase)
    if expected_sha256 is not None and digest != expected_sha256:
        raise BackupError("encrypted backup does not match the data it was made from")
    return digest


# --------------------------------------------------------------------------------------------
# Account bundles (#113): ``*.bublex-account.enc``
# --------------------------------------------------------------------------------------------
# An exported account is a JSON document that is built in memory (it is not a huge database
# file), so these functions encrypt and decrypt ``bytes``. The container is the same as for
# backups (AES-256-GCM in chunks, scrypt key, the whole header as associated data) with a
# different magic, so the two kinds of file can never be mixed up: a database backup is
# refused as a bundle and a bundle is refused as a backup, before any key derivation.
#
#     magic       8 bytes   b"SYNACENC"
#     (the remaining header fields are exactly those of the backup format above)

BUNDLE_MAGIC = b"SYNACENC"
BUNDLE_VERSION = 1
MIN_BUNDLE_PASSPHRASE_LENGTH = 8


class BundleError(BackupError):
    """The data is not a usable encrypted account bundle (wrong kind of file, damaged header)."""


class WrongBundlePassphrase(BundleError):
    """Authentication failed: wrong passphrase, or the bundle is damaged or was modified."""


def has_bundle_magic(data: bytes) -> bool:
    """True when ``data`` starts with the encrypted-account-bundle magic bytes."""
    return bytes(data[: len(BUNDLE_MAGIC)]) == BUNDLE_MAGIC


def has_backup_magic(data: bytes) -> bool:
    """True when ``data`` starts with the encrypted-DB-backup magic bytes (not a bundle)."""
    return bytes(data[: len(MAGIC)]) == MAGIC


def validate_bundle_passphrase(passphrase: object) -> str:
    """The passphrase as str when it is long enough, else ``BundleError`` (the value is never quoted)."""
    if not isinstance(passphrase, str) or len(passphrase) < MIN_BUNDLE_PASSPHRASE_LENGTH:
        raise BundleError(f"the passphrase must have at least {MIN_BUNDLE_PASSPHRASE_LENGTH} characters")
    return passphrase


def encrypt_bytes(
    data: bytes,
    passphrase: str,
    chunk_size: int = DEFAULT_CHUNK_SIZE,
    n_log2: int = DEFAULT_N_LOG2,
) -> bytes:
    """Encrypt an account bundle in memory into the ``SYNACENC`` container."""
    if not (_MIN_CHUNK_SIZE <= chunk_size <= _MAX_CHUNK_SIZE):
        raise BundleError("invalid chunk size")
    secret = normalise_passphrase(validate_bundle_passphrase(passphrase))
    salt = os.urandom(SALT_SIZE)
    prefix = os.urandom(NONCE_PREFIX_SIZE)
    header = _HEADER.pack(BUNDLE_MAGIC, BUNDLE_VERSION, KDF_SCRYPT, n_log2, DEFAULT_R, DEFAULT_P, salt, prefix, chunk_size)
    aead = AESGCM(_derive_key(secret, salt, n_log2, DEFAULT_R, DEFAULT_P))
    pieces = [header]
    total = len(data)
    count = max(1, -(-total // chunk_size))
    for counter in range(count):
        chunk = data[counter * chunk_size:(counter + 1) * chunk_size]
        pieces.append(aead.encrypt(_nonce(prefix, counter), chunk, _aad(header, counter, counter == count - 1)))
    return b"".join(pieces)


def decrypt_bytes(blob: bytes, passphrase: str) -> bytes:
    """
    Authenticate and decrypt a ``SYNACENC`` container.

    Raises ``WrongBundlePassphrase`` when authentication fails (wrong passphrase, damaged,
    modified or truncated data) and ``BundleError`` when it is not an account bundle at all
    (including an encrypted database backup). Messages never contain the passphrase.
    """
    if has_backup_magic(blob):
        raise BundleError("this is an encrypted database backup, not an account export")
    if len(blob) < HEADER_SIZE or not has_bundle_magic(blob):
        raise BundleError("not an encrypted Bublex account export")
    header = bytes(blob[:HEADER_SIZE])
    _, version, kdf, n_log2, r, p, salt, prefix, chunk_size = _HEADER.unpack(header)
    if version != BUNDLE_VERSION or kdf != KDF_SCRYPT:
        raise BundleError(f"unsupported encrypted account export format (version {version}, kdf {kdf})")
    if not (1 <= n_log2 <= _MAX_N_LOG2 and 1 <= r <= _MAX_R and 1 <= p <= _MAX_P):
        raise BundleError("encrypted account export has unreasonable key derivation settings")
    if not (_MIN_CHUNK_SIZE <= chunk_size <= _MAX_CHUNK_SIZE):
        raise BundleError("encrypted account export has an unreasonable chunk size")
    body = memoryview(blob)[HEADER_SIZE:]
    if len(body) < TAG_SIZE:
        raise WrongBundlePassphrase("encrypted account export has no data (truncated file)")
    secret = normalise_passphrase(passphrase)
    aead = AESGCM(_derive_key(secret, salt, n_log2, r, p))
    step = chunk_size + TAG_SIZE
    out = []
    counter = 0
    offset = 0
    while True:
        piece = bytes(body[offset:offset + step])
        final = offset + step >= len(body)
        try:
            out.append(aead.decrypt(_nonce(prefix, counter), piece, _aad(header, counter, final)))
        except InvalidTag:
            raise WrongBundlePassphrase(
                "wrong passphrase, or the account export is damaged or was modified"
            ) from None
        if final:
            break
        offset += step
        counter += 1
    return b"".join(out)

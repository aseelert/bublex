"""SYNACENC: in-memory encryption of account bundles (#113). Same container as the DB backups, other magic."""
import os
import struct

import pytest

from app import backup_crypto as bc
from app.db_backup import BackupError

PASS = "correct horse battery"


def _enc(data, chunk_size=16, passphrase=PASS):
    return bc.encrypt_bytes(data, passphrase, chunk_size=chunk_size, n_log2=10)


@pytest.mark.parametrize("size", [0, 1, 15, 16, 17, 32, 33, 100])
def test_round_trip_around_chunk_boundaries(size):
    data = os.urandom(size)
    blob = _enc(data)
    assert blob.startswith(b"SYNACENC") and bc.has_bundle_magic(blob) and not bc.has_backup_magic(blob)
    assert len(blob) == bc.HEADER_SIZE + size + bc.TAG_SIZE * max(1, -(-size // 16))
    assert bc.decrypt_bytes(blob, PASS) == data


def test_default_parameters_round_trip():
    data = b"x" * 3000
    assert bc.decrypt_bytes(bc.encrypt_bytes(data, PASS, n_log2=10), PASS) == data


def test_the_backup_magic_is_unchanged():
    assert bc.MAGIC == b"SYNBKENC" and bc.BUNDLE_MAGIC == b"SYNACENC"


def test_ciphertext_hides_plaintext_and_passphrase_and_differs_per_run():
    data = b"SENSITIVE-NOTE-CONTENT " * 50
    a, b = _enc(data, 1024), _enc(data, 1024)
    assert b"SENSITIVE" not in a and PASS.encode() not in a
    assert a != b


def test_wrong_passphrase_is_a_clear_error_that_does_not_echo_it():
    blob = _enc(b"hello" * 20)
    with pytest.raises(bc.WrongBundlePassphrase) as exc:
        bc.decrypt_bytes(blob, "another passphrase")
    assert "wrong passphrase" in str(exc.value) and "another passphrase" not in str(exc.value) and PASS not in str(exc.value)
    assert isinstance(exc.value, BackupError)


def test_passphrase_rules():
    with pytest.raises(bc.BundleError):
        bc.encrypt_bytes(b"x", "short", n_log2=10)
    with pytest.raises(bc.BundleError) as exc:
        bc.encrypt_bytes(b"x", "1234567", n_log2=10)
    assert "1234567" not in str(exc.value)
    bc.encrypt_bytes(b"x", "12345678", n_log2=10)
    with pytest.raises(BackupError):
        bc.decrypt_bytes(_enc(b"x"), "")


def test_unicode_passphrase_is_normalised():
    blob = bc.encrypt_bytes(b"data", "pässwörd-é", n_log2=10)
    assert bc.decrypt_bytes(blob, "pässwörd-é") == b"data"  # NFC and NFD forms


@pytest.mark.parametrize("position", ["header", "body", "last"])
def test_tampering_is_detected(position):
    blob = bytearray(_enc(b"y" * 80))
    index = {"header": 20, "body": bc.HEADER_SIZE + 3, "last": len(blob) - 1}[position]
    blob[index] ^= 0x01
    with pytest.raises(BackupError):
        bc.decrypt_bytes(bytes(blob), PASS)


def test_truncation_and_chunk_reordering_are_detected():
    blob = _enc(b"z" * 80)  # 5 chunks of 16
    step = 16 + bc.TAG_SIZE
    with pytest.raises(bc.WrongBundlePassphrase):
        bc.decrypt_bytes(blob[:-step], PASS)  # last chunk removed
    with pytest.raises(bc.WrongBundlePassphrase):
        bc.decrypt_bytes(blob[:bc.HEADER_SIZE], PASS)  # header only
    body = [blob[bc.HEADER_SIZE + i * step: bc.HEADER_SIZE + (i + 1) * step] for i in range(5)]
    swapped = blob[:bc.HEADER_SIZE] + body[1] + body[0] + b"".join(body[2:])
    with pytest.raises(bc.WrongBundlePassphrase):
        bc.decrypt_bytes(swapped, PASS)


def test_a_database_backup_is_not_a_bundle_and_a_bundle_is_not_a_backup(tmp_path):
    plain = tmp_path / "notes.db"
    plain.write_bytes(b"SQLite format 3\x00" + b"\x00" * 64)
    enc = tmp_path / "notes.db.enc"
    bc.encrypt_file(str(plain), str(enc), "backup-passphrase", n_log2=10)
    with pytest.raises(bc.BundleError) as exc:
        bc.decrypt_bytes(enc.read_bytes(), "backup-passphrase")
    assert "database backup" in str(exc.value)
    bundle = tmp_path / "b.enc"
    bundle.write_bytes(_enc(b"{}"))
    assert not bc.is_encrypted_file(str(bundle))
    with pytest.raises(BackupError):
        bc.decrypt_file(str(bundle), None, PASS)


def test_garbage_and_hostile_headers_are_rejected_before_key_derivation():
    for data in (b"", b"SYNACENC", b"plain json {}", b"SYNACENC" + b"\x00" * 100):
        with pytest.raises(bc.BundleError):
            bc.decrypt_bytes(data, PASS)
    header = struct.pack(">8sBBBBB16s4sI", b"SYNACENC", 1, 1, 30, 8, 1, b"s" * 16, b"p" * 4, 1024)  # n_log2 30
    with pytest.raises(bc.BundleError) as exc:
        bc.decrypt_bytes(header + b"x" * 40, PASS)
    assert "unreasonable" in str(exc.value)
    bad_version = struct.pack(">8sBBBBB16s4sI", b"SYNACENC", 9, 1, 10, 8, 1, b"s" * 16, b"p" * 4, 1024)
    with pytest.raises(bc.BundleError):
        bc.decrypt_bytes(bad_version + b"x" * 40, PASS)

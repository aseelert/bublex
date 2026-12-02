"""Encrypted backup file format: round trips, tampering, wrong passphrase, hostile headers."""
import hashlib
import os
import struct

import pytest

from app import backup_crypto as bc
from app.db_backup import BackupError

PASS = "correct horse battery staple"


def _write(path, data):
    path.write_bytes(data)
    return str(path)


def _roundtrip(tmp_path, data, chunk_size):
    src = _write(tmp_path / "plain.bin", data)
    enc = str(tmp_path / "plain.bin.enc")
    out = str(tmp_path / "out.bin")
    digest = bc.encrypt_file(src, enc, PASS, chunk_size=chunk_size, n_log2=10)
    assert digest == hashlib.sha256(data).hexdigest()
    assert bc.decrypt_file(enc, out, PASS) == digest
    assert open(out, "rb").read() == data
    return enc


@pytest.mark.parametrize("size", [0, 1, 15, 16, 17, 31, 32, 33, 100])
def test_round_trip_around_chunk_boundaries(tmp_path, size):
    data = os.urandom(size)
    enc = _roundtrip(tmp_path, data, chunk_size=16)
    assert bc.is_encrypted_file(enc)
    assert os.path.getsize(enc) == bc.HEADER_SIZE + size + bc.TAG_SIZE * max(1, -(-size // 16))


def test_ciphertext_does_not_contain_the_plaintext_or_the_passphrase(tmp_path):
    data = b"SENSITIVE-NOTE-CONTENT " * 100
    enc = _roundtrip(tmp_path, data, chunk_size=1024)
    blob = open(enc, "rb").read()
    assert b"SENSITIVE" not in blob and PASS.encode() not in blob


def test_two_encryptions_of_the_same_file_differ(tmp_path):
    src = _write(tmp_path / "plain.bin", b"same data" * 10)
    a, b = str(tmp_path / "a.enc"), str(tmp_path / "b.enc")
    bc.encrypt_file(src, a, PASS, n_log2=10)
    bc.encrypt_file(src, b, PASS, n_log2=10)
    assert open(a, "rb").read() != open(b, "rb").read()  # fresh salt and nonce prefix per file


def test_wrong_passphrase_fails_without_leaving_output(tmp_path):
    enc = _roundtrip(tmp_path, b"x" * 50, chunk_size=16)
    out = str(tmp_path / "wrong.bin")
    with pytest.raises(bc.WrongPassphraseOrDamaged) as exc:
        bc.decrypt_file(enc, out, "another passphrase")
    assert not os.path.exists(out)
    assert "another passphrase" not in str(exc.value) and PASS not in str(exc.value)


def test_any_flipped_bit_is_detected(tmp_path):
    enc = _roundtrip(tmp_path, os.urandom(70), chunk_size=16)
    original = open(enc, "rb").read()
    for position in (bc.HEADER_SIZE + 3, len(original) - 1, len(original) // 2):
        damaged = bytearray(original)
        damaged[position] ^= 0x01
        path = _write(tmp_path / f"d{position}.enc", bytes(damaged))
        with pytest.raises(BackupError):
            bc.verify_encrypted(path, PASS)
    # header bits are authenticated too (they are part of every chunk's associated data)
    damaged = bytearray(original)
    damaged[bc.HEADER_SIZE - 1] ^= 0x01  # chunk size field
    with pytest.raises(BackupError):
        bc.verify_encrypted(_write(tmp_path / "hdr.enc", bytes(damaged)), PASS)


def test_truncation_and_removed_or_reordered_chunks_are_detected(tmp_path):
    enc = _roundtrip(tmp_path, os.urandom(64), chunk_size=16)  # 4 chunks
    blob = open(enc, "rb").read()
    step = 16 + bc.TAG_SIZE
    chunks = [blob[bc.HEADER_SIZE + i * step: bc.HEADER_SIZE + (i + 1) * step] for i in range(4)]
    header = blob[: bc.HEADER_SIZE]
    cases = {
        "truncated_last": header + b"".join(chunks[:3]),  # final chunk dropped
        "cut_in_the_middle": blob[: len(blob) - 7],
        "header_only": header,
        "swapped": header + chunks[1] + chunks[0] + b"".join(chunks[2:]),
        "duplicated": header + chunks[0] + chunks[0] + b"".join(chunks[2:]),
        "dropped_middle": header + chunks[0] + b"".join(chunks[2:]),
    }
    for name, content in cases.items():
        with pytest.raises(BackupError):
            bc.verify_encrypted(_write(tmp_path / f"{name}.enc", content), PASS)


def test_not_an_encrypted_backup_and_hostile_headers(tmp_path):
    plain = _write(tmp_path / "plain.db", b"SQLite format 3\x00" + b"\x00" * 100)
    assert not bc.is_encrypted_file(plain)
    with pytest.raises(BackupError):
        bc.verify_encrypted(plain, PASS)
    short = _write(tmp_path / "short.enc", bc.MAGIC)
    with pytest.raises(BackupError):
        bc.verify_encrypted(short, PASS)

    def header(n_log2=10, r=8, p=1, chunk=1024, version=1):
        return struct.pack(">8sBBBBB16s4sI", bc.MAGIC, version, 1, n_log2, r, p, b"s" * 16, b"n" * 4, chunk)

    for hostile in (header(n_log2=30), header(r=200), header(p=100), header(chunk=1 << 30), header(chunk=1), header(version=9)):
        with pytest.raises(BackupError):
            bc.verify_encrypted(_write(tmp_path / "h.enc", hostile + b"\x00" * 64), PASS)


def test_passphrase_is_unicode_normalised_and_required(tmp_path):
    src = _write(tmp_path / "p.bin", b"data")
    enc = str(tmp_path / "p.enc")
    bc.encrypt_file(src, enc, "Pässwörd-ﬁnal-123", n_log2=10)  # precomposed umlauts and a ligature
    bc.verify_encrypted(enc, "Pässwörd-final-123")  # decomposed umlauts, ligature expanded (NFKC)
    for empty in ("", None):
        with pytest.raises(BackupError):
            bc.encrypt_file(src, enc, empty)

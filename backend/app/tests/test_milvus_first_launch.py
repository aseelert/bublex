"""The first launch of Milvus Lite after an installation is slow: Bublex tries again instead of giving up (#249)."""
import pytest

from app.services import milvus_service


@pytest.fixture(autouse=True)
def no_waiting(monkeypatch):
    monkeypatch.setattr(milvus_service.time, "sleep", lambda _seconds: None)


def client_that_fails(times: int, message: str, calls: list):
    def make(uri):
        calls.append(uri)
        if len(calls) <= times:
            raise RuntimeError(message)
        return "client"
    return make


def test_a_slow_first_launch_is_tried_again(monkeypatch):
    calls: list = []
    monkeypatch.setattr(milvus_service, "MilvusClient", client_that_fails(2, "Fail connecting to server on unix:x", calls))
    assert milvus_service._connect("x.db") == "client"
    assert len(calls) == 3


def test_it_gives_up_after_the_time_limit(monkeypatch):
    monkeypatch.setattr(milvus_service, "FIRST_LAUNCH_SECONDS", -1)
    monkeypatch.setattr(milvus_service, "MilvusClient", client_that_fails(9, "Fail connecting to server on unix:x", []))
    with pytest.raises(RuntimeError):
        milvus_service._connect("x.db")


def test_other_errors_are_not_repeated(monkeypatch):
    calls: list = []
    monkeypatch.setattr(milvus_service, "MilvusClient", client_that_fails(9, "milvus-lite is required", calls))
    with pytest.raises(RuntimeError):
        milvus_service._connect("x.db")
    assert len(calls) == 1

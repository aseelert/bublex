"""The delete paths must connect to Milvus Lite first (fresh start / new install)."""
from unittest.mock import patch

from app.services.milvus_service import MilvusService


class _Client:
    def __init__(self, order):
        self.order = order

    def has_collection(self, name):
        self.order.append("has")
        return False


def test_delete_embeddings_connects_before_has_collection():
    order = []
    svc = MilvusService()
    with patch.object(svc, "_connect_lite", side_effect=lambda: order.append("connect") or _Client(order)):
        svc.delete_embeddings([1, 2])
        svc.delete_embedding(3)
    assert order == ["connect", "has", "connect", "has"]

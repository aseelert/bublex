"""The delete paths must connect to Milvus Lite first (fresh start / new install)."""
from unittest.mock import patch

from app.services import milvus_service
from app.services.milvus_service import MilvusService


def test_delete_embeddings_connects_before_has_collection():
    order = []
    svc = MilvusService()
    with patch.object(svc, "_connect_lite", side_effect=lambda: order.append("connect")), \
         patch.object(milvus_service.utility, "has_collection", side_effect=lambda n: order.append("has") or False):
        svc.delete_embeddings([1, 2])
        svc.delete_embedding(3)
    assert order == ["connect", "has", "connect", "has"]

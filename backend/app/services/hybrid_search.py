"""
Hybrid search helpers
=====================

Reciprocal-rank fusion (RRF) of the keyword ranking (FTS5 / bm25, see fts_service.py) and the
vector ranking (Milvus cosine, see milvus_service.py). RRF only uses ranks, so the two
incomparable score scales (bm25 vs cosine) never have to be calibrated against each other:

    score(note) = sum over rankings of 1 / (k + rank)        rank starts at 1

A note found by both engines therefore outranks a note found by only one, while a strong
single-engine hit still beats a weak double hit.
"""
from typing import Dict, List, Sequence, Tuple

from app.config import SEARCH_RRF_K


def reciprocal_rank_fusion(rankings: Sequence[Sequence[int]], k: int = SEARCH_RRF_K) -> List[Tuple[int, float]]:
    """Merge best-first id rankings into ``[(id, rrf_score), ...]``, best first.

    Ties keep the order in which an id first appeared (earlier ranking, earlier position),
    so the result is deterministic. Duplicate ids inside one ranking count once (best rank).
    """
    scores: Dict[int, float] = {}
    first_seen: Dict[int, int] = {}
    for ranking in rankings:
        seen = set()
        for position, item in enumerate(ranking, start=1):
            if item in seen:
                continue
            seen.add(item)
            scores[item] = scores.get(item, 0.0) + 1.0 / (k + position)
            first_seen.setdefault(item, len(first_seen))
    return sorted(scores.items(), key=lambda pair: (-pair[1], first_seen[pair[0]]))

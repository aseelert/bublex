"""The recommended Ollama models of Settings -> AI -> Download models (GET /api/ai-settings/recommended-models)."""
import re

from app.api.ai_settings import RECOMMENDED_MODELS, RecommendedModel, get_recommended_models
from app.config import MILVUS_EMBEDDING_DIMENSION

REQUIRED = ("name", "label", "kind", "size", "description", "rank", "medal", "tools", "aliases",
            "de", "en", "summary", "long_context", "speed", "overall")


def test_every_entry_has_the_required_fields():
    for entry in RECOMMENDED_MODELS:
        missing = [key for key in REQUIRED if key not in entry]
        assert not missing, f"{entry.get('name')}: missing {missing}"
        RecommendedModel(**entry)  # the response schema accepts it
        assert entry["kind"] in ("chat", "embedding")
        assert entry["name"].strip() == entry["name"] and " " not in entry["name"]
        assert re.search(r"\d", entry["size"]) and re.search(r"(MB|GB)$", entry["size"]), entry["size"]


def test_names_and_aliases_are_unique():
    tags = []
    for entry in RECOMMENDED_MODELS:
        tags.append(entry["name"])
        tags.extend(entry["aliases"])
    assert len(tags) == len(set(tags)), [t for t in tags if tags.count(t) > 1]


def test_no_guessed_tags():
    """Every name is an exact tag (no "~", "(if available)", or a family name without a size for a chat model)."""
    for entry in RECOMMENDED_MODELS:
        assert "~" not in entry["size"] and "if available" not in entry["description"]
        if entry["kind"] == "chat":
            assert ":" in entry["name"], f"{entry['name']}: chat models name their size tag"


def test_chat_models_are_ranked_and_can_call_tools():
    chat = [e for e in RECOMMENDED_MODELS if e["kind"] == "chat"]
    assert [e["rank"] for e in chat] == list(range(1, len(chat) + 1))
    assert [e["medal"] for e in chat[:3]] == ["🥇", "🥈", "🥉"]
    assert all(not e["medal"] for e in chat[3:])
    for entry in chat:
        assert entry["tools"] is True, entry["name"]
        assert entry["min_ram_gb"] in (8, 16, 24, 32), entry["name"]
        for key in ("de", "en", "summary", "long_context", "speed"):
            assert 1 <= entry[key] <= 5, (entry["name"], key)
    # largest Macs first, so the card can group by memory
    rams = [e["min_ram_gb"] for e in chat]
    assert rams == sorted(rams, reverse=True)
    assert any(e["min_ram_gb"] <= 16 for e in chat) and any(e["min_ram_gb"] <= 8 for e in chat)


def test_embedding_models_keep_the_index_size():
    embed = [e for e in RECOMMENDED_MODELS if e["kind"] == "embedding"]
    assert embed[0]["name"] == "mxbai-embed-large" and "required" in embed[0]["description"]
    assert MILVUS_EMBEDDING_DIMENSION == 1024  # bge-m3 also gives 1024 numbers; another size would need a new index
    for entry in embed:
        assert entry["rank"] is None and entry["tools"] is False
    for entry in embed[1:]:
        assert "re-index" in entry["description"]
    # chat models first, embedding models last
    kinds = [e["kind"] for e in RECOMMENDED_MODELS]
    assert kinds == sorted(kinds, key=lambda k: k != "chat")


def test_endpoint_returns_the_list():
    assert get_recommended_models() == {"models": RECOMMENDED_MODELS}

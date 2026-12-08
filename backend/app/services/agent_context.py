"""Fit provider context while keeping the tool protocol and conversation intact."""
import json
from typing import Any, Callable, Dict, List


def _json(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, default=str)


def _excerpt(text: str, limit: int) -> str:
    return text if len(text) <= limit else text[:limit] + "…"


def _shorten(value: Any, limit: int) -> Any:
    if isinstance(value, str):
        return _excerpt(value, limit)
    if isinstance(value, list):
        return [_shorten(item, limit) for item in value]
    if isinstance(value, dict):
        return {key: _shorten(item, limit) for key, item in value.items()}
    return value


def format_result(result: Any, limit: int) -> str:
    """Keep JSON parseable. If a paged result loses rows, preserve the next offset."""
    text = _json(result)
    if len(text) <= limit:
        return text
    if not isinstance(result, dict):
        return _json({"truncated": True, "preview": _excerpt(text, limit // 2)})

    note = result.get("note")
    if isinstance(note, dict) and isinstance(note.get("content_offset"), int) and isinstance(note.get("content"), str):
        offset = note["content_offset"]
        content = note["content"][:limit // 3]
        # A long note can have large metadata too. Keep this page and make the continuation exact.
        return _json({"truncated": True, "note": {
            "id": note["id"], "title": _excerpt(note["title"], limit // 8), "account_id": note["account_id"],
            "content_offset": offset, "content": content,
            "next_content_offset": offset + len(content) if len(content) < len(note["content"]) else note.get("next_content_offset"),
        }})

    compact = {"truncated": True, **_shorten(result, min(300, limit // 4))}
    rows_key = "items" if isinstance(compact.get("items"), list) else "notes"
    if isinstance(compact.get(rows_key), list):
        for row in compact[rows_key]:
            if not isinstance(row, dict):
                continue
            for key in ("preview", "content_preview", "snippet"):
                if isinstance(row.get(key), str):
                    row[key] = _excerpt(row[key], min(120, limit // 8))
    if len(_json(compact)) <= limit:
        return _json(compact)
    lists = [key for key, value in compact.items() if isinstance(value, list) and value]
    if len(lists) == 1 and isinstance(compact.get("skip"), int):
        key = lists[0]
        rows = compact[key]
        compact[key] = []
        compact["has_more"] = True
        compact["next_skip"] = compact["skip"]
        for row in rows:
            compact[key].append(row)
            compact["next_skip"] += 1
            if len(_json(compact)) > limit:
                compact[key].pop()
                compact["next_skip"] -= 1
                break
        if compact[key]:
            return _json(compact)
    # Large results without a paging protocol still expose IDs and useful excerpts.
    for key in lists:
        compact[key] = compact[key][:max(1, limit // 400)]
    compact = _shorten(compact, min(120, limit // 8))
    if len(_json(compact)) <= limit:
        return _json(compact)
    return _json({"truncated": True, "preview": _excerpt(text, limit // 3)})


def compact_transcript(transcript: List[Dict[str, Any]], budget: int, is_write: Callable[[str], bool]) -> List[Dict[str, Any]]:
    """Keep recent exchanges and shrink old read results first. Never detach a tool reply from its call."""
    if len(_json(transcript)) <= budget:
        return transcript

    groups: List[List[Dict[str, Any]]] = []
    for item in transcript:
        if not groups or item["role"] == "user":
            groups.append([])
        groups[-1].append(item)

    # In earlier, completed exchanges the user's question and the model's answer carry the history.
    history = [
        [item for item in group if item["role"] == "user" or (item["role"] == "assistant" and item["content"] and not item.get("tool_calls"))]
        for group in groups[:-1]
    ]
    current = list(groups[-1])

    def combined() -> List[Dict[str, Any]]:
        return [item for group in history for item in group] + current

    while history and len(_json(combined())) > budget:
        history.pop(0)
    if len(_json(current)) <= budget:
        return combined()

    # Keep successful write receipts intact where possible, and use the newest read data at full detail.
    for ceiling in (1600, 400, 100):
        for index, item in enumerate(current):
            if item["role"] != "tool" or is_write(item.get("name") or "") or len(item["content"]) <= ceiling:
                continue
            try:
                content = format_result(json.loads(item["content"]), ceiling)
            except ValueError:
                content = _excerpt(item["content"], ceiling)
            current[index] = {**item, "content": content}
            if len(_json(current)) <= budget:
                return current
    return current

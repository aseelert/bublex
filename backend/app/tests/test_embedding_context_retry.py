import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

import pytest  # noqa: E402

from app.services.ollama_service import OllamaService  # noqa: E402


class _Response:
    def __init__(self, status_code, body):
        self.status_code = status_code
        self.text = body
        self._body = body

    def json(self):
        import json

        return json.loads(self._body)

    def raise_for_status(self):
        if self.status_code >= 400:
            import httpx

            raise httpx.HTTPStatusError("boom", request=None, response=self)


class _Client:
    """Fake Ollama: inputs longer than ``limit`` characters are rejected like a token overflow."""

    def __init__(self, limit):
        self.limit = limit
        self.seen = []

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def post(self, url, json=None, timeout=None):
        self.seen.append(len(json["prompt"]))
        if len(json["prompt"]) > self.limit:
            return _Response(500, '{"error": "the input length exceeds the context length"}')
        return _Response(200, '{"embedding": [0.1, 0.2, 0.3]}')


def _service(client):
    service = OllamaService.__new__(OllamaService)
    service.embedding_model = "mxbai-embed-large"
    service.timeout = 5
    service._get_client = lambda: client
    return service


def test_too_long_input_is_retried_with_shorter_text():
    client = _Client(limit=700)
    assert _service(client).generate_embedding("x" * 1500) == [0.1, 0.2, 0.3]
    assert client.seen[0] == 1500 and client.seen[-1] <= 700
    assert all(a > b for a, b in zip(client.seen, client.seen[1:]))  # strictly shrinking


def test_gives_up_with_the_original_error_when_even_short_text_fails():
    client = _Client(limit=10)
    with pytest.raises(Exception, match="context length"):
        _service(client).generate_embedding("x" * 1500)
    assert client.seen[-1] == 200  # stopped at the floor, no endless loop


def test_normal_input_is_sent_once():
    client = _Client(limit=5000)
    _service(client).generate_embedding("hello")
    assert client.seen == [5]

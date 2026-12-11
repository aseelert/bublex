"""The in-app log view never shows query strings (search words, note text in URLs)."""
import logging
import os
import sys

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..")))

from app.middleware import log_streamer  # noqa: E402


def test_query_strings_are_cut_from_logged_urls():
    r = log_streamer.redact_urls
    assert r('HTTP Request: GET http://testserver/api/search?query=secret%20budget&x=1 "HTTP/1.1 200 OK"') == 'HTTP Request: GET http://testserver/api/search?… "HTTP/1.1 200 OK"'
    assert r('127.0.0.1 - "GET /api/notes?q=Acme HTTP/1.1" 200') == '127.0.0.1 - "GET /api/notes?… HTTP/1.1" 200'
    assert r("Did the export work? Yes.") == "Did the export work? Yes."
    handler = log_streamer.LogStreamHandler()
    handler.emit(logging.LogRecord("t", logging.INFO, __file__, 1, "GET /api/search?query=topsecret", None, None))
    assert "topsecret" not in log_streamer.LOG_MESSAGES[-1]["message"]

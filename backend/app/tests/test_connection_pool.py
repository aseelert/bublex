"""Many requests at once must not wait for a database connection (#294): waiting ones blocked the worker threads of the others."""
from app.database import engine


def test_more_connections_than_worker_threads():
    if engine.url.database in (None, "", ":memory:"):
        return
    held = []
    try:
        for _ in range(60):  # 40 worker threads, and finished requests that still hold theirs
            held.append(engine.connect())
        assert len(held) == 60
    finally:
        for connection in held:
            connection.close()

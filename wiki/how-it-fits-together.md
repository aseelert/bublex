# How it fits together

```mermaid
flowchart LR
  UI[React frontend] -->|/api/v1| API[FastAPI routers: backend/app/api]
  MCPC[MCP clients] -->|/mcp| MCP[mcp.py + mcp_manage.py]
  API --> SVC[services]
  MCP --> SVC
  SVC --> DB[(SQLite notes.db)]
  SVC --> VEC[(Milvus Lite vectors)]
  SVC --> OLL[Ollama]
  SCHED[scheduler thread] --> SVC
  MW[middleware] -.-> API
```

A request enters [main.py](../backend/app/main.py), passes the middleware (request guard, logger, AI switch guard, AI scope), reaches a router in `backend/app/api/`, which uses SQLAlchemy models and services. Saving a note queues it for embedding ([embedding_queue.py](../backend/app/services/embedding_queue.py)); vectors go to Milvus Lite, and a full-text index ([fts_service.py](../backend/app/services/fts_service.py)) gives word search. [hybrid_search.py](../backend/app/services/hybrid_search.py) joins both.

The MCP server shares the services with the REST API, so both reach the same data. A scheduler thread started at app start runs backups, auto-archive, e-mail watching and more (see [Ways in](ways-in.md)).

Optional pieces can be switched off with feature flags ([features.py](../backend/app/features.py)): AI, the vector store, goals and others. Off means no model call and no vector file use.

The backend can also serve the built frontend ([frontend_static.py](../backend/app/frontend_static.py)).

## Sources
- backend/app/main.py
- backend/app/features.py
- backend/app/frontend_static.py
- backend/app/services/embedding_queue.py
- backend/app/services/fts_service.py
- backend/app/services/hybrid_search.py

# AI and the agent

Local-first AI: Ollama by default; outside providers are opt-in.

- Ollama client: [ollama_service.py](../../backend/app/services/ollama_service.py), [text_generation.py](../../backend/app/services/text_generation.py), [ai_http.py](../../backend/app/services/ai_http.py).
- Chat, summaries, rewrites: [ai.py](../../backend/app/api/ai.py); settings and prompts: [ai_settings.py](../../backend/app/api/ai_settings.py), [prompts.py](../../backend/app/api/prompts.py), [prompt_library.py](../../backend/app/prompt_library.py).
- RAG context: [query_service.py](../../backend/app/services/query_service.py), [conversation_context.py](../../backend/app/services/conversation_context.py), [rag_guard.py](../../backend/app/services/rag_guard.py), [citations.py](../../backend/app/services/citations.py).
- The assistant ("My AI Bubbler"): [agent.py](../../backend/app/api/agent.py), [agent_service.py](../../backend/app/services/agent_service.py), [agent_providers.py](../../backend/app/services/agent_providers.py), [agent_context.py](../../backend/app/services/agent_context.py), optional [bob_shell.py](../../backend/app/services/bob_shell.py). Changes are confirmed by the user before saving.
- Switches: the `ai` flag in [features.py](../../backend/app/features.py), enforced by [ai_switch_guard.py](../../backend/app/middleware/ai_switch_guard.py) and [ai_switch.py](../../backend/app/services/ai_switch.py); status in [ai_status.py](../../backend/app/services/ai_status.py); stop requests via [ai_activity.py](../../backend/app/services/ai_activity.py).
- Voice: [voice.py](../../backend/app/api/voice.py), [voice_transcription.py](../../backend/app/services/voice_transcription.py).

Uses [Notes and search](notes-and-search.md); the assistant uses the same tools as the [MCP server](mcp.md).

## Sources
- backend/app/services/ollama_service.py
- backend/app/services/text_generation.py
- backend/app/services/ai_http.py
- backend/app/api/ai.py
- backend/app/api/ai_settings.py
- backend/app/api/prompts.py
- backend/app/prompt_library.py
- backend/app/services/query_service.py
- backend/app/services/conversation_context.py
- backend/app/services/rag_guard.py
- backend/app/services/citations.py
- backend/app/api/agent.py
- backend/app/services/agent_service.py
- backend/app/services/agent_providers.py
- backend/app/services/agent_context.py
- backend/app/services/bob_shell.py
- backend/app/features.py
- backend/app/middleware/ai_switch_guard.py
- backend/app/services/ai_switch.py
- backend/app/services/ai_status.py
- backend/app/services/ai_activity.py
- backend/app/api/voice.py
- backend/app/services/voice_transcription.py

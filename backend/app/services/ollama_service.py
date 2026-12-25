"""
Ollama Service for AI Chat and Embeddings
==========================================

Service class for interacting with the Ollama API.

Purpose:
    Provides interface to local Ollama instance for:
    - Chat/text generation (LLM inference)
    - Embedding generation (text → vector)
    - Model management (list, pull, health check)

Key Methods:
    - health_check(): Verify Ollama is running
    - list_models(): Get available models
    - chat(): Send prompt and get response
    - generate_embedding(): Convert text to vector
    - pull_model(): Download model from Ollama registry
    - summarize(): Generate text summary

Configuration Sources (priority order):
    1. Database (ai_settings table) - checked first
    2. Environment variables - fallback
    3. Hardcoded defaults - final fallback

Default Models:
    - Chat: llama3.2 (or as configured)
    - Embedding: mxbai-embed-large (1024 dimensions)

Prompt Templates:
    - Rewrite prompts (German/English): Stored in ai_settings, editable via UI
    - Summary prompt: Template with {account_name}, {context}, {lang_instruction}
    - Chat context: Structured format with sections for Summary, Key Points, etc.

Related Files:
    - app/services/embedding_service.py: Uses generate_embedding()
    - app/api/ai.py: Uses chat() for AI chat endpoint
    - app/api/ai_settings.py: Manages Ollama configuration
    - app/models/ai_settings.py: Stores prompts and URLs

API Endpoints Used:
    - GET /api/tags: List models
    - POST /api/generate: Chat/text generation
    - POST /api/embeddings: Generate embeddings
    - POST /api/pull: Download models

Timeout:
    Default: 300 seconds (5 minutes) for long responses
    Configurable via OLLAMA_TIMEOUT environment variable
"""
import contextlib
import json
import logging
import httpx
from typing import Iterator, List, Optional

from app.config import OLLAMA_BASE_URL, OLLAMA_MODEL, OLLAMA_EMBEDDING_MODEL, OLLAMA_TIMEOUT
from app.services import ai_activity, ai_http, ai_status

_log = logging.getLogger(__name__)


class OllamaModelMissingError(Exception):
    """Ollama answered 404 because the chosen chat model is not installed. The message is written for the user."""


def _raise_if_model_missing(response: "httpx.Response", model: str) -> None:
    """Turn Ollama's 404 "model ... not found" into OllamaModelMissingError (a clear message instead of a bare 404)."""
    if getattr(response, "status_code", None) != 404:  # test doubles may have no status
        return
    try:
        detail = str(response.json().get("error") or "")
    except Exception:
        detail = response.text or ""
    if "not found" in detail.lower() or not detail:
        raise OllamaModelMissingError(
            f"The model \u201c{model}\u201d is not installed in Ollama. Choose an installed model in Settings \u2192 AI, "
            f"or install it with: ollama pull {model}"
        )


def context_window(prompt: str) -> int:
    """Tokens to ask Ollama for: the configured window, never less than the prompt needs (about 3.5 characters
    per token plus room for the answer), rounded up to a multiple of 2048 and capped at 131072."""
    from app.config import OLLAMA_NUM_CTX

    need = int(len(prompt) / 3.5) + 2048
    size = max(OLLAMA_NUM_CTX, need)
    return min(131072, ((size + 2047) // 2048) * 2048)


class OllamaService:
    """Service for interacting with Ollama API."""

    def __init__(self, use_db_settings: bool = True):
        """Initialize Ollama service.
        
        Args:
            use_db_settings: If True, load settings from database. If False, use config defaults.
        """
        self.timeout = OLLAMA_TIMEOUT
        
        # Try to load settings from database
        if use_db_settings:
            try:
                settings = self._get_db_settings()
                if settings:
                    self.base_url = settings.ollama_base_url
                    self.model = settings.chat_model
                    self.embedding_model = settings.embedding_model
                else:
                    self._use_defaults()
            except Exception:
                # Database not available, use config defaults
                self._use_defaults()
        else:
            self._use_defaults()
    
    def _use_defaults(self):
        """Use default config values."""
        self.base_url = OLLAMA_BASE_URL
        self.model = OLLAMA_MODEL
        self.embedding_model = OLLAMA_EMBEDDING_MODEL
    
    @staticmethod
    def _get_db_settings():
        """Get AI settings from database."""
        try:
            from app.database import SessionLocal
            from app.models.ai_settings import AISettings
            
            db = SessionLocal()
            try:
                settings = db.query(AISettings).filter(AISettings.id == 1).first()
                return settings
            finally:
                db.close()
        except Exception:
            return None
    
    @staticmethod
    def _assigned_prompt(application: str, language: Optional[str] = None) -> Optional[str]:
        """Custom prompt assigned to an application area (Settings → Prompts), or None
        to use the built-in default. Never raises: any problem means "use the default"."""
        try:
            from app.database import SessionLocal
            from app.features import is_enabled
            from app.prompt_library import resolve_assigned_body

            db = SessionLocal()
            try:
                if not is_enabled(db, "prompt_management"):
                    return None
                return resolve_assigned_body(db, application, language)
            finally:
                db.close()
        except Exception:
            return None

    @staticmethod
    def get_rewrite_prompts():
        """Get rewrite prompts (assigned custom prompt, else database settings)."""
        settings = OllamaService._get_db_settings()
        from app.models.ai_settings import DEFAULT_REWRITE_PROMPT_DE, DEFAULT_REWRITE_PROMPT_EN
        built_in = {
            'de': (settings.rewrite_prompt_de if settings else None) or DEFAULT_REWRITE_PROMPT_DE,
            'en': (settings.rewrite_prompt_en if settings else None) or DEFAULT_REWRITE_PROMPT_EN,
        }
        return {lang: OllamaService._assigned_prompt("rewrite", lang) or text for lang, text in built_in.items()}

    @staticmethod
    def get_summary_prompt(language: Optional[str] = None):
        """Get summary prompt (assigned custom prompt, else database settings)."""
        assigned = OllamaService._assigned_prompt("summary", language)
        if assigned:
            return assigned
        settings = OllamaService._get_db_settings()
        if settings and settings.summary_prompt:
            return settings.summary_prompt
        from app.models.ai_settings import DEFAULT_SUMMARY_PROMPT
        return DEFAULT_SUMMARY_PROMPT

    @staticmethod
    def get_prompt(field_name: str, default_value: str) -> str:
        """Get an editable prompt template by AISettings field name.

        An assigned custom prompt (Settings → Prompts) wins; otherwise the stored
        setting; falls back to ``default_value`` when settings are unavailable or
        the stored value is empty/NULL.
        """
        try:
            from app.prompt_library import application_for_field
            mapped = application_for_field(field_name)
            if mapped:
                assigned = OllamaService._assigned_prompt(mapped[0].key, mapped[1])
                if assigned:
                    return assigned
        except Exception:
            pass
        try:
            settings = OllamaService._get_db_settings()
            if settings is not None:
                value = getattr(settings, field_name, None)
                if value:
                    return value
        except Exception:
            pass
        return default_value

    def _get_client(self) -> httpx.Client:
        """Get HTTP client for Ollama (refused while AI is switched off, see ``ai_switch``)."""
        from app.services.ai_switch import require_ai

        require_ai()
        return httpx.Client(base_url=self.base_url, timeout=self.timeout)

    def _post(self, path: str, payload: dict, *, stop=None, timeout: Optional[float] = None) -> httpx.Response:
        """One request to Ollama that the user can stop: a set ``stop`` flag closes the connection (Ollama then stops
        working on it) and raises ``ai_activity.AiStopped``. See ``services/ai_http.py``."""
        return ai_http.post(f"{self.base_url.rstrip('/')}{path}", json=payload, stop=stop, timeout=timeout or self.timeout)

    def _lines(self, path: str, payload: dict, *, stop=None) -> Iterator[str]:
        """The lines of a streamed answer (``stream: true``). A set ``stop`` flag or closing the generator closes the
        stream, which stops the model."""
        return ai_http.post_lines(f"{self.base_url.rstrip('/')}{path}", json=payload, stop=stop, timeout=self.timeout)

    def health_check(self) -> bool:
        """Check if Ollama is running and accessible."""
        try:
            with self._get_client() as client:
                response = client.get("/api/tags")
                return response.status_code == 200
        except Exception:
            return False

    def list_models(self) -> List[str]:
        """List available Ollama models."""
        with self._get_client() as client:
            response = client.get("/api/tags")
            response.raise_for_status()
            data = response.json()
        return [model.get("name") for model in data.get("models", []) if model.get("name")]

    def resolve_model_name(self, model_name: str, available_models: List[str]) -> Optional[str]:
        """Resolve a configured model name to an available tag."""
        if model_name in available_models:
            return model_name
        if ":" not in model_name and f"{model_name}:latest" in available_models:
            return f"{model_name}:latest"
        if ":" in model_name:
            base_name = model_name.split(":", 1)[0]
            if base_name in available_models:
                return base_name
            if f"{base_name}:latest" in available_models:
                return f"{base_name}:latest"
        for available in available_models:
            if available.split(":", 1)[0] == model_name:
                return available
        return None

    def is_model_available(self, model_name: str) -> bool:
        """Check if a model is available locally."""
        try:
            models = self.list_models()
            return self.resolve_model_name(model_name, models) is not None
        except Exception:
            return False

    def pull_model(self, model_name: str) -> dict:
        """Pull a model from Ollama registry."""
        payload = {"name": model_name, "stream": False}
        with ai_activity.track("pull", provider="Ollama", model=model_name) as activity:
            response = self._post("/api/pull", payload, stop=activity.event)
            response.raise_for_status()
            return response.json()

    def classify_query_type(self, query: str, model: Optional[str] = None) -> str:
        """
        Classify if a query needs people information.
        
        Args:
            query: User query
            model: Optional model to use
            
        Returns:
            'people_focused' or 'content_focused'
        """
        from app.models.ai_settings import DEFAULT_CLASSIFICATION_PROMPT
        classification_template = self.get_prompt(
            "classification_prompt", DEFAULT_CLASSIFICATION_PROMPT
        )
        classification_prompt = classification_template.format(query=query)
        
        try:
            response = self.chat(classification_prompt, context=None, model=model)
            response_lower = response.strip().lower()
            
            if 'people_focused' in response_lower or 'people focused' in response_lower:
                return 'people_focused'
            else:
                return 'content_focused'
        except ai_activity.AiStopped:
            raise  # stopped by the user: no default, the whole answer ends
        except Exception:
            # Default to content_focused if classification fails
            return 'content_focused'

    @staticmethod
    def build_prompt(message: str, context: Optional[str] = None, query_classification: Optional[str] = None) -> str:
        """The prompt ``chat`` sends: the message, or the editable RAG template filled with the context. Shared with
        ``text_generation`` so an external provider gets exactly the same prompt as the local model."""
        # Extract language instruction if present
        lang_instruction = ""
        if message.startswith("Antworte auf Deutsch.") or message.startswith("Respond in English."):
            lines = message.split("\n", 1)
            lang_instruction = lines[0]
            message = lines[1].strip() if len(lines) > 1 else message
        
        prompt = message
        if context:
            from app.models.ai_settings import DEFAULT_RAG_CHAT_PROMPT
            template = OllamaService.get_prompt("rag_chat_prompt", DEFAULT_RAG_CHAT_PROMPT)

            # Language line injected into the template.
            lang_line = f"{lang_instruction}\n" if lang_instruction else "Respond in the same language as the question.\n"

            # Build the answer structure based on classification.
            if query_classification == 'people_focused':
                structure = (
                    "##### Summary\n"
                    "- <5-8 detailed bullet points from context>\n"
                    "##### Key Points\n"
                    "- <comprehensive bullet list>\n"
                    "##### People Mentioned\n"
                    "- <names with roles/contributions or 'None mentioned'>\n"
                )
            else:
                structure = (
                    "##### Summary\n"
                    "- <5-8 detailed bullet points from context>\n"
                    "##### Key Points\n"
                    "- <comprehensive bullet list with technical details>\n"
                )

            # The whole RAG template is editable. A customized value that drops
            # the {context}/{question} anchors (or has a bad placeholder) must
            # never strip grounding, so fall back to the default in that case.
            if "{context}" not in template or "{question}" not in template:
                template = DEFAULT_RAG_CHAT_PROMPT
            fmt_args = dict(lang_instruction=lang_line, structure=structure, context=context, question=message)
            try:
                prompt = template.format(**fmt_args)
            except (KeyError, IndexError, ValueError):
                prompt = DEFAULT_RAG_CHAT_PROMPT.format(**fmt_args)
        return prompt

    def chat(self, message: str, context: Optional[str] = None, model: Optional[str] = None, query_classification: Optional[str] = None) -> str:
        """
        Send a chat message to Ollama and return the whole answer.

        The answer is read through Ollama's streaming API, so a stop by the user (``ai_activity.cancel``) closes
        the stream and the model stops at once; the caller then gets ``ai_activity.AiStopped`` and no partial text.

        Args:
            message: User message (may include language instruction at the beginning)
            context: Optional context to include in the prompt
            model: Optional model name, uses self.model if not specified
            query_classification: Optional classification ('people_focused' or 'content_focused')

        Returns:
            AI response
        """
        return "".join(self.chat_stream(message, context=context, model=model, query_classification=query_classification))

    def chat_stream(self, message: str, context: Optional[str] = None, model: Optional[str] = None,
                    query_classification: Optional[str] = None) -> Iterator[str]:
        """Like :meth:`chat`, but yields the answer token by token (Ollama ``stream: true``).

        Closing the generator (client disconnected, new request) or a stop by the user closes the HTTP stream to
        Ollama, which stops the model; a stop raises ``ai_activity.AiStopped``. Other errors raise
        ``Exception("Error calling Ollama: ...")``."""
        chat_model = model or self.model
        prompt = self.build_prompt(message, context, query_classification)
        payload = {
            "model": chat_model,
            "prompt": prompt,
            "stream": True,
            # Ollama's default context is small and it drops the START of a longer prompt (the instructions)
            # without an error; reports, RAG chat and long notes need the whole prompt.
            "options": {"num_ctx": context_window(prompt)},
        }
        try:
            with ai_activity.track("generate", provider="Ollama", model=chat_model) as activity:
                with contextlib.closing(self._lines("/api/generate", payload, stop=activity.event)) as lines:
                    for line in lines:
                        if not line:
                            continue
                        try:
                            part = json.loads(line)
                        except ValueError:
                            continue
                        if part.get("error"):
                            raise Exception(f"Error calling Ollama: {part['error']}")
                        text = part.get("response") or ""
                        if text:
                            yield text
                        if part.get("done"):
                            break
        except (httpx.ConnectError, httpx.ConnectTimeout) as e:
            _log.warning("Ollama is not reachable at %s: %s", self.base_url, e)
            ai_status.mark_unreachable()
            raise ai_status.AiUnavailableError() from None
        except httpx.HTTPStatusError as e:
            _raise_if_model_missing(e.response, chat_model)
            raise Exception(f"Error calling Ollama: it answered {ai_http.error_text(e.response)}")
        except httpx.HTTPError as e:
            raise Exception(f"Error calling Ollama: {str(e)}")

    def generate_json(self, prompt: str, schema: dict, model: Optional[str] = None) -> dict:
        """Ask the local model for a JSON object that follows ``schema`` (Ollama structured output). Raises on any failure."""
        payload = {
            "model": model or self.model,
            "prompt": prompt,
            "stream": False,
            "format": schema,
            "options": {"temperature": 0, "num_ctx": context_window(prompt)},
        }
        with ai_activity.track("generate", provider="Ollama", model=payload["model"]) as activity:
            response = self._post("/api/generate", payload, stop=activity.event, timeout=min(self.timeout, 60))
            response.raise_for_status()
            return json.loads(response.json().get("response", ""))

    def generate_embedding(self, text: str) -> List[float]:
        """
        Generate embedding for text using Ollama.

        Args:
            text: Text to embed

        Returns:
            Embedding vector
        """
        import logging
        logger = logging.getLogger(__name__)
        from app.services import vector_store
        from app.services.ai_switch import require_ai

        require_ai()  # AI off (#94): the AI error first
        vector_store.require()  # search by meaning off (#114): no embedding request

        # Validate text length - mxbai-embed-large has a token limit
        # The model has a context window, and token count matters more than character count
        # Conservative limit: 1500 characters to ensure we stay well within token limits
        # (rough estimate: 1 token ≈ 2-3 characters for mixed content, so 1500 chars ≈ 500-750 tokens)
        MAX_TEXT_LENGTH = 1500
        original_length = len(text)
        
        if original_length > MAX_TEXT_LENGTH:
            logger.warning(
                f"Text length ({original_length} chars) exceeds safe limit ({MAX_TEXT_LENGTH} chars). "
                f"Truncating to first {MAX_TEXT_LENGTH} characters."
            )
            text = text[:MAX_TEXT_LENGTH]
        
        # Only the size: the text can be a note or a search and never belongs in the log (the log view is an API too)
        logger.debug(f"Generating embedding: model={self.embedding_model}, text_length={len(text)}")
        
        # The model's limit is in tokens, not characters (German text with Markdown and URLs needs many
        # more tokens per character than the estimate above). When Ollama rejects the input as too long,
        # retry with a shorter text instead of failing the whole note.
        MIN_RETRY_LENGTH = 200

        try:
            with ai_activity.track("embed", provider="Ollama", model=self.embedding_model), self._get_client() as client:
                while True:
                    payload = {
                        "model": self.embedding_model,
                        "prompt": text,
                    }
                    response = client.post("/api/embeddings", json=payload, timeout=self.timeout)
                    if (
                        response.status_code == 500
                        and "context length" in response.text
                        and len(text) > MIN_RETRY_LENGTH
                    ):
                        shorter = max(MIN_RETRY_LENGTH, int(len(text) * 0.7))
                        logger.warning(
                            f"Embedding input too long for {self.embedding_model} ({len(text)} chars); "
                            f"retrying with {shorter} chars"
                        )
                        text = text[:shorter]
                        continue
                    response.raise_for_status()
                    result = response.json()
                    embedding = result.get("embedding", [])

                    if not embedding or len(embedding) == 0:
                        logger.error(f"Ollama returned empty embedding for text length {len(text)}")
                        raise Exception("Empty embedding returned from Ollama")

                    logger.debug(f"Successfully generated embedding: dimension={len(embedding)}")
                    return embedding
        except (httpx.ConnectError, httpx.ConnectTimeout) as e:
            _log.warning("Ollama is not reachable at %s: %s", self.base_url, e)
            ai_status.mark_unreachable()
            raise ai_status.AiUnavailableError() from None
        except httpx.HTTPStatusError as e:
            # Log detailed error information
            error_detail = f"HTTP {e.response.status_code}"
            try:
                error_body = e.response.json()
                error_detail += f": {error_body}"
            except:
                error_detail += f": {e.response.text[:200]}"
            
            logger.error(
                f"Ollama embedding generation failed: {error_detail}. "
                f"Text length: {len(text)}, Model: {self.embedding_model}"
            )
            raise Exception(f"Error generating embedding: {error_detail}")
        except httpx.HTTPError as e:
            logger.error(f"HTTP error during embedding generation: {str(e)}, text_length={len(text)}")
            raise Exception(f"Error generating embedding: {str(e)}")
        except Exception as e:
            logger.error(f"Unexpected error during embedding generation: {str(e)}, text_length={len(text)}")
            raise

    def summarize(self, text: str, max_length: int = 200) -> str:
        """
        Summarize text using Ollama.

        Args:
            text: Text to summarize
            max_length: Maximum length of summary

        Returns:
            Summary
        """
        prompt = f"Summarize the following text in {max_length} words or less:\n\n{text}"

        return self.chat(prompt)

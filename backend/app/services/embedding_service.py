"""
Embedding Service for Text Embeddings
======================================

Service class for generating text embeddings using Ollama.

Purpose:
    Converts note text and metadata into vector embeddings for semantic search.
    Handles text chunking for long documents and context building.

Key Methods:
    - generate_embedding(): Generate embedding for arbitrary text
    - generate_note_embedding(): Generate embedding with note metadata context
    - chunk_text(): Split long text into overlapping chunks

Context Building (generate_note_embedding):
    Combines multiple fields into a single text for embedding:
    1. Title (highest priority)
    2. Location information (city, address, "Vor-Ort-Termin")
    3. Date information (multiple formats for searchability)
    4. Content (truncated if too long)
    5. Account name
    6. Assigned persons
    7. Tags (own products like nimbus.data, Orbit2, etc.)
    8. Opportunities (linked Salesforce items)
    9. Account persons (all team members on account)

Chunking Strategy:
    - Max chunk size: 1200 characters
    - Overlap: 200 characters (ensures context continuity)
    - Splits at word boundaries when possible
    - Base64 images are replaced with "[Image attached]"

Related Files:
    - app/services/ollama_service.py: Calls Ollama API for embeddings
    - app/services/milvus_service.py: Stores the generated embeddings
    - app/api/notes.py: _upsert_note_embedding() calls this service
    - app/config.py: OLLAMA_EMBEDDING_MODEL setting

Embedding Model:
    Default: mxbai-embed-large (1024 dimensions)
    Configurable via ai_settings table or OLLAMA_EMBEDDING_MODEL env var
"""
from typing import List

from app.config import OLLAMA_EMBEDDING_MODEL
from app.services.ai_status import AiUnavailableError
from app.services.ollama_service import OllamaService


class EmbeddingService:
    """Service for generating text embeddings."""

    def __init__(self):
        """Initialize embedding service."""
        self.ollama_service = OllamaService()
        self.embedding_model = OLLAMA_EMBEDDING_MODEL

    def generate_embedding(self, text: str) -> List[float]:
        """
        Generate embedding for text.

        Args:
            text: Text to embed

        Returns:
            Embedding vector
        """
        try:
            return self.ollama_service.generate_embedding(text)
        except AiUnavailableError:
            raise
        except Exception as e:
            # Fallback: return zero vector if embedding generation fails
            # In production, you might want to use a different embedding model
            raise Exception(f"Failed to generate embedding: {str(e)}")

    def generate_note_embedding(
        self,
        title: str,
        content: str,
        account_name: str = "",
        assigned_persons: List[str] = None,
        tags: List[str] = None,
        opportunities: List[str] = None,
        account_persons: List[str] = None,
        location: str = "",
        due_date: str = "",
    ) -> List[float]:
        """
        Generate embedding for a note with metadata context.
        
        Note: This function receives pre-chunked content. The chunking happens
        at a higher level to ensure all data is preserved across multiple chunks.
        This function builds the context with metadata and ensures it fits within
        the embedding model's limits.

        Args:
            title: Note title
            content: Note content (already chunked, should be ~1200 chars or less)
            account_name: Account name
            assigned_persons: List of assigned person names
            tags: List of tags
            opportunities: List of opportunity titles
            account_persons: List of account person strings
            location: Location information (city, address)
            due_date: Date information

        Returns:
            Embedding vector
        """
        import logging
        logger = logging.getLogger(__name__)
        
        # Define max context length at the start (mxbai-embed-large limit)
        # Conservative limit: 1500 characters to ensure we stay within token limits
        MAX_CONTEXT_LENGTH = 1500
        
        # Build context string with ALL metadata
        # Order matters - put important metadata first to ensure it's included in embedding
        # Location and Date are added multiple times in different forms for better searchability
        context_parts = []
        
        # Add essential metadata first (these are small and should always fit)
        if title:
            context_parts.append(f"Title: {title}")
        
        # Add location prominently at the beginning for better searchability
        if location:
            context_parts.append(f"Location: {location}")
            # Extract city name if present for better matching
            if "City:" in location:
                city_match = location.split("City:")[1].split(",")[0].strip() if "City:" in location else ""
                if city_match:
                    context_parts.append(f"Location city: {city_match}")
                    context_parts.append(city_match)
        
        # Add date prominently at the beginning for better searchability
        if due_date:
            # Remove "Datum:" prefix if present to avoid duplication
            clean_due_date = due_date.replace("Datum:", "").strip()
            context_parts.append(f"Datum: {clean_due_date}")
            # Add just the date value without label for better matching
            context_parts.append(clean_due_date)
        
        # Calculate space used by metadata so far
        metadata_so_far = " ".join(context_parts)
        remaining_for_content = MAX_CONTEXT_LENGTH - len(metadata_so_far) - 200  # Reserve 200 for additional metadata
        
        # Add content (this is the chunked content, should fit)
        if content:
            # Use the full content chunk if it fits, otherwise truncate only if necessary
            if len(content) <= remaining_for_content:
                context_parts.append(content)
            else:
                # Only truncate if absolutely necessary (should be rare with proper chunking)
                truncated_content = content[:remaining_for_content]
                context_parts.append(truncated_content)
                logger.warning(
                    f"Content chunk truncated in embedding context: {len(content)} -> {len(truncated_content)} chars. "
                    f"Consider adjusting chunk size. Title: {title[:50] if title else 'N/A'}"
                )
            
            # Extract person names from content for better searchability
            # This helps find persons mentioned in content text, not just assigned_persons
            import re
            # Look for patterns like "X arbeitet", "X is working", "Person X", etc.
            person_patterns = [
                r'\b([A-ZÄÖÜ][a-zäöüß]+)\s+(?:arbeitet|works?|ist|is)\s+',
                r'\b(?:Person|Mitarbeiter|Employee|Team member)\s+([A-ZÄÖÜ][a-zäöüß]+)\b',
                r'\b([A-ZÄÖÜ][a-zäöüß]+)\s+(?:arbeitet|works?)\s+(?:auch|also)',
            ]
            found_persons_in_content = set()
            content_to_search = content[:remaining_for_content] if len(content) > remaining_for_content else content
            for pattern in person_patterns:
                matches = re.findall(pattern, content_to_search, re.IGNORECASE)
                found_persons_in_content.update(matches)
            if found_persons_in_content:
                persons_text = ', '.join(sorted(found_persons_in_content))
                context_parts.append(f"Persons: {persons_text}")
        
        # Add remaining metadata (these are smaller and can be truncated if needed)
        if account_name:
            context_parts.append(f"Account: {account_name}")
        if assigned_persons:
            # Combine into single entry to save space
            persons_text = ', '.join(assigned_persons)
            context_parts.append(f"Team: {persons_text}")
        if tags:
            context_parts.append(f"Tags: {', '.join(tags)}")
        if opportunities:
            # Truncate opportunities if too long
            opps_text = ', '.join(opportunities)
            if len(opps_text) > 100:
                opps_text = opps_text[:100] + "..."
            context_parts.append(f"Opportunities: {opps_text}")
        if account_persons:
            # Truncate account persons if too long
            acc_persons_text = ', '.join(account_persons)
            if len(acc_persons_text) > 100:
                acc_persons_text = acc_persons_text[:100] + "..."
            context_parts.append(f"Account team: {acc_persons_text}")

        # Build final context
        context = " ".join(context_parts)
        
        # Final safety check - ensure we never exceed the limit
        if len(context) > MAX_CONTEXT_LENGTH:
            # If we still exceed, prioritize essential parts
            priority_parts = []
            if title:
                priority_parts.append(f"Title: {title}")
            if location:
                loc_text = location[:100] if len(location) > 100 else location
                priority_parts.append(f"Location: {loc_text}")
            if due_date:
                clean_due_date = due_date.replace("Datum:", "").strip()
                priority_parts.append(f"Datum: {clean_due_date}")
            
            priority_text = " ".join(priority_parts)
            remaining_space = MAX_CONTEXT_LENGTH - len(priority_text) - 50  # Reserve 50 chars for safety
            if remaining_space > 0 and content:
                content_truncated = content[:remaining_space]
                context = f"{priority_text} {content_truncated}"
            else:
                context = priority_text
            
            logger.warning(
                f"Context truncated from {len(' '.join(context_parts))} to {len(context)} chars. "
                f"Title: {title[:50] if title else 'N/A'}. "
                f"This should be rare with proper chunking."
            )
        
        return self.generate_embedding(context)

    def chunk_text(self, text: str, max_chars: int = 1200, overlap: int = 200) -> List[str]:
        """Split text into overlapping chunks."""
        if not text:
            return []
        
        # Remove base64 images before chunking (they're too large)
        import re
        # Remove base64 image data URLs
        text = re.sub(
            r'!\[[^\]]*\]\(data:image/[^;]+;base64,[^\)]+\)',
            '[Image attached]',
            text
        )
        text = re.sub(
            r'data:image/[^;]+;base64,[A-Za-z0-9+/=]{100,}',
            '[Image attached]',
            text
        )
        
        normalized = " ".join(text.split())
        chunks = []
        start = 0
        length = len(normalized)
        while start < length:
            end = min(start + max_chars, length)
            if end < length:
                cut = normalized.rfind(" ", start, end)
                if cut > start + 100:
                    end = cut
            chunk = normalized[start:end].strip()
            if chunk:
                chunks.append(chunk)
            if end >= length:
                break
            start = max(0, end - overlap)
        return chunks

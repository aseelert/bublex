"""
Log Streamer for Python Logger Output
======================================

Captures Python logger output and streams it via SSE for real-time monitoring.
"""
import json
import asyncio
import logging
import re
from typing import List, Any
from datetime import datetime
from collections import deque

# Query strings of logged URLs (access log, HTTP client) can hold search words or note text: the log view (an API
# endpoint too) shows the path only, "/api/search?…".
_QUERY = re.compile(r"(/[^\s?\"']*)\?[^\s\"']*=[^\s\"']*")


def redact_urls(message: str) -> str:
    return _QUERY.sub(r"\1?…", message)


# Store recent log messages (last 1000)
LOG_MESSAGES: deque = deque(maxlen=1000)
# SSE subscribers for live streaming
LOG_SSE_SUBSCRIBERS: List[Any] = []


class LogStreamHandler(logging.Handler):
    """Custom logging handler that captures log messages for streaming."""
    
    def emit(self, record):
        """Emit a log record."""
        try:
            # Format the log message
            log_entry = {
                "timestamp": datetime.utcnow().isoformat(),
                "level": record.levelname,
                "logger": record.name,
                "message": redact_urls(self.format(record)),
                "module": record.module,
                "funcName": record.funcName,
                "lineno": record.lineno,
            }
            
            # Add to log store
            LOG_MESSAGES.append(log_entry)
            
            # Broadcast to SSE subscribers (non-blocking)
            if LOG_SSE_SUBSCRIBERS:
                try:
                    message = f"data: {json.dumps(log_entry)}\n\n"
                    # Remove disconnected subscribers
                    active_subscribers = []
                    for subscriber in LOG_SSE_SUBSCRIBERS:
                        try:
                            subscriber.queue.put_nowait(message)
                            active_subscribers.append(subscriber)
                        except asyncio.QueueFull:
                            # Queue full, skip this message
                            active_subscribers.append(subscriber)
                        except Exception:
                            pass  # Subscriber disconnected
                    LOG_SSE_SUBSCRIBERS[:] = active_subscribers
                except Exception:
                    pass  # Don't let logging break the app
        except Exception:
            pass  # Don't let logging break the app


def setup_log_streamer():
    """Set up the log streamer handler."""
    # Get root logger
    root_logger = logging.getLogger()
    
    # Check if handler already exists
    for handler in root_logger.handlers:
        if isinstance(handler, LogStreamHandler):
            return  # Already set up
    
    # Create and add handler
    handler = LogStreamHandler()
    handler.setFormatter(logging.Formatter(
        '%(asctime)s - %(name)s - %(levelname)s - %(message)s'
    ))
    handler.setLevel(logging.DEBUG)  # Capture all log levels
    root_logger.addHandler(handler)
    root_logger.setLevel(logging.DEBUG)
    
    # Also capture uvicorn loggers explicitly
    uvicorn_access = logging.getLogger("uvicorn.access")
    uvicorn_error = logging.getLogger("uvicorn.error")
    uvicorn = logging.getLogger("uvicorn")
    
    for logger in [uvicorn_access, uvicorn_error, uvicorn]:
        logger.setLevel(logging.DEBUG)
        logger.addHandler(handler)


def get_recent_logs(limit: int = 100) -> List[dict]:
    """Get recent log messages."""
    return list(LOG_MESSAGES)[-limit:]


def clear_logs():
    """Clear all stored log messages."""
    LOG_MESSAGES.clear()

"""
Frontend Log Streamer
=====================

Captures frontend console logs sent from the browser and stores them for monitoring.
Similar to log_streamer.py but for frontend/browser logs.
"""
import json
import asyncio
from typing import List, Any
from datetime import datetime
from collections import deque

# Store recent frontend log messages (last 1000)
FRONTEND_LOG_MESSAGES: deque = deque(maxlen=1000)
# SSE subscribers for live streaming
FRONTEND_LOG_SSE_SUBSCRIBERS: List[Any] = []


def add_frontend_log(log_entry: dict):
    """
    Add a frontend log entry to the store and broadcast to subscribers.
    
    Args:
        log_entry: Dictionary containing log data from frontend
    """
    try:
        # Ensure timestamp is present
        if 'timestamp' not in log_entry:
            log_entry['timestamp'] = datetime.utcnow().isoformat()
        
        # Add source indicator
        log_entry['source'] = 'frontend'
        
        # Add to log store
        FRONTEND_LOG_MESSAGES.append(log_entry)
        
        # Broadcast to SSE subscribers (non-blocking)
        if FRONTEND_LOG_SSE_SUBSCRIBERS:
            try:
                message = f"data: {json.dumps(log_entry)}\n\n"
                # Remove disconnected subscribers
                active_subscribers = []
                for subscriber in FRONTEND_LOG_SSE_SUBSCRIBERS:
                    try:
                        subscriber.queue.put_nowait(message)
                        active_subscribers.append(subscriber)
                    except asyncio.QueueFull:
                        # Queue full, skip this message
                        active_subscribers.append(subscriber)
                    except Exception:
                        pass  # Subscriber disconnected
                FRONTEND_LOG_SSE_SUBSCRIBERS[:] = active_subscribers
            except Exception:
                pass  # Don't let logging break the app
    except Exception:
        pass  # Don't let logging break the app


def get_recent_frontend_logs(limit: int = 100) -> List[dict]:
    """Get recent frontend log messages."""
    return list(FRONTEND_LOG_MESSAGES)[-limit:]


def clear_frontend_logs():
    """Clear all stored frontend log messages."""
    FRONTEND_LOG_MESSAGES.clear()
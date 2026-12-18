"""
Request Logger Middleware
==========================

Middleware to capture and log all incoming requests and responses for debugging.
Stores recent requests in memory for streaming via SSE endpoint.
"""
import json
import time
import logging
import asyncio
from typing import List, Dict, Any, Optional
from collections import deque
from datetime import datetime
from fastapi import Request, Response
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import StreamingResponse

logger = logging.getLogger(__name__)

# In-memory storage for recent requests (last 500 requests to reduce memory)
REQUEST_LOG: deque = deque(maxlen=500)
# SSE subscribers (for live streaming) - limit to prevent memory issues
SSE_SUBSCRIBERS: List[Any] = []
MAX_SUBSCRIBERS = 10  # Limit concurrent SSE connections


class RequestLoggerMiddleware(BaseHTTPMiddleware):
    """Middleware to log all requests and responses with detailed error information."""
    
    async def dispatch(self, request: Request, call_next):
        # Skip logging for the log stream endpoint itself and health checks
        if request.url.path in ["/api/debug/logs/stream", "/api/debug/frontend-logs/stream", "/health", "/"]:
            return await call_next(request)
        # Single-port mode: pages and files of the web UI are not API calls (one page load is about 60 files)
        from app import frontend_static
        if frontend_static.serves(request.url.path):
            return await call_next(request)
        
        start_time = time.time()
        
        # Get query parameters
        query_params = dict(request.query_params)
        
        # Get request headers (useful for debugging)
        headers = dict(request.headers)
        
        # Do NOT read request.body() here. With Starlette BaseHTTPMiddleware, the body
        # stream can only be read once. Reading it here consumes the stream, so the route
        # handler gets no body and the request can hang or fail (e.g. POST /api/product-highlights).
        # Log that a body may be present via content-length for POST/PUT/PATCH.
        request_body = None
        if request.method in ["POST", "PUT", "PATCH"]:
            cl = headers.get("content-length")
            request_body = f"(body not read; content-length={cl})" if cl else "(body not read)"
        
        # Process request
        error_details = None
        try:
            response = await call_next(request)
        except Exception as e:
            # Log the exception with full traceback
            import traceback
            duration_ms = (time.time() - start_time) * 1000
            error_details = {
                "error": str(e),
                "type": type(e).__name__,
                "traceback": traceback.format_exc()
            }
            log_entry = {
                "timestamp": datetime.utcnow().isoformat(),
                "method": request.method,
                "path": str(request.url.path),
                "query_params": query_params,
                "headers": {k: v for k, v in headers.items() if k.lower() not in ['authorization', 'cookie']},
                "status_code": 500,
                "duration_ms": round(duration_ms, 2),
                "request_body": request_body,
                "error": error_details,
                "client_ip": request.client.host if request.client else None,
            }
            REQUEST_LOG.append(log_entry)
            logger.error(f"Request failed: {request.method} {request.url.path}", exc_info=True)
            raise
        
        # Calculate duration
        duration_ms = (time.time() - start_time) * 1000
        
        # Create detailed log entry
        log_entry = {
            "timestamp": datetime.utcnow().isoformat(),
            "method": request.method,
            "path": str(request.url.path),
            "query_params": query_params,
            "headers": {k: v for k, v in headers.items() if k.lower() not in ['authorization', 'cookie']},
            "status_code": response.status_code,
            "duration_ms": round(duration_ms, 2),
            "request_body": request_body,
            "client_ip": request.client.host if request.client else None,
        }
        
        # Add warning for slow requests
        if duration_ms > 1000:
            log_entry["warning"] = f"Slow request: {duration_ms}ms"
            logger.warning(f"Slow request: {request.method} {request.url.path} took {duration_ms}ms")
        
        # Add error indicator for non-2xx responses
        if response.status_code >= 400:
            log_entry["error_status"] = True
            logger.warning(f"Error response: {request.method} {request.url.path} returned {response.status_code}")
        
        # Add to log
        REQUEST_LOG.append(log_entry)
        
        # Broadcast to SSE subscribers (non-blocking, fire-and-forget)
        if SSE_SUBSCRIBERS:
            try:
                message = f"data: {json.dumps(log_entry)}\n\n"
                # Remove disconnected subscribers
                active_subscribers = []
                for subscriber in SSE_SUBSCRIBERS:
                    try:
                        # Try to put message, but don't wait if queue is full
                        subscriber.queue.put_nowait(message)
                        active_subscribers.append(subscriber)
                    except asyncio.QueueFull:
                        # Queue full, skip this message for this subscriber
                        active_subscribers.append(subscriber)
                    except Exception:
                        pass  # Subscriber disconnected, remove it
                SSE_SUBSCRIBERS[:] = active_subscribers
            except Exception as e:
                # Don't let logging break the request
                logger.debug(f"Failed to broadcast log: {e}")
        
        return response


async def get_recent_logs(limit: int = 100) -> List[Dict[str, Any]]:
    """Get recent request logs."""
    return list(REQUEST_LOG)[-limit:]


async def clear_logs():
    """Clear all stored logs."""
    REQUEST_LOG.clear()

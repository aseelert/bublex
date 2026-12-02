"""
Debug API Endpoints
==================

Endpoints for debugging and monitoring the FastAPI application.
"""
import json
import asyncio
from typing import List
from pathlib import Path
from fastapi import APIRouter, Query, Request
from fastapi.responses import StreamingResponse
from starlette.responses import JSONResponse

from app.middleware.log_streamer import (
    get_recent_logs,
    clear_logs,
    LOG_SSE_SUBSCRIBERS,
    setup_log_streamer,
)
from app.middleware.frontend_log_streamer import (
    add_frontend_log,
    get_recent_frontend_logs,
    clear_frontend_logs,
    FRONTEND_LOG_SSE_SUBSCRIBERS,
)
from app.logging_config import LOGS_DIR, APP_LOG_FILE, UVICORN_LOG_FILE

router = APIRouter()

# Set up log streamer on module import
setup_log_streamer()


class SSESubscriber:
    """Simple queue-based SSE subscriber."""
    def __init__(self):
        self.queue = asyncio.Queue(maxsize=100)  # Limit queue size to prevent memory issues
    
    async def put(self, message: str):
        """Add message to queue."""
        await self.queue.put(message)
    
    async def get(self):
        """Get message from queue."""
        return await self.queue.get()


@router.get("/debug/logs")
async def get_logs(limit: int = 100):
    """
    Get recent Python logger output messages.
    
    Args:
        limit: Maximum number of log messages to return (default: 100)
    """
    logs = get_recent_logs(limit)
    return {
        "count": len(logs),
        "logs": logs,
    }


@router.delete("/debug/logs")
async def delete_logs():
    """Clear all stored log messages."""
    clear_logs()
    return {"message": "Logs cleared"}


@router.get("/debug/logs/stream")
async def stream_logs():
    """
    Stream Python logger output in real-time using Server-Sent Events (SSE).
    
    This endpoint streams all log messages from uvicorn, FastAPI, and application loggers.
    """
    # Limit concurrent connections
    if len(LOG_SSE_SUBSCRIBERS) >= 10:
        return JSONResponse(
            status_code=503,
            content={"error": "Too many concurrent connections. Maximum 10 allowed."}
        )
    
    subscriber = SSESubscriber()
    LOG_SSE_SUBSCRIBERS.append(subscriber)
    
    async def event_generator():
        try:
            # Send initial connection message
            yield "data: " + json.dumps({"type": "connected", "message": "Live log stream started"}) + "\n\n"
            
            # Send recent logs first
            recent_logs = get_recent_logs(50)
            for log in recent_logs:
                yield "data: " + json.dumps(log) + "\n\n"
            
            # Keep connection alive and stream new logs
            while True:
                try:
                    # Wait for new message with timeout
                    message = await asyncio.wait_for(subscriber.get(), timeout=30.0)
                    yield message
                except asyncio.TimeoutError:
                    # Send keepalive
                    yield ": keepalive\n\n"
                except Exception as e:
                    # Connection error, break loop
                    break
        except asyncio.CancelledError:
            # Client disconnected
            pass
        finally:
            # Remove subscriber when done
            if subscriber in LOG_SSE_SUBSCRIBERS:
                LOG_SSE_SUBSCRIBERS.remove(subscriber)
    
    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",  # Disable buffering in nginx
        }
    )


@router.get("/debug/log-files")
async def get_log_files():
    """
    Get information about available log files.
    
    Returns paths and sizes of log files.
    """
    log_files = []
    
    if APP_LOG_FILE.exists():
        log_files.append({
            "name": "Application Log",
            "path": str(APP_LOG_FILE),
            "size": APP_LOG_FILE.stat().st_size,
            "type": "app"
        })
    
    if UVICORN_LOG_FILE.exists():
        log_files.append({
            "name": "Uvicorn Server Log",
            "path": str(UVICORN_LOG_FILE),
            "size": UVICORN_LOG_FILE.stat().st_size,
            "type": "uvicorn"
        })
    
    return {
        "logs_dir": str(LOGS_DIR),
        "files": log_files
    }


@router.get("/debug/log-file/{log_type}")
async def get_log_file_content(
    log_type: str,
    lines: int = Query(default=100, description="Number of lines to return from end of file")
):
    """
    Get the last N lines from a log file (like tail -n).
    
    Args:
        log_type: Type of log file ('app' or 'uvicorn')
        lines: Number of lines to return from the end (default: 100)
    """
    if log_type == "app":
        log_file = APP_LOG_FILE
    elif log_type == "uvicorn":
        log_file = UVICORN_LOG_FILE
    else:
        return JSONResponse(
            status_code=400,
            content={"error": f"Invalid log type: {log_type}. Use 'app' or 'uvicorn'"}
        )
    
    if not log_file.exists():
        return JSONResponse(
            status_code=404,
            content={"error": f"Log file not found: {log_file}"}
        )
    
    try:
        # Read last N lines efficiently
        with open(log_file, 'r', encoding='utf-8') as f:
            # Read all lines and get last N
            all_lines = f.readlines()
            last_lines = all_lines[-lines:] if len(all_lines) > lines else all_lines
        
        return {
            "log_type": log_type,
            "file": str(log_file),
            "total_lines": len(all_lines),
            "returned_lines": len(last_lines),
            "content": "".join(last_lines)
        }
    except Exception as e:
        return JSONResponse(
            status_code=500,
            content={"error": f"Failed to read log file: {str(e)}"}
        )


@router.post("/debug/frontend-logs")
async def receive_frontend_logs(request: Request):
    """
    Receive frontend console logs from the browser.
    
    Expects JSON body with:
        {
            "logs": [
                {
                    "timestamp": "2024-01-01T12:00:00.000Z",
                    "level": "log|info|warn|error|debug",
                    "message": "Log message",
                    "args": [...],
                    "stack": "..." (optional, for errors)
                }
            ]
        }
    """
    try:
        data = await request.json()
        logs = data.get('logs', [])
        
        for log_entry in logs:
            add_frontend_log(log_entry)
        
        return {"message": f"Received {len(logs)} frontend log(s)"}
    except Exception as e:
        return JSONResponse(
            status_code=400,
            content={"error": f"Failed to process frontend logs: {str(e)}"}
        )


@router.get("/debug/frontend-logs")
async def get_frontend_logs(limit: int = Query(default=100, description="Number of logs to return")):
    """
    Get recent frontend console logs.
    
    Args:
        limit: Maximum number of log messages to return (default: 100)
    """
    logs = get_recent_frontend_logs(limit)
    return {
        "count": len(logs),
        "logs": logs,
    }


@router.delete("/debug/frontend-logs")
async def delete_frontend_logs():
    """Clear all stored frontend log messages."""
    clear_frontend_logs()
    return {"message": "Frontend logs cleared"}


@router.get("/debug/frontend-logs/stream")
async def stream_frontend_logs():
    """
    Stream frontend console logs in real-time using Server-Sent Events (SSE).
    
    This endpoint streams all console.log, console.error, etc. from the browser.
    """
    # Limit concurrent connections
    if len(FRONTEND_LOG_SSE_SUBSCRIBERS) >= 10:
        return JSONResponse(
            status_code=503,
            content={"error": "Too many concurrent connections. Maximum 10 allowed."}
        )
    
    subscriber = SSESubscriber()
    FRONTEND_LOG_SSE_SUBSCRIBERS.append(subscriber)
    
    async def event_generator():
        try:
            # Send initial connection message
            yield "data: " + json.dumps({"type": "connected", "message": "Live frontend log stream started"}) + "\n\n"
            
            # Send recent logs first
            recent_logs = get_recent_frontend_logs(50)
            for log in recent_logs:
                yield "data: " + json.dumps(log) + "\n\n"
            
            # Keep connection alive and stream new logs
            while True:
                try:
                    # Wait for new message with timeout
                    message = await asyncio.wait_for(subscriber.get(), timeout=30.0)
                    yield message
                except asyncio.TimeoutError:
                    # Send keepalive
                    yield ": keepalive\n\n"
                except Exception as e:
                    # Connection error, break loop
                    break
        except asyncio.CancelledError:
            # Client disconnected
            pass
        finally:
            # Remove subscriber when done
            if subscriber in FRONTEND_LOG_SSE_SUBSCRIBERS:
                FRONTEND_LOG_SSE_SUBSCRIBERS.remove(subscriber)
    
    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",  # Disable buffering in nginx
        }
    )

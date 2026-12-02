"""
Log Cleanup Service
===================

Background service that automatically cleans up old log entries.
Runs every 4 hours to keep only the last 8 hours of logs.
"""

import re
import logging
from datetime import datetime, timedelta
from pathlib import Path
from typing import Dict, Optional

from app.config import LOGS_DIR

logger = logging.getLogger(__name__)

# Log file paths
APP_LOG_FILE = LOGS_DIR / "app.log"
UVICORN_LOG_FILE = LOGS_DIR / "uvicorn.log"

# Time threshold: 8 hours
TIME_THRESHOLD_HOURS = 8


def parse_log_timestamp(line: str) -> Optional[datetime]:
    """
    Extract timestamp from a log line.
    
    Expected format: 2026-01-30 14:47:12 - ...
    
    Args:
        line: Log line to parse
        
    Returns:
        datetime object if timestamp found, None otherwise
    """
    # Match timestamp at start of line: YYYY-MM-DD HH:MM:SS
    match = re.match(r'^(\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2})', line)
    if match:
        try:
            return datetime.strptime(match.group(1), '%Y-%m-%d %H:%M:%S')
        except ValueError:
            return None
    return None


def cleanup_log_file(log_file: Path, hours: int = TIME_THRESHOLD_HOURS) -> Dict:
    """
    Remove log entries older than specified hours from a log file.
    
    Args:
        log_file: Path to the log file
        hours: Number of hours to keep (default: 8)
        
    Returns:
        Dictionary with cleanup statistics
    """
    if not log_file.exists():
        return {
            "file": str(log_file),
            "status": "not_found",
            "lines_before": 0,
            "lines_after": 0,
            "lines_removed": 0
        }
    
    # Calculate cutoff time
    cutoff_time = datetime.now() - timedelta(hours=hours)
    
    # Read all lines
    try:
        with open(log_file, 'r', encoding='utf-8') as f:
            lines = f.readlines()
    except Exception as e:
        logger.error(f"Error reading log file {log_file}: {e}")
        return {
            "file": str(log_file),
            "status": "error",
            "error": str(e),
            "lines_before": 0,
            "lines_after": 0,
            "lines_removed": 0
        }
    
    lines_before = len(lines)
    
    # Filter lines: keep only those within the time threshold
    filtered_lines = []
    current_timestamp = None
    
    for line in lines:
        timestamp = parse_log_timestamp(line)
        
        # If line has timestamp, update current_timestamp
        if timestamp:
            current_timestamp = timestamp
        
        # Keep line if:
        # 1. It has a recent timestamp, OR
        # 2. It's a continuation line (no timestamp) and the last timestamp was recent
        if current_timestamp and current_timestamp >= cutoff_time:
            filtered_lines.append(line)
    
    lines_after = len(filtered_lines)
    lines_removed = lines_before - lines_after
    
    # Write filtered lines back to file
    try:
        with open(log_file, 'w', encoding='utf-8') as f:
            f.writelines(filtered_lines)
        
        return {
            "file": str(log_file),
            "status": "success",
            "lines_before": lines_before,
            "lines_after": lines_after,
            "lines_removed": lines_removed,
            "cutoff_time": cutoff_time.strftime('%Y-%m-%d %H:%M:%S')
        }
    except Exception as e:
        logger.error(f"Error writing log file {log_file}: {e}")
        return {
            "file": str(log_file),
            "status": "error",
            "error": str(e),
            "lines_before": lines_before,
            "lines_after": lines_after,
            "lines_removed": lines_removed
        }


def cleanup_all_logs() -> Dict:
    """
    Clean up all log files (app.log and uvicorn.log).
    
    Returns:
        Dictionary with cleanup results for all files
    """
    logger.info(f"Starting log cleanup - keeping last {TIME_THRESHOLD_HOURS} hours")
    
    results = {
        "app_log": cleanup_log_file(APP_LOG_FILE),
        "uvicorn_log": cleanup_log_file(UVICORN_LOG_FILE)
    }
    
    # Log summary
    for log_name, result in results.items():
        if result['status'] == 'success':
            logger.info(
                f"Log cleanup completed for {log_name}: "
                f"removed {result['lines_removed']} lines "
                f"({result['lines_before']} -> {result['lines_after']})"
            )
        elif result['status'] == 'error':
            logger.error(f"Log cleanup failed for {log_name}: {result.get('error', 'Unknown error')}")
        elif result['status'] == 'not_found':
            logger.warning(f"Log file not found: {log_name}")
    
    return results
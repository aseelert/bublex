"""
Log Cleanup Script
==================

This script removes log entries older than 8 hours from app.log and uvicorn.log.
It reads each log file, filters out old entries, and rewrites the file with only recent logs.

Can be run manually or scheduled via cron/systemd timer.

Usage:
    python backend/scripts/cleanup_old_logs.py
"""

import re
import sys
from datetime import datetime, timedelta
from pathlib import Path

# Add parent directory to path to import app modules
sys.path.insert(0, str(Path(__file__).parent.parent.parent))

from backend.app.config import BASE_DIR

# Log file paths
LOGS_DIR = BASE_DIR / "logs"
APP_LOG_FILE = LOGS_DIR / "app.log"
UVICORN_LOG_FILE = LOGS_DIR / "uvicorn.log"

# Time threshold: 8 hours
TIME_THRESHOLD_HOURS = 8


def parse_log_timestamp(line: str) -> datetime | None:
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


def cleanup_log_file(log_file: Path, hours: int = TIME_THRESHOLD_HOURS) -> dict:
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
        return {
            "file": str(log_file),
            "status": "error",
            "error": str(e),
            "lines_before": lines_before,
            "lines_after": lines_after,
            "lines_removed": lines_removed
        }


def main():
    """Main function to cleanup both log files."""
    print(f"Log Cleanup Script - Keeping last {TIME_THRESHOLD_HOURS} hours")
    print("=" * 60)
    
    # Cleanup app.log
    print(f"\nCleaning up {APP_LOG_FILE}...")
    app_result = cleanup_log_file(APP_LOG_FILE)
    print(f"  Status: {app_result['status']}")
    if app_result['status'] == 'success':
        print(f"  Lines before: {app_result['lines_before']}")
        print(f"  Lines after: {app_result['lines_after']}")
        print(f"  Lines removed: {app_result['lines_removed']}")
        print(f"  Cutoff time: {app_result['cutoff_time']}")
    elif app_result['status'] == 'error':
        print(f"  Error: {app_result.get('error', 'Unknown error')}")
    elif app_result['status'] == 'not_found':
        print(f"  File not found")
    
    # Cleanup uvicorn.log
    print(f"\nCleaning up {UVICORN_LOG_FILE}...")
    uvicorn_result = cleanup_log_file(UVICORN_LOG_FILE)
    print(f"  Status: {uvicorn_result['status']}")
    if uvicorn_result['status'] == 'success':
        print(f"  Lines before: {uvicorn_result['lines_before']}")
        print(f"  Lines after: {uvicorn_result['lines_after']}")
        print(f"  Lines removed: {uvicorn_result['lines_removed']}")
        print(f"  Cutoff time: {uvicorn_result['cutoff_time']}")
    elif uvicorn_result['status'] == 'error':
        print(f"  Error: {uvicorn_result.get('error', 'Unknown error')}")
    elif uvicorn_result['status'] == 'not_found':
        print(f"  File not found")
    
    print("\n" + "=" * 60)
    print("Cleanup complete!")
    
    # Return exit code based on results
    if app_result['status'] == 'error' or uvicorn_result['status'] == 'error':
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
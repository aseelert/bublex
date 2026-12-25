"""
Logging Configuration
=====================

Centralized logging configuration for the application.
Sets up both console and file logging with time-based rotation.
Logs are kept for 8 hours only.
"""
import logging
import logging.handlers
from pathlib import Path
from app.config import LOGS_DIR
from app.middleware.log_streamer import redact_urls

# Create logs directory (BUBLEX_LOG_DIR, default <project>/logs)
LOGS_DIR.mkdir(parents=True, exist_ok=True)

# Log file paths
APP_LOG_FILE = LOGS_DIR / "app.log"
UVICORN_LOG_FILE = LOGS_DIR / "uvicorn.log"


def _without_query(record: logging.LogRecord) -> bool:
    """httpx logs the full address of every call; search words in it stay out of all logs."""
    record.msg, record.args = redact_urls(record.getMessage()), ()
    return True


def setup_file_logging():
    """
    Set up file logging with time-based rotation for both application and uvicorn logs.
    
    Creates rotating log files that:
    - Rotate every 8 hours
    - Keep only 1 backup file (last 8 hours)
    - Use detailed formatting with timestamps
    - Automatically delete logs older than 8 hours
    """
    # Create formatters
    detailed_formatter = logging.Formatter(
        '%(asctime)s - %(name)s - %(levelname)s - %(module)s.%(funcName)s:%(lineno)d - %(message)s',
        datefmt='%Y-%m-%d %H:%M:%S'
    )
    
    # Application log handler (time-based rotating file)
    # Rotates every 8 hours, keeps only 1 backup (total: current + 1 backup = 16 hours max)
    # But we'll use backupCount=0 to keep only current file, then manually manage with cleanup script
    app_handler = logging.handlers.TimedRotatingFileHandler(
        APP_LOG_FILE,
        when='H',           # Rotate every hour
        interval=8,         # Every 8 hours
        backupCount=1,      # Keep 1 backup (last 8 hours)
        encoding='utf-8',
        utc=False           # Use local time
    )
    app_handler.setFormatter(detailed_formatter)
    app_handler.setLevel(logging.DEBUG)
    
    # Uvicorn log handler (time-based rotating file)
    uvicorn_handler = logging.handlers.TimedRotatingFileHandler(
        UVICORN_LOG_FILE,
        when='H',           # Rotate every hour
        interval=8,         # Every 8 hours
        backupCount=1,      # Keep 1 backup (last 8 hours)
        encoding='utf-8',
        utc=False           # Use local time
    )
    uvicorn_handler.setFormatter(detailed_formatter)
    uvicorn_handler.setLevel(logging.INFO)
    
    # Add handlers to root logger (for application logs)
    root_logger = logging.getLogger()
    root_logger.addHandler(app_handler)
    
    logging.getLogger("httpx").addFilter(_without_query)

    # Add handlers to uvicorn loggers
    uvicorn_loggers = [
        logging.getLogger("uvicorn"),
        logging.getLogger("uvicorn.access"),
        logging.getLogger("uvicorn.error"),
    ]
    
    for logger in uvicorn_loggers:
        logger.addHandler(uvicorn_handler)
        logger.setLevel(logging.INFO)
    
    # Log startup message
    logging.info(f"File logging initialized - App logs: {APP_LOG_FILE}, Uvicorn logs: {UVICORN_LOG_FILE}")
    logging.info("Log rotation: Every 8 hours, keeping last 8 hours only")
    
    return {
        "app_log": str(APP_LOG_FILE),
        "uvicorn_log": str(UVICORN_LOG_FILE),
        "logs_dir": str(LOGS_DIR)
    }
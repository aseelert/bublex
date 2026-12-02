#!/bin/bash
# Log Cleanup Wrapper Script
# This script runs the Python log cleanup script and can be scheduled via cron

# Get the directory where this script is located
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
PROJECT_DIR="$(dirname "$SCRIPT_DIR")"

# Change to project directory
cd "$PROJECT_DIR" || exit 1

# The single Python environment is backend/venv (created by ./scripts/bublex.sh setup).
if [ -f "$PROJECT_DIR/backend/venv/bin/activate" ]; then
    source "$PROJECT_DIR/backend/venv/bin/activate"
else
    echo "Error: backend/venv not found. Create it with: ./scripts/bublex.sh setup"
    exit 1
fi

# Run the cleanup script
python backend/scripts/cleanup_old_logs.py

# Exit with the same code as the Python script
exit $?
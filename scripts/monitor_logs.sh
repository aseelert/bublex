#!/bin/bash
# Wrapper script to run monitor_logs.py with virtual environment activated

# Get the directory where this script is located
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
PROJECT_ROOT="$( cd "$SCRIPT_DIR/.." && pwd )"

# The single Python environment is backend/venv (created by ./scripts/bublex.sh setup).
if [ -x "$PROJECT_ROOT/backend/venv/bin/activate" ] || [ -f "$PROJECT_ROOT/backend/venv/bin/activate" ]; then
    source "$PROJECT_ROOT/backend/venv/bin/activate"
else
    echo "Error: Virtual environment not found at $PROJECT_ROOT/backend/venv"
    echo "Create it with: ./scripts/bublex.sh setup"
    exit 1
fi

# Activate virtual environment and run the script
python "$SCRIPT_DIR/monitor_logs.py" "$@"
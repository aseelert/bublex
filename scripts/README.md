# Scripts Directory

This directory contains utility scripts for the Bublex project.

## 📋 Available Scripts

### 🔍 monitor_logs.sh / monitor_logs.py
Real-time log monitoring with color-coded output.

**Usage:**
```bash
# Using the shell wrapper (automatically activates venv)
./scripts/monitor_logs.sh

# With options
./scripts/monitor_logs.sh --level ERROR
./scripts/monitor_logs.sh --file app.log
./scripts/monitor_logs.sh --grep "database"
```

**Features:**
- Color-coded log levels (ERROR=red, WARNING=yellow, INFO=green, DEBUG=blue)
- Real-time updates (like `tail -f`)
- Multiple file monitoring
- Filter by log level or keyword
- Timestamps in local timezone

**Options:**
- `--file, -f`: Monitor specific log file
- `--level, -l`: Filter by log level (DEBUG, INFO, WARNING, ERROR, CRITICAL)
- `--grep, -g`: Filter by keyword (case-insensitive)
- `--logs-dir`: Specify logs directory (default: logs/)

### 💾 backup_databases.py
Automated database backup script (runs daily via scheduler).

**Location:** `backend/scripts/backup_databases.py`

### 📊 populate_product_highlights.py
Populate product highlights database table.

**Location:** `backend/scripts/populate_product_highlights.py`

## 🐍 Python Virtual Environment

**IMPORTANT:** All Python scripts in this project should be run within the virtual environment.

### Setup Virtual Environment (First Time)
```bash
# Create venv
python3 -m venv venv

# Activate it
source venv/bin/activate

# Install dependencies
pip install -r backend/requirements.txt
```

### Using Scripts with Virtual Environment

**Option 1: Use Shell Wrappers (Recommended)**
Shell wrapper scripts (*.sh) automatically activate the venv:
```bash
./scripts/monitor_logs.sh
```

**Option 2: Manual Activation**
```bash
# Activate venv first
source venv/bin/activate

# Then run Python script
python scripts/monitor_logs.py
```

**Option 3: One-liner**
```bash
source venv/bin/activate && python scripts/monitor_logs.py
```

## 📝 Creating New Scripts

When creating new Python scripts:

1. **Create the Python script** (e.g., `my_script.py`)
2. **Create a shell wrapper** (e.g., `my_script.sh`):
   ```bash
   #!/bin/bash
   SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"
   PROJECT_ROOT="$( cd "$SCRIPT_DIR/.." && pwd )"
   
   # Activate venv
   source "$PROJECT_ROOT/venv/bin/activate"
   
   # Run script
   python "$SCRIPT_DIR/my_script.py" "$@"
   ```
3. **Make it executable**: `chmod +x scripts/my_script.sh`
4. **Use the wrapper**: `./scripts/my_script.sh`

## 🔧 Troubleshooting

### "Virtual environment not found"
```bash
# Create the venv
python3 -m venv venv

# Activate and install dependencies
source venv/bin/activate
pip install -r backend/requirements.txt
```

### "Permission denied"
```bash
# Make script executable
chmod +x scripts/script_name.sh
```

### "Module not found"
```bash
# Make sure venv is activated and dependencies are installed
source venv/bin/activate
pip install -r backend/requirements.txt
```

## 📚 Additional Resources

- Main project README: `../README.md`
- Backend documentation: `../backend/README.md`
- API documentation: `../docs/API.md`
- Setup instructions: `../docs/SETUP_INSTRUCTIONS.md`
#!/usr/bin/env python3
"""
Real-time Log Monitor
=====================

Monitors log files in the logs/ directory and displays new entries in real-time.
Similar to 'tail -f' but with color-coded output and filtering options.

Usage:
    python scripts/monitor_logs.py                    # Monitor all logs
    python scripts/monitor_logs.py --file app.log     # Monitor specific file
    python scripts/monitor_logs.py --level ERROR      # Filter by log level
    python scripts/monitor_logs.py --grep "database"  # Filter by keyword

Features:
    - Color-coded output (ERROR=red, WARNING=yellow, INFO=green, DEBUG=blue)
    - Real-time updates (follows log files like 'tail -f')
    - Multiple file monitoring
    - Log level filtering
    - Keyword search/grep
    - Timestamps in local timezone
"""
import os
import sys
import time
import argparse
from pathlib import Path
from datetime import datetime
from typing import List, Optional

# ANSI color codes
class Colors:
    RED = '\033[91m'
    YELLOW = '\033[93m'
    GREEN = '\033[92m'
    BLUE = '\033[94m'
    CYAN = '\033[96m'
    MAGENTA = '\033[95m'
    BOLD = '\033[1m'
    RESET = '\033[0m'
    GRAY = '\033[90m'

def colorize_log_level(line: str) -> str:
    """Add color to log lines based on log level."""
    if 'ERROR' in line or 'CRITICAL' in line:
        return f"{Colors.RED}{line}{Colors.RESET}"
    elif 'WARNING' in line:
        return f"{Colors.YELLOW}{line}{Colors.RESET}"
    elif 'INFO' in line:
        return f"{Colors.GREEN}{line}{Colors.RESET}"
    elif 'DEBUG' in line:
        return f"{Colors.BLUE}{line}{Colors.RESET}"
    else:
        return line

def should_display_line(line: str, level_filter: Optional[str], grep_filter: Optional[str]) -> bool:
    """Check if line should be displayed based on filters."""
    if level_filter and level_filter.upper() not in line:
        return False
    if grep_filter and grep_filter.lower() not in line.lower():
        return False
    return True

def follow_file(filepath: Path, level_filter: Optional[str] = None, grep_filter: Optional[str] = None):
    """
    Follow a log file and print new lines in real-time.
    Similar to 'tail -f' command.
    """
    try:
        with open(filepath, 'r') as file:
            # Go to end of file
            file.seek(0, 2)
            
            print(f"{Colors.CYAN}{Colors.BOLD}[Monitoring: {filepath.name}]{Colors.RESET}")
            
            while True:
                line = file.readline()
                if line:
                    line = line.rstrip()
                    if should_display_line(line, level_filter, grep_filter):
                        colored_line = colorize_log_level(line)
                        timestamp = datetime.now().strftime("%H:%M:%S")
                        print(f"{Colors.GRAY}[{timestamp}]{Colors.RESET} {colored_line}")
                else:
                    time.sleep(0.1)  # Wait a bit before checking again
    except KeyboardInterrupt:
        print(f"\n{Colors.YELLOW}Stopped monitoring {filepath.name}{Colors.RESET}")
    except FileNotFoundError:
        print(f"{Colors.RED}Error: File not found: {filepath}{Colors.RESET}")
    except Exception as e:
        print(f"{Colors.RED}Error: {e}{Colors.RESET}")

def follow_multiple_files(filepaths: List[Path], level_filter: Optional[str] = None, grep_filter: Optional[str] = None):
    """
    Follow multiple log files simultaneously.
    """
    file_handles = {}
    
    try:
        # Open all files and seek to end
        for filepath in filepaths:
            try:
                f = open(filepath, 'r')
                f.seek(0, 2)  # Go to end
                file_handles[filepath] = f
                print(f"{Colors.CYAN}[Monitoring: {filepath.name}]{Colors.RESET}")
            except FileNotFoundError:
                print(f"{Colors.RED}Warning: File not found: {filepath}{Colors.RESET}")
        
        if not file_handles:
            print(f"{Colors.RED}No log files to monitor!{Colors.RESET}")
            return
        
        print(f"{Colors.GREEN}{Colors.BOLD}Monitoring {len(file_handles)} log file(s)...{Colors.RESET}\n")
        
        while True:
            for filepath, file in file_handles.items():
                line = file.readline()
                if line:
                    line = line.rstrip()
                    if should_display_line(line, level_filter, grep_filter):
                        colored_line = colorize_log_level(line)
                        timestamp = datetime.now().strftime("%H:%M:%S")
                        filename = f"{Colors.MAGENTA}[{filepath.name}]{Colors.RESET}"
                        print(f"{Colors.GRAY}[{timestamp}]{Colors.RESET} {filename} {colored_line}")
            
            time.sleep(0.1)
    
    except KeyboardInterrupt:
        print(f"\n{Colors.YELLOW}Stopped monitoring{Colors.RESET}")
    finally:
        # Close all file handles
        for f in file_handles.values():
            f.close()

def main():
    parser = argparse.ArgumentParser(
        description='Real-time log file monitor with color-coded output',
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
Examples:
  %(prog)s                              # Monitor all logs
  %(prog)s --file app.log               # Monitor specific file
  %(prog)s --level ERROR                # Show only ERROR logs
  %(prog)s --grep "database"            # Filter by keyword
  %(prog)s --file app.log --level INFO  # Combine filters
        """
    )
    
    parser.add_argument(
        '--file', '-f',
        type=str,
        help='Specific log file to monitor (default: all files in logs/)'
    )
    
    parser.add_argument(
        '--level', '-l',
        type=str,
        choices=['DEBUG', 'INFO', 'WARNING', 'ERROR', 'CRITICAL'],
        help='Filter by log level'
    )
    
    parser.add_argument(
        '--grep', '-g',
        type=str,
        help='Filter lines containing this keyword (case-insensitive)'
    )
    
    parser.add_argument(
        '--logs-dir',
        type=str,
        default='logs',
        help='Directory containing log files (default: logs/)'
    )
    
    args = parser.parse_args()
    
    # Determine log directory
    logs_dir = Path(args.logs_dir)
    if not logs_dir.exists():
        print(f"{Colors.RED}Error: Logs directory not found: {logs_dir}{Colors.RESET}")
        print(f"{Colors.YELLOW}Make sure you're running this from the project root directory.{Colors.RESET}")
        sys.exit(1)
    
    # Print header
    print(f"\n{Colors.BOLD}{Colors.CYAN}{'='*60}{Colors.RESET}")
    print(f"{Colors.BOLD}{Colors.CYAN}  Real-time Log Monitor{Colors.RESET}")
    print(f"{Colors.BOLD}{Colors.CYAN}{'='*60}{Colors.RESET}\n")
    
    if args.level:
        print(f"{Colors.YELLOW}Filter: Log level = {args.level}{Colors.RESET}")
    if args.grep:
        print(f"{Colors.YELLOW}Filter: Keyword = '{args.grep}'{Colors.RESET}")
    print()
    
    # Determine which files to monitor
    if args.file:
        filepath = logs_dir / args.file
        if not filepath.exists():
            print(f"{Colors.RED}Error: File not found: {filepath}{Colors.RESET}")
            sys.exit(1)
        follow_file(filepath, args.level, args.grep)
    else:
        # Monitor all .log files
        log_files = sorted(logs_dir.glob('*.log'))
        if not log_files:
            print(f"{Colors.RED}No log files found in {logs_dir}{Colors.RESET}")
            sys.exit(1)
        follow_multiple_files(log_files, args.level, args.grep)

if __name__ == '__main__':
    main()
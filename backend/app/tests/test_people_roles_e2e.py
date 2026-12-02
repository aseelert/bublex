"""Runs the People-Roles end-to-end scenario (e2e_people_roles.py) in its own process.

The scenario is a script with its own temp database (it sets DATABASE_URL before importing the
app), so it needs a fresh interpreter; it exits non-zero when any of its checks fails.
"""
import os
import subprocess
import sys

BACKEND = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SCRIPT = os.path.join(os.path.dirname(__file__), "e2e_people_roles.py")


def test_people_roles_end_to_end_scenario_passes():
    result = subprocess.run([sys.executable, SCRIPT], capture_output=True, text=True, cwd=BACKEND)
    assert result.returncode == 0, result.stdout[-3000:] + result.stderr[-1500:]
    assert "0 failed" in result.stdout

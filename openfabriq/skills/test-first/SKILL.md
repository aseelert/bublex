---
name: test-first
description: How to change Bublex code test first, red then green, and show the proof in the pull request. Use before writing or changing any code.
---

# Test first

No code without a test that failed first.

1. **Red.** One small test for one behaviour, named after what should happen. Backend: pytest in `backend/app/tests/` (the fixtures in `conftest.py` give a temporary database; never the real one). Frontend: vitest, `*.test.ts` next to the file.
2. **Watch it fail** for the expected reason: `cd backend && ./venv/bin/python -m pytest -q app/tests/test_x.py::test_y`, or `cd frontend && npx vitest run src/path/file.test.ts`. Keep the end of the output.
3. **Green.** The smallest change that makes it pass.
4. **The whole suite**: the `backend`, `frontend` and `typecheck` commands. A failing test you did not break is named in the pull request.

A bug's first test reproduces the bug and stays as the regression test.

When there is no test to write (a CSS-only layout fix, docs), say so per criterion and use the browser-evidence skill instead.

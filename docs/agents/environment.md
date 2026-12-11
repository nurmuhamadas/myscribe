# Running checks and tooling gotchas

## Backend tests need Postgres

`uv run pytest` talks to a real `myscribe_test` database (`DEFAULT_TEST_DATABASE_URL` in `myscribe-be/tests/conftest.py`, port `5432`).

1. Start it: `docker compose up -d` (the init script creates `myscribe_test`).
2. If another project already holds `5432`, run `POSTGRES_PORT=5433 docker compose up -d` and export `TEST_DATABASE_URL=postgresql+psycopg://myscribe:myscribe@localhost:5433/myscribe_test`.
3. A wall of connection errors means the wrong database is on that port, not a code bug.

Worker tests need a committed-DB fixture: `db_session` rolls back inside a savepoint, so a background session never sees its rows.

## Sandbox

- `pytest` against Postgres, `git` writes (`commit`, `checkout -b`, `push`), `gh`, `uv add` / `uv sync`, and `npx shadcn@latest` need `BypassSandbox: true`.
- Everything else (`ruff`, `pnpm run check|lint|format:check|test`) runs sandboxed.

## Quiet output

Progress spinners flood the context. Use `git push -q`, `gh ... 2>&1 | tail -5`, and `uv sync -q`.

## Dependency drift

`faster-whisper` imports `av` (PyAV) with its own API assumptions, and tests use a fake `Transcriber`. `myscribe-be/tests/test_audio_decoding.py` runs the real decoder; keep `av` bounded in `pyproject.toml` and run that test after any `uv lock --upgrade`.

## Inspecting installed tooling

Inspect configuration read-only: `--help` output, status subcommands (e.g. `graphify hook status`), and `ls` the config dirs (`~/.config/opencode/`, `~/.gemini/config/`). Installer and uninstaller verbs (`graphify install`, `graphify uninstall`, and their platform variants) mutate global agent config, so run them only when asked to install or remove.

# MyScribe

Monorepo containing the FastAPI backend (`myscribe-be/`) and Astro frontend (`myscribe-fe/`).

## Backend (`myscribe-be`)

Requires Python 3.12+ and [uv](https://docs.astral.sh/uv/).

```bash
cd myscribe-be
cp .env.example .env
uv sync
uv run fastapi dev src/myscribe_be/main.py
```

Run tests and linting:

```bash
cd myscribe-be
uv run pytest
uv run ruff check .
uv run ruff format --check .
```

## Frontend (`myscribe-fe`)

Requires Node.js 22+ and pnpm (`pn`).

```bash
cd myscribe-fe
cp .env.example .env
pnpm install
pnpm run dev
```

Run checks, linting, formatting, and build:

```bash
cd myscribe-fe
pnpm run check
pnpm run lint
pnpm run format:check
pnpm run build
```

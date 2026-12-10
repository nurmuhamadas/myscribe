# MyScribe

Monorepo containing the FastAPI backend (`myscribe-be/`) and React + Vite frontend (`myscribe-fe/`).

## Database (Postgres via Docker)

Requires Docker with Compose v2.

```bash
docker compose up -d
```

If port `5432` is already in use locally, override it with `POSTGRES_PORT` (and update `DATABASE_URL` / `TEST_DATABASE_URL` accordingly):

```bash
POSTGRES_PORT=5433 docker compose up -d
```

## Backend (`myscribe-be`)

Requires Python 3.12+ and [uv](https://docs.astral.sh/uv/).

```bash
cd myscribe-be
cp .env.example .env
uv sync
uv run alembic upgrade head
uv run fastapi dev src/myscribe_be/main.py
```

Create a new migration after changing SQLAlchemy models:

```bash
cd myscribe-be
uv run alembic revision --autogenerate -m "describe change"
```

Run tests and linting:

```bash
cd myscribe-be
uv run pytest                      # full suite (requires Postgres)
uv run pytest -m "not integration" # unit tests only (no Postgres needed)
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

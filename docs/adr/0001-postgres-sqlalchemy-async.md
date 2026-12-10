# Use Postgres 18 with SQLAlchemy 2.0 Async and psycopg v3

`myscribe-be` uses PostgreSQL 18 (run locally via Docker Compose) as its relational database, accessed through SQLAlchemy 2.0 in async mode over the `psycopg` v3 driver, with Alembic managing schema migrations. This gives FastAPI end-to-end non-blocking I/O, strong typing via SQLAlchemy 2.0 `Mapped[]` models, and a single driver (`psycopg`) that supports both async application sessions and synchronous tooling when needed.

## Considered Options

- **SQLAlchemy 2.0 sync + `psycopg` v3**: simpler mental model and no async lazy-loading pitfalls, but relies on FastAPI's threadpool for DB calls rather than native async I/O.
- **SQLAlchemy 2.0 async + `asyncpg`**: fast async-only driver, but requires maintaining a second sync driver for any sync scripts or tooling; `psycopg` v3 handles both.
- **SQLModel**: combines Pydantic and SQLAlchemy models for quick CRUD, but adds an extra abstraction layer that is less flexible for complex queries and async patterns.
- **Raw SQL (`psycopg` directly)**: minimal abstraction, but loses ORM typing and Alembic metadata-driven migration autogeneration.

## Consequences

- Endpoints and services must avoid implicit lazy loading on ORM relationships (use explicit eager loading such as `selectinload`/`joinedload`) and call `await db.commit()` explicitly; `get_db()` rolls back on unhandled exceptions.
- `AsyncEngine` and `async_sessionmaker` are owned by FastAPI's `lifespan` and disposed on shutdown.

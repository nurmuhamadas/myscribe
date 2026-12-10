# Coding Standards

Judgement-call conventions for code review across MyScribe. Tool-enforced checks (`ruff`, `tsc`, `eslint`, `prettier`) and architectural decisions ([docs/adr/](docs/adr/)) are not repeated here.

## Domain Language

- Follow [GLOSSARY.md](GLOSSARY.md) across database tables, API routes, schemas, UI copy, component names, and tests. Use **Project**, **Folder**, and **Item**; avoid listed synonyms such as "workspace", "directory", or "file".

## Backend (`myscribe-be/`)

- **Shared router helpers:** Route `IntegrityError` / `UniqueViolation` → `409 Conflict` rollbacks and common `*_or_404` lookups through shared helpers in `src/myscribe_be/routers/_common.py` (or a router-local helper for single-resource routers) rather than repeating commit/rollback blocks per endpoint.
- **Explicit partial updates:** Distinguish omitted fields from explicit `null` using Pydantic's `model_fields_set` on `PATCH` endpoints (e.g., moving a **Folder** to the **Project** root via `parent_id: null`).
- **No N+1 queries:** Compute aggregates such as `folder_count` with SQL subqueries/joins and load hierarchical data with PostgreSQL recursive CTEs rather than per-row queries.

## Frontend (`myscribe-fe/`)

- **Single HTTP boundary:** Send all backend requests through `requestJson` / `requestVoid` in `src/lib/api.ts` so `VITE_API_URL`, headers, and `ApiError` parsing stay consistent across API modules.
- **Shared domain helpers:** Keep case-insensitive alphabetical sorting, name trimming/length validation, and **Folder** tree grouping in shared `src/lib/` modules (`naming.ts`, `folders.ts`) rather than duplicating them across pages and dialogs.
- **Not-found URL handling:** On entity routes (`/projects/:projectId`, `/projects/:projectId/folders/:folderId`), treat both `404` and FastAPI's `422` invalid-UUID response as a clean not-found state with a link back to `/`.
- **Cache consistency on mutations:** After creating, renaming, moving, or deleting a **Project** or **Folder**, invalidate all affected TanStack Query keys (and purge removed **Folder** and descendant detail queries on delete) so the sidebar tree, breadcrumbs, main pane, and `folder_count` stay synchronized.

## Testing

- Test observable behavior at public boundaries: FastAPI HTTP + real PostgreSQL (`async_client` + savepoint-isolated `db_session`) on the backend, and routed React + TanStack Query + shadcn/ui with MSW intercepting only HTTP on the frontend.
- Keep tests independent of internal helpers, private component state, or SQL implementation details.

# Use React, Vite, and shadcn/ui for the Frontend

`myscribe-fe` uses React, Vite, TypeScript, Tailwind CSS v4, shadcn/ui, React Router, and TanStack Query as a single-page application (SPA) communicating directly with the FastAPI backend (`myscribe-be`). MyScribe's core surfaces—interactive **Project** and recursive **Folder** workspaces, modal dialogs, synchronized tree/breadcrumb state, and future audio playback and transcript editing—are stateful client-side workflows that benefit from a unified React runtime, declarative data-fetching cache, and the first-party shadcn/ui component ecosystem.

## Considered Options

- **Astro + Starwind UI (previous choice, superseded ADR 0002)**: HTML-first architecture with zero React runtime overhead, well-suited for content-heavy sites, but increasingly awkward for deeply interactive, stateful application views (recursive trees, synchronized mutations, dialogs, and client-side routing) without falling back to React islands anyway.
- **Next.js (or other SSR React meta-framework)**: provides built-in routing and server rendering, but adds a Node.js BFF/SSR runtime layer that MyScribe does not need since `myscribe-be` already owns the API and persistence.

## Consequences

- `myscribe-fe/` is a Vite + React + TypeScript SPA reading the backend base URL from `VITE_API_URL`, and `myscribe-be` defaults its CORS allowed origins to include Vite's dev server (`http://localhost:5173`).
- Source-owned UI primitives live in `myscribe-fe/src/components/ui/` and are managed via shadcn/ui (`myscribe-fe/components.json`) on top of Tailwind CSS v4 (`myscribe-fe/src/index.css`).
- Client-side navigation is handled by React Router and server state / cache invalidation by TanStack Query.
- Supersedes and removes `docs/adr/0002-starwind-ui-components.md`.

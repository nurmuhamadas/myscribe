# Use Starwind UI for Astro Components

`myscribe-fe` uses Starwind UI as its source-owned component library instead of official shadcn/ui over `@astrojs/react`. Starwind UI provides shadcn-style, Tailwind CSS v4–native `.astro` components with accessible primitives and zero React runtime overhead, keeping the frontend aligned with Astro's HTML-first architecture.

## Considered Options

- **Official shadcn/ui with `@astrojs/react`**: first-party shadcn CLI and full React/Radix ecosystem, but introduces a React runtime and island hydration overhead even for simple static or lightly interactive UI.
- **Custom Tailwind components from scratch**: full control with no extra library conventions, but slows down building accessible interactive primitives (dialogs, menus, forms, focus management).

## Consequences

- Shared UI primitives live in `myscribe-fe/src/components/starwind/` and are managed through the Starwind CLI (`myscribe-fe/starwind.config.json`), with theme tokens in `myscribe-fe/src/styles/starwind.css` (imported via `myscribe-fe/src/styles/global.css`).
- If a future feature requires rich client-side state that outgrows native Astro components and lightweight scripts, a framework island (such as `@astrojs/react`) can still be added selectively for that surface without rewriting the rest of the UI.

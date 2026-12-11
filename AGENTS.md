## Agent skills

### Issue tracker

Issues and specs are tracked in GitHub Issues (`nurmuhamadas/myscribe`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default five-role triage label vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` and `docs/adr/` at the repo root, created lazily). See `docs/agents/domain.md`.

### Running checks

Before running tests or git/`gh` writes, see `docs/agents/environment.md` (test Postgres, sandbox bypasses, quiet output, dependency drift).

### Frontend tooling

Use `npx shadcn@latest` (instead of `pnpm dlx`) when adding shadcn/ui components in `myscribe-fe/`.

# policy platform

One repository, two products and the toolbox they share. Each product has its own folder, its own database
and its own server; they share only code from `packages/ki`.

```
apps/beteiligung     streit.bar — participation procedures for towns (https://streit.bar)
packages/streitbar   streit.bar's own core: reading statements, sorting them in, votes, evaluation, report
packages/db          streit.bar's database (Drizzle schema, hand-written SQL migrations, RLS)
packages/math        streit.bar's opinion groups (PCA, k-means, bridges; ported from red-dwarf)

apps/tuev            Gesetzes-TÜV — an independent check of federal bills (own database, apps/tuev/db)

packages/ki          the KI toolbox both use: model calls (Claude via the Agent SDK, Jev, web search),
                     reading PDF/DOCX in a process of their own, OCR of scans, locating quotes word for word,
                     Stephan's argument model (four steps, five critical questions)
```

Rule of thumb: what knows a town, a procedure or a bill lives in its product; what only calls a model, reads a
file or checks a quote lives in the toolbox. A product never imports from the other product.

The apps of before (the first web app, Common Ground, the ministry app "Auswertung"), the consultation pipeline
for federal hearings and the Python worker are kept on the branch `archiv/vor-umbau-2026-12`.

## Development

```bash
docker compose up -d postgres          # Postgres 16 on port 5433
pnpm install
pnpm typecheck && pnpm test            # DB-backed tests skip without DATABASE_URL

# streit.bar — apps/beteiligung/README.md
pnpm --filter @policy/beteiligung dev  # http://localhost:3300

# Gesetzes-TÜV — apps/tuev/README.md
pnpm --filter @policy/tuev dev         # http://localhost:3400
```

Deployment of streit.bar: `Dockerfile.beteiligung` (a full workspace image; see apps/beteiligung/README.md).

## License

MIT (math package files ported from red-dwarf carry MPL-2.0 headers).

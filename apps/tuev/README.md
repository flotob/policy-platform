# Gesetzes-TÜV (apps/tuev)

An independent check of German federal bills: next to the government's own reasoning (column 1) it puts what
else is known — evidence for, evidence against, other ways (column 2), every sentence with its source quoted word
for word. Its own product, not part of streit.bar: the two
share only the KI toolbox (`packages/ki`). Not deployed.

Status (2026-12-11): the research pipeline passed two blind tests (Gebäudemodernisierungsgesetz, DIP 334923;
Tankrabatt, DIP 333703). Next: the clickable page. The x-ray of October 2026 (below) is the predecessor; its pages
still run here.

## How it is built

| Part | Where |
|---|---|
| The pipeline: bill → column 1 → nine research lanes on the web → fetched sources → checked findings → column 2 → final checks | `src/tuev/*`, run by `scripts/tuev.mts` |
| The toolbox it takes from: model calls (Agent SDK, web search), reading PDFs in a process of their own, locating quotes, Stephan's model | `@policy/ki` (`packages/ki`) |
| Its own database (not streit.bar's): every model answer, every search, every fetched page as fetched, every run | `db/*.sql`, `src/db.ts` |
| The pages (for now the x-ray's) | `src/app`, port 3400 |

The database: `TUEV_DATABASE_URL`, locally `postgres://policy:policy@localhost:5433/policy_tuev` (the default). Its
own variable on purpose: a shell with streit.bar's `DATABASE_URL` set can never make the TÜV write into
streit.bar's database. Tables: `antworten` (model answers by request; a rerun asks nothing twice), `seiten`
(fetched pages per bill), `gesetze`, `laeufe` (one row per run; results are never changed, the pages show the
latest). The file caches of before (`.cache/`) were imported on 2026-12-11 and checked: reruns of both TÜV bills
and the x-ray gave identical results (backup of the files and a dump: `~/policy-db-backups/`).

## Run

```bash
cd apps/tuev
../../node_modules/.bin/tsx scripts/migrate.mts                       # once, and after a new db/*.sql
../../node_modules/.bin/tsx scripts/tuev.mts --dip 334923              # needs dangerouslyDisableSandbox (localhost, web)
../../node_modules/.bin/tsx scripts/tuev-text.mts --dip 334923 --punkte --zitate   # the latest run as text
```

Options of `tuev.mts`: `--bis spalte1|suche|quellen|befunde` (stop early), `--suchen 2` / `--leser 3`
(parallel searches / readers; the subscription is shared, keep them low), `--stand YYYY-MM-DD` (the day the
research is "as of"; it is part of the search request, so an earlier run is repeated exactly only with its day).
`TUEV_NUR_GEMERKT=1` answers only from the database: a check that costs nothing and fetches nothing, and fails
on anything not kept. The bill comes from the harvester's DIP export (`harvester/data/export/dip_<id>`).

## The idea (x-ray, October 2026)

Put a German government bill (Gesetzentwurf) "in the x-ray": our pipeline
reads the bill and everything official around it — the Begründung, the
Normenkontrollrat's statement, the Bundesrat's statement and the
government's reply, committee reports, hearings — and shows how the bill
argues: what problem it names, what it wants to achieve, how, why this
way and not another, and what it costs. Later: public discussion around
the bill (media, journals, social media) as expert and citizen input.
Germany first; other countries maybe later.


### Material we already have

The Wärmeplanungsgesetz (DIP 302875, harvester export
`data/export/dip_302875`) has the full official chain: the government
draft (BT-Drs. 20/8654: Vorblatt A–F, Begründung, Normenkontrollrat,
Bundesrat statement, Gegenäußerung), the Bundesrat committees'
recommendations, the committee report with its changes, the law as
passed, two hearing transcripts, 11 expert statements, and the
publication in the Bundesgesetzblatt.

### Run

```bash
cd apps/tuev
set -a && source ../../../platform/.env.local && set +a              # TYPESAFE_API_KEY (Jev)
JEV_CONCURRENCY=4 ../../node_modules/.bin/tsx scripts/run.mts --dip 302875   # → a run (art 'roentgen') in the database
../../node_modules/.bin/tsx scripts/render.mts --dip 302875                  # → out/302875.html
pnpm --filter @policy/tuev dev        # http://localhost:3400/302875 (needs dangerouslyDisableSandbox in Claude Code)
```

Everything the overview states (findings, heat, players) is computed by code
in `src/web/derive.ts` from the run's result — no model writes a sentence there.

### What the x-ray page shows, and who decides what

LLM writes, Jev decides, code calculates — as in the rest of the pipeline.

| Part | Code | LLM (Claude, sequential) | Jev |
|---|---|---|---|
| Documents cut into parts (cover sheet A–F, law §§, explanation I–VII, NKR, Bundesrat points, replies, committee reasons, passed law) | `src/parse.ts` | | |
| The government's argument in Stephan's four steps (Lage · Wirkung · Weg · Eingriff), each claim with its passage word for word | passage located (else dropped) | `steps/argument.ts` | what the surrounding text offers as evidence (Zahlen mit Quelle / Studie / Rechtsgrundlage / Praxis / keine) |
| Normenkontrollrat findings | passage located | `steps/nkr.ts` | which government claims each finding puts in question |
| Bundesrat points and the government's reply | pairing by number | one plain line per point | how the government answered (zustimmung / teilweise / anders gelöst / prüft / lehnt ab / nimmt Stellung) |
| Draft vs passed law | `src/diff.ts`: units (sentences, items) aligned by LCS, moves and renumbering recognised | one summary per changed section | substantive or editorial; which Bundesrat point or expert passage the change meets |

| Key numbers (Stellschrauben): shares, deadlines, thresholds, caps — draft vs passed | sentences with a quantity, paired by the comparison; a value is kept only if it stands in that version; rewritten-but-equal values merged | `steps/numbers.ts` names each number and copies its values | |
| The argument under pressure | shortlist by shared words (3 Bundesrat points + 8 expert passages per claim) | | `steps/pressure.ts`: disputes / supports / neither, per contribution |

Candidates for "who asked for it": Bundesrat points that name the section;
expert passages (statements cut into ~900-character passages) that name the
section or share its words. "Matches" never means "caused".

### Known limits of the x-ray (v1)

- Only Artikel 1 (the WPG itself) is compared; the BauGB/UVPG articles are not.
- Hearing transcripts (Wortprotokolle) are not read yet; only the 11 written statements.
- A demand that names neither the section nor its words is not found.
- The parser knows the build of a federal government draft (GGO); a
  Fraktionsentwurf or a Bundesrat initiative has other parts.
- Most bills are amending laws ("in § 5 wird … ersetzt"); reading those needs
  the current law text alongside (gesetze-im-internet.de). The WPG is a new
  law, so v1 did not need it.

# xray

Status (2026-10-26): v2 is a Next app on port 3400 (overview with findings,
heat map of the law, key numbers, the argument under pressure, players,
timeline; drill-down pages per section, argument, Bundesrat, key numbers,
players, method). v1 was one static page (private artifact
https://claude.ai/artifact/84m43x8cYcqGEc9RypK4QK, superseded). Not deployed. Florian's project, built in a parallel session to the
Beteiligung work.

## The idea

Put a German government bill (Gesetzentwurf) "in the x-ray": our pipeline
reads the bill and everything official around it — the Begründung, the
Normenkontrollrat's statement, the Bundesrat's statement and the
government's reply, committee reports, hearings — and shows how the bill
argues: what problem it names, what it wants to achieve, how, why this
way and not another, and what it costs. Later: public discussion around
the bill (media, journals, social media) as expert and citizen input.
Germany first; other countries maybe later.

## Setup (kept apart from the other sessions)

- Worktree `~/Git/policy/platform-xray` (branch `app/xray`, started from
  `app/beteiligung` at af28bfc). The main checkout `platform/` belongs to
  the Beteiligung session — don't switch its branch.
- Database `policy_xray` in the same local Postgres (port 5433), empty,
  all migrations 0001–0018 applied:
  `DATABASE_URL=postgres://policy:policy@localhost:5433/policy_xray`
- Dev port 3400 (web 3000, common-ground 3100, auswertung 3200,
  beteiligung 3300).
- `.env.local` files are not in git and are not copied: the run sources the
  platform's own `../../../platform/.env.local` (TYPESAFE_API_KEY). Claude
  runs through the local Claude Code login (Agent SDK), as everywhere here.
- The x-ray needs no database yet: every model answer is cached as JSON in
  `.cache/<dip>/{llm,jev}/` (gitignored), the result in `.cache/<dip>/result.json`.

## Material we already have

The Wärmeplanungsgesetz (DIP 302875, harvester export
`data/export/dip_302875`) has the full official chain: the government
draft (BT-Drs. 20/8654: Vorblatt A–F, Begründung, Normenkontrollrat,
Bundesrat statement, Gegenäußerung), the Bundesrat committees'
recommendations, the committee report with its changes, the law as
passed, two hearing transcripts, 11 expert statements, and the
publication in the Bundesgesetzblatt.

## Run

```bash
cd apps/xray
set -a && source ../../../platform/.env.local && set +a
JEV_CONCURRENCY=4 ../../node_modules/.bin/tsx scripts/run.mts --dip 302875   # → .cache/302875/result.json
../../node_modules/.bin/tsx scripts/render.mts --dip 302875                  # → out/302875.html
```

Reruns ask nothing twice (answers are cached by their exact request).

The app reads `.cache/<dip>/result.json` (or `$XRAY_DATA/<dip>/result.json`):

```bash
pnpm --filter @policy/xray dev        # http://localhost:3400/302875 (needs dangerouslyDisableSandbox in Claude Code)
```

Everything the overview states (findings, heat, players) is computed by code
in `src/web/derive.ts` from result.json — no model writes a sentence there.

## What the page shows, and who decides what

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

## Known limits (v1)

- Only Artikel 1 (the WPG itself) is compared; the BauGB/UVPG articles are not.
- Hearing transcripts (Wortprotokolle) are not read yet; only the 11 written statements.
- A demand that names neither the section nor its words is not found.
- The parser knows the build of a federal government draft (GGO); a
  Fraktionsentwurf or a Bundesrat initiative has other parts.
- Most bills are amending laws ("in § 5 wird … ersetzt"); reading those needs
  the current law text alongside (gesetze-im-internet.de). The WPG is a new
  law, so v1 did not need it.

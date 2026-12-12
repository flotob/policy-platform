# Beteiligung — the municipal app

A municipality puts one measure up for discussion ("Soll die Stadt für
Neubauten eine Solarpflicht einführen?"); citizens vote, add points or submit
statements; the Landkarte des Streits tells the council what to clarify and by
whom. Built against Stephan's Gesamtmodell
(`docs/stephan reloaded/Landkarte-des-Streits_Gesamtmodell.html`: phases 0–4,
data model, 12 invariants), his Teilnehmeransicht (citizen screens) and his
results page (claude.ai artifact 9eabYVLUUNDHb7HdkPLGQC: Meinungsraum, "Nach
Befund" / "Nach Argument", source chain).

```bash
# apps/beteiligung/.env.local (gitignored)
DATABASE_URL=postgres://policy:policy@localhost:5433/policy_probe
BETTER_AUTH_SECRET=<openssl rand -hex 32>
BETTER_AUTH_URL=http://localhost:3300
TYPESAFE_API_KEY=<from platform/.env.local>   # Jev, for the core loop's judgments
JEV_CONCURRENCY=4
pnpm --filter @policy/beteiligung dev      # http://localhost:3300 (needs dangerouslyDisableSandbox); starts the worker
tsx scripts/seed-demo.mts [--member <email>] [--statements] [--reset-analysis [--keep-texts]]
                                            # Musterstadt Solarpflicht demo (fictional) + its 7 fictional statements
tsx scripts/open-demo.mts                   # open the demo: skeleton + recommended points released as "demo";
                                            #   after an evaluation: drops results + reports, opens again
tsx scripts/simulate.mts [--participants 300] [--remove] [--top-up]   # simulated voters, fictional demo only, marked everywhere;
                                            #   --top-up: votes on statements none of them has seen (new points)
tsx scripts/demo-tuer2.mts --phase 1|2 [--dry]   # 49 own points through door 2 (demo/kurzaussagen.json: Stephan's
                                            #   11 short quotes + 38 written for the example), from simulated people of the
                                            #   matching camp; their answer is scripted; phase 1, editors, phase 2
tsx scripts/drain.mts                       # run queued machine work once without the server
tsx scripts/auth-sql.mts                    # SQL Better Auth needs (copied into migration 0015)
```

The language model runs through the Agent SDK on the local Claude login (dev only;
production sets `ANTHROPIC_API_KEY` or a `CLAUDE_CODE_OAUTH_TOKEN`). `KERN_WORKER=0`
starts the server without the worker. Sign-up of new municipalities (`src/lib/signup.ts`):
`SIGNUP_OPEN=1` = anyone (local only); `SIGNUP_CODE` = anyone with the shared registration code
(12 characters from a 32-letter alphabet = 60 bits; case, spaces and dashes ignored; 10 wrong codes
per connection and 200 in total per hour, then a pause; a new code retires the old one at once;
the current one is in `platform/.deploy-secrets.local`); neither = closed. Better Auth's own
sign-up endpoint is always off — accounts come only from our actions. `MAX_LLM_JOBS_PER_DAY` caps the machine's jobs per day. `KERN_WORKERS` (default 2) jobs run side by side: one per
procedure at a time, and towns take turns (a town with a job running waits behind towns without; among those,
the town served longest ago goes first).
`DEMO_LOGIN=1` puts a read-only demo login ("Beispiel ansehen") for Musterstadt on the login
page (role betrachter; public credentials, created at startup; `DEMO_LOGIN_EMAIL/PASSWORD/TENANT`
override). Better Auth's account-changing endpoints are off, so no visitor can lock the others out.

Team accounts (since 2026-11-19, `src/lib/team.ts`, migration 0019 `staff_invites`): a town's
first person registers with the code (above) or is invited by a platform admin. Initiators invite colleagues on
`/verwaltung/team` (roles, resend, withdraw, remove; at least one initiator stays); platform admins
(`PLATFORM_ADMINS`, comma-separated emails) create municipalities on `/verwaltung/kommunen` and
invite their first person. The link carries a token (only its SHA-256 is stored, 7 days); it proves
the address, so the account is created verified. Password reset by email (`/passwort-vergessen`,
Better Auth `requestPasswordReset`, link 1 hour, other sessions end). Email goes through Resend's
HTTP API (`src/lib/mail.ts`): `RESEND_API_KEY`, `MAIL_FROM` (default `streit.bar <info@mail.streit.bar>`; Resend sends from the verified subdomain mail.streit.bar),
`MAIL_REPLY_TO`. Without a key the mail is printed to the server log (dev) or the inviting person
gets the link to pass on by hand (server); `.test` addresses never get mail.

## Deployment (https://streit.bar)

Since 2026-11-19 the app answers at https://streit.bar. `www.streit.bar` and the old
`beteiligung.saskana.org` (links already handed out) reach the same app and are sent on to the
same path on streit.bar by `src/middleware.ts`. DNS at Gandi (A records → 5.78.195.10).
Coolify's own ports are closed to the internet; reach its API through
`ssh -N -L 18000:localhost:8000 root@5.78.195.10`.

Coolify app `beteiligung` on the Hetzner box, `Dockerfile.beteiligung` (full workspace image —
the Agent SDK's Claude binary and the PDF readers survive; build-only placeholders for the
database URL), branch `main` (until 2026-12-12: `app/beteiligung`), port 3000. Database `beteiligung` in the shared
Postgres container (restored from a `policy_probe` dump; `policy` and `auswertung` untouched).
Env: `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `TYPESAFE_API_KEY`,
`JEV_CONCURRENCY`, `MAX_LLM_JOBS_PER_DAY`, `CLAUDE_CODE_OAUTH_TOKEN`, `RESEND_API_KEY`, `SIGNUP_CODE`
(set by Florian in Coolify), `MAIL_FROM`, `MAIL_REPLY_TO`, `PLATFORM_ADMINS`. Staff logins on the server are in `platform/.deploy-secrets.local`. Data update:
`docker exec platform-postgres-1 pg_dump -Fc -U policy policy_probe` → scp → `docker cp` into
the Postgres container → `dropdb/createdb beteiligung` → `pg_restore --no-owner`.

## Surfaces

| Route | Who | What |
|---|---|---|
| `/` | everyone | Landing page with the opinion-space demo (Stephan's fictional numbers) |
| `/registrieren`, `/anmelden` | municipal staff | Account + municipality (email + password; sign-up with the registration code) |
| `/einladung/[token]` | invited staff | Accept an invitation: name + password (new account) or join with the existing one |
| `/passwort-vergessen`, `/passwort-neu` | staff | Password reset by email |
| `/verwaltung/team` | staff (changes: initiator) | Members and roles, open invitations, invite a colleague |
| `/verwaltung/kommunen` | platform admins | All municipalities; a new one + the invitation for its first person |
| `/verwaltung/einstellungen` | staff (changes: initiator) | The town's contact, website, links to its own imprint and privacy notice, logo (migration 0020; shown on every public page of the town) |
| (on the voting card and the results page) | citizens | "Hier stimmt etwas nicht": report a statement or a quote with a reason (migration 0021 `content_reports`, 10 per connection and hour). The editors see "Meldungen" at the top of the Redaktion tab: hide (reason required, logged; a quote keeps its vote, a statement leaves the vote; in stored results the statement keeps its number, its text is replaced) or let it stand |
| `/verwaltung/[id]#unterlagen` "Brief, Anruf oder Bürgerbüro eintragen" | editors | The paper route: a letter, a call or a visit typed in, or a scan (PDF/photo) attached; before opening and while open. It becomes a statement like any upload (sender private or an organisation); scans are read by the language model (`packages/ki/src/ocr.ts`, the PDF or image as an attachment), letterhead and signature left out |
| `/impressum`, `/datenschutz` | everyone | streit.bar's own imprint (Legal Tech Center LTC UG) and privacy notice; linked on every page |
| `/verwaltung` | staff | The municipality's campaigns |
| `/verwaltung/neu` | initiator | New campaign: title, decision question, measure |
| `/verwaltung/[id]` | staff | Measure, justification in four steps, process (doors, period, editorial mode, access), uploads, preparation, opening |
| `/verwaltung/[id]/punkte` | staff | "Begründung und Einwände": the four steps with the town's claims, what supports and attacks each, open critical questions |
| `/verwaltung/[id]/redaktion` | editors | The editorial queue: start skeleton, new points, uncertain assignments, spot checks |
| `/[gemeinde]` | everyone | A municipality's campaigns (not drafts) |
| `/[gemeinde]/[verfahren]` | citizens | Entry screen (Teilnehmeransicht screen 1), no account; invitation code where the town asks for one |
| `/[gemeinde]/[verfahren]/abstimmen` | citizens | Door 1: one statement at a time, fact/value label, agree / disagree / skip; at the end how the others voted |
| `/[gemeinde]/[verfahren]/punkt` | citizens | Door 2: own point in two sentences, Jev checks it while you wait (screen 3) |
| `/[gemeinde]/[verfahren]/stellungnahme` | citizens | Door 3: a full statement, as a private person or for an organisation |
| `/[gemeinde]/[verfahren]/laufzettel/[token]` | citizens | Tracking slip: what became of each argument, machine vs. editors, "Das meint mein Punkt nicht" |
| `/verwaltung/[id]/lagebild` | staff | Live picture: participation, camps (Polis math), saturation, thin statements, unasked questions |
| `/verwaltung/[id]/auswertung` | staff | While open: the results page as it stands (live) + "Beteiligung schließen" (B13). Closed: the stored result (W9), camp names (machine proposes, editors confirm), "Bericht schreiben lassen", reopen while no report is released |
| `/verwaltung/[id]/bericht` | editors | R1 sentence list, R2 text with the sentence IDs per paragraph, R3 check (rules + Jev reader per paragraph), release / reject with a reason (R4), publish (R5, initiator), earlier versions |
| `/[gemeinde]/[verfahren]/ergebnis` | everyone | The published results page in Stephan's design: Meinungsraum, Nach Befund / Nach Argument, detail with camp profiles, quotes, source chain to the original paragraph, gaps, method, open data |
| `/[gemeinde]/[verfahren]/bericht` | everyone | The released report (prints cleanly), with the sentence list it was written from |
| `/[gemeinde]/[verfahren]/daten/[datei]` | everyone | Open export: `abstimmungsmatrix.csv`, `aussagen.json`, `beitraege.json`, `protokoll.json`, `ergebnis.json` |

## Decisions (Florian, 2026-10-25)

- Human editorial gate, with an AI mode per campaign (`params.editorialMode`: mensch / assistiert / ki).
- Step model of the artifact: Lage · Wirkung · Weg · Eingriff (≈ proportionality test); the question→step mapping is a parameter (`QUESTIONS` in `src/lib/params.ts`).
- Citizens without login (pseudonymous cookie, rate limits, optional invite code).
- Demo: Stephan's fictional Musterstadt Solarpflicht, marked fictional everywhere (`campaigns.fictional`).
- Domain: streit.bar (decided 2026-11-19; name and brand of the product).

## Data

Migration 0015: `auth_*` (Better Auth, snake_case), `memberships` (user × tenant × role:
initiator / redaktion / betrachter), `campaigns` (1:1 with a consultation, so the pipeline
works unchanged; state machine entwurf → vorbereitung → offen → auswertung → bericht →
veroeffentlicht), `campaign_files` (uploads in the database, ≤ 20 MB). All tenant tables
have RLS policies; every query is scoped to the member's tenant.

## The core loop (milestone 2)

`packages/streitbar/src/` — one loop for every way text comes in (Gesamtmodell §2):

| Step | Who | Where |
|---|---|---|
| E2 start skeleton: the justification → the decision itself + 1–4 claims per step | LLM | `loop.ts` `proposeSkeleton` |
| Z1 text from PDF / DOCX / TXT, stored once (offsets point into it) | code | `text.ts` |
| Z2/Z3 statement → moves: verbatim quote, claim, votable sentence, step, critical question, direction, fact/value/design, evidence class | LLM, one call per 20k window, cached in `extractions` | `prompts.ts` |
| I4 quote located in the text, else the move is dropped | code | `packages/ki/src/zitat.ts` |
| rule checks: question fits the step, fact/value fits the question | code | `loop.ts` `checkFields` |
| Z4 same claim / opposite claim / related / new, against the campaign's nodes | Jev (`kern-match.v1`) | `match.ts` |
| Z5 routing: same + P ≥ matchThreshold + second opinion agrees → auto; else editors ("im Zweifel neu") | code | `match.ts` `route` |
| new claim → proposed node (draft) + the machine's recommendation | Jev (`kern-review.v2`) | `review.ts` |
| Z6/Z7 release, reword, merge (same or opposite), reassign, discard, spot checks | editors (or the machine in AI mode) | `decide.ts` |

Nodes are `map_points` (one node = one votable statement, so the vote matrix and the camp math
work unchanged); moves are the new `moves` table; the machine's work is `campaign_jobs`, done one at
a time by the worker in the server process (`src/instrumentation.ts`, `src/lib/worker.ts`).
Migration 0016 (policy_probe only). Every decision is audit-logged with its actor and the
machine's proposal next to it (I11).

Editorial modes: **mensch** — the machine proposes wording and fields, people decide;
**assistiert** — the machine's recommendation is the one-click default; **ki** — the machine
releases and rejects contribution points itself, a share (sampleRate) goes to the editors as
spot checks; personal data and unclear cases stay with people. The start skeleton is always
released by a person (it speaks for the town) — Claude's call, easy to flip.

## Status

Milestone 1 (shell, no AI) done: landing page, sign-up/login/logout, municipality on
sign-up, campaign list/create/edit (measure, four steps, process, uploads), state
entwurf ⇄ vorbereitung, public entry page, municipality page, German 404. Checked by
clicking through: validation keeps input, other municipalities' campaigns are 404,
no horizontal overflow at 375 px, light and dark.

Milestone 2 (the machine and the editors) done: start skeleton, statements through the core
loop, editorial queue in three modes, "Begründung und Einwände" with open critical questions,
opening the participation (state offen; the voting screens follow in M3).

Milestone 3 (the three doors) done: pseudonymous participation per campaign (cookie hash,
optional invitation codes, rate limits); door 1 voting (fewest votes first, facts and values
alternate, the measure itself first, votes per statement version); door 2 checked by Jev while
the citizen waits (same claim → "Ja, das meine ich" counts as a vote; opposite → counts as
disagreement; never the measure itself), else through the core loop to the editors; door 3
uploads read at once; tracking slip per contribution with "Was genau geändert wurde" and the
author's objection back into the queue; derived votes (assumption 3) recomputed from the moves
(`packages/streitbar/src/votes.ts`); live picture for the town. Migration 0017.

Milestone 4 (evaluation and report) done. Closing the participation (B13) freezes the votes;
the result object is computed once more and stored unchangeable (W9, `campaign_results`, with
the hashes of matrix and graph). The evaluation is code, no AI (`packages/streitbar/src/befund.ts`, tested):

| Rule | From | To |
|---|---|---|
| a camp holds a position | ≥ 3 votes in the camp, share ≥ bridgeThreshold, significant (Polis test) | carries / rejects |
| profile | all camps carry · all reject · some do · none | getragen · abgelehnt · trennt · unentschieden |
| finding ("Nach Befund") | getragen (+ agreeing contributions that want opposite things for the measure → Scheinkonsens) · abgelehnt · trennt T · trennt W/V · unentschieden (T with proof → klärbar) | Brücke / Vorsicht · Brücke · klärbar · Streit · offen |
| attack status ("Nach Argument") | every camp backs the thesis · every camp the attack · some camps, fact · some camps, value · none | abgewehrt · hält · klärbar · hält · offen (klärbar with proof) |
| step verdict | value attack holds or a value premise of the town not carried → fällt; fact/design attack holds or hidden in an agreement → wackelt | hält · wackelt · fällt |
| W5 per camp pair | the measure + premises; facts and values that divide | Brücke der Gründe / der Ergebnisse · Wertkonflikt · Scheinfaktenstreit · gemischt |
| W6, W7 | questions without objection or answer; questions spoken to from one side; evidence by class at fact statements | gaps, evidence balance |

Words come from fixed templates (`packages/streitbar/src/befund-text.ts`), shared by the results page and the
report. The report (`packages/streitbar/src/bericht.ts`): R1 sentence list with IDs (templates), R2 the language
model writes paragraphs that name their sentence IDs, R3 rules (every paragraph traceable,
every sentence rendered, no number or statement not in its sentences) plus Jev as an
independent reader (fidelity, direction, strength per paragraph, < 50 % fails); on failure R2
once more with the objections. The editors release or reject with a reason (a new version
reads it); changing camp names withdraws an unreleased report. Migration 0018.

Door 2 after M4: the quick check also asks what the text wants for the measure (`aim`, Jev,
`kern-short.v2`), so a confirmed point carries the author's direction (the false-consensus rule
needs it); a text the check finds personal (≥ 0.5) never attaches by itself, its proposed point
is not recommended for release, and its quote never appears in public or in the export (still
a vote). The core of door 2 lives in `src/lib/tuer2.ts`, shared by the website and the demo script.

Demo recipe (fictional Musterstadt, `policy_probe`): `seed-demo --reset-analysis --statements` →
jobs → `open-demo` → `simulate` → `demo-tuer2 --phase 1` → jobs → `open-demo` (editors' one-click
defaults; personal data and "please check" stay in the queue) → `demo-tuer2 --phase 2` → jobs →
`open-demo` → `simulate --top-up` → close, names, report, release, publish in the workspace.

Next: M5 hardening.

Known limits: no email yet (no verification or password reset); one municipality per
account (first membership); colleagues cannot be invited yet; one worker for all
municipalities (a long job makes others wait); no OCR for scanned PDFs; Q1 (agreement
machine vs. editors) is recorded but not shown yet; a citizen who clears cookies is a new
pseudonym (limited per connection, not prevented — invitation codes are the strict mode);
closing needs enough participants for camps (no result without camps); the Scheinkonsens rule
needs agreeing contributions whose direction differs — in the demo the Fristen dispute is
explicit instead (an own statement), so none appears; the quick check's "no argument" filter is
noisy (lets "So ein Schwachsinn!!!" through, stops a real point now and then — the citizen can
send anyway); the demo's voters are simulated (`scripts/simulate.mts`, marked on every page and in the report).

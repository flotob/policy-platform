# xray

Status: idea, nothing built yet (2026-10-26). Florian's project, built in a
parallel session to the Beteiligung work.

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
- `.env.local` files are not in git and are not copied yet.

## Material we already have

The Wärmeplanungsgesetz (DIP 302875, harvester export
`data/export/dip_302875`) has the full official chain: the government
draft (BT-Drs. 20/8654: Vorblatt A–F, Begründung, Normenkontrollrat,
Bundesrat statement, Gegenäußerung), the Bundesrat committees'
recommendations, the committee report with its changes, the law as
passed, two hearing transcripts, 11 expert statements, and the
publication in the Bundesgesetzblatt.

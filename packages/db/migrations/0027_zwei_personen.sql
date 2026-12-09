-- A fourth editorial mode, "Zwei Personen geben frei" (roadmap R1, Florian 2026-12-06: not a duty, a
-- mode the town can choose). A new statement, and any change to one under vote, waits after the first
-- person's release until a different person agrees with the same wording; a second person who changes
-- something makes a new proposal the first has to confirm. What the first person released, by whom and
-- when, is kept here; both decisions are in the audit log.
ALTER TABLE map_points ADD COLUMN zweite_freigabe jsonb;

-- The town's own documents (the draft, reports, plans) on the procedure's public page (roadmap B1,
-- Florian 2026-12-06). Only what the town marks public is shown, with a title and one sentence about
-- what is in it. Statements are never shown this way: their passages appear only as quotes.
ALTER TABLE campaign_files ADD COLUMN oeffentlich boolean NOT NULL DEFAULT false;
ALTER TABLE campaign_files ADD COLUMN titel text;
ALTER TABLE campaign_files ADD COLUMN beschreibung text;

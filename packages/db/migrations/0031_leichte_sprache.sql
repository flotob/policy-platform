-- Leichte Sprache (roadmap T3; Florian 2026-12-06: the fixed pages always, the statements by default, the
-- town can switch it off). Every statement under vote gets a version in Leichte Sprache: the machine
-- drafts it, the editors release it (in machine mode the machine). Votes always count on the statement
-- itself, whichever version someone read. A changed wording drops the old version.
ALTER TABLE map_points ADD COLUMN leicht text;
ALTER TABLE map_points ADD COLUMN leicht_status text CHECK (leicht_status IN ('entwurf', 'frei'));
ALTER TABLE campaign_jobs DROP CONSTRAINT IF EXISTS campaign_jobs_kind_check;
ALTER TABLE campaign_jobs ADD CONSTRAINT campaign_jobs_kind_check
    CHECK (kind IN ('skelett', 'zerlegen', 'kurzaussage', 'lagernamen', 'bericht', 'leicht'));

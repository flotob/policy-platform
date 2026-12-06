-- Stephan's argument model (paper v10/v12), decided 2026-12-06: the four steps are
-- Lage · Wirkung · Ziel · Wert, the five objections Empirie · Machbarkeit · Alternativen ·
-- Zielkonflikt · Wertkonflikt (packages/pipeline/src/kern/modell.ts has the table).
--
-- Old keys are mapped, the same rule as upgradePair in modell.ts:
--   step      weg → ziel, eingriff → wert (renamed, never moved: a contribution stays on the
--             step it was counted under)
--   question  lage, wirkung → empirie; weg → alternativen; nebenfolgen → zielkonflikt;
--             wert → wertkonflikt; a side effect stated as a fact under "lage" → empirie
-- Machbarkeit is new: old feasibility objections keep the question they had until a statement is
-- read again. Stored results (campaign_results) are frozen and are translated on reading instead.
-- Running this twice changes nothing.
--
-- The app image has no migrator. On the server apply it in ONE transaction that stops at the
-- first error, then add the file name to _migrations:
--   psql -1 -v ON_ERROR_STOP=1 -U policy -d beteiligung -f 0024_stephans_modell.sql

CREATE OR REPLACE FUNCTION pg_temp.neuer_schritt(schritt text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE schritt WHEN 'weg' THEN 'ziel' WHEN 'eingriff' THEN 'wert' ELSE schritt END
$$;
CREATE OR REPLACE FUNCTION pg_temp.neue_frage(frage text, schritt text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN frage = 'nebenfolgen' AND schritt = 'lage' THEN 'empirie'
    WHEN frage IN ('lage', 'wirkung') THEN 'empirie'
    WHEN frage = 'weg' THEN 'alternativen'
    WHEN frage = 'nebenfolgen' THEN 'zielkonflikt'
    WHEN frage = 'wert' THEN 'wertkonflikt'
    ELSE frage END
$$;

ALTER TABLE map_points DROP CONSTRAINT IF EXISTS map_points_schritt_check;
ALTER TABLE map_points DROP CONSTRAINT IF EXISTS map_points_frage_check;
ALTER TABLE moves DROP CONSTRAINT IF EXISTS moves_schritt_check;
ALTER TABLE moves DROP CONSTRAINT IF EXISTS moves_frage_check;

-- In an UPDATE every right-hand side sees the old row, so the question is mapped with the old step.
UPDATE map_points SET schritt = pg_temp.neuer_schritt(schritt), frage = pg_temp.neue_frage(frage, schritt)
WHERE schritt IN ('weg', 'eingriff') OR frage IN ('lage', 'wirkung', 'weg', 'nebenfolgen', 'wert');
UPDATE moves SET schritt = pg_temp.neuer_schritt(schritt), frage = pg_temp.neue_frage(frage, schritt)
WHERE schritt IN ('weg', 'eingriff') OR frage IN ('lage', 'wirkung', 'weg', 'nebenfolgen', 'wert');

-- What the machine proposed is kept next to what was released (Q1): same keys, same mapping.
UPDATE map_points
SET proposal = proposal || jsonb_build_object(
    'schritt', pg_temp.neuer_schritt(proposal->>'schritt'),
    'frage', pg_temp.neue_frage(proposal->>'frage', proposal->>'schritt'))
WHERE proposal ? 'schritt'
  AND (proposal->>'schritt' IN ('weg', 'eingriff') OR proposal->>'frage' IN ('lage', 'wirkung', 'weg', 'nebenfolgen', 'wert'));

ALTER TABLE map_points ADD CONSTRAINT map_points_schritt_check CHECK (schritt IN ('lage', 'wirkung', 'ziel', 'wert'));
ALTER TABLE map_points ADD CONSTRAINT map_points_frage_check
    CHECK (frage IN ('empirie', 'machbarkeit', 'alternativen', 'zielkonflikt', 'wertkonflikt'));
ALTER TABLE moves ADD CONSTRAINT moves_schritt_check CHECK (schritt IN ('lage', 'wirkung', 'ziel', 'wert'));
ALTER TABLE moves ADD CONSTRAINT moves_frage_check
    CHECK (frage IN ('empirie', 'machbarkeit', 'alternativen', 'zielkonflikt', 'wertkonflikt'));

-- The town's justification per step.
UPDATE campaigns
SET steps = (steps - 'weg' - 'eingriff') || jsonb_strip_nulls(jsonb_build_object('ziel', steps->'weg', 'wert', steps->'eingriff'))
WHERE steps ? 'weg' OR steps ? 'eingriff';

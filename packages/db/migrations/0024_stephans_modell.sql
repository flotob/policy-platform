-- Stephan's argument model (paper v10/v12), decided 2026-12-06: the four steps are
-- Lage · Wirkung · Ziel · Wert, the five objections Empirie · Machbarkeit · Alternativen ·
-- Zielkonflikt · Wertkonflikt (packages/pipeline/src/kern/modell.ts has the table).
--
-- Old keys are mapped, the same rule as upgradePair in modell.ts:
--   step      weg → ziel, eingriff → wert
--   question  lage, wirkung → empirie; weg → alternativen; nebenfolgen → zielkonflikt; wert → wertkonflikt
--   a side effect stated as a fact (nebenfolgen on "lage") moves to "wirkung"
-- Machbarkeit is new: old feasibility objections keep the question they had until a statement is
-- read again. Stored results (campaign_results) are frozen and are translated on reading instead.
-- Running this twice changes nothing.

CREATE FUNCTION pg_temp.neuer_schritt(schritt text, frage text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN frage = 'nebenfolgen' AND schritt = 'lage' THEN 'wirkung'
    WHEN schritt = 'weg' THEN 'ziel'
    WHEN schritt = 'eingriff' THEN 'wert'
    ELSE schritt END
$$;
CREATE FUNCTION pg_temp.neue_frage(frage text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE frage
    WHEN 'lage' THEN 'empirie'
    WHEN 'wirkung' THEN 'empirie'
    WHEN 'weg' THEN 'alternativen'
    WHEN 'nebenfolgen' THEN 'zielkonflikt'
    WHEN 'wert' THEN 'wertkonflikt'
    ELSE frage END
$$;

ALTER TABLE map_points DROP CONSTRAINT map_points_schritt_check;
ALTER TABLE map_points DROP CONSTRAINT map_points_frage_check;
ALTER TABLE moves DROP CONSTRAINT moves_schritt_check;
ALTER TABLE moves DROP CONSTRAINT moves_frage_check;

-- In an UPDATE every right-hand side sees the old row, so the step is mapped with the old question.
UPDATE map_points SET schritt = pg_temp.neuer_schritt(schritt, frage), frage = pg_temp.neue_frage(frage)
WHERE schritt IN ('weg', 'eingriff') OR frage IN ('lage', 'wirkung', 'weg', 'nebenfolgen', 'wert');
UPDATE moves SET schritt = pg_temp.neuer_schritt(schritt, frage), frage = pg_temp.neue_frage(frage)
WHERE schritt IN ('weg', 'eingriff') OR frage IN ('lage', 'wirkung', 'weg', 'nebenfolgen', 'wert');

-- What the machine proposed is kept next to what was released (Q1): same keys, same mapping.
UPDATE map_points
SET proposal = proposal || jsonb_build_object(
    'schritt', pg_temp.neuer_schritt(proposal->>'schritt', proposal->>'frage'),
    'frage', pg_temp.neue_frage(proposal->>'frage'))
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

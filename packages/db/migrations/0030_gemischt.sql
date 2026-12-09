-- A third label, "gemischt" (roadmap R3; Stephan's v12): fact and value in one statement, where the
-- machine could not split it. It goes to both zones: evidence can settle its fact part, the council
-- decides its value part (packages/pipeline/src/kern/position.ts isFact/isValue).
ALTER TABLE map_points DROP CONSTRAINT IF EXISTS map_points_typ_check;
ALTER TABLE map_points ADD CONSTRAINT map_points_typ_check CHECK (typ IN ('T', 'W', 'G', 'verfahren', 'luecke'));
ALTER TABLE moves DROP CONSTRAINT IF EXISTS moves_typ_check;
ALTER TABLE moves ADD CONSTRAINT moves_typ_check CHECK (typ IN ('T', 'W', 'G', 'verfahren'));

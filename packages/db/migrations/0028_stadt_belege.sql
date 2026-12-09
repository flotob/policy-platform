-- The town's own evidence (roadmap B3, Florian 2026-12-06): the machine reads the town's documents for the
-- start skeleton; a premise the town rests on its own figures, a study or a comparable case points at that
-- source in the evidence register. It counts as evidence for the premise like a cited source, once.
ALTER TABLE map_points ADD COLUMN beleg_id uuid;
ALTER TABLE map_points ADD CONSTRAINT map_points_beleg_fk FOREIGN KEY (beleg_id, consultation_id) REFERENCES belege (id, consultation_id);

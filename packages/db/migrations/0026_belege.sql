-- Evidence as entries of its own (roadmap B2, Florian 2026-12-06): a study, own figures or a comparable
-- case, with what is known about it (title, publisher, year, link), and every passage that cites it
-- (moves.beleg_id). One source counts once in the evidence balance, however many statements cite it
-- ("Beweiskraft statt Kopfzahl"); how often it was cited stands beside it. The machine proposes an entry
-- from the passage and recognises a source cited before; the editors confirm, correct, merge or discard.
-- Only confirmed entries are named in public.
CREATE TABLE belege (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    consultation_id uuid NOT NULL REFERENCES consultations(id) ON DELETE CASCADE,
    art text NOT NULL CHECK (art IN ('messdaten', 'studie', 'vergleichsfall')),
    titel text NOT NULL,
    herausgeber text,
    jahr integer,
    link text,
    -- vorschlag = the machine's; bestaetigt = a person (or, in machine mode, the machine named as such);
    -- verworfen = not a source after all (its passages count as plain claims again).
    status text NOT NULL DEFAULT 'vorschlag' CHECK (status IN ('vorschlag', 'bestaetigt', 'verworfen')),
    -- Two entries for one source: the editors fold one into the other; its passages move with it.
    merged_into uuid REFERENCES belege(id),
    created_by text NOT NULL,
    decided_by text,
    decided_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    -- A move may only cite an entry of its own procedure (the reference below is by both columns).
    UNIQUE (id, consultation_id)
);
CREATE INDEX belege_consultation_idx ON belege (consultation_id, status);
-- Merges are kept flat (an entry folded into another that is itself folded moves along), so
-- merged_into always names a live entry.
ALTER TABLE moves ADD COLUMN beleg_id uuid;
ALTER TABLE moves ADD CONSTRAINT moves_beleg_fk FOREIGN KEY (beleg_id, consultation_id) REFERENCES belege (id, consultation_id);
CREATE INDEX moves_beleg_idx ON moves (beleg_id) WHERE beleg_id IS NOT NULL;

ALTER TABLE belege ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_belege ON belege;
CREATE POLICY tenant_isolation_belege ON belege
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON belege TO policy_app;

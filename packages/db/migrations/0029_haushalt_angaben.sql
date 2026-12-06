-- Who took part (roadmap T1, T2; Florian 2026-12-06).
--
-- T2: a code for every household, printed on something the town sends to all households anyway (the
-- waste calendar). It is linked to no name; it only shows that it came from a household of the town.
-- Up to campaigns.params.householdMax persons (default 5) can use one code; their votes count as
-- confirmed and every bridge is checked among them too. Later users still vote, just not confirmed.
ALTER TABLE campaign_invites DROP CONSTRAINT IF EXISTS campaign_invites_kind_check;
ALTER TABLE campaign_invites ADD CONSTRAINT campaign_invites_kind_check CHECK (kind IN ('einladung', 'gelost', 'haushalt'));
CREATE TABLE campaign_invite_uses (
    invite_id uuid NOT NULL REFERENCES campaign_invites(id) ON DELETE CASCADE,
    participant_id uuid NOT NULL REFERENCES participants(id) ON DELETE CASCADE,
    tenant_id uuid NOT NULL REFERENCES tenants(id),
    used_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (invite_id, participant_id)
);
CREATE INDEX campaign_invite_uses_participant_idx ON campaign_invite_uses (participant_id);
ALTER TABLE campaign_invite_uses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation_campaign_invite_uses ON campaign_invite_uses;
CREATE POLICY tenant_isolation_campaign_invite_uses ON campaign_invite_uses
    USING (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)
    WITH CHECK (tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid);
GRANT SELECT, INSERT, UPDATE, DELETE ON campaign_invite_uses TO policy_app;

-- T1: voluntary details — district (the town's own list) and age group — so the report can say who
-- took part and who is missing. Never required, never used for camps or weights.
ALTER TABLE participants ADD COLUMN angaben jsonb;

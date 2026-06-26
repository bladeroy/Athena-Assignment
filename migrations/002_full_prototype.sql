BEGIN;

ALTER TABLE programs ADD COLUMN IF NOT EXISTS tenant_key text;
UPDATE programs SET tenant_key = COALESCE(tenant_key, external_id, id::text);
ALTER TABLE programs ALTER COLUMN tenant_key SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_programs_tenant_key ON programs(tenant_key);

ALTER TABLE users ADD COLUMN IF NOT EXISTS program_id uuid REFERENCES programs(id) ON DELETE SET NULL;
ALTER TABLE case_types ADD COLUMN IF NOT EXISTS program_id uuid REFERENCES programs(id) ON DELETE CASCADE;
ALTER TABLE case_types ADD COLUMN IF NOT EXISTS field_schema jsonb NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE case_types DROP CONSTRAINT IF EXISTS case_types_code_key;
CREATE UNIQUE INDEX IF NOT EXISTS idx_case_types_program_code ON case_types(program_id, code);

ALTER TABLE cases ADD COLUMN IF NOT EXISTS location text;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS data jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE cases ADD COLUMN IF NOT EXISTS version integer NOT NULL DEFAULT 1;

ALTER TABLE activities ADD COLUMN IF NOT EXISTS client_activity_id text;
ALTER TABLE activities ADD COLUMN IF NOT EXISTS device_id text;
ALTER TABLE activities ADD COLUMN IF NOT EXISTS server_received_at timestamptz NOT NULL DEFAULT now();
CREATE UNIQUE INDEX IF NOT EXISTS idx_activities_idempotency
  ON activities(user_id, device_id, client_activity_id)
  WHERE client_activity_id IS NOT NULL;

ALTER TABLE external_events ADD COLUMN IF NOT EXISTS case_id uuid REFERENCES cases(id) ON DELETE CASCADE;
CREATE INDEX IF NOT EXISTS idx_external_events_case_id ON external_events(case_id);

ALTER TABLE data_quality_issues ADD COLUMN IF NOT EXISTS program_id uuid REFERENCES programs(id) ON DELETE CASCADE;
ALTER TABLE data_quality_issues ADD COLUMN IF NOT EXISTS case_id uuid REFERENCES cases(id) ON DELETE CASCADE;
ALTER TABLE data_quality_issues ADD COLUMN IF NOT EXISTS activity_id uuid REFERENCES activities(id) ON DELETE CASCADE;
ALTER TABLE data_quality_issues ADD COLUMN IF NOT EXISTS field_name text;
CREATE INDEX IF NOT EXISTS idx_quality_case_id ON data_quality_issues(case_id);

COMMIT;

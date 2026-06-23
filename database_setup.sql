BEGIN;

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE users (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    external_id text UNIQUE,
    email text UNIQUE,
    password_hash text,
    first_name text NOT NULL,
    last_name text NOT NULL,
    role text NOT NULL,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE programs (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    external_id text UNIQUE,
    name text NOT NULL,
    description text,
    status text NOT NULL DEFAULT 'active',
    start_date date,
    end_date date,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT programs_date_order_chk CHECK (
        end_date IS NULL OR start_date IS NULL OR end_date >= start_date
    )
);

CREATE TABLE case_types (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code text NOT NULL UNIQUE,
    name text NOT NULL,
    description text,
    is_active boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cases (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    external_id text UNIQUE,
    program_id uuid REFERENCES programs(id) ON DELETE SET NULL,
    case_type_id uuid REFERENCES case_types(id) ON DELETE SET NULL,
    case_number text NOT NULL UNIQUE,
    title text NOT NULL,
    description text,
    status text NOT NULL DEFAULT 'open',
    priority text NOT NULL DEFAULT 'normal',
    opened_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT cases_closed_after_opened_chk CHECK (
        closed_at IS NULL OR closed_at >= opened_at
    )
);

CREATE TABLE case_assignments (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
    user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    assigned_by_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    assignment_role text NOT NULL DEFAULT 'owner',
    assigned_at timestamptz NOT NULL DEFAULT now(),
    unassigned_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT case_assignments_date_order_chk CHECK (
        unassigned_at IS NULL OR unassigned_at >= assigned_at
    )
);

CREATE TABLE activities (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    case_id uuid REFERENCES cases(id) ON DELETE CASCADE,
    user_id uuid REFERENCES users(id) ON DELETE SET NULL,
    activity_type text NOT NULL,
    subject text NOT NULL,
    notes text,
    occurred_at timestamptz NOT NULL DEFAULT now(),
    metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sync_sessions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    source_system text NOT NULL,
    status text NOT NULL DEFAULT 'started',
    started_at timestamptz NOT NULL DEFAULT now(),
    finished_at timestamptz,
    records_processed integer NOT NULL DEFAULT 0,
    records_created integer NOT NULL DEFAULT 0,
    records_updated integer NOT NULL DEFAULT 0,
    records_failed integer NOT NULL DEFAULT 0,
    error_message text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT sync_sessions_finished_after_started_chk CHECK (
        finished_at IS NULL OR finished_at >= started_at
    ),
    CONSTRAINT sync_sessions_counts_nonnegative_chk CHECK (
        records_processed >= 0
        AND records_created >= 0
        AND records_updated >= 0
        AND records_failed >= 0
    )
);

CREATE TABLE data_quality_issues (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_session_id uuid REFERENCES sync_sessions(id) ON DELETE SET NULL,
    table_name text NOT NULL,
    record_external_id text,
    issue_type text NOT NULL,
    severity text NOT NULL DEFAULT 'warning',
    description text NOT NULL,
    status text NOT NULL DEFAULT 'open',
    detected_at timestamptz NOT NULL DEFAULT now(),
    resolved_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT data_quality_issues_resolved_after_detected_chk CHECK (
        resolved_at IS NULL OR resolved_at >= detected_at
    )
);

CREATE TABLE external_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sync_session_id uuid REFERENCES sync_sessions(id) ON DELETE SET NULL,
    source_system text NOT NULL,
    event_type text NOT NULL,
    external_event_id text,
    entity_type text,
    entity_external_id text,
    payload jsonb NOT NULL DEFAULT '{}'::jsonb,
    received_at timestamptz NOT NULL DEFAULT now(),
    processed_at timestamptz,
    status text NOT NULL DEFAULT 'received',
    error_message text,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT external_events_source_event_unique UNIQUE (
        source_system,
        external_event_id
    )
);

CREATE INDEX idx_users_role ON users(role);
CREATE INDEX idx_programs_status ON programs(status);
CREATE INDEX idx_cases_program_id ON cases(program_id);
CREATE INDEX idx_cases_case_type_id ON cases(case_type_id);
CREATE INDEX idx_cases_status ON cases(status);
CREATE INDEX idx_case_assignments_case_id ON case_assignments(case_id);
CREATE INDEX idx_case_assignments_user_id ON case_assignments(user_id);
CREATE UNIQUE INDEX idx_case_assignments_active_owner
    ON case_assignments(case_id, user_id, assignment_role)
    WHERE unassigned_at IS NULL;
CREATE INDEX idx_activities_case_id ON activities(case_id);
CREATE INDEX idx_activities_user_id ON activities(user_id);
CREATE INDEX idx_activities_occurred_at ON activities(occurred_at);
CREATE INDEX idx_sync_sessions_source_status ON sync_sessions(source_system, status);
CREATE INDEX idx_data_quality_issues_sync_session_id ON data_quality_issues(sync_session_id);
CREATE INDEX idx_data_quality_issues_status ON data_quality_issues(status);
CREATE INDEX idx_external_events_sync_session_id ON external_events(sync_session_id);
CREATE INDEX idx_external_events_status ON external_events(status);
CREATE INDEX idx_external_events_entity ON external_events(entity_type, entity_external_id);

COMMIT;

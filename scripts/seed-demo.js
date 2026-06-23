import 'dotenv/config';
import { pool } from '../src/db.js';

try {
  const userResult = await pool.query(
    `
      SELECT id
      FROM users
      WHERE email = $1
    `,
    ['admin@example.com'],
  );

  if (userResult.rowCount === 0) {
    console.error('Create admin@example.com first with npm run create-user -- admin@example.com password123 Admin User admin');
    process.exit(1);
  }

  const userId = userResult.rows[0].id;

  const programResult = await pool.query(
    `
      INSERT INTO programs (external_id, name, description)
      VALUES ($1, $2, $3)
      ON CONFLICT (external_id)
      DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        updated_at = now()
      RETURNING id
    `,
    ['demo-program', 'Demo Assistance Program', 'Sample program for local API testing.'],
  );

  const caseTypeResult = await pool.query(
    `
      INSERT INTO case_types (code, name, description)
      VALUES ($1, $2, $3)
      ON CONFLICT (code)
      DO UPDATE SET
        name = EXCLUDED.name,
        description = EXCLUDED.description,
        updated_at = now()
      RETURNING id
    `,
    ['INTAKE', 'Intake', 'Initial intake case type.'],
  );

  const caseResult = await pool.query(
    `
      INSERT INTO cases (
        external_id,
        program_id,
        case_type_id,
        case_number,
        title,
        description,
        priority
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7)
      ON CONFLICT (case_number)
      DO UPDATE SET
        program_id = EXCLUDED.program_id,
        case_type_id = EXCLUDED.case_type_id,
        title = EXCLUDED.title,
        description = EXCLUDED.description,
        priority = EXCLUDED.priority,
        updated_at = now()
      RETURNING id
    `,
    [
      'demo-case-001',
      programResult.rows[0].id,
      caseTypeResult.rows[0].id,
      'CASE-001',
      'Demo referral case',
      'Sample case created for local database verification.',
      'normal',
    ],
  );

  const caseId = caseResult.rows[0].id;

  await pool.query(
    `
      INSERT INTO case_assignments (case_id, user_id, assigned_by_user_id, assignment_role)
      VALUES ($1, $2, $2, 'owner')
      ON CONFLICT (case_id, user_id, assignment_role)
      WHERE unassigned_at IS NULL
      DO UPDATE SET updated_at = now()
    `,
    [caseId, userId],
  );

  await pool.query(
    `
      INSERT INTO activities (case_id, user_id, activity_type, subject, notes)
      VALUES ($1, $2, 'note', 'Demo activity', 'Sample activity created for local database verification.')
    `,
    [caseId, userId],
  );

  const syncResult = await pool.query(
    `
      INSERT INTO sync_sessions (
        source_system,
        status,
        finished_at,
        records_processed,
        records_created
      )
      VALUES ('demo-source', 'completed', now(), 1, 1)
      RETURNING id
    `,
  );

  await pool.query(
    `
      INSERT INTO external_events (
        sync_session_id,
        source_system,
        event_type,
        external_event_id,
        entity_type,
        entity_external_id,
        payload,
        processed_at,
        status
      )
      VALUES ($1, 'demo-source', 'case.created', 'demo-event-001', 'case', 'demo-case-001', $2, now(), 'processed')
      ON CONFLICT (source_system, external_event_id)
      DO UPDATE SET
        sync_session_id = EXCLUDED.sync_session_id,
        payload = EXCLUDED.payload,
        processed_at = now(),
        status = 'processed',
        updated_at = now()
    `,
    [syncResult.rows[0].id, { caseNumber: 'CASE-001' }],
  );

  console.log('Demo data created.');
} finally {
  await pool.end();
}

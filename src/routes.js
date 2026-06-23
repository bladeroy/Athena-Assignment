import { Router } from 'express';
import { signToken, verifyPassword, requireAuth } from './auth.js';
import { asyncHandler } from './errors.js';
import { query, withTransaction } from './db.js';

export const router = Router();

router.get('/health', (req, res) => {
  res.json({ status: 'ok' });
});

router.get('/login', (req, res) => {
  res.status(405).json({
    error: 'Use POST /api/login with a JSON body containing email and password',
    example: {
      email: 'admin@example.com',
      password: 'password123',
    },
  });
});

router.post('/login', asyncHandler(async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'email and password are required' });
  }

  const result = await query(
    `
      SELECT id, email, password_hash, first_name, last_name, role, is_active
      FROM users
      WHERE lower(email) = lower($1)
    `,
    [email],
  );

  const user = result.rows[0];
  const passwordMatches = await verifyPassword(password, user?.password_hash);

  if (!user || !user.is_active || !passwordMatches) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const { password_hash: passwordHash, ...safeUser } = user;

  return res.json({
    token: signToken(user),
    user: safeUser,
  });
}));

router.post('/cases', requireAuth, asyncHandler(async (req, res) => {
  const {
    programId,
    caseTypeId,
    caseNumber,
    title,
    description = null,
    status = 'open',
    priority = 'normal',
    openedAt = null,
  } = req.body;

  if (!caseNumber || !title) {
    return res.status(400).json({ error: 'caseNumber and title are required' });
  }

  const result = await query(
    `
      INSERT INTO cases (
        program_id,
        case_type_id,
        case_number,
        title,
        description,
        status,
        priority,
        opened_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, COALESCE($8, now()))
      RETURNING *
    `,
    [programId || null, caseTypeId || null, caseNumber, title, description, status, priority, openedAt],
  );

  return res.status(201).json({ case: result.rows[0] });
}));

router.post('/cases/:caseId/assign', requireAuth, asyncHandler(async (req, res) => {
  const { caseId } = req.params;
  const {
    userId,
    assignedByUserId = req.user.id,
    assignmentRole = 'owner',
  } = req.body;

  if (!userId) {
    return res.status(400).json({ error: 'userId is required' });
  }

  const result = await query(
    `
      INSERT INTO case_assignments (
        case_id,
        user_id,
        assigned_by_user_id,
        assignment_role
      )
      VALUES ($1, $2, $3, $4)
      ON CONFLICT (case_id, user_id, assignment_role)
      WHERE unassigned_at IS NULL
      DO UPDATE SET
        assigned_by_user_id = EXCLUDED.assigned_by_user_id,
        updated_at = now()
      RETURNING *
    `,
    [caseId, userId, assignedByUserId, assignmentRole],
  );

  return res.status(201).json({ assignment: result.rows[0] });
}));

router.get('/cases/assigned', requireAuth, asyncHandler(async (req, res) => {
  const userId = req.query.userId || req.user.id;

  const result = await query(
    `
      SELECT
        c.*,
        ca.id AS assignment_id,
        ca.assignment_role,
        ca.assigned_at,
        p.name AS program_name,
        ct.name AS case_type_name
      FROM case_assignments ca
      JOIN cases c ON c.id = ca.case_id
      LEFT JOIN programs p ON p.id = c.program_id
      LEFT JOIN case_types ct ON ct.id = c.case_type_id
      WHERE ca.user_id = $1
        AND ca.unassigned_at IS NULL
      ORDER BY ca.assigned_at DESC
    `,
    [userId],
  );

  return res.json({ cases: result.rows });
}));

router.post('/cases/:caseId/activities', requireAuth, asyncHandler(async (req, res) => {
  const { caseId } = req.params;
  const {
    activityType,
    subject,
    notes = null,
    occurredAt = null,
    metadata = {},
  } = req.body;

  if (!activityType || !subject) {
    return res.status(400).json({ error: 'activityType and subject are required' });
  }

  const result = await query(
    `
      INSERT INTO activities (
        case_id,
        user_id,
        activity_type,
        subject,
        notes,
        occurred_at,
        metadata
      )
      VALUES ($1, $2, $3, $4, $5, COALESCE($6, now()), $7)
      RETURNING *
    `,
    [caseId, req.user.id, activityType, subject, notes, occurredAt, metadata],
  );

  return res.status(201).json({ activity: result.rows[0] });
}));

router.post('/sync', requireAuth, asyncHandler(async (req, res) => {
  const { sourceSystem, events = [] } = req.body;

  if (!sourceSystem) {
    return res.status(400).json({ error: 'sourceSystem is required' });
  }

  if (!Array.isArray(events)) {
    return res.status(400).json({ error: 'events must be an array' });
  }

  const syncSession = await withTransaction(async (client) => {
    const sessionResult = await client.query(
      `
        INSERT INTO sync_sessions (source_system, status)
        VALUES ($1, 'started')
        RETURNING *
      `,
      [sourceSystem],
    );

    const session = sessionResult.rows[0];
    let recordsCreated = 0;
    let recordsFailed = 0;

    for (const event of events) {
      try {
        await client.query(
          `
            INSERT INTO external_events (
              sync_session_id,
              source_system,
              event_type,
              external_event_id,
              entity_type,
              entity_external_id,
              payload,
              status
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, 'received')
            ON CONFLICT (source_system, external_event_id)
            DO UPDATE SET
              sync_session_id = EXCLUDED.sync_session_id,
              event_type = EXCLUDED.event_type,
              entity_type = EXCLUDED.entity_type,
              entity_external_id = EXCLUDED.entity_external_id,
              payload = EXCLUDED.payload,
              received_at = now(),
              status = 'received',
              updated_at = now()
          `,
          [
            session.id,
            sourceSystem,
            event.eventType || 'unknown',
            event.externalEventId || null,
            event.entityType || null,
            event.entityExternalId || null,
            event.payload || {},
          ],
        );
        recordsCreated += 1;
      } catch (error) {
        recordsFailed += 1;
      }
    }

    const completedResult = await client.query(
      `
        UPDATE sync_sessions
        SET
          status = $2,
          finished_at = now(),
          records_processed = $3,
          records_created = $4,
          records_failed = $5,
          updated_at = now()
        WHERE id = $1
        RETURNING *
      `,
      [
        session.id,
        recordsFailed > 0 ? 'completed_with_errors' : 'completed',
        events.length,
        recordsCreated,
        recordsFailed,
      ],
    );

    return completedResult.rows[0];
  });

  return res.status(201).json({ syncSession });
}));

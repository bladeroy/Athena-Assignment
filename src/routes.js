import { Router } from 'express';
import { signToken, verifyPassword, requireAuth } from './auth.js';
import { asyncHandler } from './errors.js';
import { query, withTransaction } from './db.js';
import { evaluateData, saveIssues } from './quality.js';

export const router = Router();

function programIdFor(req) {
  return req.user.program_id;
}

router.get('/health', asyncHandler(async (req, res) => {
  const result = await query('SELECT current_database() AS database, now() AS server_time');
  res.json({ status: 'ok', ...result.rows[0] });
}));

router.post('/login', asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password) return res.status(400).json({ error: 'email and password are required' });

  const result = await query(
    `SELECT id, email, password_hash, first_name, last_name, role, is_active, program_id
     FROM users WHERE lower(email) = lower($1)`,
    [email],
  );
  const user = result.rows[0];
  if (!user || !user.is_active || !(await verifyPassword(password, user.password_hash))) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }
  const { password_hash, ...safeUser } = user;
  return res.json({ token: signToken(user), user: safeUser });
}));

router.get('/me', requireAuth, (req, res) => res.json({ user: req.user }));

router.get('/reference', requireAuth, asyncHandler(async (req, res) => {
  const [programs, caseTypes, agents] = await Promise.all([
    query('SELECT id, name, description FROM programs WHERE id = $1', [programIdFor(req)]),
    query(
      `SELECT id, code, name, description, field_schema
       FROM case_types WHERE program_id = $1 AND is_active = true ORDER BY name`,
      [programIdFor(req)],
    ),
    query(
      `SELECT id, first_name, last_name, email, role
       FROM users WHERE program_id = $1 AND is_active = true ORDER BY first_name, last_name`,
      [programIdFor(req)],
    ),
  ]);
  res.json({ program: programs.rows[0], caseTypes: caseTypes.rows, agents: agents.rows });
}));

router.get('/dashboard', requireAuth, asyncHandler(async (req, res) => {
  const programId = programIdFor(req);
  const [metrics, statuses, recent, issues] = await Promise.all([
    query(
      `SELECT
        count(*)::int AS total_cases,
        count(*) FILTER (WHERE status IN ('open', 'active'))::int AS active_cases,
        count(*) FILTER (
          WHERE priority = 'high' OR lower(COALESCE(data->>'riskLevel', '')) = 'high'
        )::int AS high_risk_cases,
        count(*) FILTER (WHERE updated_at >= now() - interval '7 days')::int AS recently_updated
       FROM cases WHERE program_id = $1`,
      [programId],
    ),
    query(
      `SELECT status, count(*)::int AS count FROM cases
       WHERE program_id = $1 GROUP BY status ORDER BY count DESC`,
      [programId],
    ),
    query(
      `SELECT c.id, c.case_number, c.title, c.status, c.priority, c.updated_at,
        concat(u.first_name, ' ', u.last_name) AS assignee
       FROM cases c
       LEFT JOIN case_assignments ca ON ca.case_id = c.id AND ca.unassigned_at IS NULL
       LEFT JOIN users u ON u.id = ca.user_id
       WHERE c.program_id = $1 ORDER BY c.updated_at DESC LIMIT 6`,
      [programId],
    ),
    query(
      `SELECT count(*)::int AS open_issues,
        count(DISTINCT case_id)::int AS affected_cases
       FROM data_quality_issues WHERE program_id = $1 AND status = 'open'`,
      [programId],
    ),
  ]);
  const total = metrics.rows[0].total_cases || 0;
  const affected = issues.rows[0].affected_cases || 0;
  const score = total ? Math.round(((total - affected) / total) * 100) : 100;
  res.json({
    metrics: { ...metrics.rows[0], ...issues.rows[0], quality_score: score },
    statuses: statuses.rows,
    recentCases: recent.rows,
  });
}));

router.get('/cases', requireAuth, asyncHandler(async (req, res) => {
  const values = [programIdFor(req)];
  let where = 'c.program_id = $1';
  if (req.query.assignedTo) {
    values.push(req.query.assignedTo);
    where += ` AND ca.user_id = $${values.length}`;
  }
  if (req.query.status) {
    values.push(req.query.status);
    where += ` AND c.status = $${values.length}`;
  }
  const result = await query(
    `SELECT c.*, ct.name AS case_type_name,
      concat(u.first_name, ' ', u.last_name) AS assignee, u.id AS assignee_id,
      count(DISTINCT dqi.id) FILTER (WHERE dqi.status = 'open')::int AS issue_count
     FROM cases c
     LEFT JOIN case_types ct ON ct.id = c.case_type_id
     LEFT JOIN case_assignments ca ON ca.case_id = c.id AND ca.unassigned_at IS NULL
     LEFT JOIN users u ON u.id = ca.user_id
     LEFT JOIN data_quality_issues dqi ON dqi.case_id = c.id
     WHERE ${where}
     GROUP BY c.id, ct.name, u.id ORDER BY c.updated_at DESC`,
    values,
  );
  res.json({ cases: result.rows });
}));

router.post('/cases', requireAuth, asyncHandler(async (req, res) => {
  const { caseTypeId, caseNumber, title, description = null, status = 'open',
    priority = 'normal', location = null, data = {}, assignedTo = null } = req.body;
  if (!caseTypeId || !caseNumber || !title) {
    return res.status(400).json({ error: 'caseTypeId, caseNumber and title are required' });
  }

  const created = await withTransaction(async (client) => {
    const typeResult = await client.query(
      'SELECT field_schema FROM case_types WHERE id = $1 AND program_id = $2',
      [caseTypeId, programIdFor(req)],
    );
    if (!typeResult.rowCount) {
      const error = new Error('Case type not found');
      error.status = 400;
      throw error;
    }
    const result = await client.query(
      `INSERT INTO cases (program_id, case_type_id, case_number, title, description, status, priority, location, data)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [programIdFor(req), caseTypeId, caseNumber, title, description, status, priority, location, data],
    );
    const newCase = result.rows[0];
    if (assignedTo) {
      await client.query(
        `INSERT INTO case_assignments (case_id, user_id, assigned_by_user_id)
         VALUES ($1,$2,$3)`,
        [newCase.id, assignedTo, req.user.id],
      );
    }
    const issues = evaluateData(typeResult.rows[0].field_schema, data, null, 'case');
    await saveIssues(client, { programId: programIdFor(req), caseId: newCase.id, issues });
    return { ...newCase, issues };
  });
  res.status(201).json({ case: created });
}));

router.post('/cases/:caseId/assign', requireAuth, asyncHandler(async (req, res) => {
  const { userId } = req.body;
  if (!userId) return res.status(400).json({ error: 'userId is required' });
  const result = await withTransaction(async (client) => {
    const allowed = await client.query(
      `SELECT 1 FROM cases c JOIN users u ON u.program_id = c.program_id
       WHERE c.id = $1 AND c.program_id = $2 AND u.id = $3`,
      [req.params.caseId, programIdFor(req), userId],
    );
    if (!allowed.rowCount) {
      const error = new Error('Case or agent not found');
      error.status = 400;
      throw error;
    }
    await client.query(
      'UPDATE case_assignments SET unassigned_at = now() WHERE case_id = $1 AND unassigned_at IS NULL',
      [req.params.caseId],
    );
    return client.query(
      `INSERT INTO case_assignments (case_id,user_id,assigned_by_user_id)
       VALUES ($1,$2,$3) RETURNING *`,
      [req.params.caseId, userId, req.user.id],
    );
  });
  res.status(201).json({ assignment: result.rows[0] });
}));

router.get('/cases/:caseId', requireAuth, asyncHandler(async (req, res) => {
  const caseResult = await query(
    `SELECT c.*, ct.name AS case_type_name, ct.field_schema,
      concat(u.first_name, ' ', u.last_name) AS assignee, u.id AS assignee_id
     FROM cases c
     LEFT JOIN case_types ct ON ct.id = c.case_type_id
     LEFT JOIN case_assignments ca ON ca.case_id = c.id AND ca.unassigned_at IS NULL
     LEFT JOIN users u ON u.id = ca.user_id
     WHERE c.id = $1 AND c.program_id = $2`,
    [req.params.caseId, programIdFor(req)],
  );
  if (!caseResult.rowCount) return res.status(404).json({ error: 'Case not found' });

  const [timeline, issues] = await Promise.all([
    query(
      `SELECT * FROM (
        SELECT id, 'activity' AS kind, activity_type AS type, subject AS title,
          notes AS description, occurred_at AS occurred_at, metadata AS data,
          server_received_at
        FROM activities WHERE case_id = $1
        UNION ALL
        SELECT id, 'external' AS kind, event_type AS type, event_type AS title,
          source_system AS description, received_at AS occurred_at, payload AS data,
          received_at AS server_received_at
        FROM external_events WHERE case_id = $1
       ) timeline ORDER BY occurred_at DESC, server_received_at DESC`,
      [req.params.caseId],
    ),
    query(
      `SELECT id, issue_type, severity, description, field_name, status, detected_at
       FROM data_quality_issues WHERE case_id = $1 ORDER BY detected_at DESC`,
      [req.params.caseId],
    ),
  ]);
  res.json({ case: caseResult.rows[0], timeline: timeline.rows, issues: issues.rows });
}));

router.post('/sync/activities', requireAuth, asyncHandler(async (req, res) => {
  const { deviceId, activities = [] } = req.body;
  if (!deviceId || !Array.isArray(activities)) {
    return res.status(400).json({ error: 'deviceId and activities array are required' });
  }

  const synced = await withTransaction(async (client) => {
    const results = [];
    for (const item of activities) {
      const caseResult = await client.query(
        `SELECT c.id, c.program_id, ct.field_schema FROM cases c
         LEFT JOIN case_types ct ON ct.id = c.case_type_id
         WHERE c.id = $1 AND c.program_id = $2`,
        [item.caseId, programIdFor(req)],
      );
      if (!caseResult.rowCount || !item.clientActivityId || !item.activityType || !item.subject) {
        results.push({ clientActivityId: item.clientActivityId, status: 'rejected', error: 'Invalid activity' });
        continue;
      }
      const insert = await client.query(
        `INSERT INTO activities (
          case_id,user_id,activity_type,subject,notes,occurred_at,metadata,client_activity_id,device_id
         ) VALUES ($1,$2,$3,$4,$5,COALESCE($6,now()),$7,$8,$9)
         ON CONFLICT (user_id,device_id,client_activity_id) WHERE client_activity_id IS NOT NULL
         DO NOTHING RETURNING *`,
        [item.caseId, req.user.id, item.activityType, item.subject, item.notes || null,
          item.occurredAt || null, item.metadata || {}, item.clientActivityId, deviceId],
      );
      let activity = insert.rows[0];
      let status = 'created';
      if (!activity) {
        const existing = await client.query(
          `SELECT * FROM activities WHERE user_id=$1 AND device_id=$2 AND client_activity_id=$3`,
          [req.user.id, deviceId, item.clientActivityId],
        );
        activity = existing.rows[0];
        status = 'duplicate';
      } else {
        const issues = evaluateData(caseResult.rows[0].field_schema, item.metadata || {}, item.occurredAt, 'activity');
        await saveIssues(client, {
          programId: programIdFor(req), caseId: item.caseId, activityId: activity.id, issues,
        });
      }
      results.push({ clientActivityId: item.clientActivityId, status, serverId: activity.id });
    }
    return results;
  });
  res.json({ results: synced, serverTime: new Date().toISOString() });
}));

router.post('/external-events', requireAuth, asyncHandler(async (req, res) => {
  const { sourceSystem, externalEventId, eventType, caseExternalId, caseId, payload = {} } = req.body;
  if (!sourceSystem || !externalEventId || !eventType || (!caseExternalId && !caseId)) {
    return res.status(400).json({ error: 'sourceSystem, externalEventId, eventType and case identifier are required' });
  }
  const result = await query(
    `INSERT INTO external_events (source_system,event_type,external_event_id,entity_type,
      entity_external_id,payload,status,processed_at,case_id)
     SELECT $1,$2,$3,'case',COALESCE($4,c.external_id),$5,'processed',now(),c.id
     FROM cases c WHERE (${caseId ? 'c.id = $6' : 'c.external_id = $6'}) AND c.program_id = $7
     ON CONFLICT (source_system,external_event_id)
     DO UPDATE SET updated_at=now()
     RETURNING *`,
    [sourceSystem, eventType, externalEventId, caseExternalId || null, payload,
      caseId || caseExternalId, programIdFor(req)],
  );
  if (!result.rowCount) return res.status(404).json({ error: 'Case not found' });
  res.status(201).json({ event: result.rows[0] });
}));

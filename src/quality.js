export function evaluateData(fieldSchema = [], data = {}, occurredAt = null, scope = null) {
  const issues = [];

  for (const field of (fieldSchema || []).filter(item => !scope || !item.scope || item.scope === scope)) {
    const value = data?.[field.key];
    const missing = value === undefined || value === null || value === '';

    if (field.required && missing) {
      issues.push({
        fieldName: field.key,
        issueType: 'missing_required',
        severity: 'error',
        description: `${field.label || field.key} is required.`,
      });
      continue;
    }

    if (missing) continue;

    if (field.type === 'number' && typeof value !== 'number') {
      issues.push({
        fieldName: field.key,
        issueType: 'invalid_type',
        severity: 'error',
        description: `${field.label || field.key} must be a number.`,
      });
    }

    if (typeof value === 'number' && field.min !== undefined && value < field.min) {
      issues.push({
        fieldName: field.key,
        issueType: 'below_minimum',
        severity: 'warning',
        description: `${field.label || field.key} is below the expected minimum of ${field.min}.`,
      });
    }

    if (typeof value === 'number' && field.max !== undefined && value > field.max) {
      issues.push({
        fieldName: field.key,
        issueType: 'above_maximum',
        severity: 'warning',
        description: `${field.label || field.key} is above the expected maximum of ${field.max}.`,
      });
    }
  }

  if (occurredAt && new Date(occurredAt).getTime() > Date.now() + 5 * 60 * 1000) {
    issues.push({
      fieldName: 'occurredAt',
      issueType: 'future_timestamp',
      severity: 'warning',
      description: 'Activity time is in the future; the device clock may be incorrect.',
    });
  }

  return issues;
}

export async function saveIssues(client, { programId, caseId, activityId = null, issues }) {
  for (const issue of issues) {
    await client.query(
      `
        INSERT INTO data_quality_issues (
          program_id, case_id, activity_id, table_name, record_external_id,
          issue_type, severity, description, field_name
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      `,
      [
        programId,
        caseId,
        activityId,
        activityId ? 'activities' : 'cases',
        activityId || caseId,
        issue.issueType,
        issue.severity,
        issue.description,
        issue.fieldName,
      ],
    );
  }
}

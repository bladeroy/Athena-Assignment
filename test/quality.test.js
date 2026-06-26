import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateData } from '../src/quality.js';

const schema = [
  { key: 'crop', label: 'Crop', type: 'text', required: true },
  { key: 'yieldKg', label: 'Yield', type: 'number', min: 0, max: 5000 },
];

test('flags missing required fields without rejecting the record', () => {
  const issues = evaluateData(schema, { yieldKg: 100 });
  assert.equal(issues.length, 1);
  assert.equal(issues[0].issueType, 'missing_required');
});

test('flags numeric anomalies', () => {
  const issues = evaluateData(schema, { crop: 'Rice', yieldKg: 9000 });
  assert.equal(issues.length, 1);
  assert.equal(issues[0].issueType, 'above_maximum');
});

test('uses server time to detect a suspicious device timestamp', () => {
  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const issues = evaluateData(schema, { crop: 'Rice' }, future);
  assert.ok(issues.some(issue => issue.issueType === 'future_timestamp'));
});

test('validates only fields belonging to the active workflow scope', () => {
  const scoped = [
    { key: 'patientName', required: true, scope: 'case' },
    { key: 'spo2Percent', required: true, type: 'number', min: 90, scope: 'activity' },
  ];
  const issues = evaluateData(scoped, { spo2Percent: 94 }, null, 'activity');
  assert.equal(issues.length, 0);
});

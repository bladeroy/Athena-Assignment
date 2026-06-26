# VillageCare — Offline-first Patient Triage

VillageCare is a working prototype for village patient triage. A coordinator creates and assigns patient cases, health workers record symptoms and vital signs offline, and doctors or supervisors review urgent cases after safe synchronization.

## Quick start

Requirements: Node.js 20+ and PostgreSQL.

```bash
npm install
npm run setup-db
npm run seed-demo
npm start
```

Open `http://localhost:3000` and sign in with:

```text
admin@example.com
password123
```

The seed also creates `agent@example.com`, `agent2@example.com`, and `doctor@example.com`, using the same password.

## Demo walkthrough

1. Sign in as the supervisor and inspect high-risk patient cases and clinical data flags.
2. Open **Patients**, select Rekha Devi, and review her home visit and PHC admission timeline.
3. Create and assign a patient triage case with demographics, complaint, conditions, and risk.
4. Open **Record visit**, select a downloaded patient, and enter temperature, pulse, SpO₂, blood pressure, symptoms, danger signs, and referral status.
5. In browser DevTools, switch Network to **Offline** and save another visit. Refresh if desired: the form shell, downloaded cases, and pending visit remain available.
6. Restore connectivity and press **Sync**. The server confirms the record and removes it from the local queue.
7. Retry the same payload if testing via API; `(user, device, clientActivityId)` prevents duplicates.

## Architecture

- **Frontend:** dependency-free PWA-style web app, served by Express. App shell and static assets are cached by a service worker. Downloaded reference/case data and pending activities use `localStorage`.
- **API:** Express + JWT. Tenant/program scope is taken from the authenticated user rather than trusted request parameters.
- **Database:** PostgreSQL with JSONB for configurable case fields and activity observations.
- **Sync:** each offline activity has a client-generated UUID and stable device ID. A partial unique index guarantees exactly-once ingestion. Server receipt time is separate from device occurrence time.
- **Conflicts:** field observations are append-only. Case edits remain coordinator-owned in this prototype, avoiding destructive last-write-wins merges. Suspicious clock values are accepted and flagged.
- **Quality:** schema-driven required/type/range checks never block field submission. Issues are persisted, scored, and shown to supervisors.

## API examples

```bash
# Login
curl -X POST http://localhost:3000/api/login \
  -H "Content-Type: application/json" \
  -d '{"email":"admin@example.com","password":"password123"}'

# Dashboard (replace TOKEN)
curl http://localhost:3000/api/dashboard -H "Authorization: Bearer TOKEN"

# Idempotent offline sync
curl -X POST http://localhost:3000/api/sync/activities \
  -H "Authorization: Bearer TOKEN" -H "Content-Type: application/json" \
  -d '{"deviceId":"health-worker-phone","activities":[{"clientActivityId":"stable-client-uuid","caseId":"CASE_UUID","activityType":"home_visit","subject":"Fever triage visit","occurredAt":"2026-06-25T10:00:00Z","metadata":{"temperatureF":102.1,"pulseBpm":104,"spo2Percent":94,"symptoms":"Fever, cough, weakness","referredToPhc":true}}]}'

# Deduplicated external event
curl -X POST http://localhost:3000/api/external-events \
  -H "Authorization: Bearer TOKEN" -H "Content-Type: application/json" \
  -d '{"sourceSystem":"PHC system","externalEventId":"admission-9001","eventType":"patient.admitted","caseExternalId":"pt-001","payload":{"facility":"Rampur PHC","status":"Admitted"}}'
```

## Tests

```bash
npm test
```

The automated tests cover the non-blocking quality rules and device-clock anomaly handling. The demo walkthrough exercises PostgreSQL-backed sync and deduplication end to end.

## Assumptions and scope

- Authentication is intentionally simple JWT/password auth; production SSO and account administration are out of scope.
- A user belongs to one program in this bounded prototype. Every case query is program-scoped.
- Activities are append-only, which makes offline merge behavior predictable. Case-master editing is online-only.
- Browser storage is appropriate for a take-home prototype. Production would use IndexedDB, encrypted device storage, background sync, key rotation, and remote session revocation.
- This is a triage workflow, not a diagnostic or prescribing system.
- The external-event endpoint is authenticated for demo safety. Production PHC/lab integrations would use provider signatures and replay windows.
# AI Implementation Notes

## Plan used

1. Audit the confidential brief and existing repository.
2. Preserve the existing Express/PostgreSQL stack.
3. Add program isolation, configurable schemas, idempotent activity sync, timelines, external events, dashboard metrics, and quality issues.
4. Build an offline-capable responsive web interface.
5. Seed and verify the complete workflow.

## Implementation decisions

- Append-only field activity avoids unsafe offline overwrites.
- Client activity UUID + stable device ID is the idempotency key.
- Device occurrence time is retained, while server receipt time controls ordering/reliability.
- Validation flags issues but does not block field staff.
- PostgreSQL JSONB keeps case-type fields configurable.
- Program identity comes from authentication to prevent cross-program reads.

## Agents, skills, and commands used

- Agent: Codex coding agent in the local repository workspace.
- Skills: no external Codex skills were invoked for the implementation work.
- Repository inspection: `rg --files`, `Get-Content`, `git status --short`, and `git log --oneline`.
- Editing: patch-based file edits.
- Verification commands: `npm test`; setup and demo commands documented in `README.md` are `npm install`, `npm run setup-db`, `npm run seed-demo`, and `npm start`.
- Runtime/API verification approach: local Express server with PostgreSQL, browser-style frontend checks, and curl examples for login, dashboard, activity sync, and external events.

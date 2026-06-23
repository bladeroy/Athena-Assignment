# Case Management Backend

## What I Did Today

- Set up a PostgreSQL database for the case management backend.
- Created the required database tables: `users`, `programs`, `cases`, `case_types`, `case_assignments`, `activities`, `sync_sessions`, `data_quality_issues`, and `external_events`.
- Added primary keys, foreign keys, timestamps, constraints, and indexes.
- Built a Node.js and Express backend connected to PostgreSQL.
- Added API endpoints for login, create case, assign case, get assigned cases, submit activity, and sync external events.
- Added JWT authentication for protected API routes.
- Added password hashing with bcrypt for login users.
- Connected the backend to PostgreSQL 18 using the `case_management` database.
- Added scripts to create the database, apply the schema, create a user, and seed demo data.

## Setup

1. Copy `.env.example` to `.env` and update `DATABASE_URL` and `JWT_SECRET`.
2. Install dependencies:

```bash
npm install
```

3. Create the PostgreSQL database and apply the schema:

```bash
npm run setup-db
```

4. Create a login user:

```bash
npm run create-user -- admin@example.com password123 Admin User admin
```

5. Optional: add demo data:

```bash
npm run seed-demo
```

6. Start the API:

```bash
npm start
```

The API runs at `http://localhost:3000`.

## Endpoints

- `GET /api/health`
- `POST /api/login`
- `POST /api/cases`
- `POST /api/cases/:caseId/assign`
- `GET /api/cases/assigned`
- `POST /api/cases/:caseId/activities`
- `POST /api/sync`

All endpoints except `/api/login` and `/api/health` require:

```text
Authorization: Bearer <token>
```

## Login Example

```http
POST /api/login
Content-Type: application/json

{
  "email": "admin@example.com",
  "password": "password123"
}
```

## pgAdmin 4

View data in:

```text
PostgreSQL 18 > Databases > case_management > Schemas > public > Tables
```

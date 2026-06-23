import 'dotenv/config';
import bcrypt from 'bcryptjs';
import { pool } from '../src/db.js';

const [email, password, firstName, lastName, role = 'case_worker'] = process.argv.slice(2);
const databaseUrl = process.env.DATABASE_URL;

if (!email || !password || !firstName || !lastName) {
  console.error('Usage: npm run create-user -- email password firstName lastName [role]');
  process.exit(1);
}

if (!databaseUrl) {
  console.error('DATABASE_URL is required. Copy .env.example to .env and set your PostgreSQL connection string.');
  process.exit(1);
}

try {
  const parsedDatabaseUrl = new URL(databaseUrl);

  if (!parsedDatabaseUrl.password) {
    console.error('DATABASE_URL must include a PostgreSQL password, for example postgres://postgres:postgres@localhost:5432/case_management');
    process.exit(1);
  }
} catch (error) {
  console.error('DATABASE_URL is not a valid connection string.');
  process.exit(1);
}

const passwordHash = await bcrypt.hash(password, 12);

try {
  const result = await pool.query(
    `
      INSERT INTO users (email, password_hash, first_name, last_name, role)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (email)
      DO UPDATE SET
        password_hash = EXCLUDED.password_hash,
        first_name = EXCLUDED.first_name,
        last_name = EXCLUDED.last_name,
        role = EXCLUDED.role,
        updated_at = now()
      RETURNING id, email, first_name, last_name, role
    `,
    [email, passwordHash, firstName, lastName, role],
  );

  console.log(JSON.stringify(result.rows[0], null, 2));
} catch (error) {
  if (error.code === '28P01') {
    console.error('PostgreSQL rejected the username/password in DATABASE_URL.');
    console.error('Update .env with your real PostgreSQL password, or create a matching database user.');
    process.exitCode = 1;
  } else if (error.code === '3D000') {
    console.error('The database in DATABASE_URL does not exist. Create it first, then run database_setup.sql.');
    process.exitCode = 1;
  } else if (error.code === '42P01') {
    console.error('The users table does not exist. Run database_setup.sql against your database first.');
    process.exitCode = 1;
  } else {
    console.error(error.message);
    process.exitCode = 1;
  }
} finally {
  await pool.end();
}

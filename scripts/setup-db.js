import 'dotenv/config';
import fs from 'node:fs/promises';
import pg from 'pg';

const { Client } = pg;

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  console.error('DATABASE_URL is required. Copy .env.example to .env and set your PostgreSQL connection string.');
  process.exit(1);
}

const targetUrl = new URL(databaseUrl);
const targetDatabase = targetUrl.pathname.slice(1);

if (!targetDatabase) {
  console.error('DATABASE_URL must include a database name, for example /case_management.');
  process.exit(1);
}

const maintenanceUrl = new URL(databaseUrl);
maintenanceUrl.pathname = '/postgres';

function quoteIdentifier(identifier) {
  return `"${identifier.replaceAll('"', '""')}"`;
}

const maintenanceClient = new Client({ connectionString: maintenanceUrl.toString() });

try {
  await maintenanceClient.connect();

  const databaseResult = await maintenanceClient.query(
    'SELECT 1 FROM pg_database WHERE datname = $1',
    [targetDatabase],
  );

  if (databaseResult.rowCount === 0) {
    await maintenanceClient.query(`CREATE DATABASE ${quoteIdentifier(targetDatabase)}`);
    console.log(`Created database ${targetDatabase}.`);
  } else {
    console.log(`Database ${targetDatabase} already exists.`);
  }
} catch (error) {
  if (error.code === '28P01') {
    console.error('PostgreSQL rejected the username/password in DATABASE_URL.');
  } else {
    console.error(error.message);
  }
  process.exitCode = 1;
} finally {
  await maintenanceClient.end().catch(() => {});
}

if (process.exitCode) {
  process.exit();
}

const schema = await fs.readFile(new URL('../database_setup.sql', import.meta.url), 'utf8');
const migration = await fs.readFile(new URL('../migrations/002_full_prototype.sql', import.meta.url), 'utf8');
const targetClient = new Client({ connectionString: databaseUrl });

try {
  await targetClient.connect();
  const tableCheck = await targetClient.query(`SELECT to_regclass('public.users') AS users_table`);
  if (!tableCheck.rows[0].users_table) {
    await targetClient.query(schema);
    console.log('Applied database_setup.sql.');
  }
  await targetClient.query(migration);
  console.log('Applied prototype migration.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  await targetClient.end().catch(() => {});
}

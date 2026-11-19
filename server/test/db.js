import { readFileSync, readdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import pg from 'pg';

import { openDb } from '../src/lib/db.js';

const MIGRATIONS_DIR = new URL('../../supabase/migrations/', import.meta.url);

const migrationSql = (schema) =>
  readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort()
    .map((name) => readFileSync(new URL(name, MIGRATIONS_DIR), 'utf8'))
    .join('\n')
    .replaceAll('public.', `${schema}.`);

export const openTestDb = async () => {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) return openDb();
  const schema = `t_${randomBytes(6).toString('hex')}`;
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  await admin.query(`CREATE SCHEMA ${schema}`);
  await admin.query(`SET search_path TO ${schema}`);
  await admin.query(migrationSql(schema));
  await admin.end();
  const db = openDb({ url, schema });
  const close = db.close;
  return {
    ...db,
    close: async () => {
      await close();
      const cleanup = new pg.Client({ connectionString: url });
      await cleanup.connect();
      await cleanup.query(`DROP SCHEMA ${schema} CASCADE`);
      await cleanup.end();
    }
  };
};

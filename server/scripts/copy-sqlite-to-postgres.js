import Database from 'better-sqlite3';
import pg from 'pg';

import { postgresFromEnv } from '../src/lib/db.js';

const TABLES = [
  ['users', ['id', 'email', 'pass_hash', 'credits', 'lifetime', 'pro_until', 'period_start', 'period_used', 'trial_used', 'stripe_customer', 'stripe_subscription', 'created_at', 'google_sub']],
  ['sessions', ['token_hash', 'user_id', 'expires_at']],
  ['analyses', ['video_id', 'result_json', 'analyzed_at']],
  ['jobs', ['id', 'user_id', 'video_id', 'status', 'stage', 'error_code', 'charge', 'is_trial', 'result_json', 'created_at', 'finished_at']],
  ['payments', ['id', 'user_id', 'plan', 'status', 'created_at', 'completed_at']]
];
const KEYS = { users: 'id', sessions: 'token_hash', analyses: 'video_id', jobs: 'id', payments: 'id' };
const BATCH = 200;

const [file, url] = process.argv.slice(2);
const target = url || postgresFromEnv();
if (!file || !target) {
  console.error('Usage: node scripts/copy-sqlite-to-postgres.js <sqlite-file> [postgres-url]  (or set DB_HOST, DB_USER, DB_PASSWORD in .env)');
  process.exit(1);
}

const placeholders = (rowCount, columnCount) =>
  Array.from({ length: rowCount }, (_, row) => `(${Array.from({ length: columnCount }, (__, col) => `$${row * columnCount + col + 1}`).join(', ')})`);

const source = new Database(file, { readonly: true });
const connection = typeof target === 'string' ? { connectionString: target } : target;
const isLocal = typeof target === 'string' ? /@(localhost|127\.0\.0\.1)[:/]/.test(target) : /^(localhost|127\.0\.0\.1)$/.test(target.host);
const client = new pg.Client({ ...connection, ssl: isLocal ? false : { rejectUnauthorized: false } });
await client.connect();

try {
  await client.query('BEGIN');
  for (const [table, columns] of TABLES) {
    const rows = source.prepare(`SELECT ${columns.join(', ')} FROM ${table}`).all();
    for (let start = 0; start < rows.length; start += BATCH) {
      const batch = rows.slice(start, start + BATCH);
      await client.query(
        `INSERT INTO public.${table} (${columns.join(', ')}) VALUES ${placeholders(batch.length, columns.length).join(', ')} ON CONFLICT (${KEYS[table]}) DO NOTHING`,
        batch.flatMap((row) => columns.map((column) => row[column]))
      );
    }
    console.info(`${table}: ${rows.length} rows`);
  }
  await client.query("SELECT setval(pg_get_serial_sequence('public.users', 'id'), GREATEST((SELECT COALESCE(MAX(id), 0) FROM public.users), 1))");
  await client.query('COMMIT');
  console.info('Done.');
} catch (error) {
  await client.query('ROLLBACK');
  console.error(`Copy failed, nothing was written: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.end();
  source.close();
}

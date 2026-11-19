import { readFileSync } from 'node:fs';
import Database from 'better-sqlite3';
import pg from 'pg';

const SUPABASE_CA = new URL('../../certs/supabase-ca.crt', import.meta.url);

const SQLITE_SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  credits INTEGER NOT NULL DEFAULT 0,
  lifetime INTEGER NOT NULL DEFAULT 0,
  pro_until INTEGER NOT NULL DEFAULT 0,
  period_start INTEGER NOT NULL DEFAULT 0,
  period_used INTEGER NOT NULL DEFAULT 0,
  trial_used INTEGER NOT NULL DEFAULT 0,
  stripe_customer TEXT,
  stripe_subscription TEXT,
  created_at INTEGER NOT NULL,
  google_sub TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS analyses (
  video_id TEXT PRIMARY KEY,
  result_json TEXT NOT NULL,
  analyzed_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  video_id TEXT NOT NULL,
  status TEXT NOT NULL,
  stage TEXT,
  error_code TEXT,
  charge TEXT,
  is_trial INTEGER NOT NULL DEFAULT 0,
  result_json TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS jobs_user ON jobs(user_id, created_at DESC);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  plan TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  completed_at INTEGER
);
`;

const INT8_OID = 20;
pg.types.setTypeParser(INT8_OID, (value) => (value === null ? null : Number(value)));

const toSqlite = (sql) => sql.replace(/\bGREATEST\(/g, 'MAX(');

const toPostgres = (sql) => {
  let index = 0;
  return sql.replace(/\?/g, () => `$${(index += 1)}`);
};

const sqliteApi = (raw) => {
  const statement = (sql) => raw.prepare(toSqlite(sql));
  return {
    get: async (sql, params = []) => statement(sql).get(...params) ?? null,
    all: async (sql, params = []) => statement(sql).all(...params),
    run: async (sql, params = []) => ({ changes: statement(sql).run(...params).changes })
  };
};

const openSqlite = (file) => {
  const raw = new Database(file);
  raw.pragma('journal_mode = WAL');
  raw.pragma('synchronous = NORMAL');
  raw.pragma('foreign_keys = ON');
  raw.pragma('busy_timeout = 5000');
  raw.exec(SQLITE_SCHEMA);
  if (!raw.prepare('PRAGMA table_info(users)').all().some((column) => column.name === 'google_sub')) {
    raw.exec('ALTER TABLE users ADD COLUMN google_sub TEXT');
  }
  raw.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub ON users(google_sub)');
  const api = sqliteApi(raw);
  let chain = Promise.resolve();
  const tx = (fn) => {
    const run = chain.then(async () => {
      raw.exec('BEGIN IMMEDIATE');
      try {
        const result = await fn(api);
        raw.exec('COMMIT');
        return result;
      } catch (error) {
        raw.exec('ROLLBACK');
        throw error;
      }
    });
    chain = run.catch(() => {});
    return run;
  };
  return { kind: 'sqlite', ...api, tx, close: async () => raw.close() };
};

const pgApi = (client) => ({
  get: async (sql, params = []) => (await client.query(toPostgres(sql), params)).rows[0] ?? null,
  all: async (sql, params = []) => (await client.query(toPostgres(sql), params)).rows,
  run: async (sql, params = []) => ({ changes: (await client.query(toPostgres(sql), params)).rowCount ?? 0 })
});

export const normalizeConnectionString = (value) => {
  const url = String(value ?? '').trim();
  try {
    new URL(url);
    return url;
  } catch {
    const match = url.match(/^(postgres(?:ql)?:\/\/)([^:/@]+):(.*)@([^@]+)$/);
    return match ? `${match[1]}${match[2]}:${encodeURIComponent(match[3])}@${match[4]}` : url;
  }
};

const LOCAL_HOST = /^(localhost|127\.0\.0\.1)$/;
const SUPABASE_HOST = /\.supabase\.(com|co)$/i;

const hostOf = (target) => {
  if (typeof target !== 'string') return target?.host ?? '';
  try {
    return new URL(normalizeConnectionString(target)).hostname;
  } catch {
    return '';
  }
};

// Remote connections always verify the server certificate. Supabase signs with its own root CA,
// which ships in server/certs; other hosts use the system CAs.
export const sslFor = (target, { isLocal }) => {
  if (isLocal) return false;
  if (SUPABASE_HOST.test(hostOf(target))) return { rejectUnauthorized: true, ca: readFileSync(SUPABASE_CA, 'utf8') };
  return { rejectUnauthorized: true };
};

const toPoolTarget = (target) => {
  if (typeof target !== 'string') return { ...target, isLocal: LOCAL_HOST.test(target.host ?? '') };
  const connectionString = normalizeConnectionString(target);
  return { connectionString, isLocal: /@(localhost|127\.0\.0\.1)[:/]|^postgres(ql)?:\/\/\/|host=\//.test(connectionString) };
};

export const postgresFromEnv = (env = process.env) => {
  if (env.DB_HOST && env.DB_PASSWORD) {
    return {
      host: env.DB_HOST,
      port: Number(env.DB_PORT) || 5432,
      database: env.DB_NAME || 'postgres',
      user: env.DB_USER || 'postgres',
      password: env.DB_PASSWORD
    };
  }
  return env.DATABASE_URL || null;
};

const openPostgres = (target, schema) => {
  const { isLocal, ...connection } = toPoolTarget(target);
  const pool = new pg.Pool({
    ...connection,
    max: Number(process.env.DATABASE_POOL_MAX) || 10,
    ssl: sslFor(target, { isLocal }),
    ...(schema && { options: `-c search_path=${schema}` })
  });
  const tx = async (fn) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(pgApi(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  };
  return { kind: 'postgres', ...pgApi(pool), tx, close: () => pool.end() };
};

export const openDb = ({ url = '', postgres = null, file = ':memory:', schema = '' } = {}) => {
  const target = postgres ?? (url || null);
  return target ? openPostgres(target, schema) : openSqlite(file);
};

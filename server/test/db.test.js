import { describe, expect, it } from 'vitest';

import { sslFor } from '../src/lib/db.js';

describe('database TLS', () => {
  it('verifies Supabase with the bundled Supabase root CA', () => {
    const ssl = sslFor({ host: 'aws-1-eu-west-1.pooler.supabase.com' }, { isLocal: false });
    expect(ssl.rejectUnauthorized).toBe(true);
    expect(ssl.ca).toContain('BEGIN CERTIFICATE');
  });
  it('verifies Supabase connection strings too', () => {
    expect(sslFor('postgresql://u:p@db.abc.supabase.co:5432/postgres', { isLocal: false }).ca).toContain('BEGIN CERTIFICATE');
  });
  it('verifies other remote hosts with the system CAs', () => expect(sslFor({ host: 'db.example.com' }, { isLocal: false })).toEqual({ rejectUnauthorized: true }));
  it('skips TLS for a local database', () => expect(sslFor({ host: 'localhost' }, { isLocal: true })).toBe(false));
});

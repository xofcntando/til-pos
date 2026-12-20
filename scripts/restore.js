'use strict';
// Usage: DATABASE_URL=... node scripts/restore.js path/to/til-YYYY-MM-DD-HH-MM.json[.gz]
// Restores a logical JSON snapshot created by /api/admin/backup or the nightly job.
// WARNING: truncates every application table before restoring. Stop the server first.
const fs = require('fs');
const zlib = require('zlib');
const { Client } = require('pg');

async function main() {
  const src = process.argv[2];
  if (!src) { console.error('Give a backup file (.json or .json.gz)'); process.exit(1); }
  if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is required'); process.exit(1); }

  const raw = src.endsWith('.gz') ? zlib.gunzipSync(fs.readFileSync(src)) : fs.readFileSync(src);
  const snapshot = JSON.parse(raw.toString('utf8'));
  if (!snapshot || !snapshot.tables) throw new Error('Not a TIL JSON snapshot');

  const client = new Client({
    connectionString: process.env.DATABASE_URL,
    ssl: /sslmode=disable/i.test(process.env.DATABASE_URL) || process.env.PGSSL === 'disable'
      ? false : { rejectUnauthorized: false }
  });
  await client.connect();
  try {
    await client.query('BEGIN');
    const tables = Object.keys(snapshot.tables).filter((t) => t !== 'schema_migrations');
    if (tables.length) {
      const quoted = tables.map((t) => `"${t.replace(/"/g, '""')}"`).join(', ');
      await client.query(`TRUNCATE TABLE ${quoted} RESTART IDENTITY CASCADE`);
    }
    // Insert parent tables before children so foreign keys are satisfied.
    const fkRes = await client.query(`
      SELECT conrelid::regclass::text AS child, confrelid::regclass::text AS parent
      FROM pg_constraint WHERE contype = 'f' AND connamespace = 'public'::regnamespace`);
    const deps = new Map(tables.map((t) => [t, new Set()]));
    for (const { child, parent } of fkRes.rows) {
      if (deps.has(child) && deps.has(parent) && child !== parent) deps.get(child).add(parent);
    }
    const ordered = [];
    const state = new Map();
    function visit(t) {
      if (state.get(t) === 2) return;
      if (state.get(t) === 1) return; // cycle: fall back to current order
      state.set(t, 1);
      for (const dep of deps.get(t) || []) visit(dep);
      state.set(t, 2);
      ordered.push(t);
    }
    tables.forEach(visit);
    for (const t of ordered) {
      const rows = snapshot.tables[t] || [];
      if (!rows.length) continue;
      const cols = Object.keys(rows[0]);
      const colSql = cols.map((c) => `"${c.replace(/"/g, '""')}"`).join(', ');
      for (const row of rows) {
        const vals = cols.map((c) => row[c]);
        const ph = cols.map((_, i) => `$${i + 1}`).join(', ');
        await client.query(
          `INSERT INTO "${t.replace(/"/g, '""')}" (${colSql}) VALUES (${ph})`, vals
        );
      }
      if (cols.includes('id')) {
        await client.query(
          `SELECT setval(pg_get_serial_sequence($1, 'id'), COALESCE((SELECT MAX(id) FROM "${t.replace(/"/g, '""')}"), 1), (SELECT MAX(id) IS NOT NULL FROM "${t.replace(/"/g, '""')}"))`,
          [t]
        );
      }
    }
    await client.query('COMMIT');
    console.log('Restored', tables.length, 'table(s) from', src);
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw err;
  } finally {
    await client.end();
  }
}

main().catch((err) => { console.error('Restore failed:', err.message); process.exit(1); });

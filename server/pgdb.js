'use strict';

/* ==================================================================== */
/* Postgres data layer for TIL (Supabase Postgres)                      */
/*                                                                      */
/* Exposes a small better-sqlite3-shaped async shim:                    */
/*   db.prepare(sql).get(...params)  -> Promise<row|undefined>          */
/*   db.prepare(sql).all(...params)  -> Promise<row[]>                  */
/*   db.prepare(sql).run(...params)  -> Promise<{changes,lastInsertRowid}> */
/*   db.exec(sql)                    -> Promise<void>                   */
/*   db.transaction(asyncFn)         -> async (...args) => result       */
/*   db.backup(file)                 -> Promise<void> (JSON snapshot)   */
/*                                                                      */
/* SQL written for SQLite is translated on the way in: ? -> $n,         */
/* INSERT OR IGNORE -> ON CONFLICT DO NOTHING, and INSERTs on tables    */
/* with an id column get RETURNING id so lastInsertRowid still works.   */
/* ==================================================================== */

const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const { Pool, types } = require('pg');

/* Preserve better-sqlite3-style JS numbers: pg returns BIGINT/NUMERIC as
   strings by default, which would break arithmetic and comparisons. */
types.setTypeParser(20, (v) => (v == null ? null : parseInt(v, 10)));       // int8 / bigint
types.setTypeParser(1700, (v) => (v == null ? null : parseFloat(v)));       // numeric
types.setTypeParser(700, (v) => (v == null ? null : parseFloat(v)));        // float4
types.setTypeParser(701, (v) => (v == null ? null : parseFloat(v)));        // float8

const txnStorage = new AsyncLocalStorage();

/* Tables that have a BIGSERIAL `id` column (used for lastInsertRowid). */
const TABLES_WITH_ID = new Set([
  'premises', 'brands', 'brand_items', 'users', 'menu_items', 'shifts', 'orders',
  'order_items', 'order_payments', 'audit_log', 'customers', 'stock_movements',
  'promotions', 'cash_movements', 'time_clock', 'api_keys', 'webhooks', 'cash_ups',
  'expenses', 'turnover_targets', 'suppliers', 'purchase_orders', 'purchase_order_lines',
  'recipes', 'recipe_lines', 'stock_counts', 'stock_count_lines', 'price_rules',
  'devices', 'risk_events', 'notifications', 'audit_seals', 'forecast_cache',
  'customer_ledger', 'table_tabs', 'receipt_shares', 'offline_sync_log'
]);

function makePool() {
  let connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL is required: set it to your Supabase Postgres session pooler connection string.');
  }
  const sslDisabled = process.env.PGSSL === 'disable' || /sslmode=disable/i.test(connectionString);
  /* pg treats sslmode=require/prefer/verify-ca as verify-full, which overrides our
     ssl option and fails against Supabase's pooler cert chain. Strip it so the
     explicit ssl setting below is what applies. */
  connectionString = connectionString
    .replace(/([?&])(sslmode|uselibpqcompat|sslrootcert)=[^&]*&?/gi, '$1')
    .replace(/[?&]$/, '');
  return new Pool({
    connectionString,
    ssl: sslDisabled ? false : { rejectUnauthorized: false },
    max: Number(process.env.PG_POOL_MAX) || 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000
  });
}

/* Convert SQLite `?` placeholders to Postgres `$1..$n`, skipping quoted
   strings, quoted identifiers and comments. */
function convertPlaceholders(sql) {
  let out = '';
  let idx = 0;
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const ch = sql[i];
    const next = sql[i + 1];
    if (ch === "'" || ch === '"') {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < n) {
        out += sql[i];
        if (sql[i] === quote) {
          if (sql[i + 1] === quote) { out += sql[i + 1]; i += 2; continue; }
          i += 1;
          break;
        }
        i += 1;
      }
      continue;
    }
    if (ch === '-' && next === '-') {
      while (i < n && sql[i] !== '\n') out += sql[i++];
      continue;
    }
    if (ch === '/' && next === '*') {
      out += '/*';
      i += 2;
      while (i < n && !(sql[i] === '*' && sql[i + 1] === '/')) out += sql[i++];
      if (i < n) { out += '*/'; i += 2; }
      continue;
    }
    if (ch === '?') {
      idx += 1;
      out += '$' + idx;
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function translateSql(sql) {
  let s = String(sql).trim();

  /* INSERT OR IGNORE -> INSERT ... ON CONFLICT DO NOTHING */
  if (/^INSERT\s+OR\s+IGNORE\s+INTO/i.test(s)) {
    s = s.replace(/^INSERT\s+OR\s+IGNORE\s+INTO/i, 'INSERT INTO');
    if (!/\bON\s+CONFLICT\b/i.test(s)) {
      if (/\bRETURNING\b/i.test(s)) s = s.replace(/\bRETURNING\b/i, 'ON CONFLICT DO NOTHING RETURNING');
      else s += ' ON CONFLICT DO NOTHING';
    }
  }

  /* Simple SQLite COLLATE NOCASE equality -> case-insensitive Postgres */
  s = s.replace(/([A-Za-z_][\w.]*)\s*=\s*(\$\d+)\s+COLLATE\s+NOCASE/gi, 'LOWER($1) = LOWER($2)');
  s = s.replace(/(\$\d+)\s+COLLATE\s+NOCASE\s*=\s*([A-Za-z_][\w.]*)/gi, 'LOWER($2) = LOWER($1)');

  s = convertPlaceholders(s);

  /* Append RETURNING id for INSERTs so .run() can report lastInsertRowid. */
  if (/^INSERT\s+INTO/i.test(s) && !/\bRETURNING\b/i.test(s)) {
    const m = /^INSERT\s+INTO\s+"?([A-Za-z_][\w]*)"?/i.exec(s);
    if (m && TABLES_WITH_ID.has(m[1].toLowerCase())) s += ' RETURNING id';
  }
  return s;
}

function normalizeParams(args) {
  if (args.length === 1 && Array.isArray(args[0])) return args[0];
  return args;
}

function makeDb(pool) {
  const runner = () => txnStorage.getStore() || pool;

  function prepare(sql) {
    return {
      async get(...args) {
        const res = await runner().query(translateSql(sql), normalizeParams(args));
        return res.rows[0];
      },
      async all(...args) {
        const res = await runner().query(translateSql(sql), normalizeParams(args));
        return res.rows;
      },
      async run(...args) {
        const res = await runner().query(translateSql(sql), normalizeParams(args));
        const row = res.rows && res.rows[0];
        return {
          changes: res.rowCount || 0,
          lastInsertRowid: row && row.id != null ? Number(row.id) : null
        };
      }
    };
  }

  function transaction(fn) {
    return async (...args) => {
      const existing = txnStorage.getStore();
      if (existing) return fn(...args); // already inside a transaction

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await txnStorage.run(client, () => fn(...args));
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try { await client.query('ROLLBACK'); } catch (_) { /* ignore rollback error */ }
        throw err;
      } finally {
        client.release();
      }
    };
  }

  async function exec(sql) {
    await runner().query(sql);
  }

  /* Logical JSON snapshot of every public table (used by backup endpoints). */
  async function backup(file) {
    const tblRes = await pool.query(
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> 'schema_migrations' ORDER BY tablename`
    );
    const snapshot = { exported_at: new Date().toISOString(), format: 'til-json-snapshot-v1', tables: {} };
    for (const { tablename } of tblRes.rows) {
      const res = await pool.query(`SELECT * FROM "${tablename.replace(/"/g, '""')}"`);
      snapshot.tables[tablename] = res.rows;
    }
    await fs.promises.writeFile(file, JSON.stringify(snapshot));
  }

  async function close() {
    await pool.end();
  }

  return { prepare, transaction, exec, backup, close, pool };
}

/* ------------------------------------------------------------------ */
/* Migration runner                                                    */
/* ------------------------------------------------------------------ */

const MIGRATIONS_DIR = path.join(__dirname, '..', 'supabase', 'migrations');

async function runMigrations(pool) {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename   TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
    )`);

  if (!fs.existsSync(MIGRATIONS_DIR)) {
    console.warn(`[til] migrations directory not found: ${MIGRATIONS_DIR}`);
    return [];
  }
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const appliedRes = await pool.query('SELECT filename FROM schema_migrations');
  const applied = new Set(appliedRes.rows.map((r) => r.filename));
  const ran = [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Serialise concurrent boots.
      await client.query('SELECT pg_advisory_xact_lock(842771230)');
      const already = await client.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [file]);
      if (!already.rowCount) {
        /* Baseline: 0001 is not idempotent. If the schema was already created by
           hand (e.g. pasted into the Supabase SQL editor), record it as applied. */
        const baseline = file === '0001_init.sql'
          && (await client.query("SELECT to_regclass('public.brands') AS t")).rows[0].t;
        if (baseline) {
          console.log(`[til] schema already present, baselining ${file}`);
        } else {
          await client.query(sql);
          console.log(`[til] applied migration ${file}`);
        }
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        ran.push(file);
      }
      await client.query('COMMIT');
    } catch (err) {
      try { await client.query('ROLLBACK'); } catch (_) { /* ignore */ }
      throw new Error(`Migration ${file} failed: ${err.message}`);
    } finally {
      client.release();
    }
  }
  return ran;
}

module.exports = {
  makePool,
  makeDb,
  runMigrations,
  translateSql,
  TABLES_WITH_ID
};

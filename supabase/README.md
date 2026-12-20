# Supabase Postgres for TIL POS

The Node server stores all data in Supabase Postgres. SQLite (`better-sqlite3`)
is no longer used.

## Migrations

SQL migrations live in `supabase/migrations/` and are applied automatically
when the server boots (`server/pgdb.js`). Applied files are recorded in the
`schema_migrations` table, so booting is idempotent.

- `0001_init.sql` — full schema translated from the former SQLite schema v6
  (`server/db.js` + `server/schema3.js` .. `schema6.js`, plus the small
  ad-hoc tables/columns that used to be added at boot in `server/index.js`,
  `server/ops.js` and `server/invoice.js`).

Column names are unchanged. SQLite `INTEGER PRIMARY KEY AUTOINCREMENT` columns
became `BIGSERIAL PRIMARY KEY`; `REAL` became `DOUBLE PRECISION`; timestamps
remain `TEXT` ISO strings; 0/1 flags remain `INTEGER`.

## Environment variables

Set these on Render (or locally) — never commit real credentials:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Supabase Postgres **session pooler** connection URI, e.g. `postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres` |
| `SUPABASE_URL` | Supabase project URL (`https://bczzuybrghmzwloumkcq.supabase.co`) |
| `SUPABASE_PUBLISHABLE_KEY` | Supabase publishable (anon) key |

`DATABASE_URL` is required; the server exits with a clear error if it is
missing. `PGSSL=disable` can be set for a local Postgres without TLS.

## Notes

- Migrations are plain SQL; you can also run them manually in the Supabase SQL
  editor in filename order if you prefer.
- The old SQLite file on the Render disk is not read. Data migration from an
  existing SQLite file is not included in `0001_init.sql`.
- Seed data (the first administrator, default brands, optional demo login and
  FX defaults) is inserted idempotently by `server/db.js` on boot.

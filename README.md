# Ntando Till — Till Operator System

**One till (POS) platform for every premises in the group** — Chicken Inn, Chicken Slice,
Pizza Inn, Creamy Inn and Baker's Inn — with a cashier till, a kitchen display, and a
**concealed back office** for managers and administrators.

> Built by **NK-Mods x Ntandomods**

---

## 1. What it does

### Operator till (what a cashier sees)
- Sign in by **premises → your name → 4-digit PIN** (no usernames to remember, no passwords on the floor).
- **Open a shift** with an opening cash float.
- Ring sales from a **premises-specific menu** — each store only ever sees its own brand's items.
- Quantity controls, line discounts, live totals.
- **Take payment** by cash, card, mobile money or voucher — with quick-cash buttons and automatic change.
- On-screen receipt with an order reference and a **printable invoice link** (see §6).
- **Close the shift** with a cash-up: counted cash vs. expected cash, variance calculated to the cent.

### Kitchen display (separate login)
- A dedicated **Kitchen** tab on the login screen — only kitchen staff of the selected
  premises can sign in.
- A three-column board: **New orders → Preparing → Ready to serve**.
- One tap per stage. The board polls every 10 seconds, and every bump is written to the audit trail.
- Elapsed time per ticket so the line can see what is ageing.

### Back office (concealed — see §4)
- **Dashboard** — gross sales, average ticket, discounts, active tills, sales-by-hour chart,
  payment mix, top sellers, 14-day trend, per-premises performance, recent transactions.
- **Sales** — every transaction for any date, filterable, with **void** (audit-logged).
- **Shifts & cash-up** — float, expected, counted and variance per shift, flagged red/amber/green.
- **Premises** — create and edit stores, enable/disable, and **pre-load a brand menu template**
  so a new store's till works the moment it is created (admin only to create/edit).
- **Staff** — create and edit operator, kitchen, manager and admin accounts; reset PINs and
  passwords. Managers can only create till and kitchen accounts for their own store.
- **Menu** — full item CRUD per premises: add, edit, hide/show and delete items and prices.
- **Audit trail** — every login, failed login, wrong-premises attempt, sale, void, shift
  open/close, kitchen status change, user and premises change.
- **CSV export** of any day's sales.

### v4 additions
- **Brands (admin-written).** Brands are no longer hard-coded. An administrator writes them in the
  **Brands** tab: name, business type, colour, tagline, receipt style (bold / classic / minimal),
  default receipt footer and the **starter menu** that new premises receive. A premises can only be
  created under an existing brand. Renaming a brand updates every premises under it; a brand that
  still has premises cannot be deleted (deactivate it instead). The five original brands are seeded
  once as ordinary, editable brands.
- **Branded receipts and invoices.** The printable invoice (`/invoice/<token>`), the on-screen till
  receipt and the login screen carry the brand name, tagline and colour. Footer order: premises
  footer, then brand footer, then the default.
- **Turnover.** New **Turnover** tab: day / week / month / year / custom range, per premises or brand,
  compared with the previous equivalent period. Turnover = takings minus refunds minus the VAT inside
  them (voids never count). Includes VAT collected, average ticket, payment and order-type mix,
  monthly **targets** with progress and a run-rate projection, and CSV export.
- **Expenses & P&L.** Record expenses by category and supplier; the profit-and-loss view shows
  turnover, cost of sales (from item costs), gross profit, expenses and net profit.
- **Backup.** Admins can download a consistent SQLite snapshot from the sidebar.

New API: `GET /api/brands` (public), `/api/manage/brands[/:id[/items|/sync]]` (admin writes),
`GET /api/turnover`, `/api/turnover/export.csv`, `/api/turnover/targets`, `/api/expenses`,
`/api/profit-loss`, `GET /api/admin/backup`. Managers stay locked to their own premises.

### v5 additions
- **Offline-first till.** If the connection drops mid-shift the till keeps selling. Each sale is saved
  on the device (IndexedDB) with a client-made id and the time it was actually rung, shown in a
  live **Online / Offline / Syncing** pill in the till header, and replayed automatically when the
  network returns. The server treats the client id as an idempotency key (`orders.client_id`), so a
  retry, a timeout or a double sync can never book the same sale twice. Offline sales keep their real
  time and business date, never get refused for stock (stock floors at zero and shows up in the
  reorder list) and attach to the open shift. Tap the pill to see the queue, retry or discard.
  A service worker (`sw.js`) caches the app shell and last-known menu so a reload still opens the till,
  and the app is installable (`manifest.webmanifest`). Signing in still needs a connection, and
  sign-out clears the cached session data.
- **Smart procurement.** New **Procurement** tab: suppliers with lead times, a **reorder engine**
  (sales velocity = 60% last 7 days + 40% last 28 days, against stock, stock already on order, lead
  time, your "days of cover" target and pack sizes), one-click **draft purchase orders** grouped by
  supplier, printable POs, and **goods receiving** (partial or full) that books stock movements,
  keeps a moving-average item cost and can post a "Stock purchases" expense so P&L stays honest.
  Managers only ever see their own premises.
- **Logos and background watermark.** A TIL logo (`public/logo.svg`, replace it with your own file to
  rebrand) is used on the login, till, back office, favicon, app icons and printed documents. Each
  brand can have its own **logo** (Brands tab, upload PNG / JPEG / WebP / SVG): it appears on the
  receipt banner, the printable invoice and as a faint **background watermark** behind the till menu,
  the login panel and the back office.

New API: `GET/POST/PATCH /api/procurement/suppliers`, `PATCH /api/procurement/items/:id`,
`GET /api/procurement/suggestions|summary`, `GET/POST /api/procurement/orders`,
`POST /api/procurement/orders/auto`, `POST /api/procurement/orders/:id/send|receive|cancel`,
`GET /procurement/po/:id` (printable). `POST /api/checkout` now accepts `client_id` and `offline_at`.

### Cross-cutting
- **Hard premises isolation.** A user is bound to exactly one premises and the *server* — not
  the interface — refuses every request for another store. Query parameters like
  `?premises_id=2` are ignored for scoped users; the scope is read from the session.
- **Five themes** — Midnight, Daylight, Slate, Ember and Mint — switchable from the header of
  every screen or from the account panel, and remembered per user.
- **Roles:** `operator` (own till only), `kitchen` (own kitchen board only),
  `manager` (own premises: reporting, voids, staff and menu), `admin` (everything, all stores).
- Sessions are `HttpOnly; SameSite=Lax` cookies with a 12-hour expiry, revoked on sign-out.
- PINs and passwords are stored as **scrypt hashes with per-user salts** — never in plain text.
- Login is **rate-limited** (8 failures per 10 minutes per IP + username).
- All reporting days are computed in the business timezone (`Africa/Harare` by default).
- Security headers (CSP, `X-Frame-Options`, `nosniff`, referrer and permissions policies) on every response.

---

## 2. First run

The database starts **completely empty** — no demo premises, no fake staff. On first boot the
system creates exactly one account:

| Username | Password | Role  |
| -------- | -------- | ----- |
| `Ntando` | `mods`    | admin |

Override these with the `ADMIN_USER` and `ADMIN_PASS` environment variables before the first
boot if you want different credentials. **Change the admin password after your first sign-in**
(Account → Change secret).

From there, an admin:

1. Opens **Premises → New premises**, picks the brand, and ticks *pre-load the brand menu template*.
2. Opens **Staff → New account** and creates a manager, then till and kitchen logins for that store.
3. Hands the till PINs to the cashiers and the kitchen PINs to the line.

---

## 3. Getting to the back office

The back office is deliberately not linked from the till. Any of these open it:

- **Ctrl + Shift + B** on any screen.
- **Five quick taps** on the TIL brand lockup on the login screen.
- **A 1.2-second long-press** on the "NK-Mods x Ntandomods" footer credit.
- Navigating directly to **`/backoffice`**.

Only `manager` and `admin` accounts can sign in there.

---

## 4. Roles at a glance

| Capability                        | operator | kitchen | manager | admin |
| --------------------------------- | :------: | :-----: | :-----: | :---: |
| Ring sales at own premises        |    ✓     |         |         |   ✓   |
| Open / close own shift            |    ✓     |         |         |   ✓   |
| Kitchen board at own premises     |          |    ✓    |    ✓    |   ✓   |
| Back office — own premises        |          |         |    ✓    |   ✓   |
| Void a sale                       |          |         |    ✓    |   ✓   |
| Manage menu for own premises      |          |         |    ✓    |   ✓   |
| Create till / kitchen accounts    |          |         |    ✓    |   ✓   |
| Create manager / admin accounts   |          |         |         |   ✓   |
| Create / edit premises            |          |         |         |   ✓   |
| Write brands and brand menus      |          |         |         |   ✓   |
| Turnover, expenses & P&L          |          |         |    ✓    |   ✓   |
| Download database backup          |          |         |         |   ✓   |
| See every premises                |          |         |         |   ✓   |

---

## 5. Themes

Five complete palettes are defined as CSS custom-property sets on `[data-theme]`:

`midnight` (default) · `daylight` · `slate` · `ember` · `mint`

Switch from the **◐ Theme** button in any header, or from **Account**. The choice is saved to
`users.theme` and mirrored to `localStorage` so it survives a reload before the session loads.

---

## 6. Invoices and printer links

Every completed sale gets a random 32-character `invoice_token`. The receipt modal shows the
full URL and two buttons:

- **Print** — opens `/invoice/<token>?auto=1`, which renders an **80 mm thermal receipt**
  (brand header, store address and phone, invoice number, cashier, payment method, itemised
  lines, totals, tendered, change) and fires the browser print dialog.
- **Copy link** — copies the same URL to the clipboard so it can be pasted into WhatsApp,
  emailed, or sent to a Bluetooth/network receipt printer driver.

The invoice page is public (the token is the secret) and needs no login, so it can be opened on
any phone at the counter.

---

## 7. Tech stack

- **Node.js 20+** and **Express 4**
- **SQLite** through `better-sqlite3` (WAL mode) — a single file, no external database
- **Vanilla JS** single-page app — no build step, no bundler, no framework
- Hand-written CSS with a theme-token system
- `scrypt` password hashing from Node's `crypto`

```
til-pos/
├── server/
│   ├── index.js      Express app, all routes, auth, scoping, audit
│   ├── api5.js       v5 procurement (suppliers, reorder engine, purchase orders)
│   ├── schema5.js    v5 additive migration
│   ├── db.js         Schema, migrations (PRAGMA user_version), brand menu templates
│   └── helpers.js    Timezone-aware dates, hashing, ids, money rounding
├── public/
│   ├── index.html    All screens in one document
│   ├── app.js        SPA logic
│   ├── v5.js / offline.js / sw.js   procurement UI, offline queue, service worker
│   └── styles.css    Theme tokens + layout
├── render.yaml       Render blueprint (web service + persistent disk)
└── package.json
```

---

## 8. Run locally

```bash
npm install
npm start
# → http://localhost:3000
```

The database is created at `./data/til.db` on first boot. Set `DB_PATH` to put it elsewhere and
`BIZ_TZ` to change the business timezone.

```bash
DB_PATH=/var/data/til.db BIZ_TZ=Africa/Harare npm start
```

---

## 9. Deploy to Render

`render.yaml` is a ready blueprint:

```yaml
services:
  - type: web
    name: til-pos
    runtime: node
    plan: starter
    region: frankfurt
    buildCommand: npm install
    startCommand: npm start
    healthCheckPath: /api/health
    autoDeploy: true
    envVars:
      - key: NODE_VERSION
        value: 20.19.0
      - key: BIZ_TZ
        value: Africa/Harare
      - key: DB_PATH
        value: /var/data/til.db
    disk:
      name: til-data
      mountPath: /var/data
      sizeGB: 1
```

Steps:

1. Push this repository to GitHub.
2. In Render: **New → Blueprint**, point it at the repo. Render reads `render.yaml`.
3. Wait for the build. On Node 20, `better-sqlite3` downloads a **prebuilt binary** — no
   compiler runs, so `npm install` finishes in about a second.
4. Open the URL, tap the brand five times, sign in as `Ntando` / `mods`, and change the password.

> **Use a plan with a disk.** The free plan has an ephemeral filesystem — the SQLite file would
> be wiped on every deploy and restart. The blueprint uses `starter` with a 1 GB disk at
> `/var/data`, which keeps `til.db` across deploys.

Set `ADMIN_USER` / `ADMIN_PASS` in the Render dashboard if you want non-default first-run
credentials. They are only read when the database is first created.

### 9.1 Creating the service by hand (Web Service, not Blueprint)

If you use **New → Web Service** instead of **New → Blueprint**, `render.yaml` is ignored and
every setting has to be typed in. Use exactly these:

| Field | Value |
| ----- | ----- |
| Language / Runtime | `Node` |
| Build Command | `npm install` |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |

**Environment → Add Environment Variable** (all three are required):

| Key | Value |
| --- | ----- |
| `NODE_VERSION` | `20.19.0` |
| `DB_PATH` | `/var/data/til.db` |
| `BIZ_TZ` | `Africa/Harare` |

**Disks → Add Disk:** Name `til-data`, Mount Path `/var/data`, Size `1 GB`.
The disk only exists on **Starter** ($7/mo) or higher; the free tier cannot mount one.

### 9.2 Troubleshooting the build

**`better-sqlite3` fails with `'class v8::Object' has no member named 'GetPrototype'`**

Render picked a Node version newer than the one `better-sqlite3` supports, so it tried to
compile the native addon from source against a V8 API that no longer exists. This project pins
Node to 20 in three places so it cannot happen:

- `package.json` → `"engines": { "node": "20.x" }`
- `.node-version` → `20.19.0`
- `render.yaml` → `NODE_VERSION: 20.19.0`

If you created the service by hand, the `.node-version` file and `render.yaml` are both
ignored — you **must** add `NODE_VERSION=20.19.0` in the dashboard's Environment tab and then
**Manual Deploy → Clear build cache & deploy**. Without the env var, Render falls back to the
newest Node release and the build fails again.

**Build succeeds but the deploy still runs old code**

Render deploys the commit that existed when the deploy was triggered. After pushing, open the
service and hit **Manual Deploy → Deploy latest commit**, and confirm the commit hash in the
log matches `git log -1` on your machine.

**Data disappears after every deploy**

`DB_PATH` is pointing at ephemeral storage, or no disk is mounted. It must be
`/var/data/til.db` with a 1 GB disk mounted at `/var/data`.

---

## 10. API surface

All routes are JSON. Authentication is the session cookie.

| Method | Path | Who |
| ------ | ---- | --- |
| GET | `/api/health` | public |
| GET | `/api/premises` | public (id, code, name, brand, city only) |
| GET | `/api/staff?premises_id=&role=` | public (operator/kitchen names only) |
| POST | `/api/login` | public — `{ mode, username, secret, premises_id }` |
| POST | `/api/logout` | any |
| GET | `/api/me` | any signed-in |
| PATCH | `/api/me/theme` | any signed-in |
| POST | `/api/me/secret` | any signed-in |
| GET | `/api/menu` | operator |
| GET/POST | `/api/shift/current`, `/api/shift/open`, `/api/shift/close` | operator |
| POST | `/api/orders` | operator |
| GET | `/api/orders/mine` | operator |
| GET | `/api/kitchen/orders` | kitchen, manager, admin |
| PATCH | `/api/kitchen/orders/:id` | kitchen, manager, admin |
| GET | `/api/backoffice/overview` | manager, admin (scoped) |
| GET | `/api/backoffice/series` | manager, admin (scoped) |
| GET | `/api/backoffice/orders` | manager, admin (scoped) |
| POST | `/api/backoffice/orders/:id/void` | manager, admin (scoped) |
| GET | `/api/backoffice/audit` | manager, admin (scoped) |
| GET | `/api/backoffice/staff` | manager, admin (scoped) |
| GET | `/api/backoffice/export.csv` | manager, admin (scoped) |
| GET | `/api/manage/brands` | manager, admin |
| GET | `/api/manage/premises` | manager, admin (scoped) |
| POST/PATCH | `/api/manage/premises` | **admin only** |
| POST/PATCH | `/api/manage/users` | manager, admin (managers limited to till/kitchen) |
| POST | `/api/manage/users/:id/secret` | manager, admin (scoped) |
| GET/POST/PATCH/DELETE | `/api/manage/menu` | manager, admin (scoped) |
| GET | `/api/invoice/:token` | public |
| GET | `/invoice/:token` | public — printable 80 mm receipt |

---

## 11. Data model

```
premises   id, code (unique), name, brand, city, address, phone, active, created_at
users      id, username (unique), full_name, role, premises_id, secret_hash, salt,
           active, theme, created_at
shifts     id, premises_id, user_id, opened_at, closed_at, float, counted, expected,
           variance, status
orders     id, ref, premises_id, shift_id, user_id, subtotal, discount, total,
           payment_method, tendered, change_due, status, kitchen_status,
           invoice_token (unique), created_at
order_items id, order_id, menu_item_id, name, price, qty, line_total
menu_items id, premises_id, category, name, price, active, sort
sessions   token, user_id, expires_at
audit_log  id, at, user_id, username, action, detail, premises_id, amount
```

`PRAGMA user_version` drives migrations. Version 2 is the current schema; a database from an
older version is dropped and rebuilt on boot (the fake demo premises of v1 are removed this way).

---

## 12. Brand menu templates

Creating a premises with *pre-load the brand menu template* ticked copies that brand's starter
menu into the new store so the till is usable immediately. Templates exist for all five brands:

| Brand | Starter menu |
| ----- | ------------ |
| Chicken Inn | Chicken pieces, burgers, wraps, chips, coleslaw, sadza, drinks |
| Chicken Slice | Slice meals, wings, burgers, chips, drinks |
| Pizza Inn | Medium and large pizzas, garlic bread, wings, drinks |
| Creamy Inn | Ice cream, sundaes, milkshakes, cones |
| Baker's Inn | Breads, rolls, pies, doughnuts, coffee |

Every item can then be edited, hidden or deleted per store from **Menu**.

---

## 13. Verification

The build has been exercised end to end:

- Admin sign-in, premises creation with brand templates, staff creation for every role.
- A full sale: shift open → 3 × 2 Piece Chicken & Chips → cash payment → receipt →
  public `/invoice/<token>` page rendering the 80 mm receipt.
- Kitchen login through the Kitchen tab → new → preparing → ready → served.
- All five themes applied and persisted.
- Manager sign-in showing **one** premises, one store on the dashboard, no create/edit controls.
- Direct API probes confirming that a manager asking for another store's menu, staff or orders
  receives **their own** data, that premises creation is refused, and that an operator cannot
  reach the back office or the kitchen board.
- A fresh clone installed and booted on a clean machine to confirm the Render path.

---

## 14. Credits

Designed and built by **NK-Mods x Ntandomods**.

The credit appears on the login screen, in the back-office sidebar, on every printed invoice,
and in the `/api/health` payload.

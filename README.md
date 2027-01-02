# Ntando Till — Till Operator System

**One till (POS) platform for every premises in the group** — Chicken Inn, Chicken Slice,
Pizza Inn, Creamy Inn and Baker's Inn — with a cashier till, a kitchen display, and a
**concealed back office** for managers and administrators.

**v6 adds the 2027 readiness layer:** a live SSE floor view, weekday-seasonal forecasting with a
measured error bar, a ten-rule risk engine, recipe bill-of-materials with food cost and shrinkage
variance, blind stock counts, a tamper-evident audit hash chain, gapless fiscal numbering, a device
registry, time-of-day price rules and a transactional notification outbox. See §10.

> Built by **NK-Mods x Ntandomods**

---

## v10 "Pro" layer

- **Command Center** (back office, first nav item): live trading hero with change vs yesterday, projected end-of-day close from today's pace, hourly chart overlaid on yesterday, payment-mix donut, premises leaderboard, best sellers and live event feed. Auto-refreshes every 20s.
- **Till**: Popular strip (learns each store's top sellers), "Goes well with" add-on suggestions (learned from charged baskets), Hold / Recall orders, category colour accents, and a **Customer view** button that opens `/customer-display.html` on a second screen (live basket and total via BroadcastChannel).
- **Kitchen display**: tickets turn amber at 8 min and pulse red at 15 min, average-wait and overdue counters, and a chime on every new ticket (toggle in the top bar).

Shift close is redesigned in `public/shift-close.*`: per-tender reconciliation with live variance chips, note counter, forced note on variance, two-step confirm and a printable end-of-shift report.

All v10 code lives in `public/v10.js`, `public/v10.css`, `public/customer-display.*` and is purely additive (fail-safe wrappers).

## Demo videos

The site gallery at `/demo` plays the refreshed v8 overview and one short video per new feature (all recorded from the real app, with captions and voiceover):

- [v8 overview](docs/demo/v8-overview.mp4) — the whole till in about 60 seconds.
- [v8 customer accounts & loyalty](docs/demo/v8-loyalty.mp4) — points, store credit, credit sales and the customer ledger.
- [v8 table tabs & split bills](docs/demo/v8-table-tabs.mp4) — open a tab, add orders, mark kitchen tickets with the table, add a tip and split the bill.
- [v8 digital receipts](docs/demo/v8-digital-receipt.mp4) — QR code, public share link, WhatsApp/SMS actions and share log.
- [v7 walkthrough](docs/demo/til-pos-demo.mp4) — the earlier 99-second tour.

Multi-currency (USD, ZiG, ZAR) and InnBucks/EcoCash/OneMoney tenders are supported at the till and in the shift cash-up. Demo login: Demo Store / Demo Operator / PIN 1234.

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
- **Backup.** Admins can download a JSON snapshot of the Postgres database from the sidebar.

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

### v6 additions — 2027 readiness
- **Live floor (SSE).** `GET /api/live/stream` pushes sales, refunds, kitchen moves, shift changes,
  risk hits, device check-ins, stock counts, price changes and queued messages to every back office
  in the same store. A 200-event replay buffer means a browser that reconnects after a dropped link
  catches up instead of losing the gap; events are scoped per premises and role. The header shows a
  pulsing **live** pill and the Intelligence screen carries a rolling feed.
- **Forecasting with a measured error bar.** A weekday-seasonal model with shrinkage and a damped
  trend projects units and takings for the next 7 days with 80%/95% bands, plus a **prep list** for
  tomorrow. The accuracy shown is *backtested* WAPE/MAPE on a 14-day hold-out, not a claimed figure.
- **Risk engine.** Ten transparent rules (void rate, refund spikes, cash variance, discount abuse,
  zero-price lines, duplicate bursts, high-value voids, off-hours activity, manual price overrides,
  no-sale drawer opens) score each store 0–100 with diminishing-returns aggregation. Findings are
  deduplicated, severitised, and can be acknowledged or dismissed — with the dismissal audited.
- **Recipes, food cost and margin.** Bill of materials per menu item with yield and wastage, giving
  real food cost and gross margin, colour-coded against target. A bulk **Components** editor sets
  unit costs across a store's menu in one pass.
- **Variance and shrinkage.** Theoretical usage (recipe book × units sold × yield, grossed up for
  wastage) against actual usage (opening count + purchases − closing count), valued at cost — so
  the unexplained kilos have a price on them.
- **Blind stock counts.** Counters see the item and an empty box, never the expected quantity, so a
  count is an observation rather than a confirmation.
- **Tamper-evident audit chain.** Every audit row carries `seq`, `prev_hash` and `hash`
  (`sha256` over the row, seeded from `GENESIS`). Verification reports the first break with its
  sequence number; administrators can write signed **seals** as checkpoints.
- **Gapless fiscal numbering.** Sequential per store per fiscal year, issued inside the sale
  transaction, with a compliance view showing issued ranges against expected counts.
- **Device registry.** Tills, kitchen boards and back offices check in by heartbeat; stale devices
  are visible, and renaming or retiring one is audited.
- **Dynamic price rules.** Day-of-week and time-of-day promotions resolved against the *business*
  timezone clock, with the applied rule and the saving recorded on the order.
- **Notification outbox.** Messages are written in the transaction that causes them and delivered
  afterwards, so a crash between "it happened" and "we told someone" cannot lose the message.

New API: `GET /api/live/stream|recent|stats`, `GET /api/forecast/demand|revenue|prep-list|group`,
`GET /api/risk/overview|events`, `POST /api/risk/scan`, `PATCH /api/risk/events/:id`,
`GET/POST/PATCH/DELETE /api/recipes[/:id]`, `GET /api/variance`, `GET/POST /api/stock-counts[/:id]`,
`GET /api/compliance/audit-verify|fiscal|summary`, `POST /api/compliance/seal`,
`POST /api/devices/heartbeat`, `GET/PATCH /api/devices[/:id]`,
`GET/POST/PATCH/DELETE /api/price-rules[/:id]`, `POST /api/price-rules/resolve`,
`GET /api/notifications`, `POST /api/notifications/:id/sent|retry`, `GET /api/notifications/digest`,
`GET /api/intelligence/overview`, `GET /api/v6/status`. Managers stay locked to their own premises
on every one of them.

### v8 additions — 2027 POS market
- **Customer accounts.** Customers now carry a real account: a **loyalty points** balance earned per
  spend and redeemable at the till against a sale (100 points = 1.00), **store credit / account
  balance**, and **credit sales (pay later)** up to a per-customer credit limit. Every movement is
  written to the **customer ledger** (`customer_ledger`) with balance-after and points-after, so the
  back-office customer screen shows balance, points, limit and full history. Receipts print points
  earned/redeemed, points balance and store credit / amount owed. Checkout accepts `account` and
  `credit` tenders alongside cash, card and mobile money, and refuses credit above the limit.
- **Table tabs and split bills.** Restaurant service can open a **tab against a table**, add
  multiple orders to it while guests are still ordering, and settle the whole bill at once with a
  **tip** and a **split across payment methods** (cash + card + mobile etc.). Tab orders stay in a
  `tab` state until closed, appear on the kitchen board with a **Table N** badge, then become paid
  orders and payments on close. A back-office **Table tabs** screen lists open and closed tabs with
  totals, tips and payments.
- **Digital receipts.** Every order already has a secret `invoice_token`; v8 adds a public
  mobile-first receipt page at `/r/<token>` (plus `GET /api/receipts/<token>`), an inline **QR code**
  and **WhatsApp / SMS / copy-link share actions on the till receipt screen**, and a `receipt_shares`
  audit log. Sharing to a phone number queues a receipt message in the existing notifications
  outbox. The printable `/invoice/<token>` page keeps its 80 mm / 58 mm / A4 formats and also shows
  the account balance and tip.

New API: `GET /api/customers/accounts/summary`, `GET /api/customers/:id/ledger`,
`POST /api/customers/:id/account`, `POST /api/customers/:id/points`,
`GET/POST /api/tables/tabs`, `GET /api/tables/tabs/:id`, `POST /api/tables/tabs/:id/orders`,
`POST /api/tables/tabs/:id/close`, `GET /api/receipts/:token` (public), `/r/:token` (public page),
`GET /api/orders/:id/receipt`, `POST /api/orders/:id/receipt/share`,
`GET /api/receipts/recent`, `GET /api/receipts/shares`, `GET /api/v8/status`.

### Offline mode (v8 + offline)
Ntando Till keeps working with no network — including the v8 features. The service worker precaches
the whole app shell (all CSS/JS including `v8.css`, `v8.js`, `receipt-ui.js`, logos, manifest and
icons) with a version bump, serves static assets cache-first, serves read-only API lists
(menu, brands, premises, customers, tabs, kitchen tickets, back-office views) network-first with a
cache fallback, and never caches API writes. A clear **Offline — showing last updated data** banner
appears in the app, and the till keeps its Online/Offline/Syncing pill.

**What works offline**
- **Sign-in fallback.** A device that was already signed in can reopen the till, kitchen board or
  back-office read-only views offline using a cached session (no PIN/password is stored; the server
  still enforces real sessions when online). Signing out clears the cached session and read caches.
- **Till sales** with every tender: cash, card, mobile, voucher, split payments, **store credit
  (`account`)** and **pay later (`credit`)**, plus **loyalty point redemption** and tips. Receipts
  and totals are computed on-device, marked **Pending sync**, and reconciled after replay. Offline
  sales keep their original timestamp, attach to the open shift, and floor stock at zero instead of
  refusing the sale (as v5 did). A shift can be opened offline too.
- **Customer lookup** for customers already cached on the device (from a previous lookup or the
  back-office customer list). Creating a brand-new customer needs a connection.
- **Table tabs:** open a tab, add orders to it, add a tip, split the bill across payment methods and
  close the tab offline. The optimistic receipt is shown as pending; the actions replay in order
  (open → orders → close) and the tab, kitchen tickets and payments appear on the server.
- **Kitchen board:** the last-known tickets are cached, and status bumps (new → preparing → ready)
  are queued and replayed.
- **Receipt sharing:** WhatsApp/SMS/copy share actions are queued with the order (or the offline
  sale's client id) and sent when the connection returns.
- **Back office:** views already loaded (dashboard, sales, customers, table tabs, receipts, etc.)
  render from cache with the offline banner. Writes are disabled offline with a clear message.

**What needs a connection**
- The very first sign-in on a device (there is no cached session yet).
- Creating a new customer, or any back-office write (menu, staff, premises, voids, refunds, cash-up,
  settings, procurement, expenses).
- Opening the server-rendered public receipt page `/r/<token>` or printable `/invoice/<token>`
  (they show a clear “You are offline” page instead of failing silently). The QR code and digital
  receipt link for an offline sale appear after it syncs.
- Syncing the queue (it drains automatically when online).

**Idempotency.** Replayed operations carry client ids: `orders.client_id` (checkout),
`shifts.client_uuid`, `orders.client_uuid`, `table_tabs.client_uuid` / `close_uuid`,
`receipt_shares.client_uuid`, all with partial unique indexes added in
`supabase/migrations/0003_offline.sql`. Replaying the same sale, tab open, tab order, tab close,
shift open, kitchen bump or receipt share returns the original result instead of double-booking.
The IndexedDB outbox lives in the `til-offline` database (`sales` and `actions` stores) and replays
strictly in order.

New smoke test: `BASE=http://localhost:3000 node scripts/smoke-offline.js` (38 checks) proves replay
idempotency for sales, shifts, tabs, tab orders, tab closes, kitchen bumps and receipt shares, plus
offline receipt totals and zero-floored stock.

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
- **Supabase Postgres** through `pg` (session pooler); SQL migrations live in `supabase/migrations/`
- **Vanilla JS** single-page app — no build step, no bundler, no framework
- Hand-written CSS with a theme-token system
- `scrypt` password hashing from Node's `crypto`

```
til-pos/
├── server/
│   ├── index.js      Express app, all routes, auth, scoping, audit
│   ├── api3.js .. api8.js   v3–v8 API routes
│   ├── events.js     SSE hub — scoped fan-out + 200-event replay buffer
│   ├── forecast.js   weekday-seasonal model, damped trend, backtested WAPE/MAPE
│   ├── risk.js       ten fraud/anomaly rules, weighted and deduplicated
│   ├── chain.js      tamper-evident audit hash chain and seals
│   ├── pgdb.js       Postgres pool + async DB compatibility shim + migration runner
│   ├── db.js         Boot bootstrap, seed data, brand menu templates
│   └── helpers.js    Timezone-aware dates, hashing, ids, money rounding
├── supabase/
│   ├── migrations/0001_init.sql   Postgres schema (translated from SQLite v6)
│   └── README.md     Migrations + environment variable notes
├── public/
│   ├── index.html    All screens in one document
│   ├── app.js        SPA logic
│   ├── v5.js / offline.js / sw.js   procurement UI, offline queue, service worker
│   ├── v6.js         v6 UI: intelligence, recipes/variance/counts, devices, compliance
│   ├── v8.js / v8.css   v8 UI: customer accounts, table tabs, digital receipts
│   ├── v6.css        v6 component layer on the theme tokens
│   └── styles.css    Theme tokens + layout
├── scripts/
│   └── smoke-v6.js   end-to-end v6 test (72 assertions)
├── render.yaml       Render blueprint (web service + Supabase env vars)
└── package.json
```

---

## 8. Run locally

```bash
npm install
npm start
# → http://localhost:3000
```

The database is **Supabase Postgres**. Set `DATABASE_URL` to the Supabase session pooler
connection URI (never commit it) and optionally `BIZ_TZ` for the business timezone. On boot the
server applies any pending SQL migrations from `supabase/migrations/` automatically and records
them in `schema_migrations`.

```bash
DATABASE_URL='postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres' \
SUPABASE_URL='https://bczzuybrghmzwloumkcq.supabase.co' \
SUPABASE_PUBLISHABLE_KEY='<publishable-key>' \
BIZ_TZ=Africa/Harare npm start
```

`DATABASE_URL` is required; the server exits with a clear error if it is missing. `PGSSL=disable`
can be set for a local Postgres without TLS. See `supabase/README.md` for migration details.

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
      - key: DATABASE_URL
        sync: false
      - key: SUPABASE_URL
        value: https://bczzuybrghmzwloumkcq.supabase.co
      - key: SUPABASE_PUBLISHABLE_KEY
        value: sb_publishable_kVakCj8V_d_TefoXrBz-2g_bQxb9iQG
```

Steps:

1. Push this repository to GitHub.
2. In Render: **New → Blueprint**, point it at the repo. Render reads `render.yaml`.
3. In Render, set `DATABASE_URL` (marked `sync: false` in the blueprint) to the Supabase
   Postgres session pooler URI. `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` are in
   `render.yaml`.
4. Wait for the build (`npm install`), then open the URL, tap the brand five times, sign in as
   `Ntando` / `mods`, and change the password.

Data lives in Supabase, not on a Render disk, so no persistent disk is needed and data survives
deploys/restarts. SQL migrations run automatically on boot and are tracked in
`schema_migrations`. Set `ADMIN_USER` / `ADMIN_PASS` in the Render dashboard if you want
non-default first-run credentials; they are only read when the database is first created.

### 9.1 Creating the service by hand (Web Service, not Blueprint)

If you use **New → Web Service** instead of **New → Blueprint**, `render.yaml` is ignored and
every setting has to be typed in. Use exactly these:

| Field | Value |
| ----- | ----- |
| Language / Runtime | `Node` |
| Build Command | `npm install` |
| Start Command | `npm start` |
| Health Check Path | `/api/health` |

**Environment → Add Environment Variable** (all required):

| Key | Value |
| --- | ----- |
| `NODE_VERSION` | `20.19.0` |
| `BIZ_TZ` | `Africa/Harare` |
| `DATABASE_URL` | Supabase Postgres session pooler URI (secret) |
| `SUPABASE_URL` | `https://bczzuybrghmzwloumkcq.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | Supabase publishable key |

No persistent disk is required: all state is in Supabase Postgres.

### 9.2 Troubleshooting the build

**Server exits with `DATABASE_URL is required`**

Set `DATABASE_URL` in Render → Environment to the Supabase Postgres **session pooler** URI
(Project Settings → Database → Connection string → Session pooler). Do not commit it.

**Migrations fail on boot**

Check the Render logs for `Migration 0001_init.sql failed: ...` and confirm the database user
can create tables in the `public` schema. Migrations are recorded in `schema_migrations`, so a
successful boot only runs pending files.

**Build succeeds but the deploy still runs old code**

Render deploys the commit that existed when the deploy was triggered. After pushing, open the
service and hit **Manual Deploy → Deploy latest commit**, and confirm the commit hash in the
log matches `git log -1` on your machine.

---

## 10. The v6 readiness layer

Version 6 is the "2027 readiness" pass. The v5 app was already a solid offline-first till with
procurement, brands, expenses and per-premises P&L. v6 adds the things a multi-site operator
actually needs once they have more than a handful of stores and staff they don't personally know:
a live view of what is happening right now, a forecast that tells the kitchen what to prep
tomorrow, a recipe book that turns sales into theoretical stock usage, an anomaly detector that
watches for the classic theft and fraud patterns, and a tamper-evident audit trail that survives
an argument with an auditor or a tax authority.

![Intelligence](docs/v6/intelligence.png)

*Intelligence — tomorrow's demand, store risk and the live floor.*

![Recipes and variance](docs/v6/recipes.png)

*Recipes & variance — bill of materials with food cost and margin.*

![Devices](docs/v6/devices.png)

*Devices — every till, board and back office that has checked in.*

![Compliance](docs/v6/compliance.png)

*Compliance — tamper-evident audit chain, fiscal numbering, pricing and outbox.*

Everything here is additive. No existing table was dropped, no existing endpoint changed shape.
The SQLite schema was translated to Postgres in `supabase/migrations/0001_init.sql` (column
names unchanged). The front end is still a no-build vanilla SPA, and the hard premises isolation
that v5 enforced is applied to every new route as well.

### 10.1 Live operations

`GET /api/live/stream` is a Server-Sent Events feed. Every meaningful thing the system does —
a sale, a refund, a kitchen state change, a shift open or close, a risk hit, a device check-in, a
stock count, a price change, a queued notification — is published to an in-process hub and pushed
to every connected back office in the same store.

The hub keeps a 200-event ring buffer, so a browser that reconnects after a dropped Wi-Fi link
replays what it missed using `Last-Event-ID` instead of silently losing the gap. A keep-alive
comment is written every 25 seconds to stop proxies from closing an idle connection, and the
stream advertises `retry: 4000` so the browser reconnects on its own. Events are scoped: a manager
only ever receives events for their own premises, and till-level events are not sent to roles that
have no business seeing them. `GET /api/live/recent` returns the buffer for a cold page load and
`GET /api/live/stats` exposes subscriber counts for diagnostics.

In the UI this shows up as a pulsing **live** pill in the back-office header and a rolling feed on
the Intelligence screen. High and critical risk hits and refunds raise a toast, so a manager
watching the floor sees a void happen rather than reading about it the next morning.

### 10.2 Demand and revenue forecasting

`server/forecast.js` is a small, dependency-free time-series engine. It fits a multiplicative
weekday model — Chicken Inn on a Friday is not Chicken Inn on a Tuesday — with shrinkage toward
the overall mean so that a store with only three weeks of history does not produce a confident
nonsense number. On top of the seasonal level it applies a damped trend (`phi = 0.85`, slope
clamped to ±12% of the level per day) so a genuine growth run is respected but a single freak
Saturday cannot launch the forecast into orbit. It returns 80% and 95% bands rather than a bare
point estimate.

The important part is that the accuracy figure is **measured, not claimed**. `backtest()` holds
out the last 14 days, fits on everything before that, and reports WAPE and MAPE on the hold-out.
The Intelligence screen prints that measured error next to the forecast, so a manager can decide
how much to trust it. A forecast that says "1,240 units, ±18% (measured WAPE 17.4% over the last
14 days)" is useful; one that says "1,240 units" is a guess wearing a suit.

| Endpoint | Returns |
| -------- | ------- |
| `GET /api/forecast/demand?days=7` | per-item unit forecast with bands, weekday shape, measured error |
| `GET /api/forecast/revenue?days=7` | takings forecast with bands and backtest |
| `GET /api/forecast/prep-list` | tomorrow's prep quantities, rounded to sensible units |
| `GET /api/forecast/group?days=7` | the same forecast rolled up across every store the caller may see |

### 10.3 Risk and anomaly detection

`server/risk.js` scores every store against ten rules and aggregates them into a 0–100 risk
figure. The rules are deliberately transparent — each one is a SQL query with a stated threshold,
not a black box — because a manager who is accused of something deserves to see the arithmetic.

| Rule | Weight | What it looks for |
| ---- | ------ | ----------------- |
| `void_rate` | 22 | voids as a share of orders above the store's normal |
| `refund_spike` | 20 | refunds clustered in a short window |
| `cash_variance` | 20 | shift counts drifting from expected |
| `discount_abuse` | 18 | discounts applied far more often than peers |
| `zero_price_lines` | 18 | items rung at zero |
| `duplicate_burst` | 16 | the same basket rung repeatedly in minutes |
| `high_void_value` | 16 | a single large void |
| `off_hours` | 14 | activity outside trading hours |
| `manual_price_override` | 14 | prices typed over the menu price |
| `no_sale_drawer` | 12 | drawer opens with no sale attached |

Scores aggregate with diminishing returns: the first hit carries full weight, each subsequent hit
multiplies by 0.45. That stops a store with one noisy rule from pinning the gauge at 100 while a
store with five different problems reads lower. Each finding is persisted with a `dedupe_key`
UNIQUE constraint, so re-scanning the same window does not pile up duplicate alerts, and each has
a severity derived from its score. Findings can be acknowledged or dismissed through
`PATCH /api/risk/events/:id`, and dismissal is itself audited.

### 10.4 Recipes, yield and food cost

A recipe (`recipes` + `recipe_lines`) ties a menu item to the components it consumes, with a
per-line quantity, a yield factor and a wastage percentage. Because v6 also taught
`POST /api/manage/menu` to persist `cost`, `track_stock`, `sku` and `is_component` — v5 silently
dropped those fields — a recipe now computes real food cost and gross margin per item, which the
Recipes screen colour-codes: green above target margin, amber approaching it, red below.

The **Components** modal bulk-edits unit cost, stock tracking and the component flag across a
store's menu in one pass, because the realistic onboarding path is a manager pasting costs for
forty items, not opening forty dialogs.

### 10.5 Variance and shrinkage

`GET /api/variance` compares theoretical usage against actual usage for a date window.
Theoretical usage comes from the recipe book: units sold × line quantity × yield, grossed up by
wastage. Actual usage is `opening count + purchases − closing count`. The difference is shrinkage,
valued at component cost.

This is the number that finds the leak nobody admits to. If the recipe book says 25.2 kg of
component should have been consumed and the counts say 31 kg left the store, 5.8 kg is unaccounted
for and it now has a price on it.

The endpoint is honest about its own limits. With fewer than two posted counts in the window there
is no defensible "actual", so it falls back to `basis: "movements"` and returns an explicit
`basis_note` explaining that the figure is purchase-based rather than count-based. It also reports
how many sold items have no recipe, so a manager knows the coverage of the analysis rather than
assuming it is complete.

### 10.6 Blind stock counts

`stock_counts` and `stock_count_lines` implement blind counting. The person counting is shown the
item and an empty box — never the expected quantity — so the count is an independent observation
rather than a confirmation of what the system already believes. The expected figure is only
computed after submission, when the variance is calculated. `shifts.blind_counted` records that a
shift close used a blind count, and `shifts.closed_by` records who signed it off.

### 10.7 Tamper-evident audit chain

Every audit row now carries `seq`, `prev_hash` and `hash`, where
`hash = sha256(prev_hash | seq | at | user_id | username | premises_id | action | detail | amount)`
seeded from a `GENESIS` constant. Changing any field of any historical row breaks the chain from
that point forward, and `GET /api/compliance/audit-verify` walks the chain and reports the first
break with its sequence number and the two hashes that disagree.

This was done by replacing the single `audit()` body in `server/index.js` rather than editing call
sites, so every audit write that already existed in v5 — voids, logins, menu edits, staff changes,
shift closes — is chained automatically. On boot, `chain.backfill()` hashes any pre-v6 rows that
predate the chain so an upgraded database is verifiable from its first row.

`POST /api/compliance/seal` (administrator only) writes an `audit_seals` checkpoint. A seal stays
valid as new rows are appended — that is normal — so verification reports two separate facts:
`sealed_matches_head` (the seal is still the newest row) and `seal_intact` (the exact row the seal
signed is still present and unaltered). A seal that has drifted from the head is fine; a seal whose
signed row has vanished or changed is an incident.

### 10.8 Gapless fiscal numbering

Each premises gets `fiscal_prefix` and `fiscal_start_month`, and every sale is issued a
`fiscal_no` inside the same transaction that writes the order. Numbers are sequential per store
per fiscal year with no gaps, because a tax auditor treats a missing invoice number as a missing
sale. `GET /api/compliance/fiscal` shows the issued range per store per year alongside the expected
count, so a gap is visible rather than theoretical.

### 10.9 Device registry

Tills, kitchen boards and back-office browsers check in through `POST /api/devices/heartbeat` with
a device key, name and premises. The Devices screen lists everything that has ever checked in,
with a green dot for a recent heartbeat and grey for stale, and lets an administrator rename or
retire a device. This is what makes "which till was that void rung on" an answerable question, and
it feeds the `off_hours` and `no_sale_drawer` risk rules.

### 10.10 Dynamic price rules

`price_rules` holds time-boxed promotions: a day-of-week bitmask, a start and end time, a
percentage or fixed adjustment, and a scope. Rules resolve against the **business timezone clock**
(`Intl.DateTimeFormat` with the configured `TZ`, `Africa/Harare` by default), not the server's UTC
clock, so a happy-hour that starts at 17:00 starts at 17:00 local. `POST /api/price-rules/resolve`
returns the effective adjustment for a basket, and each order records the `price_rule_id` that
applied plus the `price_saving`, so promotional cost is measurable after the fact instead of being
buried in the discount column.

### 10.11 Notification outbox

`notifications` is a transactional outbox. Anything that needs to leave the system — a daily
digest, a risk escalation, a low-stock warning — is written to the table inside the transaction
that caused it, then delivered by a worker. Delivery is therefore at-least-once and survives a
crash: nothing is lost because the process died between "the thing happened" and "the message was
sent". `POST /api/notifications/:id/sent` marks delivery, `POST /api/notifications/:id/retry`
requeues a failure, and `GET /api/notifications/digest` builds the summary payload.

### 10.12 New tables and columns

New tables: `recipes`, `recipe_lines`, `stock_counts`, `stock_count_lines`, `price_rules`,
`devices`, `risk_events`, `notifications`, `audit_seals`, `forecast_cache`.

New columns: `menu_items.is_component`; `orders.fiscal_no`, `orders.fiscal_year`,
`orders.price_rule_id`, `orders.price_saving`; `premises.fiscal_prefix`,
`premises.fiscal_start_month`, `premises.receipt_channel`, `premises.risk_threshold`;
`audit_log.seq`, `audit_log.prev_hash`, `audit_log.hash`; `shifts.closed_by`,
`shifts.blind_counted`.

All of it is part of `supabase/migrations/0001_init.sql`; the migration runner records applied
files in `schema_migrations`, so booting twice is a no-op.

### 10.13 What v6 deliberately does not do

It does not claim to be an ERP. It does not do double-entry accounting, it does not integrate with
a payment terminal, and it does not attempt machine-learning forecasting — the seasonal model is
chosen because a manager can be shown exactly why it produced its number. The risk engine flags
patterns for a human to investigate; it does not accuse anyone, and every finding carries the
query and threshold that produced it so the accusation can be checked.

---

## 11. API surface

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
| GET | `/api/live/stream` | manager, admin (SSE, scoped) |
| GET | `/api/live/recent`, `/api/live/stats` | manager, admin (scoped) |
| GET | `/api/forecast/demand|revenue|prep-list` | manager, admin (scoped) |
| GET | `/api/forecast/group` | admin |
| GET | `/api/risk/overview|events`, `/api/risk/events/:id` | manager, admin (scoped) |
| POST | `/api/risk/scan` | manager, admin (scoped) |
| GET/POST | `/api/recipes`, `PATCH/DELETE /api/recipes/:id` | manager, admin (scoped) |
| GET | `/api/variance` | manager, admin (scoped) |
| GET/POST | `/api/stock-counts`, `GET /api/stock-counts/:id` | manager, admin (scoped) |
| GET | `/api/compliance/audit-verify|fiscal|summary` | manager, admin (scoped) |
| POST | `/api/compliance/seal` | **admin only** |
| POST | `/api/devices/heartbeat` | any signed-in |
| GET/PATCH | `/api/devices`, `/api/devices/:id` | manager, admin (scoped) |
| GET/POST | `/api/price-rules`, `PATCH/DELETE /api/price-rules/:id` | manager, admin (scoped) |
| POST | `/api/price-rules/resolve` | operator, manager, admin |
| GET | `/api/notifications`, `/api/notifications/digest` | manager, admin (scoped) |
| POST | `/api/notifications/:id/sent|retry` | manager, admin (scoped) |
| GET | `/api/intelligence/overview` | manager, admin (scoped) |
| GET | `/api/v6/status` | any signed-in |
| GET | `/api/customers/accounts/summary` | manager, admin (scoped) |
| GET | `/api/customers/:id/ledger` | manager, admin (scoped) |
| POST | `/api/customers/:id/account|points` | operator, manager, admin (scoped) |
| GET/POST | `/api/tables/tabs` | operator, manager, admin (scoped) |
| GET | `/api/tables/tabs/:id` | operator, manager, admin (scoped) |
| POST | `/api/tables/tabs/:id/orders|close` | operator, manager, admin (scoped) |
| GET | `/api/receipts/:token` | public |
| GET | `/r/:token` | public — mobile digital receipt with QR |
| GET | `/api/orders/:id/receipt` | operator, manager, admin (scoped) |
| POST | `/api/orders/:id/receipt/share` | operator, manager, admin (scoped) |
| GET | `/api/receipts/recent|shares` | manager, admin (scoped) |
| GET | `/api/v8/status` | any signed-in |
| GET | `/api/v1/summary?date=` | API key (`X-API-Key`) |
| GET | `/api/v1/top-sellers?date=&limit=` | API key (`X-API-Key`) |
| GET | `/api/v1/low-stock` | API key (`X-API-Key`) |
| GET | `/api/v1/turnover?period=day|week|month` | API key (`X-API-Key`) |
| GET | `/api/v1/pnl?period=day|week|month` | API key (`X-API-Key`) |
| GET | `/api/v1/shifts?date=` | API key (`X-API-Key`) |
| GET | `/api/v1/orders/find?ref=` | API key (`X-API-Key`) |
| GET | `/api/v1/sales?date=` | API key (`X-API-Key`) |
| GET | `/api/v1/stock` | API key (`X-API-Key`) |
| POST | `/api/micro/test-alert` | **admin only** |

---

## 11.1 Ladybug Micro integration (Ntando Till <-> Ladybug Micro)

The Ladybug Micro bot/service can read till data with the machine API and receive
alerts from the till. It is zero-dependency and uses plain HTTP/JSON.

### Machine API key

1. As an admin, create a key: `POST /api/admin/api-keys` with `{ "label": "Ladybug Micro",
   "premises_id": <id or omit for whole group> }`. The raw key (`til_...`) is shown once.
2. Send it on every machine request in the **`X-API-Key`** header:

```bash
curl -H "X-API-Key: til_..." \
  "https://til-pos-4zky.onrender.com/api/v1/summary?date=2026-12-24"
```

A key bound to a premises only sees that store; a key with no premises sees the group.

Endpoints: `/api/v1/summary`, `/api/v1/top-sellers`, `/api/v1/low-stock`,
`/api/v1/turnover`, `/api/v1/pnl`, `/api/v1/shifts`, `/api/v1/orders/find`,
`/api/v1/sales`, `/api/v1/stock`.

In Ladybug Micro, link the till from WhatsApp (owner only):

```
.till link https://til-pos-4zky.onrender.com til_...
.till
.till stock
.till turnover week
.till pnl month
.till shift
.till receipt <order-ref>
```

or set `TIL_URL` and `TIL_API_KEY` on the Micro service. Micro shows the connection on its
website card (GET `/api/till/status`).

### Alerts (optional, off when env is unset)

Set these on the til-pos Render service:

| Env | Meaning |
| --- | --- |
| `MICRO_ALERT_URL` | Micro base URL or full `.../api/till/alert` URL |
| `MICRO_ALERT_SECRET` | Shared secret sent as `X-Till-Secret` (same as `TIL_ALERT_SECRET` on Micro) |
| `MICRO_ALERT_CHAT` | Default WhatsApp chat JID to forward alerts to |
| `REPORT_HOUR` | 0-23 business-timezone hour for a daily summary alert (unset = no daily alert) |

The till posts `{ type: 'daily-summary' | 'low-stock' | 'large-sale' | 'shift-closed',
text, chatJid }` to `POST <MICRO_ALERT_URL>/api/till/alert` on shift close and, when
`REPORT_HOUR` is set, once a day. Test it from the back office with an admin session:

```bash
curl -X POST -H "Content-Type: application/json" -b "til_sid=..." \
  -d '{"type":"daily-summary"}' https://til-pos-4zky.onrender.com/api/micro/test-alert
```

On Micro the alert is queued (`GET /api/till/alerts`) and emitted as the `till.alert`
webhook event; a bot can pick it up and send it to `chatJid` via its WhatsApp socket.

---

## 12. Data model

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
audit_log  id, at, user_id, username, action, detail, premises_id, amount,
           seq, prev_hash, hash
-- v6 ------------------------------------------------------------------
recipes    id, premises_id, menu_item_id, name, active, created_at
recipe_lines id, recipe_id, component_item_id, qty, yield_qty, wastage_pct
stock_counts id, premises_id, user_id, at, status, note
stock_count_lines id, stock_count_id, menu_item_id, counted_qty, expected_qty
price_rules id, premises_id, name, days_mask, start_min, end_min, kind, value,
           active, starts_on, ends_on
devices    id, premises_id, device_key (unique), name, kind, last_seen, active
risk_events id, premises_id, rule, score, severity, detail, dedupe_key (unique),
           at, status
notifications id, premises_id, channel, subject, body, status, tries, at, sent_at
audit_seals id, at, user_id, seq, hash, note
forecast_cache id, premises_id, kind, key, payload, at
-- v8 ------------------------------------------------------------------
customers.balance, customers.credit_limit
customer_ledger id, premises_id, customer_id, at, kind, amount, balance_after,
           points_delta, points_after, reference, order_id, user_id, note
table_tabs id, tab_no (unique), premises_id, table_no, status, guests, note,
           opened_by, opened_at, closed_by, closed_at, subtotal, service_charge,
           tax_amount, tip, total, paid, closed_order_id, created_at
orders.tab_id, orders.tip
order_payments.tab_id
receipt_shares id, premises_id, order_id, channel, recipient, token, created_by, at
```

Migrations are plain SQL files in `supabase/migrations/`, applied on boot by `server/pgdb.js`
and tracked in `schema_migrations` so booting twice is a no-op. `0001_init.sql` is the full
Postgres schema translated from the SQLite v6 schema (see `supabase/README.md`).

---

## 13. Brand menu templates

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

## 14. Verification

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

### v6 automated smoke test

`scripts/smoke-v6.js` drives the whole v6 surface against a running server over HTTP and asserts
**72 checks**:

```
cd til-pos
PORT=3100 node server/index.js &
BASE=http://localhost:3100 node scripts/smoke-v6.js
```

It boots against a **fresh database**, then exercises: login and role setup; a sale that must
receive a gapless `fiscal_no`; recipe creation with a component and a yield/wastage line; the
computed food cost and margin; a blind stock count that must not leak expected quantities; variance
theoretical-vs-actual arithmetic (`12 units × 2 portions × 1.05 wastage = 25.2`); a risk scan that
must produce deduplicated findings; audit-chain verification that must report an intact chain and a
valid seal; price-rule resolution against the business clock; device heartbeat and registry;
notification enqueue, mark-sent and retry; the SSE replay buffer and hub stats; and the intelligence
roll-up.

The final block is the one that matters most — six **premises isolation** assertions confirming that
a manager cannot forecast, read recipes, list devices, read variance, seal the chain, or set a price
for another store. Result on a clean database:

```
==============================================================
  72 passed, 0 failed
==============================================================
```

The v6 screens were also driven in a real browser: sign-in through the concealed back-office form,
then Intelligence, Recipes & variance, Devices and Compliance, plus the recipe, blind-count and
components modals — all rendering correctly against the Midnight theme with the watermark, the
"2027 readiness" nav group, a populated live feed and the live event pill.

### v8 automated smoke test

`scripts/smoke-v8.js` exercises the v8 surface against a running server and asserts **49 checks**:
customer store-credit top-up, a sale paid from store credit, loyalty redemption, a credit sale
(pay later), credit-limit refusal, the customer ledger and accounts summary; opening a table tab,
adding an order, the kitchen ticket carrying the table number, closing the tab with a tip and a
split cash + card payment; the public receipt link, QR SVG, WhatsApp/SMS URLs, share logging and
the public `/r/<token>` page; plus premises isolation.

```
BASE=http://localhost:3000 node scripts/smoke-v8.js
```

Result on a clean database: **49 passed, 0 failed** (and `scripts/smoke-v6.js` still passes all 72).

### Offline automated smoke test

`scripts/smoke-offline.js` proves the replay idempotency that the offline queue relies on:
same `client_id` / `client_uuid` twice = one order (with store credit, pay-later, split payments and
tip), customer balance charged once, stock floors at zero, shift open replay, tab open/order/close
replay with split payments + tip, kitchen bump replay, receipt share replay, and offline receipt
totals reconciling. Result on a clean database: **38 passed, 0 failed**.

---

## 15. Credits

Designed and built by **NK-Mods x Ntandomods**.

The credit appears on the login screen, in the back-office sidebar, on every printed invoice,
and in the `/api/health` payload.

## 11. v12: mobile money and ZIMRA fiscalisation

**Mobile money (Paynow: EcoCash, OneMoney, InnBucks, O'mari).** Set `PAYNOW_MODE=live`, `PAYNOW_INTEGRATION_ID`,
`PAYNOW_INTEGRATION_KEY`, `PAYNOW_AUTH_EMAIL` and `PUBLIC_BASE_URL`. `PAYNOW_MODE=sim` fakes the gateway for training.
At the till, pick a wallet in the split-payment row and tap **Request payment**; the customer approves on their phone (or
enters the InnBucks code / O'mari OTP). The server only accepts a wallet tender at checkout when its reference is a
hash-verified Paynow payment that is Paid, unused, same premises and same amount. With the gateway off, behaviour is unchanged.
Paynow result callback: `POST /api/pay/paynow/result`. Back office list: `GET /api/backoffice/mobile-payments`.

**ZIMRA FDMS.** Open `/fiscal.html` as admin, register the device per premises (device ID, serial, 8-char activation key,
env `sim` / `test` / `prod`). Every sale is queued in `fiscal_queue` and submitted in strict order (receipt counter, global no,
previous-hash chain, ECDSA P-256 signature, mTLS). Offline or FDMS down: the till keeps trading and the queue drains every 30s.
`POST /api/zimra/close-day` closes the fiscal day with signed counters. Before going live, confirm route paths (`FDMS_PATHS`)
and the signature string against ZIMRA's Swagger and pass their test-case certification. Not yet implemented: credit notes for refunds.

Migration: `supabase/migrations/0005_paynow_zimra.sql` (applied on boot).

# TIL — Till Operator System

**A single till (POS) platform for every premises in the group** — Chicken Inn, Chicken Slice,
Pizza Inn, Creamy Inn and Baker's Inn — with an operator-facing till and a **concealed
back-office** for managers and administrators.

> Built by **NK-Mods x Ntandomods**

---

## 1. What it does

### Operator till (what a cashier sees)
- Sign in by **premises → your name → 4-digit PIN** (no usernames to remember, no passwords on the floor).
- **Open a shift** with an opening cash float.
- Ring sales from a **premises-specific menu** (each store only sees its own brand's items).
- Quantity controls, line discounts, live totals.
- **Take payment** by cash, card, mobile money or voucher — with quick-cash buttons and
  automatic change calculation.
- On-screen receipt with order reference and change due.
- **Close the shift** with a cash-up: counted cash vs. expected cash, with the variance
  calculated to the cent.

### Back office (concealed — see §3)
- **Dashboard** — gross sales, average ticket, discounts, active tills, sales-by-hour chart,
  payment mix, top sellers, 14-day trend, per-premises performance, recent transactions.
- **Sales** — every transaction for any date, filterable, with **void** (audit-logged).
- **Shifts & cash-up** — float, expected, counted and variance per shift, flagged red/amber/green.
- **Premises** — all stores, sales today, enable/disable (admin only).
- **Staff** — operators, managers, administrators and their premises.
- **Audit trail** — every login, failed login, sale, void, shift open/close and premises change.
- **CSV export** of any day's sales.

### Cross-cutting
- Multi-premises from one deployment — one URL serves the whole group.
- Role separation: `operator` (own till only), `manager` (all premises, read + void),
  `admin` (everything, incl. enabling/disabling premises).
- Sessions are HttpOnly cookies, 12-hour expiry, revoked on sign-out.
- PINs and passwords are stored as **scrypt hashes with per-user salts** — never in plain text.
- All reporting days are computed in the business timezone (`Africa/Harare` by default).

---

## 2. Demo accounts

| Role | Username | Secret | Premises |
|---|---|---|---|
| Admin | `admin` | `Admin@123` | all |
| Manager | `manager` | `Manager@123` | all |
| Operator | `ci01` | `1234` | Chicken Inn — Harare CBD |
| Operator | `ci02` | `2345` | Chicken Inn — Harare CBD |
| Operator | `ci03` | `7890` | Chicken Inn — Bulawayo Centre |
| Operator | `cs01` | `3456` | Chicken Slice — Avondale |
| Operator | `pi01` | `4567` | Pizza Inn — Borrowdale |
| Operator | `cr01` | `5678` | Creamy Inn — Westgate |
| Operator | `bi01` | `6789` | Baker's Inn — Mutare |

**Change these before going live.** See §6.

---

## 3. The concealed back-office login

There is **no visible link** anywhere on the till screen. An ordinary operator only ever sees
premises → name → PIN. The back office is reached by any of these:

| Method | How |
|---|---|
| **Keyboard** | `Ctrl + Shift + B` (or `Cmd + Shift + B` on macOS) from any screen |
| **Tap gesture** | Tap the **TIL logo lockup** in the top-left of the login screen **5 times quickly** |
| **Long press** | Press and hold the *“Built by NK-Mods x Ntandomods”* footer line for **1.2 seconds** |
| **Hotspot** | Tap the **invisible 56×56 px area in the bottom-right corner** of the login panel (works on tablets) |
| **Direct URL** | Navigate to `/backoffice` (or add `#backoffice` to the root URL) |

Once revealed, it asks for a **manager or administrator username and password**. Operator
accounts are explicitly rejected with *“This account has no back-office access”*, and every
attempt — successful or not — lands in the audit trail.

To change the gestures, edit `installSecretEntry()` in `public/app.js`.

---

## 4. Run it locally

```bash
npm install
npm start
# → http://localhost:3000
```

The SQLite database is created and seeded automatically at `data/til.db` on first boot.

Environment variables (all optional):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port (Render sets this automatically) |
| `DB_PATH` | `./data/til.db` | SQLite file location |
| `BIZ_TZ` | `Africa/Harare` | Timezone used to define a “business day” |

---

## 5. Deploy to Render

### Option A — Blueprint (recommended, one click)

1. Push this folder to a GitHub/GitLab repository.
2. In Render: **New → Blueprint**, select the repo.
3. Render reads `render.yaml` and creates the web service **plus a 1 GB persistent disk**
   mounted at `/var/data`, with `DB_PATH=/var/data/til.db` already wired up.
4. Click **Apply**. First build takes ~2 minutes (it compiles `better-sqlite3`).
5. Your app is live at `https://<service-name>.onrender.com`.

### Option B — Manual web service

1. **New → Web Service**, connect the repo.
2. Runtime **Node**, Build Command `npm install`, Start Command `npm start`.
3. Add environment variables: `BIZ_TZ=Africa/Harare`, `DB_PATH=/var/data/til.db`.
4. **Add a Disk**: name `til-data`, mount path `/var/data`, 1 GB.
5. Health check path: `/api/health`.

### ⚠️ About persistence

Render's **free** plan has an ephemeral filesystem — the SQLite file is wiped on every
deploy or restart, so all sales data would be lost. Use the **Starter** plan (or higher) with
the disk configured above, which is what `render.yaml` does by default. If you must stay on
free, change the plan in `render.yaml` to `free` and remove the `disk:` block, accepting that
data resets on redeploy.

The app also runs happily on Railway, Fly.io, a VPS, or any Docker host — it is a single
Node process with no external services.

---

## 6. Before going live

1. **Change every seeded password.** The simplest path is to delete `data/til.db` and edit the
   `USERS` array in `server/db.js`, then let it re-seed.
2. **Serve over HTTPS** (Render does this automatically) so session cookies are protected.
3. **Set `BIZ_TZ`** to your real trading timezone if it is not Harare.
4. **Back up the disk** — the SQLite file is the whole business record.
5. Consider adding per-user PIN change and a staff editor in the back office (the schema
   already supports it).

---

## 7. API reference (all JSON, cookie-authenticated)

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/api/health` | public | Liveness + business date |
| GET | `/api/premises` | public | Active premises for the login screen |
| GET | `/api/operators?premises_id=` | public | Operator names at a premises |
| POST | `/api/login` | public | `{mode:'operator'\|'backoffice', username, secret, premises_id}` |
| POST | `/api/logout` | any | Revoke session |
| GET | `/api/me` | any | Current user, premises, open shift |
| GET | `/api/menu` | operator | Menu for the operator's premises |
| GET | `/api/shift/current` | operator | Open shift + running totals |
| POST | `/api/shift/open` | operator | `{opening_float}` |
| POST | `/api/shift/close` | operator | `{counted_cash, notes}` → expected + variance |
| POST | `/api/orders` | operator | `{items:[{id,qty}], discount, payment_method, tendered}` |
| GET | `/api/orders/mine` | operator | Today's orders for this operator |
| GET | `/api/backoffice/overview?date=` | manager/admin | Dashboard payload |
| GET | `/api/backoffice/series?days=` | manager/admin | Daily sales trend |
| GET | `/api/backoffice/orders?date=&premises_id=` | manager/admin | Transaction list |
| POST | `/api/backoffice/orders/:id/void` | manager/admin | Void a sale (audited) |
| GET | `/api/backoffice/audit` | manager/admin | Audit trail |
| GET | `/api/backoffice/staff` | manager/admin | Staff directory |
| POST | `/api/backoffice/premises/:id/toggle` | admin | Enable/disable a premises |
| GET | `/api/backoffice/export.csv?date=` | manager/admin | CSV download |

---

## 8. Project layout

```
til-pos/
├── render.yaml            # Render blueprint (web service + persistent disk)
├── package.json
├── server/
│   ├── index.js           # Express app, auth, all API routes
│   ├── db.js              # Schema, seeding (premises, menus, users)
│   └── helpers.js         # scrypt hashing, timezone-aware dates, cookies
└── public/
    ├── index.html         # Login + till + back office shells
    ├── styles.css         # Design system
    └── app.js             # SPA logic, concealed entry, charts
```

---

## 9. Security notes

- Secrets are hashed with `scrypt` (64-byte output, 16-byte random salt per user) and compared
  with `timingSafeEqual`.
- Session tokens are 64 hex characters from `crypto.randomBytes`, stored server-side and sent
  as `HttpOnly; SameSite=Lax` cookies.
- Every state-changing action is written to `audit_log` with user, premises, amount and detail.
- Failed logins are recorded, which gives you a brute-force signal.
- The back-office gate is **concealment plus authorisation** — hiding the link is convenience,
  not security. The real control is the role check on every `/api/backoffice/*` route.

---

*TIL v1.0 — designed and built by **NK-Mods x Ntandomods**.*

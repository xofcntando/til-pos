'use strict';

/* ==================================================================== */
/* TIL v6 smoke test                                                    */
/*                                                                      */
/* Boots against a live server, signs in, creates a premises, staff, a   */
/* menu, a recipe, a price rule and a stock count, rings real sales,     */
/* then exercises every v6 endpoint and asserts on the answers.         */
/*                                                                      */
/*   BASE=http://localhost:3000 node scripts/smoke-v6.js                */
/* ==================================================================== */

const BASE = process.env.BASE || 'http://localhost:3000';

let cookie = '';
let pass = 0;
let fail = 0;
const failures = [];

function ok(name, cond, extra) {
  if (cond) { pass += 1; console.log(`  \u2713 ${name}`); }
  else {
    fail += 1;
    failures.push(name);
    console.log(`  \u2717 ${name}${extra ? ' \u2014 ' + JSON.stringify(extra).slice(0, 300) : ''}`);
  }
}

async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: Object.assign(
      { 'Content-Type': 'application/json' },
      cookie ? { Cookie: cookie } : {}
    ),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  if (set && set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { json = { raw: text.slice(0, 200) }; }
  return { status: res.status, body: json };
}

const get = (p) => api('GET', p);
const post = (p, b) => api('POST', p, b || {});
const patch = (p, b) => api('PATCH', p, b || {});
const del = (p) => api('DELETE', p);

function section(t) { console.log(`\n\u2500\u2500 ${t} ${'\u2500'.repeat(Math.max(0, 58 - t.length))}`); }

async function main() {
  console.log(`TIL v6 smoke test against ${BASE}\n`);

  /* ------------------------------- boot ------------------------------ */
  section('health');
  const health = await get('/api/health');
  ok('health ok', health.body.ok === true);
  ok('reports version 6', health.body.version === 6, health.body.version);
  ok('lists v6 modules', Array.isArray(health.body.modules) && health.body.modules.length >= 10);

  /* ------------------------------- auth ------------------------------ */
  section('admin sign-in');
  const login = await post('/api/login', {
    mode: 'backoffice',
    username: process.env.ADMIN_USER || 'Ntando',
    secret: process.env.ADMIN_PASS || 'mods'
  });
  ok('admin signed in', login.status === 200 && !!login.body.user, login.body);
  if (!login.body.user) { report(); return; }

  /* ----------------------------- premises ---------------------------- */
  section('premises + menu');
  const brands = await get('/api/manage/brands');
  ok('brands available', Array.isArray(brands.body) && brands.body.length > 0);
  const brand = brands.body[0];

  const code = 'SMK' + Math.floor(Math.random() * 9000 + 1000);
  const prem = await post('/api/manage/premises', {
    code, name: 'Smoke Test Store', brand_id: brand.id, brand: brand.name,
    city: 'Harare', address: '1 Test Rd', phone: '+263 77 000 0000',
    seed_menu: true, business_type: 'fastfood', currency: 'USD', currency_symbol: '$',
    tax_rate: 15, tax_inclusive: 1, receipt_channel: 'whatsapp'
  });
  ok('premises created', prem.status === 200 || prem.status === 201, prem.body);
  const pid = prem.body.premises ? prem.body.premises.id : prem.body.id;
  ok('premises id returned', !!pid, prem.body);

  const menu = await get(`/api/manage/menu?premises_id=${pid}`);
  ok('menu seeded from brand template', Array.isArray(menu.body) && menu.body.length > 0,
    Array.isArray(menu.body) ? menu.body.length : menu.body);
  const item = menu.body[0];

  /* ------------------------------ staff ------------------------------ */
  section('staff');
  const opName = 'smokeop' + Math.floor(Math.random() * 9000);
  const op = await post('/api/manage/users', {
    username: opName, full_name: 'Smoke Operator', role: 'operator',
    premises_id: pid, secret: '1234'
  });
  ok('operator created', op.status === 200 || op.status === 201, op.body);

  /* --------------------------- recipe book --------------------------- */
  section('recipes (bill of materials)');
  const comp = await post('/api/manage/menu', {
    premises_id: pid, category: 'Components', name: 'Chicken Portion (raw)',
    price: 0, cost: 1.5, track_stock: 1, stock_qty: 200, is_component: 1
  });
  ok('component item created', comp.status === 200 || comp.status === 201, comp.body);
  const compId = comp.body.item ? comp.body.item.id : comp.body.id;

  const rec = await post('/api/recipes', {
    premises_id: pid,
    menu_item_id: item.id,
    name: `${item.name} recipe`,
    yield_qty: 1,
    wastage_pct: 5,
    lines: [{ component_item_id: compId, qty: 2, unit: 'portion' }]
  });
  ok('recipe created', rec.status === 201, rec.body);
  ok('recipe computes food cost', rec.body && rec.body.component_cost > 0, rec.body && rec.body.component_cost);
  ok('recipe has margin', rec.body && rec.body.margin !== undefined);

  const recipes = await get('/api/recipes');
  ok('recipe list returns it', Array.isArray(recipes.body) && recipes.body.length === 1);

  /* --------------------------- price rules --------------------------- */
  section('dynamic price rules');
  const rule = await post('/api/price-rules', {
    premises_id: pid, name: 'All-day 10% off', kind: 'daypart', scope: 'all',
    days_mask: 127, start_min: 0, end_min: 1439,
    adjust_kind: 'percent_off', adjust_value: 10, priority: 10
  });
  ok('price rule created', rule.status === 201, rule.body);

  const resolve = await get(`/api/price-rules/resolve?premises_id=${pid}`);
  ok('rule resolves right now', resolve.body && resolve.body.active_rules.length >= 1,
    resolve.body && resolve.body.active_rules);
  ok('effective price is discounted',
    resolve.body && resolve.body.menu.some((m) => m.effective_price < m.price));

  /* ---------------------------- stock count -------------------------- */
  section('stock counts');
  const count = await post('/api/stock-counts', {
    premises_id: pid,
    notes: 'Opening count',
    items: [{ menu_item_id: compId, counted_qty: 200 }]
  });
  ok('stock count posted', count.status === 201, count.body);
  ok('count has a count number', count.body && /^CNT-/.test(count.body.count_no || ''), count.body && count.body.count_no);

  const counts = await get('/api/stock-counts');
  ok('count list works', Array.isArray(counts.body) && counts.body.length === 1);

  /* ------------------------------ devices ---------------------------- */
  section('device registry');
  const hb = await post('/api/devices/heartbeat', {
    premises_id: pid, device_key: 'smoke-device-0001', label: 'Front till', kind: 'till',
    app_version: '6.0.0', platform: 'linux'
  });
  ok('heartbeat registers a device', hb.status === 201 || hb.status === 200, hb.body);
  const devices = await get('/api/devices');
  ok('device list shows it online', Array.isArray(devices.body) && devices.body[0] && devices.body[0].online === true,
    devices.body && devices.body[0]);

  /* ------------------------------- sales ----------------------------- */
  section('sales (operator)');
  cookie = '';
  const opLogin = await post('/api/login', {
    mode: 'operator', username: opName, secret: '1234', premises_id: pid
  });
  ok('operator signed in', opLogin.status === 200 && !!opLogin.body.user, opLogin.body);

  const shift = await post('/api/shift/open', { opening_float: 50 });
  ok('shift opened', shift.status === 200 && !!shift.body.shift, shift.body);

  let firstFiscal = null;
  let lastOrder = null;
  for (let i = 0; i < 6; i++) {
    const sale = await post('/api/checkout', {
      items: [{ id: item.id, qty: 2 }],
      payment_method: 'cash',
      tendered: 100,
      order_type: 'takeaway'
    });
    if (sale.status !== 200) { ok(`sale ${i + 1} rung`, false, sale.body); break; }
    if (i === 0) firstFiscal = sale.body.fiscal_no;
    lastOrder = sale.body.order;
    if (i === 0) {
      ok('sale rung', true);
      ok('fiscal number issued', /-\d{4}-\d{6}$/.test(String(sale.body.fiscal_no || '')), sale.body.fiscal_no);
      ok('dynamic pricing applied', sale.body.pricing && sale.body.pricing.saving > 0, sale.body.pricing);
    }
  }
  ok('six sales rung', !!lastOrder);

  /* --------------------------- fiscal sequence ----------------------- */
  section('compliance');
  cookie = '';
  await post('/api/login', {
    mode: 'backoffice', username: process.env.ADMIN_USER || 'Ntando',
    secret: process.env.ADMIN_PASS || 'mods'
  });

  const fiscal = await get('/api/compliance/fiscal');
  const storeFiscal = fiscal.body.premises && fiscal.body.premises.find((p) => p.code === code);
  ok('fiscal report includes the store', !!storeFiscal, fiscal.body.premises && fiscal.body.premises.map((p) => p.code));
  ok('fiscal year is gapless', storeFiscal && storeFiscal.years[0] && storeFiscal.years[0].gapless === true,
    storeFiscal && storeFiscal.years);
  ok('six fiscal numbers issued', storeFiscal && storeFiscal.years[0] && storeFiscal.years[0].issued === 6,
    storeFiscal && storeFiscal.years[0]);

  const verify = await get('/api/compliance/audit-verify');
  ok('audit chain verifies', verify.body.ok === true, verify.body);
  ok('audit chain is chained', verify.body.chained > 0, verify.body.chained);

  const seal = await post('/api/compliance/seal', { note: 'smoke seal' });
  ok('chain sealed', seal.status === 201, seal.body);
  const verify2 = await get('/api/compliance/audit-verify');
  ok('seal matches head', verify2.body.sealed_matches_head === true, verify2.body);

  const summary = await get('/api/compliance/summary');
  ok('compliance summary returns', summary.status === 200 && summary.body.version === 6, summary.body);

  /* ---------------------------- forecasting -------------------------- */
  section('forecasting');
  const demand = await get(`/api/forecast/demand?premises_id=${pid}&days=7`);
  ok('demand forecast returns', demand.status === 200 && Array.isArray(demand.body.items), demand.body);
  ok('forecast has 7 days', demand.body.items && demand.body.items[0] &&
    demand.body.items[0].forecast.length === 7, demand.body.items && demand.body.items[0] && demand.body.items[0].forecast.length);
  ok('forecast carries measured accuracy',
    demand.body.accuracy && demand.body.accuracy.note !== undefined, demand.body.accuracy);

  const revenue = await get(`/api/forecast/revenue?premises_id=${pid}&days=7`);
  ok('revenue forecast returns', revenue.status === 200 && revenue.body.days.length === 7, revenue.body.days && revenue.body.days.length);
  ok('revenue projection is positive', revenue.body.projected_total > 0, revenue.body.projected_total);

  const prep = await get(`/api/forecast/prep-list?premises_id=${pid}`);
  ok('prep list returns', prep.status === 200 && Array.isArray(prep.body.components), prep.body);
  ok('prep list exploded the recipe into components', prep.body.components.length >= 1,
    prep.body.components);
  ok('component quantity is positive', prep.body.components[0] && prep.body.components[0].qty > 0,
    prep.body.components[0]);

  const group = await get('/api/forecast/group?days=7');
  ok('group forecast covers the store', group.status === 200 && group.body.premises.length >= 1, group.body);

  /* ------------------------------- risk ------------------------------ */
  section('risk engine');
  const overview = await get(`/api/risk/overview?premises_id=${pid}&days=30`);
  ok('risk overview returns', overview.status === 200 && !!overview.body.summary, overview.body);
  ok('risk ran all rules', overview.body.summary && overview.body.summary.rules_run >= 10,
    overview.body.summary && overview.body.summary.rules_run);
  ok('risk scanned the sales', overview.body.summary && overview.body.summary.orders_scanned >= 6,
    overview.body.summary && overview.body.summary.orders_scanned);

  const scan = await post('/api/risk/scan', { premises_id: pid, days: 30 });
  ok('risk scan persists findings', scan.status === 200 && scan.body.inserted >= 0, scan.body && scan.body.inserted);

  const events = await get('/api/risk/events');
  ok('risk events list works', Array.isArray(events.body));
  if (events.body.length) {
    const reviewed = await patch(`/api/risk/events/${events.body[0].id}`, { status: 'reviewed', note: 'checked' });
    ok('finding can be reviewed', reviewed.status === 200 && reviewed.body.status === 'reviewed', reviewed.body);
  }

  /* ----------------------------- variance ---------------------------- */
  section('variance (theoretical vs actual)');
  const variance = await get(`/api/variance?premises_id=${pid}`);
  ok('variance returns', variance.status === 200 && Array.isArray(variance.body.rows), variance.body);
  ok('variance explains its basis', !!variance.body.basis_note, variance.body.basis);
  const vRows = Array.isArray(variance.body.rows) ? variance.body.rows : [];
  const compRow = vRows.find((r) => Number(r.menu_item_id) === Number(compId));
  ok('component appears in variance', !!compRow, vRows.map((r) => r.menu_item_id));
  /* 6 sales x 2 units = 12 units sold; each unit eats 2 portions of the
     component; the recipe carries 5% wastage -> 12 * 2 * 1.05 = 25.2 */
  ok('theoretical usage matches the recipe book',
    compRow && Math.abs(compRow.theoretical_qty - 12 * 2 * 1.05) < 0.5, compRow && compRow.theoretical_qty);

  /* --------------------------- notifications ------------------------- */
  section('notification outbox');
  const digest = await post('/api/notifications/digest', { premises_id: pid, channel: 'email', to: 'ops@example.com' });
  ok('digest queued', digest.status === 201 && digest.body.status === 'queued', digest.body);
  const outbox = await get('/api/notifications');
  ok('outbox lists the digest', Array.isArray(outbox.body) && outbox.body.length >= 1, outbox.body);
  const sent = await post(`/api/notifications/${digest.body.id}/sent`);
  ok('message can be marked sent', sent.status === 200 && sent.body.status === 'sent', sent.body);

  /* ------------------------------- live ------------------------------ */
  section('live event hub');
  const recent = await get('/api/live/recent?limit=20');
  ok('live buffer has sale events', Array.isArray(recent.body.events) &&
    recent.body.events.some((e) => e.topic === 'sale'), recent.body.events && recent.body.events.length);
  ok('live buffer has device events', recent.body.events.some((e) => e.topic === 'device'));
  const stats = await get('/api/live/stats');
  ok('hub stats available', stats.status === 200 && typeof stats.body.clients === 'number', stats.body);

  /* -------------------------- intelligence --------------------------- */
  section('intelligence roll-up');
  const intel = await get(`/api/intelligence/overview?premises_id=${pid}`);
  ok('intelligence overview returns', intel.status === 200, intel.body);
  ok('it projects tomorrow', intel.body.tomorrow && intel.body.tomorrow.revenue >= 0, intel.body.tomorrow);
  ok('it counts recipes', intel.body.recipes === 1, intel.body.recipes);
  ok('it counts devices', intel.body.devices.registered === 1, intel.body.devices);

  const status6 = await get('/api/v6/status');
  ok('v6 status endpoint works', status6.status === 200 && status6.body.version === 6, status6.body);

  /* --------------------------- isolation ----------------------------- */
  section('premises isolation');
  const mgrName = 'smokemgr' + Math.floor(Math.random() * 9000);
  await post('/api/manage/users', {
    username: mgrName, full_name: 'Smoke Manager', role: 'manager',
    premises_id: pid, secret: 'mgrpass123'
  });

  const prem2 = await post('/api/manage/premises', {
    code: code + 'B', name: 'Other Store', brand_id: brand.id, brand: brand.name,
    city: 'Bulawayo', seed_menu: true
  });
  const pid2 = prem2.body.premises ? prem2.body.premises.id : prem2.body.id;

  cookie = '';
  await post('/api/login', { mode: 'backoffice', username: mgrName, secret: 'mgrpass123' });

  const leak = await get(`/api/forecast/demand?premises_id=${pid2}&days=7`);
  ok('manager cannot forecast another store', leak.body.premises_id === pid,
    { asked: pid2, got: leak.body.premises_id });

  const leak2 = await get('/api/recipes');
  ok('manager sees only own recipes', Array.isArray(leak2.body) &&
    leak2.body.every((r) => Number(r.premises_id) === Number(pid)), leak2.body && leak2.body.length);

  const leak3 = await get('/api/devices');
  ok('manager sees only own devices', Array.isArray(leak3.body) &&
    leak3.body.every((d) => Number(d.premises_id) === Number(pid)));

  const leak4 = await get(`/api/variance?premises_id=${pid2}`);
  ok('manager cannot read another store variance', leak4.body.premises_id === pid,
    { asked: pid2, got: leak4.body.premises_id });

  const noSeal = await post('/api/compliance/seal', {});
  ok('manager cannot seal the chain', noSeal.status === 403, noSeal.status);

  const noRule = await post('/api/price-rules', {
    premises_id: pid2, name: 'sneaky', adjust_kind: 'percent_off', adjust_value: 50
  });
  ok('manager cannot price another store', noRule.body.premises_id === pid,
    noRule.body && noRule.body.premises_id);

  report();
}

function report() {
  console.log(`\n${'='.repeat(62)}`);
  console.log(`  ${pass} passed, ${fail} failed`);
  if (fail) {
    console.log('  failed:');
    for (const f of failures) console.log(`   - ${f}`);
  }
  console.log('='.repeat(62));
  process.exit(fail ? 1 : 0);
}

main().catch((e) => {
  console.error('\nSMOKE TEST CRASHED:', e);
  process.exit(1);
});

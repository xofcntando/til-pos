'use strict';

/* ==================================================================== */
/* TIL offline-mode smoke test                                          */
/*                                                                      */
/* Proves the server-side idempotency that makes the IndexedDB replay   */
/* safe: same client id twice = one order / one tab action, queued tab  */
/* close replays cleanly, offline receipt totals reconcile, and offline */
/* stock floors at zero.                                                */
/*                                                                      */
/*   BASE=http://localhost:3000 node scripts/smoke-offline.js           */
/* ==================================================================== */

const BASE = process.env.BASE || 'http://localhost:3000';

let cookie = '';
let pass = 0;
let fail = 0;
const failures = [];

function ok(name, cond, extra) {
  if (cond) { pass += 1; console.log(`  \u2713 ${name}`); }
  else {
    fail += 1; failures.push(name);
    console.log(`  \u2717 ${name}${extra ? ' \u2014 ' + JSON.stringify(extra).slice(0, 300) : ''}`);
  }
}

async function api(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: Object.assign({ 'Content-Type': 'application/json' }, cookie ? { Cookie: cookie } : {}),
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const set = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
  if (set && set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch (e) { json = { raw: text.slice(0, 200) }; }
  return { status: res.status, body: json, text };
}
const get = (p) => api('GET', p);
const post = (p, b) => api('POST', p, b || {});
const patch = (p, b) => api('PATCH', p, b || {});
const uid = (p) => p + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
function section(t) { console.log(`\n\u2500\u2500 ${t} ${'\u2500'.repeat(Math.max(0, 56 - t.length))}`); }

async function main() {
  console.log(`TIL offline smoke test against ${BASE}\n`);

  section('setup');
  const health = await get('/api/health');
  ok('health ok', health.body.ok === true);
  await post('/api/login', {
    mode: 'backoffice', username: process.env.ADMIN_USER || 'Ntando', secret: process.env.ADMIN_PASS || 'mods'
  });
  const brands = await get('/api/manage/brands');
  const brand = brands.body[0];
  const code = 'OFF' + Math.floor(Math.random() * 9000 + 1000);
  const prem = await post('/api/manage/premises', {
    code, name: 'Offline Smoke Store', brand_id: brand.id, brand: brand.name,
    city: 'Harare', business_type: 'restaurant', currency: 'USD', currency_symbol: '$',
    tax_rate: 0, tax_inclusive: 1, service_charge_rate: 0, table_count: 12,
    order_types: ['dine_in', 'takeaway'], seed_menu: false
  });
  ok('premises created', prem.status === 200 || prem.status === 201, prem.body);
  const pid = prem.body.premises ? prem.body.premises.id : prem.body.id;

  const itemA = await post('/api/manage/menu', { premises_id: pid, category: 'Mains', name: 'Offline Steak', price: 10 });
  const itemB = await post('/api/manage/menu', { premises_id: pid, category: 'Sides', name: 'Offline Chips', price: 5 });
  const itemC = await post('/api/manage/menu', {
    premises_id: pid, category: 'Sides', name: 'Limited Stock', price: 4, track_stock: 1, stock_qty: 1
  });
  ok('menu items created', itemA.status === 200 && itemB.status === 200 && itemC.status === 200);
  const idA = itemA.body.item.id;
  const idB = itemB.body.item.id;
  const idC = itemC.body.item.id;

  const opName = 'offop' + Math.floor(Math.random() * 9000);
  await post('/api/manage/users', {
    username: opName, full_name: 'Offline Operator', role: 'operator', premises_id: pid, secret: '1234'
  });
  cookie = '';
  const opLogin = await post('/api/login', { mode: 'operator', username: opName, secret: '1234', premises_id: pid });
  ok('operator signed in', opLogin.status === 200 && !!opLogin.body.user, opLogin.body);

  section('shift open idempotency');
  const shiftUuid = uid('sh');
  const sh1 = await post('/api/shift/open', { opening_float: 100, client_uuid: shiftUuid });
  const shift2 = await post('/api/shift/open', { opening_float: 100, client_uuid: shiftUuid });
  ok('shift opened with client_uuid', sh1.status === 200 && sh1.body.shift, sh1.body);
  ok('replayed shift open returns the same shift', shift2.status === 200 && shift2.body.shift &&
    shift2.body.shift.id === sh1.body.shift.id && shift2.body.duplicate === true, shift2.body);

  /* Customer with store credit + credit limit */
  const cust = await post('/api/customers', {
    name: 'Offline Tendai', phone: '077' + Math.floor(Math.random() * 9000000 + 1000000),
    credit_limit: 100, balance: 20
  });
  const cid = cust.body.customer.id;
  ok('customer created with credit', cust.status === 200 && Number(cust.body.customer.balance) === 20);

  section('queued checkout replay idempotency (v8 tenders + tip)');
  const saleUuid = uid('sale');
  const offlineAt = new Date(Date.now() - 60 * 1000).toISOString();
  const salePayload = {
    items: [{ id: idA, qty: 2 }, { id: idB, qty: 1 }],
    customer_id: cid,
    order_type: 'dine_in',
    table_no: '6',
    tip: 5,
    payments: [
      { method: 'account', amount: 10, currency: 'USD' },
      { method: 'credit', amount: 15, currency: 'USD' },
      { method: 'cash', amount: 5, currency: 'USD' }
    ],
    client_id: saleUuid,
    offline_at: offlineAt
  };
  const s1 = await post('/api/checkout', salePayload);
  ok('offline checkout accepted with account + credit + cash + tip', s1.status === 200 && s1.body.order, s1.body);
  ok('total includes tip (25 + 5 = 30)', Number(s1.body.order.total) === 30 && Number(s1.body.order.tip) === 5,
    { total: s1.body.order.total, tip: s1.body.order.tip });
  ok('offline sale keeps original offline timestamp', s1.body.order.offline_at &&
    Math.abs(new Date(s1.body.order.offline_at).getTime() - new Date(offlineAt).getTime()) < 2000,
    s1.body.order.offline_at);
  const s2 = await post('/api/checkout', salePayload);
  ok('replaying the same client_id does not double-book', s2.status === 200 && s2.body.duplicate === true &&
    s2.body.order.id === s1.body.order.id, s2.body);
  ok('duplicate response includes receipt link + account', !!s2.body.receipt_url && !!s2.body.account,
    s2.body);

  cookie = '';
  await post('/api/login', { mode: 'backoffice', username: process.env.ADMIN_USER || 'Ntando', secret: process.env.ADMIN_PASS || 'mods' });
  const custAfter = await get('/api/customers/' + cid);
  const ledgerForSale = (custAfter.body.ledger || []).filter((l) => Number(l.order_id) === Number(s1.body.order.id));
  ok('customer charged once on replay (balance 20 - 10 - 15 = -5)',
    Number(custAfter.body.customer.balance) === -5, custAfter.body.customer.balance);
  ok('one ledger entry per replayed sale', ledgerForSale.length === 1, ledgerForSale.length);

  cookie = '';
  await post('/api/login', { mode: 'operator', username: opName, secret: '1234', premises_id: pid });

  /* client_uuid alias */
  const aliasUuid = uid('cu');
  const aliasPayload = {
    items: [{ id: idB, qty: 1 }],
    payment_method: 'cash', tendered: 5,
    client_uuid: aliasUuid,
    offline_at: offlineAt
  };
  const a1 = await post('/api/checkout', aliasPayload);
  const a2 = await post('/api/checkout', aliasPayload);
  ok('client_uuid alias is accepted', a1.status === 200 && a1.body.order, a1.body);
  ok('client_uuid replay returns the same order', a2.body.duplicate === true &&
    a2.body.order.id === a1.body.order.id, a2.body);

  /* Stock floors at zero on offline replay */
  const stockSale = await post('/api/checkout', {
    items: [{ id: idC, qty: 3 }],
    payment_method: 'cash', tendered: 20,
    client_id: uid('st'), offline_at: offlineAt
  });
  ok('offline sale never fails for stock', stockSale.status === 200, stockSale.body);
  cookie = '';
  await post('/api/login', { mode: 'backoffice', username: process.env.ADMIN_USER || 'Ntando', secret: process.env.ADMIN_PASS || 'mods' });
  const menu = await get(`/api/manage/menu?premises_id=${pid}`);
  const stockItem = menu.body.find((m) => Number(m.id) === Number(idC));
  ok('stock floors at zero after offline oversell', stockItem && Number(stockItem.stock_qty) === 0,
    stockItem && stockItem.stock_qty);
  cookie = '';
  await post('/api/login', { mode: 'operator', username: opName, secret: '1234', premises_id: pid });

  section('offline receipt totals');
  const rcp = await get('/api/orders/' + s1.body.order.id + '/receipt');
  const itemsSum = (rcp.body.items || []).reduce((s, i) => s + Number(i.line_total), 0);
  const paySum = (rcp.body.payments || []).reduce((s, p) => s + Number(p.amount), 0);
  ok('receipt total matches items + tip', Math.abs(Number(rcp.body.order.total) - (itemsSum + 5)) < 0.01,
    { total: rcp.body.order.total, itemsSum });
  ok('receipt payments reconcile to total', Math.abs(paySum - Number(rcp.body.order.total)) < 0.01,
    { paySum, total: rcp.body.order.total });
  ok('receipt shows tip and account balance', Number(rcp.body.order.tip) === 5 &&
    rcp.body.customer && rcp.body.customer.balance != null, rcp.body.order);
  const pubHtml = await fetch(BASE + '/r/' + s1.body.order.invoice_token);
  const pubText = await pubHtml.text();
  ok('public digital receipt renders total', pubHtml.status === 200 && pubText.includes('$30.00'));

  section('queued tab actions: open, order, close/split + tip');
  const tabUuid = uid('tab');
  const tab1 = await post('/api/tables/tabs', { table_no: '7', guests: 4, client_uuid: tabUuid });
  const tab2 = await post('/api/tables/tabs', { table_no: '7', guests: 4, client_uuid: tabUuid });
  ok('tab opened with client_uuid', tab1.status === 201 && tab1.body.tab, tab1.body);
  ok('replayed tab open returns the same tab', tab2.status === 200 && tab2.body.duplicate === true &&
    tab2.body.tab.id === tab1.body.tab.id, tab2.body);
  const tabId = tab1.body.tab.id;

  const ordUuid = uid('ord');
  const o1 = await post(`/api/tables/tabs/${tabId}/orders`, {
    items: [{ id: idA, qty: 2 }], client_uuid: ordUuid
  });
  const o2 = await post(`/api/tables/tabs/${tabId}/orders`, {
    items: [{ id: idA, qty: 2 }], client_uuid: ordUuid
  });
  ok('tab order added with client_uuid', o1.status === 201 && o1.body.orders.length === 1, o1.body);
  ok('replayed tab order does not duplicate', o2.status === 200 && o2.body.duplicate === true &&
    o2.body.orders.length === 1, o2.body);
  const o3 = await post(`/api/tables/tabs/${tabId}/orders`, {
    items: [{ id: idB, qty: 1 }], client_uuid: uid('ord')
  });
  ok('second tab order added', o3.status === 201 && o3.body.orders.length === 2 &&
    Number(o3.body.totals.base) === 25, o3.body.totals);

  const closeUuid = uid('cl');
  const closeBody = {
    tip: 5,
    payments: [
      { method: 'cash', amount: 10, currency: 'USD' },
      { method: 'card', amount: 20, currency: 'USD', reference: 'VISA-OFF-1' }
    ],
    client_uuid: closeUuid
  };
  const c1 = await post(`/api/tables/tabs/${tabId}/close`, closeBody);
  const c2 = await post(`/api/tables/tabs/${tabId}/close`, closeBody);
  ok('tab closed with split payments + tip', c1.status === 200 && c1.body.tab.status === 'closed', c1.body);
  ok('queued tab close replay is idempotent', c2.status === 200 && c2.body.duplicate === true &&
    c2.body.tab.id === c1.body.tab.id, c2.body);
  ok('tab total = base 25 + tip 5 = 30', Number(c1.body.totals.total) === 30 &&
    Number(c2.body.totals.total) === 30, c1.body.totals);
  const paymentsForTab = (c2.body.payments || []).filter((p) => p.tab_id === tabId || true);
  ok('payments are not duplicated on replay', paymentsForTab.length === 2 &&
    Math.abs(paymentsForTab.reduce((s, p) => s + Number(p.amount), 0) - 30) < 0.01,
    paymentsForTab);
  const tabOrderId = c1.body.tab.closed_order_id;
  const tabRcp = await get('/api/orders/' + tabOrderId + '/receipt');
  ok('closed tab receipt totals reconcile', Number(tabRcp.body.order.total) === 30 &&
    Number(tabRcp.body.order.tip) === 5, tabRcp.body.order);

  section('kitchen bump + receipt share idempotency');
  cookie = '';
  await post('/api/login', { mode: 'backoffice', username: process.env.ADMIN_USER || 'Ntando', secret: process.env.ADMIN_PASS || 'mods' });
  const bump1 = await patch('/api/kitchen/orders/' + s1.body.order.id, { status: 'preparing' });
  const bump2 = await patch('/api/kitchen/orders/' + s1.body.order.id, { status: 'preparing' });
  ok('kitchen bump works', bump1.status === 200 && bump1.body.status === 'preparing', bump1.body);
  ok('replayed kitchen bump is a no-op', bump2.status === 200 && bump2.body.duplicate === true, bump2.body);

  const shareUuid = uid('sh');
  const sh = await post('/api/orders/' + s1.body.order.id + '/receipt/share', {
    channel: 'whatsapp', recipient: '0772000111', client_uuid: shareUuid
  });
  const share2 = await post('/api/orders/' + s1.body.order.id + '/receipt/share', {
    channel: 'whatsapp', recipient: '0772000111', client_uuid: shareUuid
  });
  ok('receipt share logged', sh.status === 201 && sh.body.share, sh.body);
  ok('replayed share returns the same share', share2.status === 200 && share2.body.duplicate === true &&
    share2.body.share.id === sh.body.share.id, share2.body);
  const shares = await get('/api/receipts/shares');
  const shareRows = (shares.body || []).filter((r) => Number(r.order_id) === Number(s1.body.order.id) && r.client_uuid === shareUuid);
  ok('only one share row stored', shareRows.length === 1, shareRows.length);

  section('offline status');
  const st = await get('/api/v8/status');
  ok('v8 status still reports version 8', st.status === 200 && st.body.version === 8, st.body);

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

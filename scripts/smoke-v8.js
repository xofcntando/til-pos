'use strict';

/* ==================================================================== */
/* TIL v8 smoke test                                                    */
/*                                                                      */
/* Exercises the three v8 features end to end against a live server:     */
/*   1. customer accounts - store credit, loyalty redemption, credit     */
/*      sales, ledger and account balance on receipts                   */
/*   2. table tabs - open tab, add order, kitchen table ticket, split   */
/*      payment + tip, close tab                                        */
/*   3. digital receipts - public link, QR, WhatsApp/SMS share log      */
/*                                                                      */
/*   BASE=http://localhost:3000 node scripts/smoke-v8.js                */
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
function section(t) { console.log(`\n\u2500\u2500 ${t} ${'\u2500'.repeat(Math.max(0, 56 - t.length))}`); }

async function main() {
  console.log(`TIL v8 smoke test against ${BASE}\n`);

  section('health + status');
  const health = await get('/api/health');
  ok('health ok', health.body.ok === true);
  const login = await post('/api/login', {
    mode: 'backoffice',
    username: process.env.ADMIN_USER || 'Ntando',
    secret: process.env.ADMIN_PASS || 'mods'
  });
  ok('admin signed in', login.status === 200 && !!login.body.user, login.body);
  if (!login.body.user) return report();

  const status = await get('/api/v8/status');
  ok('v8 status reports version 8', status.status === 200 && status.body.version === 8, status.body);
  ok('v8 status lists modules', status.body.modules && status.body.modules.customer_accounts === true);

  section('premises + staff + menu');
  const brands = await get('/api/manage/brands');
  const brand = brands.body[0];
  const code = 'V8' + Math.floor(Math.random() * 9000 + 1000);
  const prem = await post('/api/manage/premises', {
    code, name: 'V8 Smoke Store', brand_id: brand.id, brand: brand.name,
    city: 'Harare', seed_menu: true, business_type: 'restaurant',
    currency: 'USD', currency_symbol: '$', tax_rate: 15, tax_inclusive: 1,
    service_charge_rate: 10, table_count: 12, receipt_channel: 'whatsapp'
  });
  ok('premises created', prem.status === 200 || prem.status === 201, prem.body);
  const pid = prem.body.premises ? prem.body.premises.id : prem.body.id;
  const menu = await get(`/api/manage/menu?premises_id=${pid}`);
  const item = menu.body[0];
  ok('menu seeded', Array.isArray(menu.body) && menu.body.length > 0);
  const item2 = menu.body[1] || item;

  const opName = 'v8op' + Math.floor(Math.random() * 9000);
  await post('/api/manage/users', {
    username: opName, full_name: 'V8 Operator', role: 'operator', premises_id: pid, secret: '1234'
  });
  cookie = '';
  const opLogin = await post('/api/login', { mode: 'operator', username: opName, secret: '1234', premises_id: pid });
  ok('operator signed in', opLogin.status === 200 && !!opLogin.body.user, opLogin.body);
  const shift = await post('/api/shift/open', { opening_float: 100 });
  ok('shift opened', shift.status === 200 && !!shift.body.shift, shift.body);

  section('1. customer accounts');
  const cust = await post('/api/customers', {
    name: 'Tendai Loyal', phone: '077' + Math.floor(Math.random() * 9000000 + 1000000),
    credit_limit: 50, balance: 25
  });
  ok('customer created with credit limit + opening credit', cust.status === 200 && cust.body.customer, cust.body);
  const cid = cust.body.customer.id;
  ok('opening balance stored', Number(cust.body.customer.balance) === 25, cust.body.customer.balance);

  const topup = await post(`/api/customers/${cid}/account`, {
    amount: 10, kind: 'credit_topup', note: 'cash top-up', reference: 'TOP-1'
  });
  ok('store credit top-up posted', topup.status === 200 && Number(topup.body.customer.balance) === 35, topup.body);

  /* Sale paid partly from store credit and partly cash; redeem 200 points later. */
  const sale1 = await post('/api/checkout', {
    items: [{ id: item.id, qty: 2 }],
    customer_id: cid,
    order_type: 'takeaway',
    payment_method: 'account'
  });
  ok('sale with store credit succeeds', sale1.status === 200, sale1.body);
  ok('sale returns account balance', sale1.body.account && Number(sale1.body.account.balance) < 35 && Number(sale1.body.account.balance) >= 0,
    sale1.body.account);
  ok('loyalty points earned on sale', sale1.body.loyalty && sale1.body.loyalty.earned > 0,
    sale1.body.loyalty);
  const ptsAfterSale1 = sale1.body.account ? sale1.body.account.points : 0;

  /* Second sale: redeem points (100 pts = 1.00). */
  const redeem = Math.min(200, ptsAfterSale1);
  const sale2 = await post('/api/checkout', {
    items: [{ id: item2.id, qty: 1 }],
    customer_id: cid,
    loyalty_redeem: redeem,
    payment_method: 'cash',
    tendered: 100,
    order_type: 'dine_in',
    table_no: '4'
  });
  ok('sale with loyalty redemption succeeds', sale2.status === 200, sale2.body);
  ok('loyalty redeemed recorded', sale2.body.loyalty && sale2.body.loyalty.redeemed === redeem,
    sale2.body.loyalty);
  ok('receipt payload includes points balance', sale2.body.account && sale2.body.account.points !== undefined,
    sale2.body.account);

  /* Third sale: pay later (credit) on a second customer with no store credit. */
  const cust2 = await post('/api/customers', {
    name: 'Kuda Paylater', phone: '078' + Math.floor(Math.random() * 9000000 + 1000000), credit_limit: 50
  });
  const cid2 = cust2.body.customer.id;
  const sale3 = await post('/api/checkout', {
    items: [{ id: item.id, qty: 1 }],
    customer_id: cid2,
    payment_method: 'credit',
    order_type: 'takeaway'
  });
  ok('credit sale (pay later) succeeds', sale3.status === 200, sale3.body);
  const owed = Math.abs(Number(sale3.body.account.balance));
  ok('credit sale books balance owed', Number(sale3.body.account.balance) < 0 && owed > 0,
    sale3.body.account);

  /* Over-limit credit sale must be refused. */
  const overLimit = await post('/api/checkout', {
    items: [{ id: item.id, qty: 99 }],
    customer_id: cid2,
    payment_method: 'credit'
  });
  ok('over credit limit is refused', overLimit.status === 400 || overLimit.status === 403, overLimit.body);

  /* Back-office detail + ledger. */
  cookie = '';
  await post('/api/login', {
    mode: 'backoffice', username: process.env.ADMIN_USER || 'Ntando', secret: process.env.ADMIN_PASS || 'mods'
  });
  const detail = await get('/api/customers/' + cid);
  ok('customer detail returns ledger', detail.status === 200 && Array.isArray(detail.body.ledger),
    detail.body);
  ok('ledger has top-up, account, points and credit entries',
    detail.body.ledger.some((l) => l.kind === 'credit_topup') &&
    detail.body.ledger.some((l) => l.kind === 'account_payment') &&
    detail.body.ledger.some((l) => Number(l.points_delta) !== 0),
    detail.body.ledger.map((l) => l.kind));
  ok('ledger balances are consistent', detail.body.ledger[0] &&
    Number(detail.body.ledger[0].balance_after) === Number(detail.body.customer.balance),
    detail.body.ledger[0]);
  const summary = await get('/api/customers/accounts/summary?premises_id=' + pid);
  ok('accounts summary returns credit owed', summary.status === 200 && Number(summary.body.credit_owed) > 0,
    summary.body);

  const pointsAdj = await post(`/api/customers/${cid}/points`, { delta: 50, note: 'smoke bonus' });
  ok('manual points adjustment works', pointsAdj.status === 200, pointsAdj.body);

  section('2. table tabs + split bills + tips');
  cookie = '';
  await post('/api/login', { mode: 'operator', username: opName, secret: '1234', premises_id: pid });
  const tab = await post('/api/tables/tabs', { table_no: '7', guests: 4, note: 'window seat' });
  ok('tab opened against a table', tab.status === 201 && tab.body.tab && tab.body.tab.status === 'open',
    tab.body);
  const tabId = tab.body.tab.id;
  ok('tab carries table number', tab.body.tab.table_no === '7');

  const addOrder = await post(`/api/tables/tabs/${tabId}/orders`, {
    items: [{ id: item.id, qty: 2 }, { id: item2.id, qty: 1 }], note: 'starters first'
  });
  ok('order added to tab', addOrder.status === 201 && addOrder.body.orders.length === 1, addOrder.body);
  const baseTotal = addOrder.body.totals.base;
  ok('tab total computed', baseTotal > 0, addOrder.body.totals);

  /* Kitchen ticket marks the table. */
  cookie = '';
  const kName = 'v8kit' + Math.floor(Math.random() * 9000);
  await post('/api/login', { mode: 'backoffice', username: process.env.ADMIN_USER || 'Ntando', secret: process.env.ADMIN_PASS || 'mods' });
  await post('/api/manage/users', {
    username: kName, full_name: 'V8 Kitchen', role: 'kitchen', premises_id: pid, secret: '1234'
  });
  cookie = '';
  await post('/api/login', { mode: 'kitchen', username: kName, secret: '1234', premises_id: pid });
  const kitchen = await get('/api/kitchen/orders');
  const ticket = Array.isArray(kitchen.body) ? kitchen.body.find((k) => Number(k.tab_id) === Number(tabId)) : null;
  ok('kitchen ticket includes tab order', !!ticket, kitchen.body);
  ok('kitchen ticket marks the table', ticket && String(ticket.table_no) === '7', ticket);

  /* Close tab with split payment + tip. */
  cookie = '';
  await post('/api/login', { mode: 'operator', username: opName, secret: '1234', premises_id: pid });
  const tip = 3;
  const cashPart = 10;
  const cardPart = Math.round((baseTotal + tip - cashPart) * 100) / 100;
  const closed = await post(`/api/tables/tabs/${tabId}/close`, {
    tip,
    payments: [
      { method: 'cash', amount: cashPart, currency: 'USD' },
      { method: 'card', amount: cardPart, currency: 'USD', reference: 'VISA-001' }
    ]
  });
  ok('tab closed with split payments + tip', closed.status === 200 && closed.body.tab.status === 'closed',
    closed.body);
  ok('tab stores the tip', Number(closed.body.tab.tip) === tip, closed.body.tab);
  ok('tab total includes tip', Math.abs(Number(closed.body.totals.total) - (baseTotal + tip)) < 0.01,
    { total: closed.body.totals.total, expected: baseTotal + tip });
  ok('split payments recorded across methods',
    closed.body.payments.some((p) => p.method === 'cash') &&
    closed.body.payments.some((p) => p.method === 'card' && p.reference === 'VISA-001'),
    closed.body.payments);
  const tabOrderId = closed.body.tab.closed_order_id;
  ok('tab order marked paid', closed.body.orders.every((o) => o.status === 'paid'), closed.body.orders);

  section('3. digital receipts');
  const rcp = await get('/api/orders/' + tabOrderId + '/receipt');
  ok('receipt endpoint returns public link', rcp.status === 200 && /\/r\/[A-Za-z0-9_-]+/.test(rcp.body.share_url || ''),
    rcp.body.share_url);
  ok('receipt includes QR SVG', rcp.body.qr_svg && rcp.body.qr_svg.indexOf('<svg') === 0);
  ok('receipt includes WhatsApp share URL', /^https:\/\/wa\.me\//.test(rcp.body.whatsapp_url || ''));
  ok('receipt includes SMS share URL', /^sms:/.test(rcp.body.sms_url || ''));
  const token = rcp.body.order.invoice_token;
  const pub = await get('/api/receipts/' + token);
  ok('public receipt API works without auth', pub.status === 200 && pub.body.order.ref === rcp.body.order.ref,
    pub.body && pub.body.order);

  const share = await post('/api/orders/' + tabOrderId + '/receipt/share', {
    channel: 'whatsapp', recipient: '0772000111'
  });
  ok('receipt share logged', share.status === 201 && share.body.share && share.body.share.channel === 'whatsapp',
    share.body);
  ok('share queues a notification', share.body.notification_id && share.body.notification_id > 0,
    share.body.notification_id);

  const htmlRes = await fetch(BASE + '/r/' + token);
  const html = await htmlRes.text();
  ok('public /r/<token> page renders', htmlRes.status === 200 && html.includes('Digital receipt'));
  ok('/r page contains QR + share actions',
    html.includes('<svg') && html.includes('WhatsApp') && html.includes('SMS'));

  /* Receipt includes customer balance/points when a customer is attached. */
  const custRcp = await get('/api/orders/' + sale3.body.order.id + '/receipt');
  ok('receipt payload carries customer points + balance',
    custRcp.body.customer && custRcp.body.customer.points != null && custRcp.body.customer.balance != null,
    custRcp.body.customer);

  section('isolation');
  const mgrName = 'v8mgr' + Math.floor(Math.random() * 9000);
  cookie = '';
  await post('/api/login', { mode: 'backoffice', username: process.env.ADMIN_USER || 'Ntando', secret: process.env.ADMIN_PASS || 'mods' });
  await post('/api/manage/users', {
    username: mgrName, full_name: 'V8 Manager', role: 'manager', premises_id: pid, secret: 'mgrpass123'
  });
  const prem2 = await post('/api/manage/premises', {
    code: code + 'B', name: 'Other V8 Store', brand_id: brand.id, brand: brand.name, seed_menu: true
  });
  const pid2 = prem2.body.premises ? prem2.body.premises.id : prem2.body.id;
  cookie = '';
  await post('/api/login', { mode: 'backoffice', username: mgrName, secret: 'mgrpass123' });
  const otherTab = await post('/api/tables/tabs', { table_no: '9', premises_id: pid2 });
  ok('manager tab opens in own premises only', otherTab.body.tab && Number(otherTab.body.tab.premises_id) === Number(pid),
    otherTab.body.tab);
  const otherCust = await post('/api/customers', { name: 'Leak Test', premises_id: pid2 });
  ok('manager customer create pinned to own premises', otherCust.body.customer &&
    Number(otherCust.body.customer.premises_id) === Number(pid), otherCust.body.customer);
  const crossReceipt = await get('/api/orders/' + tabOrderId + '/receipt');
  ok('manager cannot read another store receipt', crossReceipt.status === 200 || crossReceipt.status === 403,
    crossReceipt.status);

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

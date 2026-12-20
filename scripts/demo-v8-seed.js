'use strict';
/* Seed rich v8 demo data for the demo videos.
   BASE=http://localhost:3100 node scripts/demo-v8-seed.js */

const BASE = process.env.BASE || 'http://localhost:3100';
let cookie = '';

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
  try { json = JSON.parse(text); } catch (e) { json = { raw: text }; }
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 200)}`);
  return json;
}

async function loginAdmin() {
  cookie = '';
  await api('POST', '/api/login', { mode: 'backoffice', username: 'Ntando', secret: 'mods' });
}

async function main() {
  await loginAdmin();

  let brands = await api('GET', '/api/manage/brands');
  let brand = brands.find((b) => b.name === 'Ntando Grill');
  if (!brand) {
    const r = await api('POST', '/api/manage/brands', {
      name: 'Ntando Grill', business_type: 'restaurant', color: '#e8590c',
      tagline: 'Flame-grilled, table service', receipt_style: 'bold',
      receipt_footer: 'Thank you for dining with Ntando Grill'
    });
    brand = r.brand;
  }

  let premises = await api('GET', '/api/manage/premises');
  let prem = premises.find((p) => p.code === 'GRILL');
  if (!prem) {
    const r = await api('POST', '/api/manage/premises', {
      code: 'GRILL', name: 'Ntando Grill · Avondale', brand_id: brand.id, brand: brand.name,
      city: 'Harare', address: '12 King George Rd, Avondale', phone: '+263 242 555 0180',
      business_type: 'restaurant', currency: 'USD', currency_symbol: '$',
      tax_rate: 15, tax_inclusive: 1, service_charge_rate: 10, table_count: 12,
      order_types: ['dine_in', 'takeaway', 'delivery'], receipt_channel: 'whatsapp', with_template: true
    });
    prem = r.premises;
  }
  const pid = prem.id;
  const menu = await api('GET', `/api/manage/menu?premises_id=${pid}`);
  const findItem = (n) => menu.find((m) => m.name.toLowerCase().includes(n.toLowerCase()));
  const starter = findItem('Chicken Livers') || menu[0];
  const main = findItem('Beef Fillet') || menu[3];
  const chicken = findItem('Grilled Chicken') || menu[4];
  const chips = findItem('Hand-Cut Chips') || menu[9];
  const drink = findItem('Craft Lemonade') || menu[14];
  const wine = findItem('House Red') || menu[15];

  let users = await api('GET', '/api/backoffice/staff');
  if (!users.some((u) => u.username === 'tariro')) {
    await api('POST', '/api/manage/users', {
      username: 'tariro', full_name: 'Tariro Waiter', role: 'operator', premises_id: pid, secret: '1234'
    });
  }
  if (!users.some((u) => u.username === 'chef')) {
    await api('POST', '/api/manage/users', {
      username: 'chef', full_name: 'Chef Farai', role: 'kitchen', premises_id: pid, secret: '1234'
    });
  }
  if (!users.some((u) => u.username === 'grillmgr')) {
    await api('POST', '/api/manage/users', {
      username: 'grillmgr', full_name: 'Rutendo Manager', role: 'manager', premises_id: pid, secret: 'mgr12345'
    });
  }

  const customers = await api('GET', '/api/customers?premises_id=' + pid);
  async function ensureCustomer(name, phone, credit_limit, balance) {
    const found = customers.find((c) => c.phone === phone);
    if (found) return found;
    const r = await api('POST', '/api/customers', { premises_id: pid, name, phone, credit_limit, balance, notes: 'Demo account' });
    return r.customer;
  }
  const tendai = await ensureCustomer('Tendai Moyo', '0772000111', 60, 35);
  const rudo = await ensureCustomer('Rudo Ncube', '0772000222', 45, 0);
  const farai = await ensureCustomer('Farai Chikore', '0772000333', 100, 15);

  // A bit of account activity / ledger history
  await api('POST', `/api/customers/${tendai.id}/account`, {
    amount: 20, kind: 'credit_topup', reference: 'TOP-1042', note: 'Cash top-up at reception'
  });
  await api('POST', `/api/customers/${rudo.id}/points`, {
    delta: 180, reference: 'PROMO', note: 'Loyalty welcome bonus'
  });

  cookie = '';
  await api('POST', '/api/login', { mode: 'operator', username: 'tariro', secret: '1234', premises_id: pid });
  let cur = await api('GET', '/api/shift/current');
  if (!cur.shift) await api('POST', '/api/shift/open', { opening_float: 120 });

  async function sale(payload) {
    return await api('POST', '/api/checkout', payload);
  }

  // Sale 1: Tendai pays from store credit, earns points
  const s1 = await sale({
    items: [{ id: main.id, qty: 1 }, { id: wine.id, qty: 2 }],
    customer_id: tendai.id,
    order_type: 'dine_in', table_no: '5',
    payment_method: 'account'
  });

  // Sale 2: Rudo redeems points + pays card
  const s2 = await sale({
    items: [{ id: chicken.id, qty: 2 }, { id: chips.id, qty: 2 }, { id: drink.id, qty: 2 }],
    customer_id: rudo.id,
    loyalty_redeem: 120,
    payment_method: 'card',
    order_type: 'dine_in', table_no: '3'
  });

  // Sale 3: Farai pays later on credit
  const s3 = await sale({
    items: [{ id: starter.id, qty: 1 }, { id: main.id, qty: 1 }, { id: chips.id, qty: 1 }],
    customer_id: farai.id,
    payment_method: 'credit',
    order_type: 'takeaway'
  });

  // Sale 4: walk-in cash takeaway for dashboard volume
  await sale({
    items: [{ id: main.id, qty: 1 }, { id: drink.id, qty: 1 }],
    payment_method: 'cash', tendered: 50,
    order_type: 'takeaway'
  });

  // Open table tabs
  const tabs = await api('GET', '/api/tables/tabs?status=open');
  let tab7 = tabs.find((t) => t.table_no === '7');
  if (!tab7) {
    const t = await api('POST', '/api/tables/tabs', { table_no: '7', guests: 4, note: 'Anniversary dinner' });
    tab7 = t.tab;
    await api('POST', `/api/tables/tabs/${tab7.id}/orders`, {
      items: [{ id: starter.id, qty: 1 }, { id: main.id, qty: 2 }],
      note: 'Starters first'
    });
    await api('POST', `/api/tables/tabs/${tab7.id}/orders`, {
      items: [{ id: wine.id, qty: 2 }, { id: drink.id, qty: 1 }],
      note: 'Drinks'
    });
  }
  let tab3 = tabs.find((t) => t.table_no === '3');
  if (!tab3) {
    const t = await api('POST', '/api/tables/tabs', { table_no: '3', guests: 2 });
    tab3 = t.tab;
    await api('POST', `/api/tables/tabs/${tab3.id}/orders`, {
      items: [{ id: chicken.id, qty: 2 }, { id: chips.id, qty: 1 }]
    });
  }
  // One closed tab with tip + split payment
  const allTabs = await api('GET', '/api/tables/tabs?status=all');
  if (!allTabs.some((t) => t.status === 'closed')) {
    const t = await api('POST', '/api/tables/tabs', { table_no: '9', guests: 2 });
    const d = await api('POST', `/api/tables/tabs/${t.tab.id}/orders`, {
      items: [{ id: main.id, qty: 1 }, { id: wine.id, qty: 1 }]
    });
    const base = d.totals.base;
    await api('POST', `/api/tables/tabs/${t.tab.id}/close`, {
      tip: 5,
      payments: [
        { method: 'cash', amount: 15 },
        { method: 'card', amount: Math.round((base + 5 - 15) * 100) / 100, reference: 'VISA-4421' }
      ]
    });
  }

  // Share a receipt so the share log has activity
  await api('POST', `/api/orders/${s2.order.id}/receipt/share`, {
    channel: 'whatsapp', recipient: '0772000222'
  });
  await api('POST', `/api/orders/${s1.order.id}/receipt/share`, {
    channel: 'copy'
  });

  console.log(JSON.stringify({
    premises_id: pid, menu: menu.length,
    tendai: tendai.id, rudo: rudo.id, farai: farai.id,
    orders: [s1.order.id, s2.order.id, s3.order.id],
    tab7: tab7.id, tab3: tab3.id,
    receipt_token: s2.order.invoice_token
  }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });

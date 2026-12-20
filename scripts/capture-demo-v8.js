'use strict';
/* Capture real UI screenshots for the v8 demo videos using Playwright. */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.BASE || 'http://localhost:3100';
const OUT = process.env.OUT || '/tmp/v8-shots';

function ensure(dir) { fs.mkdirSync(dir, { recursive: true }); }
let browser;

async function newPage(viewport) {
  const ctx = await browser.newContext({ viewport: viewport || { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log('[pageerror]', e.message));
  return { ctx, page };
}

async function hideToasts(page) {
  await page.addStyleTag({ content: '#toastWrap{display:none!important}' }).catch(() => {});
}

async function shot(page, dir, name, wait = 500) {
  await page.waitForTimeout(wait);
  const file = path.join(OUT, dir, name + '.png');
  ensure(path.dirname(file));
  await page.screenshot({ path: file });
  console.log('shot', dir + '/' + name);
  return file;
}

async function loginOperator(page) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.premises-opt', { timeout: 15000 });
  await page.locator('.premises-opt', { hasText: 'Ntando Grill' }).first().click();
  await page.waitForSelector('.operator-opt');
  await page.locator('.operator-opt', { hasText: 'Tariro' }).first().click();
  for (const d of '1234') await page.locator(`#keypad .key[data-k="${d}"]`).click();
  await page.waitForSelector('#till:not(.hidden)', { timeout: 15000 });
  await page.waitForTimeout(1000);
  await hideToasts(page);
}

async function loginKitchen(page) {
  await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.login-tab[data-mode="kitchen"]');
  await page.locator('.login-tab[data-mode="kitchen"]').click();
  await page.locator('.premises-opt', { hasText: 'Ntando Grill' }).first().click();
  await page.waitForSelector('.operator-opt');
  await page.locator('.operator-opt', { hasText: 'Chef Farai' }).first().click();
  for (const d of '1234') await page.locator(`#keypad .key[data-k="${d}"]`).click();
  await page.waitForSelector('#kitchen:not(.hidden)', { timeout: 15000 });
  await page.waitForTimeout(1200);
  await hideToasts(page);
}

async function loginAdmin(page, user, pass) {
  await page.goto(BASE + '/backoffice', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#boUser', { state: 'visible', timeout: 15000 });
  await page.fill('#boUser', user || 'Ntando');
  await page.fill('#boPass', pass || 'mods');
  await page.click('#boSubmit');
  await page.waitForSelector('#backoffice:not(.hidden)', { timeout: 15000 });
  await page.waitForTimeout(1200);
  await hideToasts(page);
}

async function openNav(page, view) {
  await page.locator(`.bo-nav-item[data-view="${view}"]`).click();
  await page.waitForTimeout(1200);
}

async function scrollModal(page, toShare) {
  await page.evaluate((toShare) => {
    const m = document.querySelector('.modal');
    if (!m) return;
    const el = toShare ? document.querySelector('#receiptShareBox') : null;
    if (el) m.scrollTop = Math.max(0, el.offsetTop - 70);
    else m.scrollTop = m.scrollHeight;
  }, !!toShare);
  await page.waitForTimeout(350);
}

async function addItem(page, text, times = 1) {
  for (let i = 0; i < times; i++) {
    await page.locator('.menu-card', { hasText: text }).first().click();
    await page.waitForTimeout(120);
  }
}

async function main() {
  browser = await chromium.launch({ headless: true });
  const latestToken = async (page) => {
    const r = await page.evaluate(async () => {
      const res = await fetch('/api/orders/mine');
      const rows = await res.json();
      return rows && rows[0] ? rows[0].invoice_token : null;
    });
    return r;
  };

  /* ================================================================ */
  /* 1. LOYALTY / CUSTOMER ACCOUNTS                                   */
  /* ================================================================ */
  {
    const dir = 'loyalty';
    const { ctx, page } = await newPage();
    await loginOperator(page);
    await addItem(page, 'Beef Fillet', 1);
    await addItem(page, 'Craft Lemonade', 2);
    await shot(page, dir, '01-till-cart');

    await page.click('#custBtn');
    await page.waitForSelector('#tcPhone');
    await page.fill('#tcPhone', '0772000111');
    await page.click('#tcFind');
    await page.waitForSelector('#tcAttach');
    await shot(page, dir, '02-customer-lookup');
    await page.click('#tcAttach');
    await page.waitForTimeout(500);
    await page.fill('#custRedeem', '100');
    await page.waitForTimeout(300);
    await shot(page, dir, '03-points-redeem');

    await page.click('#payBtn');
    await page.waitForSelector('#confirmPay');
    await shot(page, dir, '04-payment');
    await page.click('#confirmPay');
    await page.waitForSelector('#receiptQr svg', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(700);
    await scrollModal(page, true);
    await shot(page, dir, '05-receipt-points-balance');
    await ctx.close();
  }
  {
    const dir = 'loyalty';
    const { ctx, page } = await newPage();
    await loginAdmin(page, 'grillmgr', 'mgr12345');
    await openNav(page, 'customers');
    await shot(page, dir, '06-backoffice-customers');
    await page.locator('[data-v8cust]').first().click();
    await page.waitForSelector('#v8AddCredit');
    await shot(page, dir, '07-customer-ledger');
    await ctx.close();
  }

  /* ================================================================ */
  /* 2. TABLE TABS + SPLIT BILLS                                      */
  /* ================================================================ */
  {
    const dir = 'tabs';
    const { ctx, page } = await newPage();
    await loginOperator(page);
    await addItem(page, 'Chicken Livers', 1);
    await addItem(page, 'Grilled Chicken', 2);
    await shot(page, dir, '01-till-cart-for-tab');

    await page.click('#tablesBtn');
    await page.waitForSelector('.v8-tab-card');
    await shot(page, dir, '02-open-tabs');
    await page.locator('.v8-tab-card', { hasText: 'Table 7' }).first().click();
    await page.waitForSelector('#v8AddCart');
    await shot(page, dir, '03-tab-detail');
    await page.click('#v8AddCart');
    await page.waitForTimeout(1200);
    await page.waitForSelector('#v8Tip');
    await page.fill('#v8Tip', '5');
    await page.click('#v8AddSplit');
    await page.waitForTimeout(300);
    const rows = page.locator('.v8-split-row');
    const count = await rows.count();
    if (count >= 2) {
      await rows.nth(0).locator('select').nth(0).selectOption('cash');
      await rows.nth(0).locator('input').fill('25');
      await rows.nth(1).locator('select').nth(0).selectOption('card');
    }
    await page.click('#v8FillRest');
    await page.waitForTimeout(300);
    await scrollModal(page);
    await shot(page, dir, '04-split-bill-tip');
    await page.click('#v8CloseTab');
    await page.waitForTimeout(1500);
    await shot(page, dir, '05-tab-closed-receipt');
    await ctx.close();
  }
  {
    const dir = 'tabs';
    const { ctx, page } = await newPage();
    await loginKitchen(page);
    await shot(page, dir, '06-kitchen-table-ticket');
    await ctx.close();
  }
  {
    const dir = 'tabs';
    const { ctx, page } = await newPage();
    await loginAdmin(page, 'grillmgr', 'mgr12345');
    await openNav(page, 'tables');
    await shot(page, dir, '07-backoffice-table-tabs');
    await ctx.close();
  }

  /* ================================================================ */
  /* 3. DIGITAL RECEIPTS                                              */
  /* ================================================================ */
  {
    const dir = 'receipt';
    const { ctx, page } = await newPage();
    await loginOperator(page);
    await addItem(page, 'Grilled Tilapia', 1);
    await addItem(page, 'Hand-Cut Chips', 1);
    await page.click('#payBtn');
    await page.waitForSelector('#confirmPay');
    await page.click('#confirmPay');
    await page.waitForSelector('#receiptQr svg', { timeout: 10000 }).catch(() => {});
    await page.waitForTimeout(800);
    await scrollModal(page, true);
    await shot(page, dir, '01-till-receipt-qr-share');
    const token = await latestToken(page);
    // Show the WhatsApp share button and toast/action state
    await page.evaluate(() => { window.open = () => null; });
    await page.click('#shareWa').catch(() => {});
    await page.waitForTimeout(500);
    await shot(page, dir, '02-whatsapp-share');
    if (token) {
      await page.goto(BASE + '/r/' + token, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(800);
      await shot(page, dir, '03-public-digital-receipt');
      await page.evaluate(() => window.scrollTo(0, 380));
      await page.waitForTimeout(500);
      await shot(page, dir, '03b-public-receipt-actions');
    }
    await ctx.close();
  }
  {
    const dir = 'receipt';
    const { ctx, page } = await newPage();
    await loginAdmin(page, 'grillmgr', 'mgr12345');
    await openNav(page, 'receipts');
    await shot(page, dir, '04-backoffice-receipts');
    await page.locator('[data-v8qr]').first().click();
    await page.waitForSelector('#v8ShareCopy');
    await shot(page, dir, '05-receipt-qr-modal');
    await ctx.close();
  }

  /* ================================================================ */
  /* 4. OVERVIEW                                                      */
  /* ================================================================ */
  {
    const dir = 'overview';
    {
      const { ctx, page } = await newPage();
      await page.goto(BASE, { waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.premises-opt', { timeout: 15000 });
      await page.waitForTimeout(700);
      await hideToasts(page);
      await shot(page, dir, '01-login');
      await ctx.close();
    }
    {
      const { ctx, page } = await newPage();
      await loginOperator(page);
      await addItem(page, 'Beef Fillet', 1);
      await addItem(page, 'House Red', 2);
      await addItem(page, 'Malva Pudding', 1);
      await shot(page, dir, '02-till');
      await page.click('#custBtn');
      await page.waitForSelector('#tcPhone');
      await page.fill('#tcPhone', '0772000222');
      await page.click('#tcFind');
      await page.waitForSelector('#tcAttach');
      await page.click('#tcAttach');
      await page.waitForTimeout(500);
      await shot(page, dir, '03-customer-account');
      await page.click('#payBtn');
      await page.waitForSelector('#confirmPay');
      await shot(page, dir, '04-payment');
      await page.click('#confirmPay');
      await page.waitForSelector('#receiptQr svg', { timeout: 10000 }).catch(() => {});
      await page.waitForTimeout(700);
      await scrollModal(page, true);
      await shot(page, dir, '05-receipt');
      await page.keyboard.press('Escape').catch(() => {});
      await page.locator('[data-close]').first().click().catch(() => {});
      await page.waitForTimeout(500);
      await page.click('#tablesBtn');
      await page.waitForSelector('.v8-tab-card');
      await shot(page, dir, '06-table-tabs');
      await ctx.close();
    }
    {
      const { ctx, page } = await newPage();
      await loginKitchen(page);
      await shot(page, dir, '07-kitchen');
      await ctx.close();
    }
    {
      const { ctx, page } = await newPage();
      await loginAdmin(page, 'Ntando', 'mods');
      await shot(page, dir, '08-backoffice-dashboard');
      await openNav(page, 'customers');
      await shot(page, dir, '09-customers');
      await openNav(page, 'tables');
      await shot(page, dir, '10-table-tabs-admin');
      await openNav(page, 'receipts');
      await shot(page, dir, '11-digital-receipts');
      await openNav(page, 'intelligence');
      await page.waitForTimeout(1200);
      await shot(page, dir, '12-intelligence');
      await ctx.close();
    }
  }

  await browser.close();
  console.log('capture complete');
}

main().catch(async (e) => { console.error(e); if (browser) await browser.close(); process.exit(1); });

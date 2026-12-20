'use strict';

/* ==================================================================== */
/* TIL v6 - demand forecasting engine                                   */
/*                                                                      */
/* A small, honest, dependency-free time-series model:                  */
/*                                                                      */
/*   1. Weekday seasonality  - multiplicative index per day of week,    */
/*      shrunk toward 1.0 when a weekday has few observations so a      */
/*      single freak Saturday cannot blow up the model.                 */
/*   2. Damped trend         - level from the deseasonalised mean of    */
/*      the last 28 days, slope from the last 14 vs the 14 before it,   */
/*      damped by phi = 0.85 so a good week does not project a rocket.  */
/*   3. Confidence bands     - from the residual spread of the          */
/*      deseasonalised series (80% and 95% intervals).                  */
/*   4. Backtested accuracy  - the model is refitted on everything but  */
/*      the last 14 days and scored against what actually happened, so  */
/*      the number the manager sees is measured, not claimed.           */
/*                                                                      */
/* Nothing here calls out to an API. It runs in-process in microseconds */
/* and works on a till with no internet.                                */
/* ==================================================================== */

const DAY_MS = 86400000;

function mean(a) {
  if (!a.length) return 0;
  let s = 0;
  for (const v of a) s += v;
  return s / a.length;
}

function stdev(a) {
  if (a.length < 2) return 0;
  const m = mean(a);
  let s = 0;
  for (const v of a) s += (v - m) * (v - m);
  return Math.sqrt(s / (a.length - 1));
}

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00Z');
  return new Date(d.getTime() + n * DAY_MS).toISOString().slice(0, 10);
}

function dayDiff(a, b) {
  return Math.round((new Date(b + 'T12:00:00Z') - new Date(a + 'T12:00:00Z')) / DAY_MS);
}

/** Monday = 0 ... Sunday = 6 */
function weekdayOf(dateStr) {
  return (new Date(dateStr + 'T12:00:00Z').getUTCDay() + 6) % 7;
}

const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/**
 * Fit the model and project `horizon` days forward.
 *
 * @param {number[]} values  contiguous daily observations, oldest first
 * @param {string[]} dates   YYYY-MM-DD for each observation
 * @param {number}   horizon days to project
 * @param {object}   [opts]  { phi, minHistory }
 */
function fitSeries(values, dates, horizon, opts) {
  const o = opts || {};
  const phi = o.phi == null ? 0.85 : o.phi;
  const minHistory = o.minHistory == null ? 7 : o.minHistory;

  const n = Math.min(values.length, dates.length);
  const v = values.slice(0, n);
  const d = dates.slice(0, n);

  if (n < minHistory) {
    // Not enough history to be clever. Flat average, wide bands, and say so.
    const lvl = n ? mean(v) : 0;
    const out = [];
    const last = n ? d[n - 1] : new Date().toISOString().slice(0, 10);
    for (let h = 1; h <= horizon; h++) {
      out.push({ date: addDays(last, h), weekday: weekdayOf(addDays(last, h)), qty: lvl, low: 0, high: lvl * 2 });
    }
    return {
      method: 'flat-average',
      confidence: 'low',
      history_days: n,
      level: lvl,
      trend: 0,
      sigma: lvl,
      weekday_index: [1, 1, 1, 1, 1, 1, 1],
      forecast: out,
      mape: null,
      wape: null
    };
  }

  /* --------------------------- seasonality --------------------------- */

  const overall = mean(v);
  const sums = new Array(7).fill(0);
  const cnts = new Array(7).fill(0);
  for (let i = 0; i < n; i++) {
    const w = weekdayOf(d[i]);
    sums[w] += v[i];
    cnts[w] += 1;
  }
  const K = 3; // shrinkage strength
  let index = sums.map((s, w) => {
    if (!cnts[w] || overall <= 0) return 1;
    const raw = (s / cnts[w]) / overall;
    const weight = cnts[w] / (cnts[w] + K);
    return 1 + (raw - 1) * weight;
  });
  const mi = mean(index) || 1;
  index = index.map((x) => x / mi);

  /* --------------------------- level & trend ------------------------- */

  const des = v.map((val, i) => val / (index[weekdayOf(d[i])] || 1));
  const levelWindow = Math.min(28, des.length);
  const level = mean(des.slice(-levelWindow));

  let trend = 0;
  if (des.length >= 21) {
    const recent = mean(des.slice(-14));
    const prior = mean(des.slice(-28, -14));
    trend = (recent - prior) / 14;
    // Cap the slope at +/- 12% of level per day: a single promotion week
    // must not turn into a hockey stick.
    const cap = level * 0.12;
    if (trend > cap) trend = cap;
    if (trend < -cap) trend = -cap;
  }

  const residuals = des.slice(-Math.min(28, des.length));
  const sigma = Math.max(0.5, stdev(residuals));

  /* --------------------------- projection ---------------------------- */

  const lastDate = d[n - 1];
  const forecast = [];
  for (let h = 1; h <= horizon; h++) {
    let damp = 0;
    for (let k = 1; k <= h; k++) damp += Math.pow(phi, k);
    const base = Math.max(0, level + trend * damp);
    const date = addDays(lastDate, h);
    const w = weekdayOf(date);
    const qty = Math.max(0, base * index[w]);
    const band = sigma * index[w];
    forecast.push({
      date,
      weekday: w,
      weekday_name: WEEKDAY_NAMES[w],
      qty: round2(qty),
      low: round2(Math.max(0, qty - 1.28 * band)),
      high: round2(qty + 1.28 * band),
      low95: round2(Math.max(0, qty - 1.96 * band)),
      high95: round2(qty + 1.96 * band)
    });
  }

  return {
    method: 'weekday-seasonal + damped-trend',
    confidence: n >= 56 ? 'high' : n >= 28 ? 'medium' : 'low',
    history_days: n,
    level: round2(level),
    trend: round3(trend),
    sigma: round2(sigma),
    weekday_index: index.map((x) => round3(x)),
    forecast,
    mape: null,
    wape: null
  };
}

function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }
function round3(n) { return Math.round((Number(n) + Number.EPSILON) * 1000) / 1000; }

/**
 * Refit on everything except the last `holdout` days and score the model
 * against what actually sold. Returns measured error, not a promise.
 */
function backtest(values, dates, holdout) {
  const h = holdout || 14;
  if (values.length < h + 14) return { holdout: h, mape: null, wape: null, bias: null, points: 0 };

  const trainV = values.slice(0, values.length - h);
  const trainD = dates.slice(0, dates.length - h);
  const model = fitSeries(trainV, trainD, h);

  let absErr = 0;
  let sumActual = 0;
  let sumErr = 0;
  let points = 0;
  let pctSum = 0;
  let pctN = 0;

  for (let i = 0; i < h; i++) {
    const actual = values[values.length - h + i];
    const pred = model.forecast[i] ? model.forecast[i].qty : 0;
    const err = actual - pred;
    absErr += Math.abs(err);
    sumErr += err;
    sumActual += actual;
    points += 1;
    if (actual > 0) { pctSum += Math.abs(err) / actual; pctN += 1; }
  }

  return {
    holdout: h,
    mape: pctN ? round2((pctSum / pctN) * 100) : null,
    wape: sumActual > 0 ? round2((absErr / sumActual) * 100) : null,
    bias: sumActual > 0 ? round2((sumErr / sumActual) * 100) : null,
    points
  };
}

/* -------------------------------------------------------------------- */
/* Data shaping                                                          */
/* -------------------------------------------------------------------- */

/**
 * Build contiguous daily series for a premises.
 * @returns {{dates:string[], items:Array<{id,name,category,qty:number[],revenue:number[]}>,
 *            revenue:number[], orders:number[]}}
 */
async function buildSeries(db, premisesId, fromDate, toDate) {
  const dates = [];
  const span = dayDiff(fromDate, toDate);
  for (let i = 0; i <= span; i++) dates.push(addDays(fromDate, i));
  const pos = new Map(dates.map((d, i) => [d, i]));

  const menu = await db.prepare(
    `SELECT id, name, category, price, cost, is_component FROM menu_items
     WHERE premises_id = ? ORDER BY category, name`
  ).all(premisesId);

  const items = menu.map((m) => ({
    id: m.id,
    name: m.name,
    category: m.category,
    price: Number(m.price) || 0,
    cost: Number(m.cost) || 0,
    is_component: Number(m.is_component) || 0,
    qty: new Array(dates.length).fill(0),
    revenue: new Array(dates.length).fill(0)
  }));
  const byId = new Map(items.map((it) => [it.id, it]));

  const rows = await db.prepare(
    `SELECT o.biz_date, oi.menu_item_id, SUM(oi.qty) AS qty, SUM(oi.line_total) AS rev
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     WHERE o.premises_id = ? AND o.biz_date BETWEEN ? AND ?
       AND o.status IN ('paid','part_refunded')
     GROUP BY o.biz_date, oi.menu_item_id`
  ).all(premisesId, fromDate, toDate);

  for (const r of rows) {
    const i = pos.get(r.biz_date);
    if (i == null) continue;
    const it = byId.get(r.menu_item_id);
    if (!it) continue;
    it.qty[i] += Number(r.qty) || 0;
    it.revenue[i] += Number(r.rev) || 0;
  }

  const revRows = await db.prepare(
    `SELECT biz_date, SUM(total) AS total, COUNT(*) AS n
     FROM orders WHERE premises_id = ? AND biz_date BETWEEN ? AND ?
       AND status IN ('paid','part_refunded')
     GROUP BY biz_date`
  ).all(premisesId, fromDate, toDate);

  const revenue = new Array(dates.length).fill(0);
  const orders = new Array(dates.length).fill(0);
  for (const r of revRows) {
    const i = pos.get(r.biz_date);
    if (i == null) continue;
    revenue[i] = Number(r.total) || 0;
    orders[i] = Number(r.n) || 0;
  }

  return { dates, items, revenue, orders };
}

/* -------------------------------------------------------------------- */
/* Public entry points                                                   */
/* -------------------------------------------------------------------- */

/**
 * Per-item demand forecast with measured accuracy and a suggested prep qty.
 */
async function demandForecast(db, premisesId, opts) {
  const o = opts || {};
  const horizon = Math.max(1, Math.min(60, Number(o.horizon) || 14));
  const lookback = Math.max(28, Math.min(180, Number(o.lookback) || 84));
  const today = o.today || new Date().toISOString().slice(0, 10);
  const from = addDays(today, -lookback);

  const series = await buildSeries(db, premisesId, from, today);

  const perItem = [];
  let totalAbsErr = 0;
  let totalActual = 0;
  let scored = 0;

  for (const it of series.items) {
    const sold = it.qty.reduce((s, v) => s + v, 0);
    if (!sold) continue; // never sold in the window - nothing to model

    const model = fitSeries(it.qty, series.dates, horizon);
    const score = backtest(it.qty, series.dates, Math.min(14, horizon));
    if (score.wape != null) { totalAbsErr += 0; scored += 1; }

    const totalForecast = model.forecast.reduce((s, f) => s + f.qty, 0);
    perItem.push({
      menu_item_id: it.id,
      name: it.name,
      category: it.category,
      price: it.price,
      cost: it.cost,
      sold_window: round2(sold),
      avg_per_day: round2(sold / series.dates.length),
      level: model.level,
      trend: model.trend,
      confidence: model.confidence,
      weekday_index: model.weekday_index,
      forecast_total: round2(totalForecast),
      forecast_revenue: round2(totalForecast * it.price),
      forecast: model.forecast,
      accuracy: score
    });
  }

  perItem.sort((a, b) => b.forecast_total - a.forecast_total);

  // Store-level accuracy: weight each item's error by its volume.
  let wsum = 0;
  let wapeSum = 0;
  for (const p of perItem) {
    if (p.accuracy.wape == null) continue;
    const w = p.sold_window;
    wsum += w;
    wapeSum += p.accuracy.wape * w;
  }

  return {
    premises_id: premisesId,
    generated_for: today,
    horizon_days: horizon,
    lookback_days: lookback,
    method: 'weekday-seasonal + damped-trend',
    accuracy: {
      wape: wsum > 0 ? round2(wapeSum / wsum) : null,
      items_scored: scored,
      note: 'WAPE = weighted absolute percentage error measured on a 14-day hold-out.'
    },
    items: perItem
  };
}

/** Daily revenue + ticket forecast for the premises. */
async function revenueForecast(db, premisesId, opts) {
  const o = opts || {};
  const horizon = Math.max(1, Math.min(60, Number(o.horizon) || 14));
  const lookback = Math.max(28, Math.min(180, Number(o.lookback) || 84));
  const today = o.today || new Date().toISOString().slice(0, 10);
  const from = addDays(today, -lookback);

  const series = await buildSeries(db, premisesId, from, today);
  const revModel = fitSeries(series.revenue, series.dates, horizon);
  const ordModel = fitSeries(series.orders, series.dates, horizon);
  const revScore = backtest(series.revenue, series.dates, Math.min(14, horizon));

  const days = revModel.forecast.map((f, i) => ({
    date: f.date,
    weekday_name: f.weekday_name,
    revenue: f.qty,
    low: f.low,
    high: f.high,
    orders: ordModel.forecast[i] ? ordModel.forecast[i].qty : 0,
    avg_ticket: ordModel.forecast[i] && ordModel.forecast[i].qty > 0
      ? round2(f.qty / ordModel.forecast[i].qty) : 0
  }));

  const total = days.reduce((s, d) => s + d.revenue, 0);

  return {
    premises_id: premisesId,
    generated_for: today,
    horizon_days: horizon,
    method: revModel.method,
    confidence: revModel.confidence,
    weekday_index: revModel.weekday_index,
    trend_per_day: revModel.trend,
    projected_total: round2(total),
    projected_orders: round2(days.reduce((s, d) => s + d.orders, 0)),
    projected_avg_ticket: days.reduce((s, d) => s + d.orders, 0) > 0
      ? round2(total / days.reduce((s, d) => s + d.orders, 0)) : 0,
    accuracy: revScore,
    days
  };
}

/**
 * Prep list: explode tomorrow's item forecast through the recipe book so the
 * kitchen knows how much chicken, dough and cheese to pull, not how many
 * burgers to hope for.
 */
async function prepList(db, premisesId, opts) {
  const o = opts || {};
  const today = o.today || new Date().toISOString().slice(0, 10);
  const target = o.date || addDays(today, 1);

  const demand = await demandForecast(db, premisesId, { horizon: Math.max(1, dayDiff(today, target) + 1), today });

  const recipes = await db.prepare(
    `SELECT r.*, m.name AS item_name FROM recipes r
     JOIN menu_items m ON m.id = r.menu_item_id
     WHERE r.premises_id = ? AND r.active = 1`
  ).all(premisesId);
  const recipeByItem = new Map(recipes.map((r) => [Number(r.menu_item_id), r]));

  const linesByRecipe = new Map();
  for (const r of recipes) {
    linesByRecipe.set(r.id, await db.prepare('SELECT * FROM recipe_lines WHERE recipe_id = ?').all(r.id));
  }

  const components = new Map(); // component id -> {name, qty, unit, cost, sources[]}
  const sellables = [];

  for (const it of demand.items) {
    const day = it.forecast.find((f) => f.date === target);
    if (!day) continue;
    const recipe = recipeByItem.get(it.menu_item_id);
    sellables.push({
      menu_item_id: it.menu_item_id,
      name: it.name,
      qty: day.qty,
      low: day.low,
      high: day.high,
      has_recipe: !!recipe
    });
    if (!recipe) continue;

    const yieldQty = Number(recipe.yield_qty) || 1;
    const waste = 1 + (Number(recipe.wastage_pct) || 0) / 100;
    for (const l of linesByRecipe.get(recipe.id) || []) {
      const need = (day.qty / yieldQty) * Number(l.qty) * waste;
      const key = Number(l.component_item_id);
      const cur = components.get(key) || {
        menu_item_id: key,
        name: l.name,
        unit: l.unit || 'unit',
        qty: 0,
        sources: []
      };
      cur.qty += need;
      cur.sources.push({ item: it.name, for_qty: day.qty, qty: round2(need) });
      components.set(key, cur);
    }
  }

  const compList = [...components.values()]
    .map((c) => ({ ...c, qty: round2(c.qty) }))
    .sort((a, b) => b.qty - a.qty);

  return {
    premises_id: premisesId,
    for_date: target,
    generated_for: today,
    accuracy: demand.accuracy,
    sellables: sellables.sort((a, b) => b.qty - a.qty),
    components: compList,
    note: compList.length
      ? 'Component quantities include each recipe\'s wastage allowance.'
      : 'No recipes defined yet - add them under Recipes & Variance to get a component prep list.'
  };
}

module.exports = {
  fitSeries,
  backtest,
  buildSeries,
  demandForecast,
  revenueForecast,
  prepList,
  addDays,
  dayDiff,
  weekdayOf,
  WEEKDAY_NAMES
};

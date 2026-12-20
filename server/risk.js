'use strict';

/* ==================================================================== */
/* TIL v6 - fraud & anomaly detection engine                            */
/*                                                                      */
/* Ten rules run over a rolling window of real transactions. Each hit   */
/* carries a severity, a 0-100 weight and a dedupe key so re-scanning   */
/* the same window never duplicates a finding. Per-operator risk scores */
/* are volume-aware: a cashier with 400 sales and 12 voids is treated   */
/* differently from one with 9 sales and 3 voids.                       */
/*                                                                      */
/* Everything is computed from the database. No black box, no cloud.    */
/* ==================================================================== */

const RULES = {
  void_rate: {
    label: 'Void rate above tolerance',
    weight: 22,
    why: 'Voided sales remove money from the drawer after the customer has left. A rate well above the store norm is the classic signature of a till skimming a few bills a shift.'
  },
  discount_abuse: {
    label: 'Discount concentration',
    weight: 18,
    why: 'One operator giving away far more discount than their colleagues, on their own sales, is either training, generosity with the owner\'s money, or collusion with a regular.'
  },
  refund_spike: {
    label: 'Refund spike',
    weight: 20,
    why: 'A day with refunds several times the normal level is worth reading the reason codes for.'
  },
  cash_variance: {
    label: 'Repeated cash variance',
    weight: 20,
    why: 'One short drawer is a mistake. Two or more in a month, always short, is a pattern.'
  },
  off_hours: {
    label: 'Sales outside trading hours',
    weight: 14,
    why: 'Transactions rung when the store is shut usually mean a back-dated sale, a training sale that was never voided, or a till left signed in.'
  },
  duplicate_burst: {
    label: 'Duplicate-looking sales',
    weight: 16,
    why: 'Identical baskets at identical totals seconds apart are either a split bill or the same customer charged twice. Both need a human to look.'
  },
  high_void_value: {
    label: 'Large single void',
    weight: 16,
    why: 'A single void worth several times the average ticket is the highest-value version of the same trick.'
  },
  zero_price_lines: {
    label: 'Zero-priced lines',
    weight: 18,
    why: 'Items rung at zero are stock that left the building with no money attached.'
  },
  no_sale_drawer: {
    label: 'No-sale drawer opens',
    weight: 12,
    why: 'The drawer opening without a sale is legitimate for change. A dozen a shift is not.'
  },
  manual_price_override: {
    label: 'Price below menu',
    weight: 14,
    why: 'Lines sold under the menu price without a matching discount record.'
  }
};

const SEVERITY_ORDER = { low: 1, medium: 2, high: 3, critical: 4 };

function severityFor(score) {
  if (score >= 80) return 'critical';
  if (score >= 60) return 'high';
  if (score >= 35) return 'medium';
  return 'low';
}

function round2(n) { return Math.round((Number(n) + Number.EPSILON) * 100) / 100; }

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00Z');
  return new Date(d.getTime() + n * 86400000).toISOString().slice(0, 10);
}

/**
 * Run every rule for one premises.
 *
 * @param {object} db
 * @param {number} premisesId
 * @param {object} [opts] { days, today, minVoids, voidRate, discountPct }
 * @returns {{events:Array, operators:Array, summary:object}}
 */
async function scan(db, premisesId, opts) {
  const o = opts || {};
  const days = Math.max(1, Math.min(180, Number(o.days) || 30));
  const today = o.today || new Date().toISOString().slice(0, 10);
  const from = addDays(today, -days + 1);
  const minVoids = o.minVoids == null ? 3 : Number(o.minVoids);
  const voidRateLimit = o.voidRate == null ? 0.08 : Number(o.voidRate);
  const discountLimit = o.discountPct == null ? 6 : Number(o.discountPct);

  const events = [];
  const push = (e) => {
    const score = Math.max(1, Math.min(100, Math.round(e.score)));
    events.push({
      rule: e.rule,
      rule_label: (RULES[e.rule] || {}).label || e.rule,
      severity: e.severity || severityFor(score),
      score,
      premises_id: premisesId,
      user_id: e.user_id == null ? null : Number(e.user_id),
      username: e.username || null,
      shift_id: e.shift_id == null ? null : Number(e.shift_id),
      detail: e.detail,
      amount: e.amount == null ? null : round2(e.amount),
      evidence: e.evidence || null,
      dedupe_key: e.dedupe_key
    });
  };

  /* ------------------------- store baselines ------------------------- */

  const store = await db.prepare(
    `SELECT COUNT(*) AS orders,
            COALESCE(SUM(total),0) AS revenue,
            COALESCE(AVG(total),0) AS avg_ticket,
            COALESCE(SUM(discount),0) AS discount,
            COALESCE(SUM(refunded),0) AS refunded
     FROM orders WHERE premises_id = ? AND biz_date BETWEEN ? AND ?`
  ).get(premisesId, from, today);

  const storeDiscountPct = store.revenue > 0 ? (store.discount / store.revenue) * 100 : 0;

  /* --------------------------- per operator -------------------------- */

  const ops = await db.prepare(
    `SELECT u.id, u.username, u.full_name,
            COUNT(o.id) AS orders,
            COALESCE(SUM(o.total),0) AS revenue,
            COALESCE(SUM(o.discount),0) AS discount,
            COALESCE(SUM(o.refunded),0) AS refunded,
            SUM(CASE WHEN o.status = 'void' THEN 1 ELSE 0 END) AS voids,
            COALESCE(SUM(CASE WHEN o.status = 'void' THEN o.total ELSE 0 END),0) AS void_value,
            COALESCE(MAX(CASE WHEN o.status = 'void' THEN o.total ELSE 0 END),0) AS biggest_void,
            SUM(CASE WHEN o.biz_hour < 5 OR o.biz_hour >= 23 THEN 1 ELSE 0 END) AS off_hours
     FROM orders o JOIN users u ON u.id = o.operator_id
     WHERE o.premises_id = ? AND o.biz_date BETWEEN ? AND ?
     GROUP BY u.id`
  ).all(premisesId, from, today);

  for (const r of ops) {
    const n = Number(r.orders) || 0;
    if (!n) continue;

    /* 1. void rate */
    const voids = Number(r.voids) || 0;
    const vRate = voids / n;
    if (voids >= minVoids && vRate > voidRateLimit) {
      const excess = (vRate - voidRateLimit) / voidRateLimit; // 0..n
      push({
        rule: 'void_rate',
        score: RULES.void_rate.weight * Math.min(3, 1 + excess),
        user_id: r.id, username: r.username,
        detail: `${voids} voids out of ${n} sales (${(vRate * 100).toFixed(1)}%, tolerance ${(voidRateLimit * 100).toFixed(0)}%) worth ${round2(r.void_value).toFixed(2)}`,
        amount: r.void_value,
        evidence: { voids, orders: n, rate_pct: round2(vRate * 100), value: round2(r.void_value) },
        dedupe_key: `void_rate|${premisesId}|${r.id}|${today}|${voids}`
      });
    }

    /* 2. discount concentration */
    const discPct = Number(r.revenue) > 0 ? (Number(r.discount) / Number(r.revenue)) * 100 : 0;
    if (discPct > discountLimit && discPct > storeDiscountPct * 2 && n >= 5) {
      push({
        rule: 'discount_abuse',
        score: RULES.discount_abuse.weight * Math.min(2.5, 1 + (discPct - discountLimit) / 10),
        user_id: r.id, username: r.username,
        detail: `${discPct.toFixed(1)}% of this operator's takings were discounted vs ${storeDiscountPct.toFixed(1)}% store-wide`,
        amount: r.discount,
        evidence: { operator_pct: round2(discPct), store_pct: round2(storeDiscountPct), value: round2(r.discount) },
        dedupe_key: `discount_abuse|${premisesId}|${r.id}|${today}`
      });
    }

    /* 7. large single void */
    const avgTicket = Number(store.avg_ticket) || 0;
    if (Number(r.biggest_void) > Math.max(20, avgTicket * 3)) {
      push({
        rule: 'high_void_value',
        score: RULES.high_void_value.weight * Math.min(2, Number(r.biggest_void) / Math.max(1, avgTicket * 3)),
        user_id: r.id, username: r.username,
        detail: `A single void of ${round2(r.biggest_void).toFixed(2)} against an average ticket of ${round2(avgTicket).toFixed(2)}`,
        amount: r.biggest_void,
        evidence: { void_value: round2(r.biggest_void), avg_ticket: round2(avgTicket) },
        dedupe_key: `high_void_value|${premisesId}|${r.id}|${today}|${round2(r.biggest_void)}`
      });
    }

    /* 5. off-hours selling */
    const off = Number(r.off_hours) || 0;
    if (off >= 2) {
      push({
        rule: 'off_hours',
        score: RULES.off_hours.weight * Math.min(2, off / 2),
        user_id: r.id, username: r.username,
        detail: `${off} sale(s) rung between 23:00 and 05:00`,
        amount: null,
        evidence: { count: off },
        dedupe_key: `off_hours|${premisesId}|${r.id}|${today}|${off}`
      });
    }
  }

  /* ---------------------- refund spike (per day) --------------------- */

  const refundDays = await db.prepare(
    `SELECT biz_date, COUNT(*) AS n, COALESCE(SUM(refunded),0) AS value
     FROM orders WHERE premises_id = ? AND biz_date BETWEEN ? AND ? AND refunded > 0
     GROUP BY biz_date ORDER BY biz_date`
  ).all(premisesId, from, today);

  if (refundDays.length >= 4) {
    const vals = refundDays.map((d) => Number(d.value));
    const avg = vals.reduce((s, v) => s + v, 0) / vals.length;
    for (const d of refundDays) {
      if (Number(d.value) > Math.max(20, avg * 3)) {
        push({
          rule: 'refund_spike',
          score: RULES.refund_spike.weight * Math.min(2.5, Number(d.value) / Math.max(1, avg * 3)),
          detail: `${round2(d.value).toFixed(2)} refunded on ${d.biz_date} across ${d.n} order(s) - normal day is ${round2(avg).toFixed(2)}`,
          amount: d.value,
          evidence: { date: d.biz_date, refunds: round2(d.value), daily_average: round2(avg) },
          dedupe_key: `refund_spike|${premisesId}|${d.biz_date}`
        });
      }
    }
  }

  /* --------------------- cash variance per operator ------------------ */

  const shifts = await db.prepare(
    `SELECT s.id, s.operator_id, s.variance, s.expected_cash, s.closed_at, u.username
     FROM shifts s JOIN users u ON u.id = s.operator_id
     WHERE s.premises_id = ? AND s.status = 'closed' AND s.biz_date BETWEEN ? AND ?
       AND s.variance IS NOT NULL`
  ).all(premisesId, from, today);

  const varByOp = new Map();
  for (const s of shifts) {
    const expected = Number(s.expected_cash) || 0;
    const variance = Number(s.variance) || 0;
    if (expected < 5) continue;
    const pct = Math.abs(variance) / expected * 100;
    if (pct < 2 && Math.abs(variance) < 2) continue;
    const cur = varByOp.get(s.operator_id) || { username: s.username, count: 0, total: 0, shifts: [] };
    cur.count += 1;
    cur.total += variance;
    cur.shifts.push({ shift_id: s.id, variance: round2(variance), expected: round2(expected) });
    varByOp.set(s.operator_id, cur);
  }
  for (const [opId, v] of varByOp) {
    if (v.count < 2) continue;
    const short = v.total < 0;
    push({
      rule: 'cash_variance',
      score: RULES.cash_variance.weight * Math.min(2.5, v.count / 2) * (short ? 1.2 : 0.8),
      user_id: opId, username: v.username,
      detail: `${v.count} cash-ups off by more than 2% (${short ? 'net short' : 'net over'} ${Math.abs(round2(v.total)).toFixed(2)})`,
      amount: v.total,
      evidence: { count: v.count, net: round2(v.total), shifts: v.shifts.slice(0, 8) },
      dedupe_key: `cash_variance|${premisesId}|${opId}|${today}|${v.count}`
    });
  }

  /* ----------------------- duplicate-looking sales ------------------- */

  const dupes = await db.prepare(
    `SELECT a.id, a.ref, a.total, a.created_at, a.operator_id, u.username,
            (SELECT COUNT(*) FROM order_items x WHERE x.order_id = a.id) AS lines
     FROM orders a JOIN users u ON u.id = a.operator_id
     WHERE a.premises_id = ? AND a.biz_date BETWEEN ? AND ? AND a.status != 'void'
       AND EXISTS (
         SELECT 1 FROM orders b
         WHERE b.premises_id = a.premises_id AND b.id != a.id AND b.status != 'void'
           AND ABS(b.total - a.total) < 0.01
           AND ABS(EXTRACT(EPOCH FROM CAST(b.created_at AS timestamptz)) - EXTRACT(EPOCH FROM CAST(a.created_at AS timestamptz))) <= 120
           AND (SELECT COUNT(*) FROM order_items y WHERE y.order_id = b.id) =
               (SELECT COUNT(*) FROM order_items x WHERE x.order_id = a.id)
       )
     ORDER BY a.created_at`
  ).all(premisesId, from, today);

  const dupeByOp = new Map();
  for (const d of dupes) {
    const cur = dupeByOp.get(d.operator_id) || { username: d.username, refs: [], value: 0 };
    cur.refs.push(d.ref);
    cur.value += Number(d.total) || 0;
    dupeByOp.set(d.operator_id, cur);
  }
  for (const [opId, v] of dupeByOp) {
    push({
      rule: 'duplicate_burst',
      score: RULES.duplicate_burst.weight * Math.min(2, v.refs.length / 2),
      user_id: opId, username: v.username,
      detail: `${v.refs.length} sale(s) matched another basket at the same total within two minutes`,
      amount: v.value,
      evidence: { refs: v.refs.slice(0, 10) },
      dedupe_key: `duplicate_burst|${premisesId}|${opId}|${today}|${v.refs.length}`
    });
  }

  /* -------------------------- zero-price lines ----------------------- */

  const zero = await db.prepare(
    `SELECT o.operator_id, u.username, COUNT(*) AS n, COALESCE(SUM(oi.qty),0) AS qty
     FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN users u ON u.id = o.operator_id
     WHERE o.premises_id = ? AND o.biz_date BETWEEN ? AND ? AND oi.unit_price <= 0
       AND o.status != 'void'
     GROUP BY o.operator_id, u.username`
  ).all(premisesId, from, today);

  for (const z of zero) {
    if (Number(z.n) < 2) continue;
    push({
      rule: 'zero_price_lines',
      score: RULES.zero_price_lines.weight * Math.min(2, Number(z.n) / 3),
      user_id: z.operator_id, username: z.username,
      detail: `${z.n} line(s) rung at zero price (${z.qty} unit(s))`,
      amount: null,
      evidence: { lines: z.n, units: z.qty },
      dedupe_key: `zero_price_lines|${premisesId}|${z.operator_id}|${today}|${z.n}`
    });
  }

  /* ----------------------- price below menu -------------------------- */

  const under = await db.prepare(
    `SELECT o.operator_id, u.username, COUNT(*) AS n, COALESCE(SUM(oi.line_total),0) AS value
     FROM order_items oi
     JOIN orders o ON o.id = oi.order_id
     JOIN users u ON u.id = o.operator_id
     JOIN menu_items m ON m.id = oi.menu_item_id
     WHERE o.premises_id = ? AND o.biz_date BETWEEN ? AND ? AND o.status != 'void'
       AND oi.unit_price > 0 AND oi.unit_price < m.price - 0.005
       AND COALESCE(o.promo_code,'') = '' AND COALESCE(o.discount,0) = 0
     GROUP BY o.operator_id, u.username`
  ).all(premisesId, from, today);

  for (const u of under) {
    if (Number(u.n) < 2) continue;
    push({
      rule: 'manual_price_override',
      score: RULES.manual_price_override.weight * Math.min(2, Number(u.n) / 3),
      user_id: u.operator_id, username: u.username,
      detail: `${u.n} line(s) sold below menu price with no discount or promo recorded`,
      amount: u.value,
      evidence: { lines: u.n, value: round2(u.value) },
      dedupe_key: `manual_price_override|${premisesId}|${u.operator_id}|${today}|${u.n}`
    });
  }

  /* ------------------------ no-sale drawer opens --------------------- */

  const noSale = await db.prepare(
    `SELECT user_id, COUNT(*) AS n FROM cash_movements
     WHERE premises_id = ? AND kind = 'no_sale' AND substr(at,1,10) BETWEEN ? AND ?
     GROUP BY user_id`
  ).all(premisesId, from, today);

  for (const ns of noSale) {
    if (Number(ns.n) < 8) continue;
    const u = await db.prepare('SELECT username FROM users WHERE id = ?').get(ns.user_id);
    push({
      rule: 'no_sale_drawer',
      score: RULES.no_sale_drawer.weight * Math.min(2, Number(ns.n) / 8),
      user_id: ns.user_id, username: u ? u.username : null,
      detail: `${ns.n} no-sale drawer opens in ${days} days`,
      amount: null,
      evidence: { count: ns.n },
      dedupe_key: `no_sale_drawer|${premisesId}|${ns.user_id}|${today}|${ns.n}`
    });
  }

  /* ---------------------------- scoring ------------------------------ */

  const byOperator = new Map();
  for (const e of events) {
    const key = e.user_id == null ? 'store' : e.user_id;
    const cur = byOperator.get(key) || {
      user_id: e.user_id, username: e.username, score: 0, events: 0, amount: 0, rules: []
    };
    // Diminishing returns: the worst finding dominates, the rest add less.
    cur.score = Math.min(100, cur.score + e.score * (cur.events === 0 ? 1 : 0.45));
    cur.events += 1;
    cur.amount += Number(e.amount) || 0;
    cur.rules.push(e.rule);
    byOperator.set(key, cur);
  }

  const operators = [...byOperator.values()]
    .map((v) => ({
      ...v,
      score: Math.round(v.score),
      severity: severityFor(v.score),
      amount: round2(v.amount)
    }))
    .sort((a, b) => b.score - a.score);

  events.sort((a, b) => (SEVERITY_ORDER[b.severity] - SEVERITY_ORDER[a.severity]) || (b.score - a.score));

  const summary = {
    window_days: days,
    from,
    to: today,
    findings: events.length,
    critical: events.filter((e) => e.severity === 'critical').length,
    high: events.filter((e) => e.severity === 'high').length,
    medium: events.filter((e) => e.severity === 'medium').length,
    low: events.filter((e) => e.severity === 'low').length,
    value_at_risk: round2(events.reduce((s, e) => s + (Number(e.amount) || 0), 0)),
    store_risk: operators.length ? operators[0].score : 0,
    orders_scanned: Number(store.orders) || 0,
    revenue_scanned: round2(store.revenue),
    store_discount_pct: round2(storeDiscountPct),
    rules_run: Object.keys(RULES).length
  };

  return { events, operators, summary, rulebook: RULES };
}

/**
 * Persist findings, skipping anything already recorded (dedupe_key).
 * @returns {Array} the newly inserted rows
 */
async function persist(db, premisesId, events, nowISO) {
  const ins = db.prepare(
    `INSERT OR IGNORE INTO risk_events
       (at, premises_id, user_id, username, shift_id, rule, severity, score, detail, amount, evidence, dedupe_key, status)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?, 'open')`
  );
  const inserted = [];
  const tx = db.transaction(async () => {
    for (const e of events) {
      const info = await ins.run(
        nowISO, premisesId, e.user_id, e.username, e.shift_id, e.rule,
        e.severity, e.score, e.detail, e.amount,
        e.evidence ? JSON.stringify(e.evidence) : null, e.dedupe_key
      );
      if (info.changes) inserted.push({ ...e, id: info.lastInsertRowid });
    }
  });
  await tx();
  return inserted;
}

module.exports = { RULES, scan, persist, severityFor };

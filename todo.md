# TIL v6 — "2027 Readiness" build plan

## 1. Foundations
- [x] `server/events.js` — in-process event bus + SSE hub (per-premises + role scoping)
- [x] `server/schema6.js` — additive migration (recipes, stock counts, price rules, devices,
      risk events, notifications, fiscal numbering, audit hash chain, forecast cache)
- [x] Wire schema6 into `server/db.js`

## 2. Intelligence engines
- [x] `server/forecast.js` — weekday-seasonal demand model, damped trend, backtested MAPE,
      confidence bands, prep list from recipes
- [x] `server/risk.js` — 10-rule fraud/anomaly detector with weighted risk score + dedupe
- [x] `server/chain.js` — tamper-evident audit hash chain + seals

## 3. API
- [x] `server/api6.js` — forecast, risk, recipes, variance, stock counts, compliance
      (audit chain verify + fiscal sequence), devices, price rules, notifications, live SSE
- [x] Patch `server/index.js` — hash-chained audit, register api6, health → v6
- [x] Patch `server/api3.js` — dynamic pricing at checkout, fiscal no + live emit after sale,
      refund/kitchen emits
- [x] Patch `server/index.js` menu routes — persist cost / track_stock / sku / is_component
      (v5 silently dropped them, which broke recipe food cost)

## 4. Front end
- [x] `public/v6.css` — intelligence tiles, heat bars, risk chips, live pulse
- [x] `public/v6.js` — Intelligence, Recipes & Variance, Devices, Compliance tabs + live feed
- [x] `public/index.html` — nav items, asset tags, version bump

## 5. Verify
- [x] `node --check` every touched file — all 10 pass
- [x] Fresh DB boot + full smoke test script (login → premises → sale → every v6 endpoint)
      → 72 passed, 0 failed
- [x] Isolation re-test (manager cannot read another premises) — 6 assertions inside the smoke run
- [x] Browser pass over all four new screens + recipe / blind-count / components modals
- [x] README v6 section — §10 "The v6 readiness layer" (13 subsections), API table, data model,
      file tree, verification block, package.json → 6.0.0

## 6. Fixes found during verification
- [x] variance: `r` → `rec` ReferenceError in theoretical-usage loop
- [x] seal ordering: audit the seal row before sealing so the checkpoint sits on the true head
- [x] `seal_intact` added — a seal stays valid after new rows are appended
- [x] `soldWithout` SQL: exclude items that DO have a recipe (was reporting false positives)
- [x] smoke: heartbeat must send `premises_id`; corrected theoretical-usage arithmetic to
      `12 × 2 × 1.05 = 25.2`
- [x] Intelligence screen: admin defaults to the busiest store today, choice remembered
- [x] Recipe modal: hide menu items that already have a recipe

# TIL v3 — "2026 Platform" build plan

## 1. Business verticals (support every business)
- [ ] `server/verticals.js` — 14 verticals (QSR, restaurant, café, bakery, grocery, butchery, pharmacy, liquor, salon, hardware, fuel, fashion, electronics, laundry) each with catalogue + tax/service/order-type defaults
- [ ] Schema: `premises.business_type, currency, tax_rate, tax_inclusive, service_charge_rate, receipt_footer, table_count, order_types`
- [ ] Premises create/edit accepts vertical + tax + currency

## 2. Schema v3 migration (additive, no data loss)
- [ ] `order_payments` (split tenders), `customers`, `stock_movements`, `promotions`, `cash_movements`, `time_clock`, `api_keys`, `webhooks`
- [ ] New order columns: order_type, table_no, customer_id, tax_amount, service_charge, delivery_fee, rider, refunded, promo_code, loyalty_earned
- [ ] New menu columns: sku, cost, stock_qty, low_stock_at, track_stock, modifiers

## 3. Backend API
- [ ] `server/api3.js` — register(app, ctx) module
- [ ] GET /api/verticals (public), GET /api/config/:premisesId (public subset)
- [ ] POST /api/orders v3: order types, tables, split payments, promo codes, tax, service charge, loyalty, stock decrement
- [ ] POST /api/orders/:id/refund (full/partial)
- [ ] Customers CRUD + lookup by phone
- [ ] Inventory: stock adjust, restock, low-stock list, movements
- [ ] Promotions CRUD + validate
- [ ] Cash movements + X-report + Z-report
- [ ] Time clock in/out + attendance list
- [ ] GET /api/insights/tiles — advanced KPI tiles w/ deltas + sparklines
- [ ] GET /api/insights/reports — category, staff, product margin, hourly heat
- [ ] API keys + webhooks (admin)
- [ ] Health endpoint → version 3

## 4. Frontend
- [ ] `public/v3.js` — tile dashboard, order-type/tables, split pay, promo, customers, inventory, cash, attendance, reports, settings
- [ ] `public/v3.css` — tile grid, sparklines, chips, steppers
- [ ] index.html: load v3 assets, add nav items
- [ ] Receipt: tax, service charge, loyalty, order type, table

## 5. PWA
- [ ] manifest.webmanifest + sw.js + icons

## 6. Verify
- [ ] node --check all files
- [ ] Fresh DB boot, create premises per vertical, sell with split pay + promo
- [ ] Isolation re-test (manager cannot see other premises)
- [ ] README + commit + push

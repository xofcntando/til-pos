# TIL v2 — build tracker

## Backend
- [x] Schema v2 with invoice_token + kitchen_status, PRAGMA user_version migration
- [x] Remove all fake premises; seed ONLY admin Ntando / mods
- [x] Hard premises isolation (scope from session, not query param)
- [x] Login rate limiting + security headers + CSP
- [x] Admin: create/edit premises (+ brand menu template)
- [x] Admin/manager: create/edit users, reset secrets (role-aware PIN vs password)
- [x] Menu item CRUD per premises
- [x] Kitchen API: live orders + status bump
- [x] Invoice: token per order + printable 80mm page

## Frontend
- [x] 5 themes + picker (persisted per user)
- [x] Login tabs: Till | Kitchen
- [x] Kitchen display screen (3 columns, 10s polling)
- [x] Back office: Premises, Staff, Menu management forms
- [x] Print invoice button + copy printer link
- [x] Empty-state onboarding for first premises

## Fixes found during testing
- [x] Duplicate theme toast (double mountThemePickers)
- [x] Role-aware secret label not syncing (added syncSecretField)
- [x] Reset button label/behaviour now role-aware (PIN vs password)

## Ship
- [x] Test full flow in browser (sale, invoice, kitchen, back office, themes, isolation)
- [x] Update README
- [x] Commit + push

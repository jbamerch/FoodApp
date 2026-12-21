# FoodApp Architecture & Rebuild Plan (Aligned with JKMart)

## 1. Decision: Mirror JKMart's Architecture
Rebuilding FoodApp on **JKMart's exact stack** is the strongest choice here:
- One familiar repo/deployment pattern across your apps (local Docker build → Docker Hub → Unraid Compose).
- **MySQL 8.0** matches the legacy database engine, making menu/category migration straightforward.
- Zero CodeCanyon bloat, zero EOL Laravel 9 / PHP 8.0 debt, and full ownership of auth & security.
- Single monolith container (`app`) + `db` + `backup_db` sidecar — easy to back up, roll back, and maintain.

### Recommended Small Improvements Over JKMart Template
1. **Use `node:22-alpine` (or `node:20-alpine`)** instead of `node:18-alpine` (Node 18 is EOL).
2. **Default-deny auth middleware:** Mount JWT verification + RBAC permission checks at the router level (`/api/admin/*`, `/admin/*`), never per-method opt-in.
3. **Stripe Webhook Safety:** Mount `express.raw({ type: 'application/json' })` on `/api/webhooks/stripe` *before* `express.json()` so webhook signatures verify cleanly.
4. **Live KDS / OSS Updates:** Use **Server-Sent Events (SSE)** (native to Express, zero extra containers) or short polling for instant kitchen & order-status screen updates.
5. **Upload Storage:** Mount a persistent volume (`/usr/src/app/public/uploads` → `/mnt/user/data/foodapp-uploads`) on Unraid, **never** storing backups or `.env` inside `public/`.
6. **Env-based Secrets:** Store Stripe, SMTP, Twilio/SMS, and `JWT_SECRET` in environment variables (never plaintext in DB or committed to Git).
7. **Money as Integer Cents or `DECIMAL(10,2)`:** Use `DECIMAL(10,2)` (or integer cents) consistently in MySQL; snapshot item prices & addresses on every order.

---

## 2. Target Folder Structure (Mirrors JKMart)
```text
FoodApp/
├── index.js                  # Express 5 entry, middleware, routes, SSE, cron startup
├── package.json              # start, build:css, migrate:latest, migrate:rollback, migrate:make
├── knexfile.js               # MySQL2 Knex config (production + development)
├── tailwind.config.js        # Scans ./views/**/*.ejs and ./public/js/**/*.js
├── Dockerfile                # node:22-alpine; compiles Tailwind & prunes devDeps
├── .dockerignore
├── docker-compose.yml        # Local dev (app + mysql:8.0 + backup_db)
├── Unraid_compose.yml        # Prod Unraid stack (pulls from Docker Hub)
├── .env.example
├── config/
│   ├── db.js                 # mysql2/promise pool
│   └── permissions.js        # 8 roles + granular permission registry
├── routes/
│   ├── web.js                # EJS page routes (storefront, table QR, admin, POS, KDS, OSS)
│   ├── auth.js               # /api/auth/*
│   ├── storefront.js         # /api/menu, /api/cart, /api/orders, /api/coupons, etc.
│   ├── table.js              # /api/table/* (QR dine-in ordering)
│   ├── admin.js              # /api/admin/* (router-level JWT + RBAC)
│   ├── kitchen.js            # /api/kds/*, /api/oss/*, SSE stream
│   ├── delivery.js           # /api/delivery/*
│   └── webhooks.js           # /api/webhooks/stripe (raw body)
├── controllers/              # Route handlers
├── middleware/               # JWT protect, RBAC guard, rate limits, error handler
├── services/                 # Stripe, email/SMTP, SMS/OTP, QR codes, receipts, cron
├── utils/                    # Pricing/tax/coupon calculators, validators
├── migrations/               # Additive, idempotent Knex migrations (hasTable/hasColumn)
├── seeds/                    # Roles, permissions, default settings, sample menu
├── scripts/
│   ├── wait-for-db.sh        # Waits for MySQL port before migrate + start
│   └── import-legacy.js      # One-time menu/category import helper (optional)
├── src/
│   └── tailwind.input.css
├── views/                    # EJS: storefront/, table/, admin/, pos/, kds/, oss/, partials/
├── public/
│   ├── css/tailwind.css
│   ├── js/
│   ├── icons/
│   ├── manifest.json
│   └── sw.js
└── docs/                     # Audit, feature spec, schema, architecture plan
```

---

## 3. Clean Database Plan (~26–30 Tables vs. Legacy 55)
Keep MySQL 8.0 and consolidate down to only what FoodApp needs:
- **Catalog:** `branches`, `item_categories`, `items`, `item_attributes`, `item_variations`, `item_extras`, `item_addons`, `taxes`
- **Ordering:** `orders`, `order_items`, `order_addresses`, `order_coupons`, `transactions`
- **Operations:** `dining_tables`, `time_slots`, `kiosk_machines` (optional)
- **Users & Auth:** `users`, `addresses`, `roles`, `permissions`, `role_permissions`, `otps`, `password_resets`
- **Marketing & CMS:** `coupons`, `offers`, `offer_items`, `sliders`, `pages`, `subscribers`, `settings`

Explicitly **dropped:** `addons` (CodeCanyon license), `pesapals`, 19 unused payment gateway configs, `media` polymorphic bloat, `menus`/`menu_sections`/`menu_templates` over-engineering.

---

## 4. Phased Build Plan

| Phase | Goal | Deliverable |
|---|---|---|
| **Phase 1 — Scaffold & Foundation** | Working JKMart-style repo running locally in Docker | `Dockerfile`, `docker-compose.yml`, `Unraid_compose.yml`, `wait-for-db.sh`, Express 5, Knex, initial migrations, JWT auth + RBAC |
| **Phase 2 — Menu & Storefront** | Customers can browse & customize dishes | Admin menu CRUD (categories, items, variations, extras, addons), image uploads, customer storefront UI (inspired by `DESIGN.md`) |
| **Phase 3 — Ordering & Payments** | End-to-end online checkout works | Cart, delivery/pickup + time slots, addresses, coupons/offers, tax/totals calculator, Stripe checkout + webhook + order history |
| **Phase 4 — Restaurant Operations** | Staff can run the restaurant live | Admin order manager, Kitchen Display System (KDS + SSE), Order Status Screen (OSS), POS checkout, QR Dining Table ordering |
| **Phase 5 — Extras & Reporting** | Parity with the features you actually use | Sales/items reports (CSV/PDF), delivery driver view, email/SMS notifications, CMS pages, newsletter |
| **Phase 6 — Migrate & Deploy to Unraid** | Go live cleanly | Optional legacy menu/category import, build & push Docker image to Docker Hub, deploy `Unraid_compose.yml`, verify `backup_db` sidecar |

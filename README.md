# FoodApp

Multi-branch, multi-language restaurant pickup ordering & operations platform built on the **JKMart** deployment pattern (**Node.js 22 + Express 5 + EJS + Tailwind v3 + MySQL 8.0 + Knex + Docker/Unraid**).

## Key Features
- **Pickup-First Customer Storefront & PWA** (`/`, `/menu`, `/checkout`, `/order/:orderNumber`, `/account`)
  - Branch selector, category filter, search, dietary badges (`VEG`, `VEGAN`, `NON-VEG`)
  - Item customization (variations, extras, notes) + persistent cart
  - Promo coupon validation & **server-side pricing** (never trusts client totals)
  - Mixed payments: **Stripe Checkout (+ verified webhook)**, **PayPal**, and **Pay at Pickup**
  - Real-time order status tracker via **Server-Sent Events (SSE)**
- **Multi-Language (`en`, `hi`, `pa`)** — switcher in navbar + translation tables for categories & items
- **Multi-Branch** — branch CRUD, branch-specific item price overrides & availability, branch-scoped orders/KDS/POS
- **Restaurant Operations Portal (Default-Deny JWT + RBAC)**
  - `/admin` — Dashboard KPIs
  - `/admin/orders` — Live orders queue (SSE), status & payment toggles
  - `/admin/pos` — Touch-friendly in-store POS
  - `/admin/kds` — Live Kitchen Display System (KDS)
  - `/admin/oss` — Public TV Order Status Screen (`Preparing` / `Ready for Pickup`)
  - `/admin/menu` — Multi-language categories, items, extras & photo uploads
  - `/admin/branches` — Branch management
  - `/admin/tables` — Dining tables + printable SVG QR codes (`/table/:slug`)
  - `/admin/coupons` — Promo codes CRUD
  - `/admin/staff` — Users & 7-role RBAC manager
  - `/admin/reports` — Sales summary, top items & CSV export
  - `/admin/settings` — Payment method toggles, taxes & CMS pages (`/page/:slug`)

## Build & Deploy (Linux Build Server → Unraid)
```bash
# On Linux build server
cd /path/to/FoodApp
git pull
docker build -t bindujohal/foodapp:test .
docker push bindujohal/foodapp:test

# On Unraid (Docker Compose Manager → Update Stack, or CLI below)
docker compose -f Unraid_compose.yml pull
docker compose -f Unraid_compose.yml up -d
```

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the full deployment process, environment variables, health checks, multi-restaurant setup, and troubleshooting. See `docs/` for the legacy FoodKing v3.5 audit report, full feature spec, database schema notes, and architecture plan.

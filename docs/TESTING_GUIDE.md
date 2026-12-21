# FoodApp End-to-End Testing Guide

Use this checklist to verify every feature after deploying `bindujohal/foodapp:test` on Unraid (or running locally with `docker compose up --build`).

---

## 1. Build, Deploy & Health Check
```bash
# On Linux build server
git pull
docker build -t bindujohal/foodapp:test .
docker push bindujohal/foodapp:test

# On Unraid
docker compose -f Unraid_compose.yml pull
docker compose -f Unraid_compose.yml up -d
docker logs -f foodapp
```
Verify:
- [ ] Logs show `MySQL is up`, migrations & seeds ran cleanly, and `FoodApp listening on port 3003`.
- [ ] Open `http://YOUR_UNRAID_IP:3003/health` → returns `{"status":"ok","service":"foodapp","fulfillment":"pickup"}`.

---

## 2. Security & Auth Checks
- [ ] **Default-deny check (while logged out):** Open `http://YOUR_UNRAID_IP:3003/api/admin/orders` → must return `401 Authentication required`.
- [ ] **Admin login:** Open `/login`, sign in with `DEFAULT_ADMIN_EMAIL` / `DEFAULT_ADMIN_PASSWORD` → redirects to `/admin` with left-sidebar dashboard.
- [ ] **Customer Sign Up with Phone OTP:** Open `/login` in an incognito window → **Create Account** tab → enter a 10-digit phone → click **Send Code** → view the 6-digit OTP in `/admin/settings` → **Recent SMS / Email Logs (Test OTP Viewer)** (when Twilio isn't configured) → enter code & click **Verify** → complete registration → redirects to `/account`.
- [ ] **Cash Dollar Cap Enforcement:** In `/admin/settings` → **Anti-Spam & Cash Payment Rules**, verify **Cash Dollar Cap** (default `60`). Add > \$60 of food to cart → go to `/checkout` → confirm **Pay at Pickup (cash)** is disabled, the amber banner appears, and Stripe/PayPal/Wallet is auto-selected.
- [ ] **No-Show Blocking:** Place an unpaid cash order under the cap → open `/admin/orders` → click **No-Show / Block Cash** → confirm the phone appears in `/admin/settings` → **Blocked Phones (No-Shows)** and that phone can no longer place cash orders.
- [ ] **Admin Store Credit Wallet:** In `/admin/staff`, click **`+ Credit`** on a customer → enter `100` → confirm wallet balance updates and checkout with **Store Credit Wallet** marks the order `PAID` atomically.
- [ ] **Stripe Checkout (LAN Return-URL Fallback)** *(requires `STRIPE_SECRET_KEY` in `.env`)*: Select Card (Stripe) → complete test card `4242...` → returning to `/order/ORD-...?session_id=...` automatically confirms and marks the order `PAID` even without a public webhook.
- [ ] **Forgot Password:** On `/login`, click **Forgot password?**, submit an email → confirms reset code logged in `notification_logs`.
- [ ] **Role isolation:** As a logged-in customer, try visiting `/admin` → returns `403 Access denied`.

---

## 3. Admin Setup (Branches, Menu, Promos & Settings)
Sign in as **Admin** and walk through the left sidebar:
- [ ] **Branches (`/admin/branches`):** Confirm **Main Branch** exists. Click **+ Add Branch**, create a second branch (e.g., *Brampton*), verify it appears on `/` and `/menu`.
- [ ] **Menu (`/admin/menu`):**
  - Confirm seeded **Appetizers / Signature Curries / Tandoori Breads** and dishes appear.
  - Create or edit a category with **EN / HI / PA** names.
  - Create or edit an item: upload a JPG/PNG/WebP photo, set price, dietary type (`veg` / `vegan` / `non_veg`), and add extras (`Extra Raita | 2.50`).
  - Click **Export CSV** → downloads `menu-items.csv`.
  - Click **Sample JSON** → downloads `menu-sample.json`; click **Import JSON** → upload or paste a JSON menu (categories, items, multi-language translations, spice scale / variations, and paid extras) to bulk-upsert the entire menu in one transaction. Click **Export JSON** to back up your live menu anytime.
- [ ] **Coupons (`/admin/coupons`):** Create `SAVE10` (`percentage`, `10`, min order `10`).
- [ ] **Offers, Sliders, Time Slots & Kiosks (`/admin/extras`):**
  - Add an **Offer** (`Weekend Special`, `15%`) and confirm it shows on `/`.
  - Add a **Slider** and confirm it shows on `/`.
  - Add a **Pickup Time Slot** for a branch.
  - Add a **Kiosk Machine** (`KIOSK1`).
- [ ] **Settings (`/admin/settings`):**
  - Toggle **Stripe / PayPal / Pay at Pickup** on/off.
  - Add a tax rule (e.g., `HST`, `13`, `%`).
  - Create a CMS page (`title: About Us`, `slug: about-us`) and visit `/page/about-us`.
- [ ] **Staff & Users (`/admin/staff`):** Create a test **Chef** or **POS Operator** account scoped to a branch.

---

## 4. Customer Storefront & Pickup Ordering
Test in an incognito window (desktop **and** mobile width):
- [ ] **Homepage (`/`):** Hero banner, horizontal **"Our Menu"** categories, **"Featured Items"** cards, active offers/sliders, pickup branch cards, newsletter footer signup, mobile bottom nav bar.
- [ ] **Multi-language Switcher:** Click `EN` / `HI` / `PA` in the top navbar → verify headings, buttons, categories, and dish names translate immediately.
- [ ] **Menu (`/menu`):** Switch branches, filter by category pill, search a dish, click **+ Add**, pick a variation (e.g., Spice Level), check an extra, add a note, and add to cart. Confirm navbar cart total updates.
- [ ] **Checkout (`/checkout`):**
  - Enter name & phone.
  - Apply coupon `SAVE10` → verify discount line appears.
  - Choose **Pay at Pickup** and click **Place Pickup Order** → redirects to `/order/ORD-...` with a 3-digit **Pickup Token**.
- [ ] **Stripe Checkout** *(requires `STRIPE_SECRET_KEY` + `STRIPE_WEBHOOK_SECRET` in `.env`)*: Select Card (Stripe) → redirects to Stripe hosted checkout.
- [ ] **PayPal Checkout** *(requires `PAYPAL_CLIENT_ID` + `PAYPAL_CLIENT_SECRET` in `.env`)*: Select PayPal → redirects to PayPal sandbox/live approval and captures on return.
- [ ] **Store Credit Wallet:** Sign in as customer, confirm balance displays on `/account`, and test **Store Credit Wallet** payment option on `/checkout`.
- [ ] **Printable / PDF Receipt:** On `/order/ORD-...`, click **Print / PDF Receipt** (`/order/ORD-.../receipt`) → verify clean printable layout.

---

## 5. Live Restaurant Operations (SSE Real-Time)
Open **3 tabs side-by-side** (logged in as Admin/Staff):
1. `/admin/orders`
2. `/admin/kds`
3. `/admin/oss`
4. Plus a customer tab on `/order/ORD-...`

Verify:
- [ ] Place a new pickup order (or a **POS** order at `/admin/pos`) → it appears instantly in **Orders Queue** and **KDS** without refreshing.
- [ ] In **KDS**, tap **Accept** → **Start Preparing** → **Mark Ready**.
- [ ] Watch **OSS** (`/admin/oss`) move the pickup token from **Preparing** to **Ready for Pickup** in real time.
- [ ] Watch the customer's `/order/ORD-...` progress bar advance automatically.
- [ ] On `/admin/orders`, toggle the payment badge from **UNPAID** to **PAID**.
- [ ] **Self-Order Kiosk (`/kiosk`):** Add items, tap **Place Pickup Order**, verify token screen and KDS arrival.
- [ ] **QR Table Ordering (`/admin/tables`):** Add a table (`T-01`), verify QR SVG renders, click **Open Menu** (`/table/...`), place an order, verify it hits KDS as `dine_in`.

---

## 6. Reports, Messages & Newsletter
- [ ] **Sales Reports (`/admin/reports`):** Verify order count, gross sales, discounts, net revenue, and top-selling items update; click **Export CSV**.
- [ ] **Customer ↔ Branch Messaging:** As a customer on `/account`, send a message to a branch; reply as Admin on `/admin/extras`; refresh `/account` to see the reply.
- [ ] **Newsletter Subscribers:** Submit an email in the footer form on `/`, confirm it appears under `/admin/extras`, click **Export CSV**.

---

## 7. Quick Troubleshooting
- **Changes not showing after pull?** Make sure you rebuilt & pushed the Docker image (`docker build` + `docker push`) and ran `docker compose -f Unraid_compose.yml pull && up -d` on Unraid.
- **Stripe/PayPal/SMS not actually sending?** Those require live/sandbox credentials in `.env` (`STRIPE_*`, `PAYPAL_*`, `TWILIO_*`). Without them, orders still save cleanly and email/SMS events are recorded in the `notification_logs` table.
- **Inspect DB / logs:** `docker logs foodapp --tail 100` or connect to MySQL on host port `3309`.

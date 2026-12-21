# Feature Specification (Extracted from Legacy FoodKing v3.5 App)

Complete inventory of features discovered across `routes/api.php`, `routes/web.php`, `app/Services/`, `app/Enums/`, and `resources/js/components/`.

---

## 1. User Roles (8 Roles)
Defined in `app/Enums/Role.php` and `database/seeders/RoleTableSeeder.php`:
1. **Admin** — full system control
2. **Branch Manager** — branch-scoped operations & staff
3. **POS Operator** — in-store POS checkout & order management
4. **Waiter** — dining table / dine-in ordering
5. **Chef** — Kitchen Display System (KDS)
6. **Delivery Boy** — assigned delivery orders & status updates
7. **Staff (`Stuff`)** — configurable RBAC permissions
8. **Customer** — online ordering, profile, addresses, order tracking

Fine-grained RBAC powered by `roles`, `permissions`, `role_has_permissions`, and `model_has_permissions`.

---

## 2. Customer-Facing Web Storefront (`/api/frontend/*`)
- **Home & Discovery:** Hero sliders, featured items, most popular items, category browsing, item search, branch selector (including lat/long lookup).
- **Menu & Item Customization:**
  - Item categories (sorted, active/inactive, with image & description).
  - Item variations grouped by attributes (e.g., Size / Spice Level).
  - Item extras (paid modifiers, e.g., extra cheese / naan).
  - Item addons (linked menu items as add-ons with optional variation).
  - Item dietary type (`item_type` — e.g., veg/non-veg), tax class, caution notes.
- **Offers & Coupons:**
  - Time-bounded offers with attached offer items and today's deals.
  - Promo coupons with fixed/percentage discount, min order, max discount, date range, and live validation (`/coupon/coupon-checking`).
- **Cart & Checkout:**
  - Delivery vs. Takeaway order types (`OrderType::DELIVERY = 5`, `TAKEAWAY = 10`).
  - Time slots (today / tomorrow opening–closing windows by day of week).
  - Saved customer delivery addresses with lat/long & apartment details.
  - Order notes / coupon application / tax & delivery charge calculation.
  - Online payment checkout page (`/payment/{order}/pay`) + success/fail/cancel callbacks.
  - Store credit / wallet balance payment option (`users.balance`).
- **Auth & Account:**
  - Email/phone login, signup with OTP verification, guest signup with OTP.
  - Forgot password (send code -> verify -> reset).
  - Account deletion/deactivation.
  - Profile editing, avatar upload, password change.
  - Order history, live order detail/status, cancel action.
  - Customer ↔ branch messaging thread.
- **Content & Engagement:**
  - Dynamic CMS pages (`/page/show/{slug}` — About, Privacy, Terms, etc.).
  - Newsletter subscriber signup.
  - Cookie consent preferences.
  - Multi-language support (with RTL/LTR `display_mode`).
  - Push notification device token registration (web / mobile / kiosk).

---

## 3. QR Dining Table Ordering (`/api/table/*`)
- Each dining table has a name, slug, seat size, branch, status, and generated **QR code**.
- Customers scan the QR code to open the table menu (`table/dining-table/{slug}`).
- Browse categories/items, customize variations/extras/addons, place dine-in orders (`OrderType::DINING_TABLE = 20`) without needing a full customer account.
- Live order status view (`table/dining-order/show/{order}`).

---

## 4. In-Store POS, Kiosk, KDS & OSS
- **POS (`/api/admin/pos`, `/api/admin/pos-order`):**
  - Fast category filtering, customer lookup/quick-create (with addresses).
  - Cash / Card / Mobile Banking / Other payment methods (`PosPaymentMethod`).
  - Create dine-in, takeaway, or delivery orders (`Source::POS = 15`).
  - Assign delivery driver, update order/payment status, print receipt, export orders.
- **Self-Order Kiosk (`/api/admin/setting/kiosk-machine`, `/api/auth/kiosk-login`):**
  - Branch-bound kiosk machines with dedicated login/logout, enable/disable status, and device token.
- **Kitchen Display System — KDS (`/api/admin/kds-order`):**
  - Live kitchen queue of incoming orders & aggregated order items.
  - Chefs advance order status (`PENDING` -> `ACCEPT` -> `PREPARING` -> `PREPARED`).
- **Order Status Screen — OSS (`/api/admin/oss-order`):**
  - Public/in-store TV screen displaying orders being prepared vs. ready, plus popular items.

---

## 5. Order Lifecycle
Defined in `app/Enums/OrderStatus.php`:
`PENDING (1)` → `ACCEPT (4)` → `PREPARING (7)` → `PREPARED (8)` → `OUT_FOR_DELIVERY (10)` → `DELIVERED (13)`
Terminal/exception states: `CANCELED (16)`, `REJECTED (19)`, `RETURNED (22)`.

Order types: `DELIVERY (5)`, `TAKEAWAY (10)`, `POS (15)`, `DINING_TABLE (20)`.
Sources: `WEB (5)`, `APP (10)`, `POS (15)`.
Payment statuses: `PAID (5)`, `UNPAID (10)`.

---

## 6. Delivery Driver Workflow (`/api/frontend/delivery-boy-order/*`)
- View assigned orders and counts.
- View order details and delivery address.
- Update delivery status (e.g., mark delivered).
- Admin tracks delivered order history per driver.

---

## 7. Admin Panel (`/api/admin/*`)
- **Dashboard & Analytics:** Total sales, orders, customers, menu items; order statistics & summary; sales summary; customer stats; top customers; featured & popular items.
- **Order Management:** Online orders (with PDF & Excel export), POS orders, Table orders (with kitchen token generation).
- **Menu Management:** Items (with bulk Excel import/export & sample download), categories (drag-sort, import/export), attributes, variations, extras, addons.
- **Marketing & Comms:** Coupons, offers & offer items, sliders, push notification broadcasts, newsletter subscribers (export + bulk email), customer-branch messages.
- **People Management:** Administrators, Employees, Branch Managers, Chefs, Waiters, Delivery Boys, Customers — each with CRUD, addresses, orders, avatar, password change, Excel export.
- **Dining Tables:** CRUD, QR code generation, Excel export.
- **Transactions & Reports:**
  - Transactions ledger (export).
  - Sales report (overview, Excel, PDF).
  - Items report (Excel, PDF).
  - Credit balance report (Excel).

---

## 8. Settings & Third-Party Integrations
- Company profile, site settings, default currency & exchange rates, taxes, timezones, time slots, order setup.
- Multi-branch configuration (address, phone, email, lat/long, delivery **zone** polygon/radius).
- Theme customization (colors, logo, favicon).
- CMS pages, menu sections & templates, social media links, cookie banner.
- Analytics snippets (e.g., GA/Pixel) with analytic sections.
- Multi-language management with editable translation files.
- Roles & permissions editor.
- **Payment gateways (21 bundled):** Stripe, PayPal, Razorpay, Paystack, Mollie, Mercadopago, Flutterwave, Bkash, Cashfree, Iyzico, Midtrans, Payfast, Paytm, Pesapal, PhonePe, Senangpay, Skrill, Sslcommerz, Telr, TwoCheckout, Credit (wallet).
- **SMS / OTP:** Twilio, Vonage, configurable OTP digit limit & expiry.
- **Email:** SMTP mail settings + notification templates (`notification_alerts` for mail, SMS, push).
- **Push Notifications:** Firebase Cloud Messaging (`firebase-messaging-sw.js`, `FirebaseService.php`).
- **Storage:** Local or AWS S3 (`league/flysystem-aws-s3-v3`).
- **Maps:** Google Maps API (branch zones, delivery addresses).

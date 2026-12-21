# Legacy PHP Codebase & SQL Audit Report

## 1. What You Have
The legacy codebase in `legacy-php/` is **FoodKing v3.5** (a commercial CodeCanyon script by iNiLabs, `itemId: 45845092`) customized for **Jai Indian Restaurant**.

- **Backend:** PHP `^8.0.2`, Laravel `^9.19` (**End-of-Life** — security fixes ended Feb 2024), Laravel Sanctum `^3.0`, Spatie Permission `^5.6`, Spatie Media Library `^10.5`, DomPDF, Maatwebsite Excel, Simple QrCode.
- **Frontend:** Vue 3.2, Vuex 4, Vue Router 4, Tailwind CSS 3.4 + Bootstrap 5.2 (mixed), Laravel Mix 6 (Webpack; `vite` is also present in `devDependencies` but unused).
- **Database:** MySQL / InnoDB, **55 tables**, **30 foreign key constraints** (`legacy-db/schema.sql`, 1,396 lines).
- **Scale:** 21 payment gateways bundled, 8 user roles, 28 enums, ~84 service classes, 825 lines of API routes, 35+ Vue component modules.
- **Custom/extra files found:** `stitch_jai_indian_restaurant_website/` (design mockups), multiple SQL dumps, a full zip backup, debug/scratch JS scripts (`deploy.js`, `check_other_envs.js`, `ddg_search.js`, etc.).

---

## 2. Critical & High-Severity Security Findings

> [!CAUTION]
> Fix or take down the exposed backup directory on your live server **immediately** if it is still deployed.

1. **CRITICAL — Full Codebase & DB Backup in Public Webroot**
   - `legacy-php/public/backups_j8x2k9q4/` contains:
     - `codebase_backup_2026_08_01.zip` (~693 MB — likely includes `.env` with live credentials)
     - `database_backup_2026_08_01.zip` (~33 KB)
   - Because it sits inside `public/`, anyone who discovers or guesses the URL can download it directly over HTTP.
2. **CRITICAL — Missing `auth:sanctum` on `/api/admin` Route Group**
   - In `routes/api.php`, the `admin` prefix group only enforces `['installed', 'apiKey', 'localization']`.
   - `ApiKeyMiddleware` compares `x-api-key` using non-constant-time `==` against `config('app.mix_api_key')`, which is **bundled publicly into the frontend JS** (so it is not a secret).
   - Several admin controller methods have **no `permission:` middleware** at all, exposing them without authentication:
     - `OnlineOrderController::destroy` (order deletion)
     - `SubscriberController::sendEmail` (bulk email trigger)
     - `LanguageController::fileList`, `fileText`, `fileTextStore` (translation file read/write)
     - `ItemCategoryController::sortCategory`, `export`, `downloadSample`, `import`
     - `TableOrderController::tokenCreate`
     - `MailController::index`, `PaymentGatewayController::index`, `SmsGatewayController::index`, `NotificationController::index`, `OtpController::index`
     - `AnalyticSectionController` (all methods: `index`, `store`, `update`, `destroy`)
     - `MenuTemplateController` (all methods)
     - `DefaultAccessController` (`index`, `storeOrUpdate`)
     - `MyOrderDetailsController::orderDetails`
     - `MessageController::changeStatus`
     - `SalesReportController::salesReportOverview`
3. **HIGH — End-of-Life Framework & Massive Unused Attack Surface**
   - Laravel 9.x / PHP 8.0.x are EOL.
   - `composer.json` pulls in 21 payment gateway SDKs (Bkash, Cashfree, Paytm, PhonePe, Iyzico, Midtrans, Mollie, Paystack, Razorpay, Mercadopago, Pesapal, Skrill, etc.) even if you only use 1–2 (e.g., Stripe / PayPal / Cash).
4. **HIGH — Operational Clutter & Live Secrets in Root**
   - Live `.env`, 3 SQL dumps (`database_backup_2026_06_05.sql`, `db5020157696_hosting-data_io.sql`, `u520450120_JaI_IndiAn_DBR.sql`), `jaiindian_05_june.zip`, `error_log`, and scratch JS files are sitting inside the app root.
   - **Action taken:** Root `.gitignore` created to exclude `legacy-php/`, `legacy-db/`, `.env*`, `*.sql`, `*.zip`, and logs from Git.
5. **MEDIUM — License Phoning Home & CodeCanyon Installer**
   - `config/product.php` points to `support.inilabs.net`, and `/install` routes remain registered in `routes/web.php`.
   - When rebuilding from scratch, you drop the installer and license-check layer completely.

---

## 3. SQL Schema Audit Findings (`legacy-db/schema.sql`)
- **Total tables:** 55 (all `InnoDB`).
- **Foreign keys:** 30 explicit `FOREIGN KEY` constraints — good baseline, though several polymorphic/reference columns (`model_type`/`model_id`, `creator_type`/`creator_id`, `editor_type`/`editor_id`) are not FK-enforced.
- **Money precision:** Consistently uses `DECIMAL(19,6)` across `orders`, `order_items`, `items`, `item_variations`, `item_extras`, `coupons`, `offers`, `transactions`, `users.balance` — **exception:** `pesapals.amount` is `TEXT` (anti-pattern; ignore `pesapals` table unless you use Pesapal).
- **Bloat you can drop in a rebuild:**
  - `addons` (CodeCanyon addon licensing)
  - `pesapals` (unused gateway)
  - Unused payment/SMS gateway options
  - `migrations` / `failed_jobs` / `personal_access_tokens` (auto-managed by whatever new framework you pick)
- **Polymorphic heavy tables:** `media`, `settings`, `gateway_options`, `notifications` — cleaner as typed tables/columns (or S3/R2 object storage + simple JSONB config) in a clean rebuild.

---

## 4. Code Quality & Maintainability Assessment
- **Architecture:** Service-layer MVC (`Controller -> Service -> Model -> Resource`) is actually well-organized for a CodeCanyon script, making it easy to read and port features one by one.
- **Frontend debt:** Mixed Bootstrap 5 + Tailwind 3 + Laravel Mix 6 + Vuex 4 (deprecated in favor of Pinia / React Query).
- **Customization hygiene:** Direct edits inside vendor/template structure plus ad-hoc root scripts (`deploy.js`, `check_url.js`, `test_naan_urls.js`) mean upgrading the upstream FoodKing script is painful and error-prone.

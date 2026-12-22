# Deployment Guide — FoodApp (Linux Build Server → Unraid)

FoodApp follows the **JKMart** build-and-deploy pattern:
**Push code to GitHub → Build & push Docker image on Linux machine → Pull/Update Compose stack on Unraid.**

---

## Prerequisites
- **GitHub Repo:** `https://github.com/jbamerch/FoodApp.git` (`main` branch)
- **Linux Build Machine:** Git cloned to your project directory, Docker installed and signed in to Docker Hub (`docker login` as `bindujohal`)
- **Unraid Server:** Docker Compose Manager plugin (or CLI) configured with [Unraid_compose.yml](../Unraid_compose.yml) and a `.env` file based on [.env.example](../.env.example)

---

## Standard Deploy Flow (Test Environment)

### Step 1 — Build & Push on Linux Machine
```bash
cd /path/to/FoodApp
git pull
docker build -t bindujohal/foodapp:test .
docker push bindujohal/foodapp:test
```
> **Note:** Tailwind CSS is compiled **inside** the Docker build (`npm run build:css && npm prune --omit=dev`). You do **not** need Node.js installed on the build host or Unraid.

### Step 2 — Update on Unraid Server
- **Via Unraid Docker Compose Manager UI:**
  1. Open **Docker → Compose** on Unraid.
  2. Click **Update Stack** on your FoodApp stack (pulls the updated `bindujohal/foodapp:test` image and recreates the `app` container while keeping `mysql_data` and `/mnt/user/data/foodapp/uploads` intact).
- **Via Unraid CLI (alternative):**
  ```bash
  docker compose -f Unraid_compose.yml pull
  docker compose -f Unraid_compose.yml up -d
  ```

> **Important:** Make sure `IMAGE_TAG=test` is set in your Unraid `.env` file so it pulls `bindujohal/foodapp:test` instead of `:latest`.

### What Happens Automatically on Container Boot
The Compose startup command runs:
```sh
/usr/local/bin/wait-for-db.sh db 'npm run migrate:latest && npm run seed:run && npm start'
```
1. Waits for MySQL (`db:3306`) to accept TCP connections.
2. Runs **additive, idempotent Knex migrations** (`hasTable` / `hasColumn`-guarded — never drops existing tables or columns).
3. Runs seed scripts idempotently (safe on live databases).
4. Starts Express (`node index.js`) along with background reliability workers (missed-order SMS/Voice escalation, tablet heartbeat watchdog, daily 4:00 AM Quick-86 reset, nightly Z-Report check).

---

## Step 3 — Post-Deploy Verification
1. **Health Check:** Open `http://<unraid-ip>:<APP_PORT>/health` (e.g., `http://192.168.1.107:3020/health`).
   - Healthy response:
     ```json
     { "status": "ok", "db": "ok", "service": "foodapp", "fulfillment": "pickup" }
     ```
   - Returns `503` if MySQL is unreachable (ideal for external UptimeRobot / BetterStack monitoring every 60s).
2. **Container Logs:**
   ```bash
   docker logs foodapp --tail 50
   ```
   Confirm you see:
   - `FoodApp listening on port ...`
   - `[ReliabilityWorker] Escalation, heartbeat, Quick-86 reset & Z-report schedulers started.`
3. **Quick Smoke Test:**
   - Customer storefront loads with your chosen layout and menu icons/items.
   - Admin portal (`/admin`) loads cleanly in Light/Dark mode.
   - Order Receiver (`/admin/tablet`) connects and shows `● LIVE`.

---

## Promoting to Production (`:latest` or Versioned Tags)
When testing on `:test` looks good, promote the exact build to production:
```bash
# On Linux build machine
docker build -t bindujohal/foodapp:latest -t bindujohal/foodapp:v1.0.0 .
docker push bindujohal/foodapp:latest
docker push bindujohal/foodapp:v1.0.0
```
Then set `IMAGE_TAG=latest` (or `IMAGE_TAG=v1.0.0`) on production Unraid stacks and run **Update Stack**.

---

## Environment Variables Reference (`.env`)

### Required
| Variable | Purpose |
|---|---|
| `IMAGE_TAG` | Docker tag to pull (`test`, `latest`, or `v1.0.0`) |
| `APP_PORT` | Host & container port (default `3003`) |
| `APP_URL` | Public URL (needed for Stripe/PayPal callbacks & Twilio interactive voice `press 1 to accept`) |
| `MYSQL_ROOT_PASSWORD`, `MYSQL_DATABASE`, `MYSQL_USER`, `MYSQL_PASSWORD` | MySQL 8.0 credentials |
| `MYSQL_HOST_PORT` | Host port mapped to MySQL `3306` (default `3309`) |
| `JWT_SECRET` | Long random secret for signing auth cookies |
| `DEFAULT_ADMIN_EMAIL`, `DEFAULT_ADMIN_PASSWORD` | Initial admin login (used only when no admin user exists) |

### Optional Integrations
| Variable | Purpose |
|---|---|
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_WEBHOOK_SECRET` | Card / Apple Pay / Google Pay checkout + Stripe Connect Direct Charge split webhooks |
| `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`, `PAYPAL_MODE` | PayPal checkout (`sandbox` or `live`) |
| `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_FROM_NUMBER` | Live SMS OTP, customer order SMS updates, missed-order SMS & automated Voice calls *(when blank, messages log safely to `/admin/settings` → Recent SMS / Email Logs)* |
| `PRINTNODE_API_KEY` | Universal USB/LAN thermal printer auto-printing via PrintNode *(Star CloudPRNT requires no key — just the printer MAC in `/admin/printers`)* |
| `EMAIL_WEBHOOK_URL` | Optional webhook URL for sending offline alerts & nightly Z-Reports |
| `TZ`, `KEEP_BACKUPS_FOR_DAYS`, `BACKUP_CRON_SCHEDULE` | Automated DB backup sidecar settings (uncomment `backup_db` in `Unraid_compose.yml`) |

---

## Dedicated Kitchen Tablet Setup (Always-On Order Alarm)

FoodApp automatically rings an incoming order alarm across **all Admin screens** (Dashboard, Orders, Menu, Settings, POS, KDS, and Order Receiver) as soon as a new order arrives. To ensure the kitchen tablet or counter PC **always rings immediately with zero taps** — even after a full page refresh or tablet reboot:

1. **Whitelist Your Restaurant URL for Sound in Chrome (One-Time Setup):**
   - Open Chrome on the kitchen tablet/PC → **Settings → Privacy & Security → Site Settings → Additional content settings → Sound**.
   - Under **"Allowed to play sound"**, click **Add** and enter your restaurant's URL (e.g., `http://192.168.1.107:3020` or `https://yourdomain.com`).
   - Once added, Chrome will never block autoplay sound on your restaurant portal.
2. **Keep the Screen Awake & Bookmark Order Receiver:**
   - Open `/admin/tablet` and add it to the tablet's Home Screen (or pin the tab). Wake Lock engages automatically to keep the screen on.
3. **Optional — Disable the "Silence 15s" Button:**
   - In `/admin/settings` → **🔔 Alerts, Tips & Loyalty**, uncheck **`Show "Silence 15s" button on incoming order alarm`** and click **Save Settings** so staff must **Accept** or **Reject** the order to stop the alarm.

---

## Deploying Multiple Restaurants (Friends & Family)
Run **one shared Docker image** across **one isolated Compose stack per restaurant**:
- Unique `container_name` (e.g., `delhipalace_app` / `delhipalace_db`, `tonyspizza_app` / `tonyspizza_db`)
- Unique `APP_PORT` and `MYSQL_HOST_PORT`
- Unique `mysql_data` volume and uploads mount (e.g., `/mnt/user/data/delhipalace/uploads:/usr/src/app/public/uploads`)
- Separate `.env` with that restaurant's `APP_URL`, Stripe/PayPal/Twilio keys, and DB passwords

Updating all restaurants after a code change only requires building/pushing **one** image and clicking **Update Stack** on each restaurant's stack.

---

## Troubleshooting & Rollback
- **Update didn't pick up new code:** Confirm `git pull` succeeded on the Linux machine, the push tag matches `IMAGE_TAG` in Unraid `.env`, and Unraid pulled the new digest.
- **Migration error on boot:** Check `docker logs foodapp --tail 100`. Because migrations are additive and guarded with `hasTable` / `hasColumn`, fixing and restarting resumes cleanly.
- **Uploaded images disappear after update:** Verify the volume mount `/mnt/user/data/foodapp/uploads:/usr/src/app/public/uploads` is present in `Unraid_compose.yml`.
- **Rollback:** Pin `IMAGE_TAG` in `.env` to a previous working tag (e.g., `v1.0.0`) and click **Update Stack**.

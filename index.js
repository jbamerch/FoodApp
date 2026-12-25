require('dotenv').config();
const path = require('path');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const cron = require('node-cron');

const { optionalAuth } = require('./middleware/auth');
const i18nMiddleware = require('./middleware/i18n');
const errorHandler = require('./middleware/errorHandler');
const { siteSettingsMiddleware } = require('./services/settingsService');
const { branchContextMiddleware } = require('./services/branchContext');
const { startReliabilityWorker } = require('./services/reliabilityWorker');
const db = require('./config/db');

const webhookRoutes = require('./routes/webhooks');
const authRoutes = require('./routes/auth');
const storefrontRoutes = require('./routes/storefront');
const orderRoutes = require('./routes/orders');
const tableRoutes = require('./routes/table');
const adminRoutes = require('./routes/admin');
const adminOpsRoutes = require('./routes/adminOps');
const extrasRoutes = require('./routes/extras');
const opsPhaseRoutes = require('./routes/opsPhase');
const printerRoutes = require('./routes/printers');
const groupCartRoutes = require('./routes/groupCart');
const growthRoutes = require('./routes/growth');
const webRoutes = require('./routes/web');

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('trust proxy', 1);

app.use(helmet({ contentSecurityPolicy: false }));

// Smart CORS: allow same-origin (no Origin header), configured APP_URL / CORS_ORIGINS,
// and LAN/localhost origins during development; block unrelated third-party sites.
const allowedOrigins = new Set();
[process.env.APP_URL, ...(process.env.CORS_ORIGINS || '').split(',')].forEach((raw) => {
  const s = String(raw || '').trim();
  if (!s) return;
  try { allowedOrigins.add(new URL(s).origin); } catch {}
});
const isLocalOrLanOrigin = (origin) =>
  /^https?:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+|10\.\d+\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/i.test(origin);

app.use(cors({
  origin(origin, cb) {
    if (!origin) return cb(null, true);
    if (allowedOrigins.has(origin)) return cb(null, true);
    if (process.env.NODE_ENV !== 'production' && (isLocalOrLanOrigin(origin) || allowedOrigins.size === 0)) {
      return cb(null, true);
    }
    return cb(null, false);
  },
  credentials: true,
}));
app.use(cookieParser());

// Stripe webhook MUST receive raw body before express.json()
app.use('/api/webhooks', express.raw({ type: 'application/json' }), webhookRoutes);

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));

// Static assets & persistent uploads
app.use(express.static(path.join(__dirname, 'public')));

// Basic rate limiting on API
app.use('/api/', rateLimit({ windowMs: 60 * 1000, max: 180, standardHeaders: true, legacyHeaders: false }));

// Health check for Docker / Unraid / UptimeRobot external outage monitoring
app.get('/health', async (_req, res) => {
  try {
    await db.query('SELECT 1');
    res.json({
      status: 'ok',
      db: 'ok',
      service: 'foodapp',
      fulfillment: 'pickup',
      uptime_seconds: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('[Health Check DB Error]', err.message);
    res.status(503).json({
      status: 'error',
      db: 'unreachable',
      timestamp: new Date().toISOString(),
    });
  }
});

app.use(optionalAuth);
app.use(i18nMiddleware);
app.use(siteSettingsMiddleware);
app.use(branchContextMiddleware);

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api', storefrontRoutes);
app.use('/api', orderRoutes);
app.use('/api/table', tableRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/admin', adminOpsRoutes);
app.use('/api', extrasRoutes);
app.use('/api', opsPhaseRoutes);
app.use('/api', printerRoutes);
app.use('/api', groupCartRoutes);
app.use('/api', growthRoutes);

// HTML / EJS Routes
app.use('/', webRoutes);

app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`FoodApp listening on port ${PORT} (${process.env.NODE_ENV || 'development'})`);

  startReliabilityWorker();

  // Daily housekeeping tick
  cron.schedule('0 3 * * *', () => {
    console.log('[Cron] Daily housekeeping tick');
  });
});

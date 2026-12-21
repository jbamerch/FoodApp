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

const webhookRoutes = require('./routes/webhooks');
const authRoutes = require('./routes/auth');
const storefrontRoutes = require('./routes/storefront');
const orderRoutes = require('./routes/orders');
const tableRoutes = require('./routes/table');
const adminRoutes = require('./routes/admin');
const adminOpsRoutes = require('./routes/adminOps');
const extrasRoutes = require('./routes/extras');
const webRoutes = require('./routes/web');

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('trust proxy', 1);

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors({ origin: true, credentials: true }));
app.use(cookieParser());

// Stripe webhook MUST receive raw body before express.json()
app.use('/api/webhooks', express.raw({ type: 'application/json' }), webhookRoutes);

app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ extended: true }));

// Static assets & persistent uploads
app.use(express.static(path.join(__dirname, 'public')));

// Basic rate limiting on API
app.use('/api/', rateLimit({ windowMs: 60 * 1000, max: 180, standardHeaders: true, legacyHeaders: false }));

// Health check for Docker / Unraid monitoring
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'foodapp', fulfillment: 'pickup' });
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

// HTML / EJS Routes
app.use('/', webRoutes);

app.use(errorHandler);

app.listen(PORT, () => {
  console.log(`FoodApp listening on port ${PORT} (${process.env.NODE_ENV || 'development'})`);

  // Placeholder for scheduled jobs (e.g., daily summary, expired coupon cleanup)
  cron.schedule('0 3 * * *', () => {
    console.log('[Cron] Daily housekeeping tick');
  });
});

// server.js — Boardright platform API.
// Grew out of the Thuso SafeReach backend (WIL 3, XADAD7112/w, Task 2); the
// SafeReach features now live in modules/safety as one product line among several.
require('dotenv').config();

const path = require('path');
const express = require('express');
// Must load before any route runs: forwards async handler errors to the
// central error handler below instead of crashing the process.
require('./core/middleware/asyncErrors');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const connectDB = require('./core/config/db');
const { brand } = require('./core/config/brand');
const { enabledModules } = require('./modules');
const { version } = require('./package.json');
const { checkConfig } = require('./core/config/production');
const { authenticate, requireRole } = require('./core/middleware/auth');

const app = express();
// Behind a hosting proxy (Render, Codespaces): without this the rate limiter
// sees every user as one IP address.
app.set('trust proxy', 1);

// ── Security middleware (Task 1 non-functional requirements) ──────────────
app.use(helmet({
  hsts: { maxAge: 31536000, includeSubDomains: true, preload: true },
  frameguard: { action: 'deny' },
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      // LiteAPI's card form (built on Stripe) for hotel payments.
      scriptSrc: ["'self'", 'https://payment-wrapper.liteapi.travel', 'https://js.stripe.com'],
      frameSrc: ['https://js.stripe.com', 'https://hooks.stripe.com', 'https://*.liteapi.travel'],
      fontSrc: ["'self'", 'data:', 'https:'],
      styleSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", 'data:', 'blob:', 'https:'], // https: for supplier hotel photos
      // The traveller app looks up places and countries on OpenStreetMap.
      connectSrc: ["'self'", 'https://overpass-api.de', 'https://nominatim.openstreetmap.org', 'https://*.liteapi.travel', 'https://api.stripe.com', 'https://*.stripe.com'],
      manifestSrc: ["'self'"],
      workerSrc: ["'self'"],
    },
  },
}));

const allowedOrigins = (process.env.CORS_ORIGIN || '').split(',').map(s => s.trim()).filter(Boolean);
app.use(cors({
  origin: allowedOrigins.length ? allowedOrigins : true,
  credentials: true,
}));

// The traveller web app (app/). Served before the API rate limiter so that
// loading the page's files never uses up a visitor's API allowance.
app.use('/app', express.static(path.join(__dirname, 'app'), { maxAge: '1h', index: 'index.html' }));
// The public website (site/): home page, terms; /privacy is the app's policy.
app.get('/privacy', (req, res) => res.redirect(301, '/app/privacy.html'));
app.use(express.static(path.join(__dirname, 'site'), { maxAge: '1h', extensions: ['html'], index: 'index.html' }));

// Keep the exact bytes for payment webhooks: their signatures are computed
// over the raw body, and re-serialised JSON would not match.
app.use(express.json({
  limit: '100kb',
  verify: (req, res, buf) => { if (req.originalUrl.startsWith('/api/agency/payments/')) req.rawBody = Buffer.from(buf); },
}));

// Health check for the host. Mounted before the rate limiter: Render calls it
// every few seconds, and counting those calls once got the server marked
// unhealthy (429) and restarted every ten minutes.
app.get('/api/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString(), commit: process.env.RENDER_GIT_COMMIT || null }));

// General API rate limit — DDoS / brute-force mitigation. Login routes have
// their own tighter limiter (see modules/accounts/routes/authRoutes.js).
// Per IP address; an agency office or a mobile network can put many people
// behind one address, so the default allows normal use by a busy office.
const apiLimitOptions = {
  windowMs: 15 * 60 * 1000,
  max: Number(process.env.API_RATE_LIMIT) || 1500,
  standardHeaders: true,
  legacyHeaders: false,
};
const apiLimiter = rateLimit(apiLimitOptions);
app.locals.apiLimit = { options: apiLimitOptions, middleware: apiLimiter }; // for tests
app.use(apiLimiter);

// ── Routes: every enabled module mounts its own routers ─────────────────
const modules = enabledModules();
for (const m of modules) {
  for (const [path, router] of m.mounts) app.use(path, router);
}

// What the web app needs to draw itself: business name and which product
// lines are switched on (it hides navigation for disabled modules).
app.get('/api/platform', (req, res) => res.json({
  brand: brand(),
  version,
  modules: modules.map(({ id, name, description }) => ({ id, name, description })),
}));

// Is everything set up? Admins only; shows yes/no per setting, never values.
app.get('/api/admin/readiness', authenticate, requireRole('admin'), (req, res) => {
  const { checks } = checkConfig(process.env);
  res.json({ production: process.env.NODE_ENV === 'production', ready: checks.every(c => c.ok || !c.required), checks });
});

// Unknown routes
app.use((req, res) => res.status(404).json({ error: 'Not found' }));

// ── Centralised error handler ──────────────────────────────────────────
// Catches anything a route didn't handle itself so we never leak a stack
// trace to the client (Task 1 non-functional requirement: error handling).
// Client mistakes get a 4xx; only genuine server faults get a 500.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Malformed JSON in request body' });
  if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Request body too large' });
  if (err.name === 'CastError') return res.status(400).json({ error: 'Invalid identifier in request' });
  if (err.name === 'ValidationError') return res.status(400).json({ error: 'Invalid data in request' });
  if (err.code === 11000) return res.status(409).json({ error: 'That record already exists' });
  console.error('[server] Unhandled error:', err);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

// ── Boot ────────────────────────────────────────────────────────────────
async function start() {
  const { errors, warnings } = checkConfig(process.env);
  warnings.forEach(w => console.warn('[config] ' + w));
  if (errors.length && process.env.NODE_ENV === 'production') {
    errors.forEach(e => console.error('[config] Missing: ' + e));
    console.error('[config] Not starting: required settings are missing (see above).');
    process.exit(1);
  }
  await connectDB();
  await require('./modules/accounts/services/bootstrapAdmin').bootstrapAdmin().catch(e => console.error('[bootstrap]', e.message));
  for (const m of modules) if (typeof m.start === 'function') m.start();

  const port = process.env.PORT || 4000;
  app.listen(port, () => console.log(`[server] ${brand().name} API running on port ${port} — modules: ${modules.map(m => m.id).join(', ')}`));
  // Check once that Google accepts the Firebase key, so a bad paste shows in the logs.
  const fcm = require('./core/push/fcm');
  if (process.env.FIREBASE_SERVICE_ACCOUNT && process.env.NODE_ENV !== 'test') {
    fcm.accessToken()
      .then(t => console.log(t ? `[push] Firebase sign-in works (project ${fcm.serviceAccount().project_id})` : '[push] Firebase not configured'))
      .catch(e => console.error(`[push] Firebase sign-in failed: ${e.message}`));
  }
}

// Only boot (database + sweeper + listener) when run directly with
// `node server.js`. Tests `require` this file to get the configured app
// without connecting to anything.
if (require.main === module) {
  start().catch(err => {
    console.error('[server] Failed to start:', err);
    process.exit(1);
  });
}

module.exports = app;

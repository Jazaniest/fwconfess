/**
 * Rakitan aplikasi Express (tanpa efek samping saat di-import): middleware, webhook, dan panel admin web.
 * Dipakai oleh server.js dan test.
 */
import crypto from 'node:crypto';
import path from 'node:path';
import express from 'express';
import expressLayouts from 'express-ejs-layouts';
import session from 'express-session';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import csrf from 'csurf';

import { createPaymentRouter } from './routes/payment.js';
import { createAdWebhookRouter } from './routes/adWebhook.js';
import adminRouter from './routes/admin.js';
import { createWebSessionStore } from './services/session-store.js';
import { logger } from './services/logger.js';

const SESSION_MAX_AGE_MS = 8 * 60 * 60 * 1000;

/** Origin lintas-situs yang boleh memanggil server ini lewat browser. */
export function isAllowedOrigin(origin, env = process.env) {
  if (!origin) return true; // bukan request browser lintas-situs (Trakteer, curl, dll.)
  const allowed = [env.APP_URL, 'https://jzx.albagani.com'].filter(Boolean);
  return allowed.includes(origin) || origin.endsWith('.ngrok-free.app');
}

/**
 * @param {object} opts
 * @param {import('telegraf').Telegraf} [opts.bot]  dibutuhkan untuk route webhook (/payment, /webhook)
 * @param {Function} [opts.telegramWebhook]  middleware webhook Telegraf (mode webhook), dipasang di path-nya
 * @param {string} [opts.telegramWebhookPath]
 * @param {object} [opts.env]
 * @param {object} [opts.sessionStore]  store express-session (default: MySQL, tabel bot_sessions)
 */
export function createApp({ bot, telegramWebhook, telegramWebhookPath, env = process.env, sessionStore = createWebSessionStore() } = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (env.TRUST_PROXY) {
    // Di belakang reverse proxy: tanpa ini req.ip = alamat proxy (semua admin berbagi satu pembatas login).
    app.set('trust proxy', /^\d+$/.test(env.TRUST_PROXY) ? Number(env.TRUST_PROXY) : env.TRUST_PROXY);
  }

  app.use(cors({
    origin(origin, callback) {
      if (isAllowedOrigin(origin, env)) return callback(null, true);
      const err = new Error('Not allowed by CORS');
      err.status = 403;
      return callback(err);
    },
  }));
  app.use(expressLayouts);
  app.set('layout', 'layout');
  app.set('view engine', 'ejs');
  app.set('views', path.resolve('./views'));

  // Keep-alive: sebelum session agar ping berkala tidak membuat sesi baru di memori.
  app.get('/', (req, res) => res.send('✅ Bot server is alive!'));

  // Route yang dipanggil mesin (tanpa session & CSRF), dipasang SEBELUM body parser global: router
  // memverifikasi secret sebelum body diparse dan menjawab 400 sendiri untuk JSON rusak.
  if (telegramWebhook) app.use(telegramWebhookPath || '/telegraf', telegramWebhook);
  if (bot) {
    app.use('/payment', createPaymentRouter(bot, env.TRAKTEER_WEBHOOK_SECRET || ''));
    app.use('/webhook', createAdWebhookRouter(bot));
  }

  app.use(express.urlencoded({ extended: true }));
  app.use(express.json());

  // Secret sesi: tanpa SESSION_SECRET dipakai nilai acak per proses (sesi hilang saat restart),
  // bukan string tetap di dalam kode yang bisa ditebak siapa pun.
  let sessionSecret = env.SESSION_SECRET;
  if (!sessionSecret) {
    sessionSecret = crypto.randomBytes(32).toString('hex');
    console.warn('⚠️ SESSION_SECRET tidak diset: memakai secret acak sementara (admin harus login ulang setiap restart; isi SESSION_SECRET agar login bertahan).');
  }
  app.use(session({
    store: sessionStore, // MySQL: login admin bertahan saat restart
    secret: sessionSecret,
    resave: false,
    // Sesi hanya dibuat saat benar-benar dipakai (login admin); true membuat sesi baru di MemoryStore
    // untuk setiap request tanpa cookie.
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: 'lax', maxAge: SESSION_MAX_AGE_MS },
  }));
  app.use(cookieParser());

  // --- CSRF Protection ---
  const csrfProtection = csrf({ cookie: true });
  app.use((req, res, next) => {
    // Pengecualian untuk route webhook (aman: sudah dipasang sebelum middleware ini)
    if (req.path.startsWith('/payment') || req.path.startsWith('/webhook') || req.path.startsWith('/telegraf')) {
      return next();
    }
    csrfProtection(req, res, next);
  });

  app.use((req, res, next) => {
    if (req.csrfToken) {
      res.locals.csrfToken = req.csrfToken();
    }
    next();
  });

  // --- Routes Aplikasi ---
  app.use('/admin', adminRouter);

  app.use(httpErrorHandler);

  return app;
}

/** Error handler Express terakhir. 403 (CSRF/CORS) bukan error aplikasi: tidak dicatat. */
// eslint-disable-next-line no-unused-vars
export function httpErrorHandler(err, req, res, next) {
  if (err?.code === 'EBADCSRFTOKEN') return res.status(403).send('Form tampered with');
  if (err?.status === 403) return res.status(403).send('Forbidden');
  // Path tanpa query (query bisa memuat token/secret).
  const path = String(req?.originalUrl ?? req?.url ?? '').split('?')[0];
  // Kesalahan klien (JSON rusak 400, body terlalu besar 413, ...): bukan error aplikasi. Dijawab dengan statusnya
  // dan dicatat warn, agar siapa pun di internet tidak bisa memicu peringatan error ke admin.
  const status = Number(err?.status ?? err?.statusCode);
  if (status >= 400 && status < 500) {
    logger.warn('Request ditolak', { source: 'http', err, method: req?.method, path, status });
    return res.status(status).send(status === 413 ? 'Payload Too Large' : 'Bad Request');
  }
  logger.error('Error tak tertangani', { source: 'http', err, method: req?.method, path, status: 500 });
  return res.status(500).send('Internal Server Error');
}

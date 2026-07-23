import express from 'express';
import expressLayouts from 'express-ejs-layouts';
import session from 'express-session';
import dotenv from 'dotenv';
import path from 'path';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import csrf from 'csurf';

import { startBot } from './src/bot.js';
import { createPaymentRouter } from './src/routes/payment.js';
import { createAdWebhookRouter } from './src/routes/adWebhook.js';
import adminRouter from './src/routes/admin.js';
import donasiCommand from './src/handlers/donasi/donasi.js';

dotenv.config();

export const app = express();

// --- Konfigurasi Middleware Express ---
const corsOptions = {
  origin: function (origin, callback) {
    const allowedOrigins = [process.env.APP_URL, 'https://jzx.albagani.com'];
    if (!origin || allowedOrigins.includes(origin) || origin.endsWith('.ngrok-free.app')) {
      callback(null, true);
    } else {
      callback(new Error('Not allowed by CORS'));
    }
  }
};
app.use(cors(corsOptions));
app.use(expressLayouts);
app.set('layout', 'layout');
app.set('view engine', 'ejs');
app.set('views', path.resolve('./views'));
app.use(express.urlencoded({ extended: true }));
app.use(express.json());
app.use(session({ secret: process.env.SESSION_SECRET || 'a-very-strong-secret', resave: false, saveUninitialized: true }));
app.use(cookieParser());

// --- [DIUBAH] Inisialisasi bot dipindahkan ke atas ---
let bot;

async function initializeBot() {
    if (bot) return bot;
    bot = await startBot();
    app.locals.bot = bot; // Make bot instance available in routes
    return bot;
}

// --- Keep-alive endpoint ---
app.get('/', (req, res) => res.send('✅ Bot server is alive!'));


// --- [DIUBAH] Logika Webhook dipisahkan ---
async function setupWebhook(botInstance) {
    const webhookUrl = process.env.BOT_WEBHOOK_URL;
    if (!webhookUrl) {
        throw new Error('BOT_WEBHOOK_URL is required for webhook mode.');
    }
    const secretPath = `telegraf/${botInstance.secretPathComponent()}`;
    app.use(await botInstance.createWebhook({ domain: webhookUrl, path: `/${secretPath}` }));
    await botInstance.telegram.setWebhook(`${webhookUrl}/${secretPath}`);
    console.log(`🤖 Bot running in WEBHOOK mode. Endpoint: /${secretPath}`);
}

// --- [DIUBAH] Logika Polling dipisahkan ---
function setupPolling(botInstance) {
    botInstance.launch().then(() => {
        console.log('🤖 Bot running in POLLING mode.');
    }).catch(err => {
        console.error('❌ Polling error:', err);
        process.exit(1);
    });
}

// --- CSRF Protection ---
const csrfProtection = csrf({ cookie: true });
app.use((req, res, next) => {
  // Pengecualian untuk webhook routes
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

app.use((err, req, res, next) => {
  if (err.code !== 'EBADCSRFTOKEN') return next(err);
  res.status(403).send('Form tampered with');
});

let server;

export async function main() {
  const botInstance = await initializeBot();

  // Setup routes yang membutuhkan instance bot
  const webhookSecret = process.env.TRAKTEER_WEBHOOK_SECRET || '';
  app.use('/payment', createPaymentRouter(botInstance, webhookSecret));
  app.use('/webhook', createAdWebhookRouter(botInstance));
  donasiCommand(botInstance, process.env.TRAKTEER_URL || 'https://trakteer.id/jzxyzx/tip');

  // Hanya jalankan server jika tidak dalam mode tes
  if (process.env.NODE_ENV !== 'test') {
    const PORT = process.env.PORT || 3000;
    server = app.listen(PORT, async () => {
      console.log(`🌐 Server running on port ${PORT}`);

      // --- [DIUBAH] Logika Pemilihan Mode ---
      if (process.env.BOT_MODE === 'webhook') {
        console.log('🤖 bot berjalan di mode webhook');
        await setupWebhook(botInstance);
      } else {
        console.log('🤖 bot berjalan di mode polling');
        setupPolling(botInstance);
      }
    });
  }
}

// --- Graceful Shutdown & Startup ---
// Jalankan aplikasi utama
main().catch(err => {
  console.error('Gagal memulai server:', err);
  process.exit(1);
});

const gracefulShutdown = (signal) => {
  console.log(`\n${signal} diterima. Menutup server...`);
  if (server) {
    server.close(() => {
      console.log('✅ Server berhasil ditutup.');
      process.exit(0);
    });
  } else {
    process.exit(0);
  }
};

process.on('SIGINT', gracefulShutdown);
process.on('SIGTERM', gracefulShutdown);

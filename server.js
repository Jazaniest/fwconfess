import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';

import { startBot } from './src/bot.js';
import { createApp } from './src/app.js';
import { db } from './src/services/db.js';
import { createGracefulShutdown } from './src/utils/shutdown.js';
import { assertEnv } from './src/config/env.js';
import { logger, flushLogs } from './src/services/logger.js';
import { installLogging } from './src/services/logging-setup.js';

dotenv.config();

let bot;
let server;

/**
 * Jenis update yang diminta dari Telegram. WAJIB dikirim eksplisit: tanpa daftar ini Telegram memakai daftar yang
 * tersimpan dari pemanggilan lama (setWebhook/getUpdates sebelumnya), yang bisa tidak memuat callback_query sehingga
 * semua klik tombol hilang. message = teks/command (chat pribadi + grup diskusi), callback_query = klik tombol.
 */
export const BOT_ALLOWED_UPDATES = ['message', 'edited_message', 'callback_query'];

/**
 * Jalankan aplikasi: bot Telegram + server HTTP (webhook, panel admin web).
 * Tidak berjalan otomatis saat di-import (agar bisa dites); `npm start` menjalankannya langsung.
 * @param {object} [opts]
 * @param {boolean} [opts.listen]  false = hanya merakit (tanpa membuka port / menjalankan bot)
 * @param {object} [opts.env]
 */
export async function main({ listen = process.env.NODE_ENV !== 'test', env = process.env } = {}) {
  // Gagal cepat dengan daftar lengkap masalah .env (sebelum menyentuh DB atau Telegram)
  assertEnv(env);

  bot = await startBot();

  // Mode webhook: middleware Telegraf harus dipasang pada app (createWebhook juga memanggil setWebhook).
  let telegramWebhook;
  let telegramWebhookPath;
  const webhookMode = env.BOT_MODE === 'webhook';
  if (webhookMode) {
    if (!env.BOT_WEBHOOK_URL) throw new Error('BOT_WEBHOOK_URL is required for webhook mode.');
    telegramWebhookPath = `/telegraf/${bot.secretPathComponent()}`;
    if (listen) {
      telegramWebhook = await bot.createWebhook({ domain: env.BOT_WEBHOOK_URL, path: telegramWebhookPath, allowed_updates: BOT_ALLOWED_UPDATES });
    }
  }

  const app = createApp({ bot, telegramWebhook, env });

  if (listen) {
    const port = env.PORT || 3000;
    await new Promise((resolve, reject) => {
      // Express 5: callback listen() juga menerima error (mis. EADDRINUSE); tanpa menolaknya di sini
      // main() dianggap sukses padahal server tidak berjalan.
      server = app.listen(port, (err) => (err ? reject(err) : resolve()));
    });
    logger.info(`🌐 Server running on port ${port}`, { source: 'app', port: Number(port), mode: webhookMode ? 'webhook' : 'polling' });

    if (webhookMode) {
      logger.info('🤖 Bot running in WEBHOOK mode.', { source: 'app' }); // path webhook memuat secret: tidak dicetak
    } else {
      // launch() baru selesai saat bot berhenti; onLaunch dipanggil begitu polling mulai.
      bot.launch({ allowedUpdates: BOT_ALLOWED_UPDATES }, () => logger.info('🤖 Bot running in POLLING mode.', { source: 'app' })).catch(async (err) => {
        logger.fatal('Polling berhenti', { source: 'process', err });
        await flushLogs(2000);
        process.exit(1);
      });
    }
  }

  return { app, bot, server };
}

const gracefulShutdown = createGracefulShutdown({
  getServer: () => server,
  getBot: () => bot,
  flushLogs: () => flushLogs(2000),
  closeDb: () => db.end(),
});

/**
 * Jalankan aplikasi sungguhan: log aktivitas, bot + server, dan penutupan saat SIGINT/SIGTERM.
 * Dipanggil oleh `node server.js` (npm start) dan oleh `app.cjs` (startup file hosting Node.js runner/Passenger,
 * yang memuat file ini lewat import sehingga deteksi "dijalankan langsung" di bawah tidak terpenuhi).
 * Parameter hanya untuk test.
 */
export async function run({
  install = installLogging,
  start = main,
  proc = process,
  exit = (code) => process.exit(code),
  shutdown = gracefulShutdown,
} = {}) {
  for (const signal of ['SIGINT', 'SIGTERM']) {
    proc.on(signal, () => {
      logger.info(`${signal} diterima, menutup server`, { source: 'app' });
      shutdown(signal);
    });
  }
  // Log aktivitas dipasang sebelum start (kegagalan start ikut tersimpan dan diperingatkan).
  const logging = await install({ proc, exit });
  try {
    const started = await start();
    logging.attachBot(started.bot);
  } catch (err) {
    logger.fatal('Gagal memulai server', { source: 'process', err });
    await flushLogs(2000);
    exit(1);
  }
}

// Hanya saat dijalankan langsung (`node server.js` / `npm start`), bukan saat di-import.
const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) run();

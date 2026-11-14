import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';

import { startBot } from './src/bot.js';
import { createApp } from './src/app.js';
import { db } from './src/services/db.js';
import { createGracefulShutdown } from './src/utils/shutdown.js';
import { assertEnv } from './src/config/env.js';

dotenv.config();

let bot;
let server;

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
    if (listen) telegramWebhook = await bot.createWebhook({ domain: env.BOT_WEBHOOK_URL, path: telegramWebhookPath });
  }

  const app = createApp({ bot, telegramWebhook, telegramWebhookPath, env });

  if (listen) {
    const port = env.PORT || 3000;
    await new Promise((resolve, reject) => {
      // Express 5: callback listen() juga menerima error (mis. EADDRINUSE); tanpa menolaknya di sini
      // main() dianggap sukses padahal server tidak berjalan.
      server = app.listen(port, (err) => (err ? reject(err) : resolve()));
    });
    console.log(`🌐 Server running on port ${port}`);

    if (webhookMode) {
      console.log(`🤖 Bot running in WEBHOOK mode. Endpoint: ${telegramWebhookPath}`);
    } else {
      // launch() baru selesai saat bot berhenti; onLaunch dipanggil begitu polling mulai.
      bot.launch(() => console.log('🤖 Bot running in POLLING mode.')).catch((err) => {
        console.error('❌ Polling error:', err);
        process.exit(1);
      });
    }
  }

  return { app, bot, server };
}

const gracefulShutdown = createGracefulShutdown({
  getServer: () => server,
  getBot: () => bot,
  closeDb: () => db.end(),
});

// Hanya saat dijalankan langsung (`node server.js` / `npm start`), bukan saat di-import.
const isDirectRun = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (isDirectRun) {
  main().catch((err) => {
    console.error('Gagal memulai server:', err);
    process.exit(1);
  });
  process.on('SIGINT', () => gracefulShutdown('SIGINT'));
  process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
}

import { Telegraf, session } from 'telegraf';
import dotenv from 'dotenv';
import { configService } from './services/config.service.js';
import startCommand from './commands/start.js';
import registerCommand from './commands/register.js';
import confessCommand from './commands/confess.js';
import profileCommand from './commands/profile.js';
import hitMeCommand from './commands/hitme.js';
import dagetCommand from './handlers/daget.js';
import donasiCommand from './handlers/donasi/donasi.js';
import { maintenanceMode } from './middleware/maintenance.js';
import createBanMiddleware from './middleware/ban.js';
import { badgeEnforcer } from './middleware/badge-enforcer.js';
import leaderboardCommand from './commands/leaderboard.js';
import schedule from 'node-schedule';
import { runWeeklyReset } from './jobs/weekly-reset.js';
import searchCommand from './commands/search.js';
import economyCommand from './commands/economy.js';
import rankCommand from './commands/rank.js';
import watchAdCommand from './commands/watchAd.js';


dotenv.config();

/**
 * Pasang middleware, command, dan router teks ke bot. Dipisah dari startBot()
 * supaya bisa dites tanpa token asli, setMyCommands, atau cron.
 */
export function setupBot(bot) {
  bot.use(session({ defaultSession: () => ({}) }));
  bot.use(maintenanceMode());
  bot.use(createBanMiddleware());
  bot.use(badgeEnforcer());

  // Registrasi semua command dan handler
  const hitMe = hitMeCommand(bot);
  const { chatManager } = hitMe;
  startCommand(bot);
  const register = registerCommand(bot);
  const confess = confessCommand(bot, process.env.TARGET_CHANNEL_ID, chatManager);
  const { handleProfileText: handleOriginText } = profileCommand(bot);
  const daget = dagetCommand(bot, process.env.TARGET_CHANNEL_ID, process.env.DISCUSSION_GROUP_ID);
  donasiCommand(bot, process.env.TRAKTEER_URL);
  leaderboardCommand(bot);
  searchCommand(bot);
  economyCommand(bot);
  rankCommand(bot);
  watchAdCommand(bot);
  bot.on('text', handleOriginText);

  // Handler teks global untuk alur percakapan
  bot.on('text', async (ctx, next) => {
    // Hanya chat pribadi, dan bukan command: teks di grup / "/perintah" tidak boleh diteruskan ke lawan chat
    if (ctx.chat.type === 'private' && !ctx.message.text.startsWith('/') && await chatManager.isUserInChat(ctx.from.id)) {
        return chatManager.sendAnonymousMessage(ctx, ctx.from.id, ctx.message.text);
    }
    if (ctx.session?.registration?.gender && !ctx.session?.registration?.done) {
      return register.handleRegisterText(ctx, next);
    }

    // 2. Proses confession
    if (confess.isUserPending(ctx)) {
      return confess.handleConfessText(ctx, next);
    }

    // 3. Proses daget session
    if (daget.isUserInDagetSession(ctx)) {
      const handled = await daget.handleDagetText(ctx);
      if (handled) return;
    }
    // Edit origin sudah ditangani oleh bot.on('text', handleOriginText) di atas.
    return next();
  });

  return { chatManager, register, confess, daget };
}

export async function startBot() {
  await configService.init();
  const token = process.env.BOT_TOKEN;
  if (!token) {
    console.error('Error: BOT_TOKEN tidak ditemukan di environment variables.');
    process.exit(1);
  }

  const bot = new Telegraf(token);
  bot.catch((err, ctx) => {
    console.error(`❌ Bot error for update ${ctx.update?.update_id}:`, err.message);
  });
  setupBot(bot);

  await bot.telegram.setMyCommands([
    {
      command: 'start',
      description: 'Mulai bot'
    },
    {
      command: 'menfess',
      description: 'Kirim menfess'
    },
    {
      command: 'profile',
      description: 'Lihat profil'
    },
    {
      command: 'daget',
      description: 'Lihat & buat daget'
    },
    {
      command: 'leaderboard',
      description: 'Lihat Papan Peringkat Mingguan'
    },
    {
      command: 'rank',
      description: 'Pusat Peningkatan Rank'
    },
    {
      command: 'donasi',
      description: 'Support bot dengan donasi'
    },
    {
      command: 'tontoniklan',
      description: 'Dapatkan menfess gratis'
    }
  ]);

  await bot.telegram.setChatMenuButton({
    menu_button: {
      type: 'commands'
    }
  });


  // Jadwalkan reset mingguan
  schedule.scheduleJob('1 0 * * 1', () => {
    console.log('⏰ Menjalankan job reset mingguan...');
    runWeeklyReset(bot, process.env.DISCUSSION_GROUP_ID);
  });
  console.log('🗓️ Job reset mingguan telah dijadwalkan setiap Senin pukul 00:01.');


  // Pembersihan sesi chat & request hit me dijalankan tiap 5 menit oleh setupCleanup()
  // di src/commands/hitme.js. (Cron lama memanggil RequestManager.cleanupExpiredRequests
  // yang tidak ada, jadi selalu gagal.)


  // Graceful shutdown
  process.once('SIGINT', () => bot.stop('SIGINT'));
  process.once('SIGTERM', () => bot.stop('SIGTERM'));

  return bot;
}

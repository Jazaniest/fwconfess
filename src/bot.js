import { Telegraf, session } from 'telegraf';
import dotenv from 'dotenv';
import { configService } from './services/config.service.js';
import { loadRankEmojis } from './services/rank-emoji.js';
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
import { fastCallbackAnswer } from './middleware/fast-callback-answer.js';
import leaderboardCommand from './commands/leaderboard.js';
import schedule from 'node-schedule';
import { runWeeklyReset } from './jobs/weekly-reset.js';
import { runRateLimitCleanup } from './jobs/rate-limit-cleanup.js';
import { runLogCleanup } from './jobs/log-cleanup.js';
import searchCommand from './commands/search.js';
import economyCommand from './commands/economy.js';
import rankCommand from './commands/rank.js';
import watchAdCommand from './commands/watchAd.js';
import referralCommand from './commands/referral.js';
import { ALL_BOT_COMMANDS, isMenuConfigKey, syncBotCommands } from './services/feature-menu.js';
import { flowGuard, isEditingOrigin } from './utils/flow-state.js';
import { serializeUpdatesPerUser } from './utils/update-queue.js';
import { enableTrace } from './utils/trace.js';
import { createTelegrafSessionStore, cleanupExpiredSessions } from './services/session-store.js';
import { logger, getLogLevel } from './services/logger.js';
import { describeUpdateForLog } from './utils/describe-update.js';
import { debugUpdateLog } from './middleware/debug-log.js';


dotenv.config();

// Balasan untuk teks di chat pribadi yang tidak ditunggu alur mana pun (teks polos, tanpa parse_mode).
/** Error handler yang lolos dari handler Telegraf (bot.catch). Context update tanpa teks pesan. */
export function handleBotError(err, ctx) {
  logger.error('Bot handler error', { source: 'bot', err, ...describeUpdateForLog(ctx?.update) });
}

/** Pencatatan antrean per user (utils/update-queue.js): galat yang lolos dari bot.catch dan update yang dibuang. */
export const UPDATE_QUEUE_LOG = {
  onError: (err, update) => logger.error('Update gagal diproses', { source: 'bot', err, ...describeUpdateForLog(update) }),
  onDrop: (update, key) => logger.warn('Antrean user penuh, update dibuang', { source: 'bot', userKey: key, ...describeUpdateForLog(update) }),
};

export const NO_FLOW_HINT = 'ℹ️ Tidak ada yang sedang menunggu pesan ini. Ketik /start untuk membuka menu, lalu pilih yang ingin kamu lakukan.';
export const UNKNOWN_COMMAND_HINT = '❓ Perintah tidak dikenal. Ketik /start untuk membuka menu.';

/**
 * Pasang middleware, command, dan router teks ke bot. Dipisah dari startBot()
 * supaya bisa dites tanpa token asli, setMyCommands, atau cron.
 */
export function setupBot(bot, { sessionStore = createTelegrafSessionStore() } = {}) {
  // LOG_LEVEL=debug: satu baris log per update (jenis, pengirim, durasi; tanpa teks pesan).
  if (getLogLevel() === 'debug') bot.use(debugUpdateLog());
  // Klik tombol: jawaban callback kosong tidak ditunggu (hemat satu round-trip Telegram per klik).
  bot.use(fastCallbackAnswer());
  // Sesi disimpan di MySQL (tabel bot_sessions): alur teks setengah jalan bertahan saat restart.
  bot.use(session({ store: sessionStore, defaultSession: () => ({}) }));
  bot.use(flowGuard()); // alur teks kedaluwarsa 10 menit; perintah "/..." membatalkan alur yang tertinggal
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
  referralCommand(bot);

  // Handler teks global. Urutan prioritas (hanya SATU alur yang pernah aktif per user, lihat utils/flow-state.js):
  //  1. chat anonim aktif (teks adalah milik lawan bicara; tidak boleh bocor ke origin/menfess publik)
  //  2. edit origin  3. registrasi  4. menfess  5. pembuatan daget (admin)
  bot.on('text', async (ctx, next) => {
    // Hanya chat pribadi, dan bukan command: teks di grup / "/perintah" tidak boleh diteruskan ke lawan chat
    if (ctx.chat.type === 'private' && !ctx.message.text.startsWith('/') && await chatManager.isUserInChat(ctx.from.id)) {
      return chatManager.sendAnonymousMessage(ctx, ctx.from.id, ctx.message.text);
    }

    if (isEditingOrigin(ctx) && ctx.chat.type === 'private') {
      return handleOriginText(ctx, next);
    }

    if (ctx.session?.registration?.gender && !ctx.session?.registration?.done) {
      return register.handleRegisterText(ctx, next);
    }

    if (confess.isUserPending(ctx)) {
      return confess.handleConfessText(ctx, next);
    }

    if (daget.isUserInDagetSession(ctx)) {
      const handled = await daget.handleDagetText(ctx);
      if (handled) return;
      return next(); // wizard daget sedang di langkah tombol: teks diabaikan tanpa balasan
    }

    // Tidak ada alur yang menunggu teks ini. Di chat pribadi beri petunjuk: tanpa balasan bot tampak macet
    // (mis. "Kirim Menfess" ditekan lalu ditinggal lebih dari 10 menit: alurnya sudah kedaluwarsa diam-diam).
    if (ctx.chat.type === 'private') {
      await ctx.reply(ctx.message.text.startsWith('/') ? UNKNOWN_COMMAND_HINT : NO_FLOW_HINT);
      return;
    }
    return next();
  });

  return { chatManager, register, confess, daget };
}

export const WEEKLY_RESET_CRON = '1 0 * * 1';
export const SESSION_CLEANUP_CRON = '*/30 * * * *';
export const RATE_LIMIT_CLEANUP_CRON = '30 3 * * *'; // harian 03:30 (zona waktu server)
export const LOG_CLEANUP_CRON = '45 3 * * *'; // harian 03:45 (zona waktu server)

/** Semua perintah publik. Yang didaftarkan ke Telegram hanya yang fiturnya aktif (services/feature-menu.js). */
export const BOT_COMMANDS = ALL_BOT_COMMANDS.map(({ command, description }) => ({ command, description }));
/** Jeda sebelum daftar perintah Telegram disinkronkan setelah saklar berubah (form web mengubah banyak saklar sekaligus). */
export const COMMAND_SYNC_DELAY_MS = 1000;
let stopCommandSync = null;

/**
 * Rakit bot, atur daftar perintah, dan jadwalkan job. Tidak menjalankan polling/webhook dan tidak
 * mematikan proses: kegagalan fatal dilempar sebagai Error agar pemanggil (server.js) yang memutuskan.
 * @param {object} [opts]
 * @param {import('telegraf').Telegraf} [opts.bot]  instance siap pakai (untuk test); default: Telegraf(BOT_TOKEN)
 */
export async function startBot({ bot: injected } = {}) {
  // Validasi konfigurasi dulu (gagal cepat sebelum menyentuh DB).
  if (!injected && !process.env.BOT_TOKEN) throw new Error('BOT_TOKEN tidak ditemukan di environment variables.');
  await configService.init();
  await loadRankEmojis(); // emoji rank buatan admin (tidak melempar)

  let bot = injected;
  if (!bot) {
    bot = new Telegraf(process.env.BOT_TOKEN);
    bot.catch(handleBotError);
    // Polling Telegraf menunggu satu batch selesai sebelum mengambil update berikutnya: handler lambat menahan
    // SEMUA user. Antrean per user: berurutan untuk user yang sama, bersamaan antar user (utils/update-queue.js).
    serializeUpdatesPerUser(bot, UPDATE_QUEUE_LOG);
  }
  if (process.env.BOT_TRACE === '1') enableTrace(bot); // diagnosis lag: waktu per update & per panggilan Telegram
  setupBot(bot);

  // Daftar perintah & tombol menu hanya kosmetik: Telegram sedang gagal tidak boleh menggagalkan startup bot.
  // Hanya perintah fitur yang aktif; diperbarui lagi setiap saklar fitur diubah dari panel admin (bot atau web).
  await syncBotCommands(bot.telegram);
  try {
    // Opsi Telegraf bernama `menuButton` (bukan `menu_button`): nama salah membuat tombol menu tidak pernah diatur.
    await bot.telegram.setChatMenuButton({ menuButton: { type: 'commands' } });
  } catch (err) {
    console.warn('⚠️ Gagal mengatur tombol menu bot (diabaikan):', err.message);
  }
  let commandSyncTimer = null;
  stopCommandSync?.(); // startBot dipanggil ulang (test): pendengar lama dilepas
  stopCommandSync = configService.onChange((key) => {
    if (!isMenuConfigKey(key)) return;
    clearTimeout(commandSyncTimer);
    commandSyncTimer = setTimeout(() => syncBotCommands(bot.telegram), COMMAND_SYNC_DELAY_MS);
    commandSyncTimer.unref?.();
  });

  // Jadwalkan reset mingguan (Senin 00:01 menurut zona waktu server)
  schedule.scheduleJob(WEEKLY_RESET_CRON, () => {
    logger.info('⏰ Menjalankan job reset mingguan', { source: 'job' });
    Promise.resolve()
      .then(() => runWeeklyReset(bot, process.env.DISCUSSION_GROUP_ID))
      .then(() => logger.info('Job reset mingguan selesai', { source: 'job' }))
      .catch((err) => logger.error('Job reset mingguan gagal', { source: 'job', err }));
  });
  logger.info('🗓️ Job reset mingguan telah dijadwalkan setiap Senin pukul 00:01.', { source: 'job' });

  // Bersihkan sesi kedaluwarsa (bot + panel admin web) di tabel bot_sessions: sekali saat start, lalu tiap 30 menit.
  cleanupExpiredSessions();
  schedule.scheduleJob(SESSION_CLEANUP_CRON, () => cleanupExpiredSessions());

  // Pangkas action_rate_limits (satu baris per aksi) agar tidak tumbuh tanpa batas: sekali saat start, lalu harian.
  runRateLimitCleanup();
  schedule.scheduleJob(RATE_LIMIT_CLEANUP_CRON, () => runRateLimitCleanup());

  // Retensi log aktivitas (app_logs/app_log_issues): sekali saat start, lalu harian.
  runLogCleanup();
  schedule.scheduleJob(LOG_CLEANUP_CRON, () => runLogCleanup());

  // Pembersihan sesi chat & request hit me dijalankan tiap 5 menit oleh setupCleanup()
  // di src/commands/hitme.js. Penghentian bot saat SIGINT/SIGTERM ditangani server.js.

  return bot;
}

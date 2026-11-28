/**
 * Menu yang mengikuti saklar fitur: tombol menu utama (/start), daftar perintah Telegram (setMyCommands),
 * dan teks bantuan. User hanya melihat fitur yang sedang aktif; fitur yang dimatikan admin hilang dari menu
 * tanpa restart (lihat syncBotCommands + configService.onChange di src/bot.js).
 */
import { Markup } from 'telegraf';
import { configService } from './config.service.js';
import { Database } from '../commands/database.js';
import { logger } from './logger.js';

/**
 * Status saklar yang memengaruhi menu. rank_system_enabled dibaca dari DB (sama seperti sebelumnya),
 * saklar feature_* dari cache configService (diperbarui oleh panel admin bot & web).
 */
export async function readMenuFlags() {
  return {
    rank: (await Database.getConfig('rank_system_enabled', '0')) === '1',
    leaderboard: configService.isFeatureEnabled('leaderboard'),
    referral: configService.isFeatureEnabled('referral'),
    watchAd: configService.isFeatureEnabled('watch_ad'),
    superhit: configService.isFeatureEnabled('superhit'),
  };
}

/** Kunci bot_config yang mengubah isi menu (perubahan memicu sinkron daftar perintah Telegram). */
export function isMenuConfigKey(key) {
  return key === 'rank_system_enabled' || /^feature_\w+_enabled$/.test(String(key));
}

const btn = (text, data) => Markup.button.callback(text, data);

/** Tombol inline menu utama. Tombol fitur opsional disusun dua per baris. */
export function buildMainMenuKeyboard(flags) {
  const rows = [
    [btn('📣 Kirim Menfess', 'btn_confess')],
    [btn('👤 Lihat Profile', 'btn_profile'), btn('📜 Lihat Menfess', 'btn_view')],
    [btn('🎲 Daget', 'btn_daget'), btn('💰 Donasi', 'btn_donasi')],
  ];
  const extra = [];
  if (flags.rank) extra.push(btn('🏆 Upgrade Rank', 'show_rank_menu'));
  extra.push(btn('🪙 Saldo Koin', 'btn_saldo'));
  if (flags.leaderboard) extra.push(btn('🏅 Peringkat', 'btn_leaderboard'));
  if (flags.referral) extra.push(btn('🤝 Ajak Teman', 'btn_referral'));
  if (flags.watchAd) extra.push(btn('🎬 Menfess Gratis', 'btn_watch_ad'));
  for (let i = 0; i < extra.length; i += 2) rows.push(extra.slice(i, i + 2));
  rows.push([btn('ℹ️ Bantuan', 'btn_help')]);
  return Markup.inlineKeyboard(rows);
}

/** Semua perintah publik; `flag` = nama saklar di readMenuFlags() (tanpa flag: selalu tampil). */
export const ALL_BOT_COMMANDS = [
  { command: 'start', description: 'Buka menu utama' },
  { command: 'menfess', description: 'Kirim menfess' },
  { command: 'profile', description: 'Lihat profil' },
  { command: 'saldo', description: 'Cek saldo koin & top up' },
  { command: 'daget', description: 'Lihat & buat daget' },
  { command: 'donasi', description: 'Support bot dengan donasi' },
  { command: 'rank', description: 'Pusat peningkatan rank', flag: 'rank' },
  { command: 'leaderboard', description: 'Papan peringkat mingguan', flag: 'leaderboard' },
  { command: 'ajakteman', description: 'Ajak teman & dapatkan koin', flag: 'referral' },
  { command: 'tontoniklan', description: 'Dapatkan menfess gratis', flag: 'watchAd' },
];

/** Daftar untuk setMyCommands: hanya perintah yang fiturnya aktif. */
export function buildBotCommands(flags) {
  return ALL_BOT_COMMANDS
    .filter((c) => !c.flag || flags[c.flag])
    .map(({ command, description }) => ({ command, description }));
}

/** Teks bantuan "Daftar Perintah" (Markdown gaya lama; isi deskripsi tanpa karakter khusus). */
export function buildHelpCommandsText(flags) {
  const lines = buildBotCommands(flags).map((c) => `• \`/${c.command}\` - ${c.description}.`);
  lines.push('• `/cancel` - Membatalkan proses pengiriman menfess.');
  return `🤖 *Daftar Perintah*\n\n${lines.join('\n')}`;
}

/** Teks bantuan "Fitur Chat": Super Hit hanya disebut bila aktif. */
export function buildHelpChatText(flags) {
  const lines = ['• *Hit Me*: Memulai obrolan anonim dengan pembuat menfess.'];
  if (flags.superhit) lines.push('• *Super Hit*: Gunakan koin untuk melewati antrian "Hit Me".');
  lines.push(
    '• *Show Me*: Meminta untuk melihat profil pembuat menfess (butuh persetujuan).',
    '• *Reveal*: Membuka identitas saat sesi chat berlangsung (butuh persetujuan kedua pihak).',
  );
  return `💬 *Fitur Chat & Interaksi*\n\n${lines.join('\n')}`;
}

/**
 * Perbarui daftar perintah Telegram sesuai saklar saat ini. Kosmetik: gagal (Telegram/DB) hanya dicatat,
 * tidak pernah melempar.
 * @returns {Promise<boolean>} true bila terkirim
 */
export async function syncBotCommands(telegram) {
  try {
    const commands = buildBotCommands(await readMenuFlags());
    await telegram.setMyCommands(commands);
    return true;
  } catch (err) {
    logger.warn('Gagal memperbarui daftar perintah bot', { source: 'bot', err });
    return false;
  }
}

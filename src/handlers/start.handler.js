/**
 * Start handler — business logic untuk main menu dan navigasi.
 * Dipanggil dari commands/start.js (registrasi handler ke bot).
 */
import { Markup } from 'telegraf';
import { Database } from '../commands/database.js';
import * as ConfessionRepo from '../repositories/confession.repo.js';

/**
 * Tampilkan menu utama untuk user biasa.
 */
export async function showMainMenu(ctx) {
  const rankEnabled = await Database.getConfig('rank_system_enabled', '0');
  const welcomeText = `Halo ${ctx.from.first_name}! 🤖\n\nSelamat datang di FWB Confess Bot.\nPilih opsi di bawah ini:`;

  const buttons = [
    [Markup.button.callback('📣 Kirim Menfess', 'btn_confess')],
    [
      Markup.button.callback('👤 Lihat Profile', 'btn_profile'),
      Markup.button.callback('📜 Lihat Menfess', 'btn_view')
    ],
    [
      Markup.button.callback('🎲 Daget', 'btn_daget'),
      Markup.button.callback('💰 Donasi', 'btn_donasi')
    ],
  ];

  if (rankEnabled === '1') {
    buttons.push([Markup.button.callback('🏆 Upgrade Rank', 'show_rank_menu')]);
  }

  buttons.push([Markup.button.callback('ℹ️ Bantuan', 'btn_help')]);
  await ctx.reply(welcomeText, Markup.inlineKeyboard(buttons));
}

/**
 * Tampilkan 5 menfess terakhir milik user (tombol "Lihat Menfess"). Teks polos (tanpa parse_mode).
 */
export async function showMyConfessions(ctx) {
  const rows = await ConfessionRepo.getConfessionsByUserId(ctx.from.id, 5);
  const back = Markup.inlineKeyboard([[Markup.button.callback('🏠 Menu Utama', 'back_to_main')]]);
  if (rows.length === 0) {
    return ctx.reply('📜 Kamu belum punya menfess yang terkirim.', back);
  }

  const channelId = String(process.env.TARGET_CHANNEL_ID || '');
  const channelPath = channelId.startsWith('-100') ? channelId.slice(4) : null;
  const lines = rows.map((r, i) => {
    const date = new Date(r.created_at).toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' });
    const text = String(r.message_text).replace(/\s+/g, ' ').trim();
    const preview = text.length > 80 ? text.slice(0, 80) + '…' : text;
    const link = channelPath && r.channel_message_id ? '\n   https://t.me/c/' + channelPath + '/' + r.channel_message_id : '';
    return (i + 1) + '. ' + date + '\n   ' + preview + link;
  });
  await ctx.reply('📜 ' + rows.length + ' menfess terakhir kamu:\n\n' + lines.join('\n\n'), back);
}

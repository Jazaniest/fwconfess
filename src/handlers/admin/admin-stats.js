/**
 * Admin stats handler — business logic untuk statistik bot.
 */
import { Database } from '../../commands/database.js';
import * as StatsRepo from '../../repositories/stats.repo.js';
import * as UserRepo from '../../repositories/user.repo.js';
import * as ChatRepo from '../../repositories/chat.repo.js';
import { formatDate, formatRupiah, escLegacyMd } from '../../utils/formatters.js';

const BACK_ADMIN = [{ text: '🏠 Kembali', callback_data: 'back_to_admin' }];

export async function handleAdminStats(ctx) {
  try {
    const [totalUsers, totalConfessions, activeToday, bannedUsers, reportsCount] = await Promise.all([
      Database.getTotalUsers(),
      Database.getTotalConfessions(),
      Database.getActiveUsersToday(),
      Database.getBannedUsersCount(),
      Database.getTotalReports(),
    ]);

    const statsText = `📊 *Statistik Bot*\n\n` +
      `👥 Total Users: *${totalUsers}*\n` +
      `📝 Total Menfess: *${totalConfessions}*\n` +
      `📈 Aktif 24 Jam Terakhir: *${activeToday}*\n` +
      `🚫 User Sedang Di-ban: *${bannedUsers}*\n` +
      `📋 Total Laporan: *${reportsCount}*\n\n` +
      `🕐 _Diperbarui: ${formatDate(new Date())}_`;

    await ctx.editMessageText(statsText, {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '🔄 Refresh', callback_data: 'admin_stats' },
            { text: '📈 Detail Stats', callback_data: 'admin_detailed_stats' }
          ],
          [...BACK_ADMIN]
        ]
      }
    });
  } catch (error) {
    // "message is not modified" (Refresh dua kali dalam menit yang sama) bukan kegagalan.
    if (/message is not modified/i.test(error?.description || error?.message || '')) return;
    console.error('❌ Error getting stats:', error);
    await ctx.editMessageText(
      '❌ Error memuat statistik. Silakan coba lagi.',
      { reply_markup: { inline_keyboard: [[{ text: '🔄 Coba Lagi', callback_data: 'admin_stats' }], [...BACK_ADMIN]] } }
    ).catch(() => {});
  }
}

/** Statistik rinci: pertumbuhan user & menfess, chat anonim, antrean Hit Me, top pengirim, donasi. */
export async function handleAdminDetailedStats(ctx) {
  try {
    const [newUsers, confessions, chats, pendingHits, topSenders, reportStats, donations] = await Promise.all([
      UserRepo.countNewUsers(),
      StatsRepo.getConfessionCounts(),
      ChatRepo.getSessionStats(),
      StatsRepo.getPendingHitmeCount(),
      UserRepo.getTopUsersByAction('confess', 5),
      Database.getReportStats(),
      Database.getTotalDonations(),
    ]);

    let text = `📈 *Statistik Rinci*\n\n` +
      `👥 *User baru*\n• 24 jam: *${newUsers.day1}* | 7 hari: *${newUsers.day7}* | 30 hari: *${newUsers.day30}*\n\n` +
      `📝 *Menfess terbit*\n• 24 jam: *${confessions.day1}* | 7 hari: *${confessions.day7}* | 30 hari: *${confessions.day30}*\n\n` +
      `💬 *Chat anonim*\n• Aktif: *${chats.active}* | Selesai: *${chats.completed}* | Total: *${chats.total}*\n` +
      `• Identitas terungkap: *${chats.reveals}*\n` +
      `• Request Hit Me menunggu: *${pendingHits}*\n\n` +
      `📋 *Laporan*\n• Pending: *${reportStats.pending}* | Ditangani: *${reportStats.handled}* | Ditolak: *${reportStats.rejected}*\n\n` +
      `❤️ *Total donasi:* ${formatRupiah(donations)}\n\n`;

    text += `🏆 *Top pengirim menfess*\n`;
    if (topSenders.length === 0) {
      text += `_Belum ada data._\n`;
    } else {
      topSenders.forEach((u, i) => {
        const name = u.username ? `@${escLegacyMd(u.username)}` : `ID ${u.telegram_id}`;
        text += `${i + 1}. ${name} — *${u.total}*\n`;
      });
    }
    text += `\n🕐 _Diperbarui: ${formatDate(new Date())}_`;

    await ctx.editMessageText(text, {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [{ text: '🔄 Refresh', callback_data: 'admin_detailed_stats' }, { text: '🔙 Ringkasan', callback_data: 'admin_stats' }],
          [...BACK_ADMIN]
        ]
      }
    });
  } catch (error) {
    if (/message is not modified/i.test(error?.description || error?.message || '')) return;
    console.error('❌ Error getting detailed stats:', error);
    await ctx.editMessageText(
      '❌ Error memuat statistik rinci. Silakan coba lagi.',
      { reply_markup: { inline_keyboard: [[{ text: '🔄 Coba Lagi', callback_data: 'admin_detailed_stats' }], [...BACK_ADMIN]] } }
    ).catch(() => {});
  }
}

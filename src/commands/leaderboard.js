import { Markup } from 'telegraf';
import { configService } from '../services/config.service.js';
import * as LeaderboardRepo from '../repositories/leaderboard.repo.js';
import { escLegacyMd } from '../utils/formatters.js';

function formatLeaderboard(title, icon, data) {
  let text = `${icon} *${title}*\n`;
  if (data.length === 0) {
    text += '_Belum ada data untuk minggu ini._\n';
    return text;
  }
  data.forEach((item, index) => {
    const name = escLegacyMd(LeaderboardRepo.displayName(item));
    text += `${index + 1}. ${name} - *${item.score}* poin\n`;
  });
  return text;
}

async function buildLeaderboardText(now = new Date()) {
  const { week, year } = LeaderboardRepo.getWeekKey(now);
  // "Top Donatur" disembunyikan: donasi tidak dicatat ke leaderboard (tidak ada user_id pasti, lihat docs/01).
  const [confessData, hitData] = await Promise.all([
    LeaderboardRepo.getTop('weekly_confessions', week, year),
    LeaderboardRepo.getTop('weekly_hitme_received', week, year),
  ]);

  let fullText = `🏆 *Papan Peringkat Mingguan*\n\n`;
  fullText += formatLeaderboard('Top Pengirim Menfess', '📝', confessData);
  fullText += '\n';
  fullText += formatLeaderboard('Top Populer (Paling Sering di-Hit)', '🔥', hitData);
  fullText += `\n_Peringkat direset setiap hari Senin._`;
  return fullText;
}

const refreshKeyboard = () =>
  Markup.inlineKeyboard([[Markup.button.callback('🔄 Refresh', 'leaderboard_refresh')]]).reply_markup;

export default function leaderboardCommand(bot) {
  const sendLeaderboard = async (ctx) => {
    if (!configService.isFeatureEnabled('leaderboard')) {
      return ctx.reply('ℹ️ Fitur papan peringkat sedang tidak aktif saat ini.');
    }
    try {
      await ctx.reply(await buildLeaderboardText(), {
        parse_mode: 'Markdown',
        reply_markup: refreshKeyboard(),
      });
    } catch (error) {
      console.error('❌ Error fetching leaderboard:', error);
      await ctx.reply('❌ Terjadi kesalahan saat memuat papan peringkat.');
    }
  };

  bot.command('leaderboard', sendLeaderboard);

  // Tombol "🏅 Peringkat" di menu utama. Menu lama (dibuka sebelum fitur dimatikan) bisa masih menampilkannya.
  bot.action('btn_leaderboard', async (ctx) => {
    if (!configService.isFeatureEnabled('leaderboard')) {
      await ctx.answerCbQuery('ℹ️ Fitur papan peringkat sedang tidak aktif.', { show_alert: true });
      return;
    }
    await ctx.answerCbQuery();
    await sendLeaderboard(ctx);
  });

  bot.action('leaderboard_refresh', async (ctx) => {
    if (!configService.isFeatureEnabled('leaderboard')) {
      await ctx.answerCbQuery('ℹ️ Fitur papan peringkat sedang tidak aktif.', { show_alert: true });
      return;
    }
    // Jawab callback tepat sekali, setelah hasil edit diketahui.
    let answer = '🔄 Diperbarui';
    try {
      await ctx.editMessageText(await buildLeaderboardText(), {
        parse_mode: 'Markdown',
        reply_markup: refreshKeyboard(),
      });
    } catch (error) {
      if (/message is not modified/i.test(error?.description || error?.message || '')) {
        answer = '✅ Sudah yang terbaru';
      } else {
        console.error('❌ Error refreshing leaderboard:', error);
        answer = '❌ Gagal memperbarui.';
      }
    }
    await ctx.answerCbQuery(answer).catch(() => {});
  });
}

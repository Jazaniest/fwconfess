/**
 * Command: /tontoniklan
 *
 * Mengizinkan user menonton iklan untuk mendapatkan menfess gratis.
 */
import { configService } from '../services/config.service.js';
import { privateChatOnly } from '../middleware/private-chat-only.js';
import * as UserRepo from '../repositories/user.repo.js';
import * as AdRepo from '../repositories/ad.repo.js';
import crypto from 'crypto';

/** Batas tontonan per hari; nilai config rusak/negatif memakai default 3. */
export function getDailyLimit() {
  const n = parseInt(configService.get('ads_watch_daily_limit', '3'), 10);
  return Number.isInteger(n) && n >= 0 ? n : 3;
}

/** Gabungkan URL situs iklan dengan token tanpa merusak query yang sudah ada. null jika URL tidak valid. */
function buildAdUrl(base, token) {
  try {
    const url = new URL(base);
    url.searchParams.set('token', token);
    return url.toString();
  } catch {
    return null;
  }
}

export default function watchAdCommand(bot) {
  const sendWatchAdLink = async (ctx) => {
    const userId = ctx.from.id;

    try {
      // 1. Cek apakah fitur diaktifkan
      if (!configService.isFeatureEnabled('watch_ad')) {
        return ctx.reply('Fitur tonton iklan sedang tidak tersedia saat ini.');
      }

      // 2. User harus terdaftar
      if (!(await UserRepo.getUserById(userId))) {
        return ctx.reply('❌ Kamu belum terdaftar. Ketik /register untuk mendaftar.');
      }

      // 3. Cek batas harian
      const dailyLimit = getDailyLimit();
      const todayCount = await AdRepo.countTodayViews(userId);

      if (todayCount >= dailyLimit) {
        return ctx.reply(`Kamu sudah mencapai batas harian (${dailyLimit}x) untuk menonton iklan. Coba lagi besok ya.`);
      }

      // 4. Buat token unik + URL
      const token = crypto.randomBytes(20).toString('hex');
      const fullUrl = process.env.AD_WEBSITE_URL ? buildAdUrl(process.env.AD_WEBSITE_URL, token) : null;
      if (!fullUrl) {
        console.error('❌ AD_WEBSITE_URL tidak diatur / tidak valid di .env');
        return ctx.reply('Terjadi kesalahan konfigurasi. Hubungi admin.');
      }

      // 5. Simpan token ke database (berlaku 10 menit)
      await AdRepo.createViewToken(userId, token);
      console.log(`🎬 [AD_WATCH] User ${userId} meminta link iklan.`);

      // 6. Kirim URL ke pengguna
      await ctx.reply(
        '🎁 Dapatkan 1 menfess gratis!\n\nKlik tombol di bawah untuk menonton berita/iklan. Setelah selesai, hadiah akan otomatis masuk.',
        {
          reply_markup: {
            inline_keyboard: [
              [{ text: '🎬 Tonton Sekarang', url: fullUrl }],
            ]
          }
        }
      );

    } catch (error) {
      console.error(`❌ Error pada /tontoniklan untuk user ${userId}:`, error);
      return ctx.reply('Terjadi kesalahan. Silakan coba lagi nanti.');
    }
  };

  bot.command('tontoniklan', privateChatOnly('Fitur ini hanya tersedia di chat pribadi.'), sendWatchAdLink);

  // Tombol "🎬 Menfess Gratis" di menu utama.
  bot.action('btn_watch_ad', privateChatOnly('Fitur ini hanya tersedia di chat pribadi.'), async (ctx) => {
    if (!configService.isFeatureEnabled('watch_ad')) {
      await ctx.answerCbQuery('Fitur tonton iklan sedang tidak tersedia saat ini.', { show_alert: true });
      return;
    }
    await ctx.answerCbQuery();
    await sendWatchAdLink(ctx);
  });
}

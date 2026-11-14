/**
 * Confess command — entry point, hanya registrasi handler ke bot.
 */
import { Markup } from 'telegraf';
import * as UserRepo from '../repositories/user.repo.js';
import * as ConfessionRepo from '../repositories/confession.repo.js';
import commentHandler from '../handlers/comment/comment.js';
import showMeHandler from '../handlers/showme/showme.js';
import reportHandler from '../handlers/report/report.js';
import { createConfessionHandler } from '../handlers/confession.handler.js';
import { privateChatOnly } from '../middleware/private-chat-only.js';
import { startFlow, clearTextFlows, pendingOriginEdit } from '../utils/flow-state.js';


/**
 * @param {Telegraf} bot
 * @param {string|number} targetChannelId
 */
export default function confessCommand(bot, targetChannelId, chatManager) {
  if (!targetChannelId) {
    throw new Error(
      '❌ KONFIG ERROR: TARGET_CHANNEL_ID tidak di-set di environment variables!'
    );
  }

  const commentSystem = commentHandler(bot, process.env.DISCUSSION_GROUP_ID);
  const showMeSystem = showMeHandler(bot, chatManager);
  const reportSystem = reportHandler(bot, targetChannelId);

  // createConfessionHandler sekarang tidak lagi butuh `pendingMap`
  const { handleConfessText, getRateLimitConfig } = createConfessionHandler(
    targetChannelId, commentSystem, showMeSystem, reportSystem
  );

  console.log('🚀 Confess command initialized with channel:', targetChannelId);

  // Tombol Kirim Menfess
  bot.action('btn_confess', privateChatOnly('Proses mengirim menfess hanya bisa dilakukan di chat pribadi.'), async (ctx) => {
    try {
      await ctx.answerCbQuery();
      const userId = ctx.from.id;

      if (ctx.session.isWritingConfession) {
        return ctx.reply('❌ Kamu sudah dalam mode mengirim menfess. Kirim menfess kamu atau ketik /cancel.');
      }

      const user = await UserRepo.getUserById(userId);
      if (!user) {
        return ctx.reply(
          '❌ Kamu belum terdaftar! Silakan daftar terlebih dahulu.',
          Markup.inlineKeyboard([
            [Markup.button.callback('📝 Daftar Sekarang', 'btn_register')]
          ])
        );
      }

      // Pindahkan Rate limit check ke dalam handler, tapi kita bisa lakukan pre-check di sini
      // untuk memberikan feedback lebih cepat jika menfess gratis tidak tersedia.
      if (user.free_menfess_balance <= 0) {
        const rlCfg = await getRateLimitConfig(user);
        const recentCount = await ConfessionRepo.countRecentConfessions(userId, rlCfg.windowMs);
        if (recentCount >= rlCfg.maxCount) {
           return ctx.reply('⏰ Kamu sudah mencapai batas maksimal mengirim menfess untuk rank kamu. Coba lagi nanti.');
        }
      }

      startFlow(ctx, 'confess'); // membatalkan alur lain; kedaluwarsa 10 menit
      ctx.session.isWritingConfession = true;
      ctx.session.confessionUser = user;

      const instructionText = '📝 *Kirim Menfess*\n\n' +
        'Silakan ketik dan kirim langsung menfess kamu di sini.\n\n' +
        'Kamu bisa menyertakan hingga 3 tag (contoh: `#curhat`).\n\n' +
        '⚠️ *Perhatian:*\n' +
        '• Menfess akan ditampilkan secara anonim.\n' +
        '• Pengguna lain dapat mengajakmu ngobrol via "Hit Me".\n\n' +
        '💡 Ketik `/cancel` untuk membatalkan.';

      await ctx.reply(instructionText, { parse_mode: 'Markdown' });

    } catch (error) {
      console.error('❌ Error in btn_confess:', error);
      await ctx.reply('❌ Terjadi kesalahan. Silakan coba lagi nanti.');
    }
  });

  // Command untuk cancel confession
  bot.command('cancel', privateChatOnly(), async (ctx) => {
    // /cancel membatalkan SEMUA alur teks (menfess, edit origin, registrasi, daget), bukan hanya menfess.
    const hadAny = !!(ctx.session?.isWritingConfession || ctx.session?.textFlow || ctx.session?.daget || ctx.session?.registration || pendingOriginEdit.has(ctx.from.id));
    const wasConfessing = !!ctx.session?.isWritingConfession;
    clearTextFlows(ctx);
    if (wasConfessing) {
      await ctx.reply('❌ Pengiriman menfess dibatalkan.');
    } else if (hadAny) {
      await ctx.reply('❌ Proses yang sedang berlangsung dibatalkan.');
    } else {
      await ctx.reply('❌ Tidak ada proses menfess yang sedang berlangsung.');
    }
  });

  return {
    handleConfessText,
    isUserPending: (ctx) => !!ctx.session.isWritingConfession,
  };
}

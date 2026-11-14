import { Markup } from 'telegraf';

/**
 * Middleware untuk memastikan sebuah perintah atau action hanya bisa dijalankan di chat pribadi.
 * @param {string} [customMessage] - Pesan kustom untuk ditampilkan jika bukan di private chat.
 */
export function privateChatOnly(customMessage) {
  return async (ctx, next) => {
    if (ctx.chat?.type === 'private') {
      return next();
    }

    const defaultMessage = 'ℹ️ Perintah ini hanya bisa digunakan di chat pribadi dengan bot.';
    const message = customMessage || defaultMessage;

    try {
      // Untuk callback query (tombol inline): alert, bukan pesan baru di grup
      if (ctx.callbackQuery) {
        return await ctx.answerCbQuery(message, { show_alert: true });
      }

      // Update tanpa chat (mis. inline query) tidak bisa dibalas
      if (!ctx.chat) return;

      // Untuk perintah teks
      return await ctx.reply(message, {
        reply_markup: {
          inline_keyboard: [[Markup.button.url('Mulai Chat Pribadi', `https://t.me/${ctx.botInfo.username}?start=help`)]]
        }
      });
    } catch (error) {
      // Bot dibisukan / dikeluarkan dari grup: penolakan tidak boleh menjadi error handler.
      console.warn('⚠️ privateChatOnly gagal membalas:', error?.message);
    }
  };
}

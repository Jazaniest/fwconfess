/**
 * Admin authentication middleware.
 * Extracted from admin.js — canonical source for admin checks.
 */

/**
 * Cek apakah userId adalah admin berdasarkan ADMIN_ID di env.
 */
export function isAdmin(userId) {
  const adminId = process.env.ADMIN_ID;
  // Update tanpa pengirim (channel_post, poll, dll.) memberi userId undefined.
  if (!adminId || userId === undefined || userId === null) return false;
  return userId.toString() === adminId.toString();
}

/**
 * Middleware Telegraf untuk proteksi handler admin.
 * Gunakan di bot.action() dan handler lain yang hanya boleh diakses admin.
 * Update tanpa pengirim juga ditolak; penolakan di luar callback dibalas sebagai pesan biasa.
 */
export async function adminMiddleware(ctx, next) {
  if (!isAdmin(ctx.from?.id)) {
    const message = '❌ Akses ditolak! Hanya admin yang bisa mengakses fitur ini.';
    try {
      if (ctx.callbackQuery) await ctx.answerCbQuery(message);
      else if (ctx.chat) await ctx.reply(message);
    } catch (error) {
      console.warn('⚠️ adminMiddleware gagal membalas:', error?.message);
    }
    return;
  }

  return next();
}

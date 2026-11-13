import { configService } from '../services/config.service.js';
import { isAdmin } from './admin-auth.js';

/**
 * Middleware untuk mengaktifkan mode pemeliharaan.
 */
export function maintenanceMode() {
  return async (ctx, next) => {
    const isMaintenance = configService.isMaintenanceMode();
    const userIsAdmin = isAdmin(ctx.from?.id);

    if (isMaintenance && !userIsAdmin) {
      const message = configService.get('maintenance_mode_message', 'Bot sedang dalam perbaikan.');

      if (ctx.callbackQuery) {
        await ctx.answerCbQuery(message, { show_alert: true }).catch(() => {});
      } else if (ctx.chat?.type === 'private') {
        await ctx.reply(message).catch(() => {});
      }
      // Di grup / channel: abaikan diam-diam (jangan membalas setiap pesan anggota).
      // Hentikan pemrosesan lebih lanjut
      return;
    }

    // Lanjutkan jika tidak dalam mode pemeliharaan atau jika pengguna adalah admin
    return next();
  };
}

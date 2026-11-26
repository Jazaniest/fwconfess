/**
 * Log `debug` satu baris per update (jenis, pengirim, durasi). Hanya dipasang bila LOG_LEVEL=debug
 * (lihat setupBot di src/bot.js), jadi tanpa biaya pada level lain. Teks pesan tidak pernah dicatat.
 */
import { logger } from '../services/logger.js';
import { describeUpdateForLog } from '../utils/describe-update.js';

export function debugUpdateLog() {
  return async (ctx, next) => {
    const t0 = performance.now();
    try {
      await next();
    } finally {
      logger.debug('Update', { source: 'bot', ...describeUpdateForLog(ctx.update), ms: Math.round(performance.now() - t0) });
    }
  };
}

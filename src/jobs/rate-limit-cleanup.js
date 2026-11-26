/**
 * Job pembersihan tabel action_rate_limits (satu baris per menfess / Hit Me / Show Me).
 * Tanpa job ini tabel hanya bertambah. Baris yang dihapus hanya yang lebih tua dari masa simpan,
 * yang harus mencakup:
 *  - jendela rate limit (confession_window_hours, bisa diubah admin; Hit Me memakai 8 jam),
 *  - statistik "user aktif 24 jam" dan "top pengirim" (dihitung dari tabel ini; kini = 30 hari terakhir).
 * Counter all-time yang sebenarnya ada di users.confession_count, bukan di sini.
 */
import { configService } from '../services/config.service.js';
import { cleanupOldRateLimits } from '../repositories/confession.repo.js';
import { logger } from '../services/logger.js';

export const RATE_LIMIT_RETENTION_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * Masa simpan (ms): minimal 30 hari, dan tidak pernah kurang dari 2x jendela rate limit yang dikonfigurasi
 * (jendela 1000 jam tidak boleh dipotong). Nilai jendela rusak/negatif diabaikan (memakai 8 jam).
 */
export function rateLimitRetentionMs(windowHours) {
  const w = Number(windowHours);
  const windowMs = (Number.isFinite(w) && w > 0 ? w : 8) * HOUR_MS;
  return Math.max(RATE_LIMIT_RETENTION_DAYS * DAY_MS, 2 * windowMs);
}

/** Jalankan sekali. Tidak pernah melempar (dipanggil dari cron / saat start). @returns {Promise<number>} baris terhapus */
export async function runRateLimitCleanup() {
  try {
    const retentionMs = rateLimitRetentionMs(configService.get('confession_window_hours', '8'));
    const deleted = await cleanupOldRateLimits(retentionMs);
    if (deleted > 0) logger.info(`🧹 Membersihkan ${deleted} baris action_rate_limits yang lebih tua dari ${Math.round(retentionMs / DAY_MS)} hari.`, { source: 'job' });
    return deleted;
  } catch (err) {
    logger.error('❌ Gagal membersihkan action_rate_limits', { source: 'job', err });
    return 0;
  }
}

/**
 * Retensi log aktivitas: debug/info/warn disimpan 14 hari, error/fatal 90 hari, masalah (app_log_issues) 90 hari
 * sejak terakhir terlihat. DELETE dibatasi 5000 baris per kueri dan diulang sampai habis (kunci tabel singkat).
 * Dipanggil sekali saat start lalu harian (LOG_CLEANUP_CRON di src/bot.js). Tidak pernah melempar.
 */
import * as LogRepo from '../repositories/log.repo.js';
import { logger } from '../services/logger.js';

export const LOG_RETENTION_DAYS = 14;
export const ERROR_LOG_RETENTION_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 5000;

async function deleteAll(fn) {
  let total = 0;
  for (;;) {
    const n = await fn(BATCH);
    total += n;
    if (n < BATCH) return total;
  }
}

/** @returns {Promise<{logs: number, issues: number}>} */
export async function runLogCleanup({ repo = LogRepo, now = Date.now } = {}) {
  try {
    const t = now();
    const shortBefore = t - LOG_RETENTION_DAYS * DAY_MS;
    const longBefore = t - ERROR_LOG_RETENTION_DAYS * DAY_MS;
    let logs = await deleteAll((limit) => repo.deleteOldLogs({ levels: ['debug', 'info', 'warn'], before: shortBefore, limit }));
    logs += await deleteAll((limit) => repo.deleteOldLogs({ levels: ['error', 'fatal'], before: longBefore, limit }));
    const issues = await deleteAll((limit) => repo.deleteOldIssues({ before: longBefore, limit }));
    if (logs + issues > 0) {
      logger.info(`🧹 Membersihkan ${logs} log dan ${issues} masalah lama`, { source: 'job', logs, issues });
    }
    return { logs, issues };
  } catch (err) {
    logger.error('❌ Gagal membersihkan log lama', { source: 'job', err });
    return { logs: 0, issues: 0 };
  }
}

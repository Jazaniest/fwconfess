import { db } from '../services/db.js';

/**
 * Akses tabel log aktivitas: `app_logs` (satu baris per kejadian) dan `app_log_issues` (masalah warn/error/fatal
 * terkelompok per fingerprint). Semua waktu = epoch milidetik (Number).
 */

export const LOG_LEVELS = ['debug', 'info', 'warn', 'error', 'fatal'];

/** Tingkat >= minLevel; tingkat tak dikenal = semua. */
function levelsFrom(minLevel) {
  const i = LOG_LEVELS.indexOf(minLevel);
  return i < 0 ? LOG_LEVELS : LOG_LEVELS.slice(i);
}

/** Escape karakter khusus LIKE agar teks dicari apa adanya. */
const likeEscape = (s) => String(s).replace(/[\\%_]/g, '\\$&');

/**
 * @param {Array<{ts:number, level:string, source:string, message:string, context:string|null, stack:string|null, fingerprint:string|null}>} entries
 */
export async function insertLogs(entries) {
  if (!entries?.length) return;
  const rows = entries.map((e) => [e.ts, e.level, e.source, e.message, e.context ?? null, e.stack ?? null, e.fingerprint ?? null]);
  await db.query('INSERT INTO app_logs (ts, level, source, message, context, stack, fingerprint) VALUES ?', [rows]);
}

/**
 * Tambah/perbarui masalah. Masalah yang sudah `resolved` lalu terjadi lagi dibuka kembali.
 * @param {Array<{fingerprint:string, level:string, source:string, title:string, count:number, firstSeen:number,
 *   lastSeen:number, lastStack:string|null, lastAlertAt:number|null}>} groups
 */
export async function upsertIssues(groups) {
  if (!groups?.length) return;
  const rows = groups.map((g) => [
    g.fingerprint, g.level, g.source, String(g.title).slice(0, 255), g.count, g.firstSeen, g.lastSeen,
    g.lastStack ?? null, 'open', g.lastAlertAt ?? null,
  ]);
  await db.query(
    `INSERT INTO app_log_issues
       (fingerprint, level, source, title, count, first_seen, last_seen, last_stack, status, last_alert_at)
     VALUES ?
     ON DUPLICATE KEY UPDATE
       level = IF(FIELD(VALUES(level), 'warn', 'error', 'fatal') > FIELD(level, 'warn', 'error', 'fatal'), VALUES(level), level),
       count = count + VALUES(count),
       first_seen = LEAST(first_seen, VALUES(first_seen)),
       last_seen = GREATEST(last_seen, VALUES(last_seen)),
       last_stack = COALESCE(VALUES(last_stack), last_stack),
       status = 'open',
       resolved_at = NULL,
       last_alert_at = NULLIF(GREATEST(COALESCE(last_alert_at, 0), COALESCE(VALUES(last_alert_at), 0)), 0)`,
    [rows]
  );
}

function logWhere({ minLevel, source, from, to, q, fingerprint } = {}) {
  const where = [];
  const params = [];
  if (minLevel) { where.push('level IN (?)'); params.push(levelsFrom(minLevel)); }
  if (source) { where.push('source = ?'); params.push(source); }
  if (Number.isFinite(from)) { where.push('ts >= ?'); params.push(from); }
  if (Number.isFinite(to)) { where.push('ts <= ?'); params.push(to); }
  if (q) { where.push('message LIKE ?'); params.push(`%${likeEscape(q)}%`); }
  if (fingerprint) { where.push('fingerprint = ?'); params.push(fingerprint); }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

/** Log terbaru dulu. */
export async function listLogs(filter, limit, offset = 0) {
  const { sql, params } = logWhere(filter);
  const [rows] = await db.query(
    `SELECT id, ts, level, source, message, context, stack, fingerprint FROM app_logs ${sql}
     ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  return rows;
}

export async function countLogs(filter) {
  const { sql, params } = logWhere(filter);
  const [[row]] = await db.query(`SELECT COUNT(*) AS total FROM app_logs ${sql}`, params);
  return Number(row.total);
}

function issueWhere({ status = 'open', level } = {}) {
  const where = [];
  const params = [];
  if (status === 'open' || status === 'resolved') { where.push('status = ?'); params.push(status); }
  if (level) { where.push('level = ?'); params.push(level); }
  return { sql: where.length ? `WHERE ${where.join(' AND ')}` : '', params };
}

/** Masalah terakhir terlihat dulu. `status`: 'open' (bawaan) | 'resolved' | 'all'. */
export async function listIssues(filter, limit, offset = 0) {
  const { sql, params } = issueWhere(filter);
  const [rows] = await db.query(
    `SELECT fingerprint, level, source, title, count, first_seen, last_seen, status, resolved_at
     FROM app_log_issues ${sql} ORDER BY last_seen DESC LIMIT ? OFFSET ?`,
    [...params, limit, offset]
  );
  return rows;
}

export async function countIssues(filter) {
  const { sql, params } = issueWhere(filter);
  const [[row]] = await db.query(`SELECT COUNT(*) AS total FROM app_log_issues ${sql}`, params);
  return Number(row.total);
}

export async function getIssue(fingerprint) {
  const [rows] = await db.query('SELECT * FROM app_log_issues WHERE fingerprint = ?', [fingerprint]);
  return rows[0] ?? null;
}

/** @returns {Promise<boolean>} false bila fingerprint tidak dikenal */
export async function setIssueStatus(fingerprint, status, now = Date.now()) {
  const [res] = await db.query(
    'UPDATE app_log_issues SET status = ?, resolved_at = ? WHERE fingerprint = ?',
    [status, status === 'resolved' ? now : null, fingerprint]
  );
  return res.affectedRows > 0;
}

/** Masalah terbuka yang diperingatkan sejak `since` (mengisi jendela pembatas peringatan saat start). */
export async function getAlertSeeds(since) {
  const [rows] = await db.query(
    "SELECT fingerprint, last_alert_at FROM app_log_issues WHERE status = 'open' AND last_alert_at >= ?",
    [since]
  );
  return rows;
}

/** @returns {Promise<number>} baris terhapus (maks `limit`) */
export async function deleteOldLogs({ levels, before, limit }) {
  const [res] = await db.query('DELETE FROM app_logs WHERE level IN (?) AND ts < ? LIMIT ?', [levels, before, limit]);
  return res.affectedRows;
}

export async function deleteOldIssues({ before, limit }) {
  const [res] = await db.query('DELETE FROM app_log_issues WHERE last_seen < ? LIMIT ?', [before, limit]);
  return res.affectedRows;
}

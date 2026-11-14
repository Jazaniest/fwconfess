import { db } from '../services/db.js';

/**
 * Akses tabel `bot_sessions` (sesi bot Telegram dan sesi panel admin web).
 * Waktu kedaluwarsa disimpan sebagai epoch milidetik (BIGINT) agar bebas masalah zona waktu.
 * `scope`: 'tg' (sesi Telegraf) atau 'web' (express-session).
 */

/** @returns {Promise<{data: string, expiresAt: number}|null>} null bila tidak ada atau sudah kedaluwarsa */
export async function getSession(scope, key, nowMs = Date.now()) {
  const [rows] = await db.query(
    'SELECT data, expires_at FROM bot_sessions WHERE scope = ? AND session_key = ? AND expires_at > ?',
    [scope, key, nowMs]
  );
  if (rows.length === 0) return null;
  return { data: rows[0].data, expiresAt: Number(rows[0].expires_at) };
}

export async function saveSession(scope, key, data, expiresAt, nowMs = Date.now()) {
  await db.query(
    `INSERT INTO bot_sessions (scope, session_key, data, expires_at, updated_at) VALUES (?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE data = VALUES(data), expires_at = VALUES(expires_at), updated_at = VALUES(updated_at)`,
    [scope, key, data, expiresAt, nowMs]
  );
}

/** Perpanjang masa berlaku tanpa menulis ulang data. */
export async function touchSession(scope, key, expiresAt, nowMs = Date.now()) {
  const [res] = await db.query(
    'UPDATE bot_sessions SET expires_at = ?, updated_at = ? WHERE scope = ? AND session_key = ?',
    [expiresAt, nowMs, scope, key]
  );
  return res.affectedRows > 0;
}

export async function deleteSession(scope, key) {
  await db.query('DELETE FROM bot_sessions WHERE scope = ? AND session_key = ?', [scope, key]);
}

/** Hapus semua sesi yang sudah kedaluwarsa. Mengembalikan jumlah baris yang dihapus. */
export async function deleteExpiredSessions(nowMs = Date.now()) {
  const [res] = await db.query('DELETE FROM bot_sessions WHERE expires_at <= ?', [nowMs]);
  return res.affectedRows;
}

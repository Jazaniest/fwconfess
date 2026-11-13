/**
 * Ad repository — token tonton iklan, riwayat tontonan, dan saldo menfess gratis.
 * Fungsi yang menerima `conn` dipakai di dalam transaksi webhook.
 */
import { db } from '../services/db.js';

/** Simpan token baru (berlaku 10 menit). */
export async function createViewToken(userId, token) {
  await db.query(
    'INSERT INTO `ad_view_tokens` (`token`, `user_id`, `expires_at`) VALUES (?, ?, NOW() + INTERVAL 10 MINUTE)',
    [token, userId]
  );
}

/** Jumlah tontonan selesai hari ini (sejak 00:00 zona waktu DB). */
export async function countTodayViews(userId, conn = db) {
  const [[{ count }]] = await conn.query(
    'SELECT COUNT(*) AS count FROM `ad_view_history` WHERE `user_id` = ? AND `viewed_at` >= CURDATE()',
    [userId]
  );
  return Number(count);
}

/** Kunci baris token yang belum kedaluwarsa. Mengembalikan { id, user_id, status } atau null. */
export async function lockActiveToken(conn, token) {
  const [rows] = await conn.query(
    'SELECT `id`, `user_id`, `status` FROM `ad_view_tokens` WHERE `token` = ? AND `expires_at` > NOW() FOR UPDATE',
    [token]
  );
  return rows[0] || null;
}

/** Kunci baris user (menyerialkan klaim bersamaan milik user yang sama). Mengembalikan true jika user ada. */
export async function lockUser(conn, userId) {
  const [rows] = await conn.query('SELECT `telegram_id` FROM `users` WHERE `telegram_id` = ? FOR UPDATE', [userId]);
  return rows.length === 1;
}

export async function markTokenClaimed(conn, tokenId) {
  await conn.query('UPDATE `ad_view_tokens` SET `status` = "claimed" WHERE `id` = ?', [tokenId]);
}

export async function addFreeMenfess(conn, userId, amount = 1) {
  await conn.query(
    'UPDATE `users` SET `free_menfess_balance` = `free_menfess_balance` + ? WHERE `telegram_id` = ?',
    [amount, userId]
  );
}

export async function recordView(conn, userId) {
  await conn.query('INSERT INTO `ad_view_history` (`user_id`) VALUES (?)', [userId]);
}

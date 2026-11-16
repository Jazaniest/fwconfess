/**
 * Ban repository — management ban user.
 * Phase 2: extracted from commands/database.js
 */
import { db } from '../services/db.js';

/**
 * Cek apakah user sedang dalam ban aktif.
 * Otomatis handle expired temporary ban.
 *
 * Dipanggil middleware ban pada SETIAP update, jadi jalur umum dibuat satu query: user tanpa ban aktif
 * dan dengan users.is_active yang sudah benar langsung dikembalikan null, tanpa UPDATE apa pun.
 * Jalur lengkap di bawahnya (tutup ban yang lewat waktu, ambil ban, rapikan users.is_active) hanya
 * berjalan bila memang ada yang perlu diperiksa. Tidak ada cache: ban baru langsung berlaku.
 */
export async function getActiveBan(telegramId) {
  const [[state]] = await db.query(
    `SELECT
       (SELECT COUNT(*) FROM \`user_bans\` WHERE \`telegram_id\` = ? AND \`is_active\` = 1) AS active_bans,
       (SELECT \`is_active\` FROM \`users\` WHERE \`telegram_id\` = ?) AS user_active`,
    [telegramId, telegramId]
  );
  if (Number(state.active_bans) === 0 && state.user_active !== 0) return null;

  // Expire dulu ban yang sudah lewat waktunya
  await db.query(
    `UPDATE \`user_bans\` SET \`is_active\` = 0, \`unbanned_at\` = NOW()
    WHERE \`telegram_id\` = ? AND \`is_active\` = 1
      AND \`ban_type\` = 'temporary' AND \`expires_at\` <= NOW()`,
    [telegramId]
  );

  const [rows] = await db.query(
    `SELECT * FROM \`user_bans\`
    WHERE \`telegram_id\` = ? AND \`is_active\` = 1
    ORDER BY \`banned_at\` DESC LIMIT 1`,
    [telegramId]
  );

  // Sync is_active di tabel users
  if (rows.length === 0) {
    await db.query(
      'UPDATE `users` SET `is_active` = 1 WHERE `telegram_id` = ? AND `is_active` = 0',
      [telegramId]
    );
  }

  return rows[0] || null;
}

/**
 * Ban user (permanent atau temporary)
 */
export async function createBan(telegramId, banType, reason, expiresAt, bannedBy) {
  // Satu transaksi + kunci baris user: dua ban bersamaan (klik ganda) tidak boleh meninggalkan dua ban aktif.
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('SELECT `telegram_id` FROM `users` WHERE `telegram_id` = ? FOR UPDATE', [telegramId]);

    // Nonaktifkan ban lama jika ada
    await conn.query(
      'UPDATE `user_bans` SET `is_active` = 0 WHERE `telegram_id` = ? AND `is_active` = 1',
      [telegramId]
    );

    const [result] = await conn.query(
      `INSERT INTO \`user_bans\`
        (\`telegram_id\`, \`ban_type\`, \`reason\`, \`expires_at\`, \`banned_by\`)
      VALUES (?, ?, ?, ?, ?)`,
      [telegramId, banType, reason || null, expiresAt || null, bannedBy]
    );

    // Update cache di tabel users
    await conn.query(
      'UPDATE `users` SET `is_active` = 0 WHERE `telegram_id` = ?',
      [telegramId]
    );

    const [rows] = await conn.query(
      'SELECT * FROM `user_bans` WHERE `id` = ?',
      [result.insertId]
    );
    await conn.commit();
    return rows[0];
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Unban user (manual)
 */
export async function removeBan(telegramId, unbannedBy) {
  await db.query(
    `UPDATE \`user_bans\`
    SET \`is_active\` = 0, \`unbanned_at\` = NOW(), \`unbanned_by\` = ?
    WHERE \`telegram_id\` = ? AND \`is_active\` = 1`,
    [unbannedBy, telegramId]
  );

  await db.query(
    'UPDATE `users` SET `is_active` = 1 WHERE `telegram_id` = ?',
    [telegramId]
  );
}

/**
 * Riwayat ban user
 */
export async function getBanHistory(telegramId, limit = 5) {
  const [rows] = await db.query(
    `SELECT * FROM \`user_bans\`
    WHERE \`telegram_id\` = ?
    ORDER BY \`banned_at\` DESC
    LIMIT ?`,
    [telegramId, limit]
  );
  return rows;
}

/**
 * Suspend cepat admin: tulis ban permanen di user_bans (sumber kebenaran yang dibaca
 * ban middleware) + users.is_active = 0 sebagai cache. Dipakai panel bot dan web admin.
 */
export async function banUser(telegramId, bannedBy = null) {
  await createBan(telegramId, 'permanent', 'admin suspend', null, bannedBy);
}

/**
 * Unsuspend cepat admin: tutup ban aktif di user_bans + users.is_active = 1.
 */
export async function unbanUser(telegramId, unbannedBy = null) {
  await removeBan(telegramId, unbannedBy);
}

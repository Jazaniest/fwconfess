/**
 * Ban repository — management ban user.
 * Phase 2: extracted from commands/database.js
 */
import { db } from '../services/db.js';

/**
 * Cek apakah user sedang dalam ban aktif.
 * Otomatis handle expired temporary ban.
 */
export async function getActiveBan(telegramId) {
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
 * Hitung total ban aktif (untuk stats)
 */
export async function getActiveBansCount() {
  // Expire dulu yang sudah lewat
  await db.query(
    `UPDATE \`user_bans\` SET \`is_active\` = 0, \`unbanned_at\` = NOW()
    WHERE \`is_active\` = 1 AND \`ban_type\` = 'temporary' AND \`expires_at\` <= NOW()`
  );
  const [[{ total }]] = await db.query(
    'SELECT COUNT(*) AS total FROM `user_bans` WHERE `is_active` = 1'
  );
  return total;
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

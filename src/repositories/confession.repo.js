/**
 * Confession repository — query confession, rate limit, rank limit.
 * Phase 2: extracted from commands/database.js
 */
import { db } from '../services/db.js';
import { getUserById } from './user.repo.js';
import { getConfig } from './config.repo.js';

// ─── Confession CRUD ─────────────────────────────────────────────────────────

export async function createPendingConfession(telegramId, messageText, tags = null) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const [result] = await connection.query(
      "INSERT INTO `confessions` (`telegram_id`, `message_text`, `tags`, `status`) VALUES (?, ?, ?, 'pending')",
      [telegramId, messageText, tags]
    );
    const confessionId = result.insertId;

    await connection.query(
      'UPDATE `users` SET `confession_count` = `confession_count` + 1 WHERE `telegram_id` = ?',
      [telegramId]
    );

    await connection.commit();
    return confessionId;
  } catch (error) {
    await connection.rollback();
    console.error("Failed to create pending confession:", error);
    throw error;
  } finally {
    connection.release();
  }
}

export async function finalizeConfession(confessionId, channelMessageId) {
  await db.query(
    "UPDATE `confessions` SET `status` = 'published', `channel_message_id` = ? WHERE `id` = ?",
    [channelMessageId, confessionId]
  );
}

export async function failConfession(confessionId) {
  // We might not want to decrement user's confession_count here,
  // as the attempt was still made. This can be a business logic decision.
  await db.query(
    "UPDATE `confessions` SET `status` = 'failed' WHERE `id` = ?",
    [confessionId]
  );
}

export async function getConfessionsByUserId(telegramId, limit = 5) {
  const [rows] = await db.query(
    "SELECT * FROM `confessions` WHERE `telegram_id` = ? AND `status` = 'published' ORDER BY `created_at` DESC LIMIT ?",
    [telegramId, limit]
  );
  return rows;
}

export async function getConfessionByChannelMessageId(channelMessageId) {
  const [rows] = await db.query(
    'SELECT * FROM `confessions` WHERE `channel_message_id` = ?',
    [channelMessageId]
  );
  return rows[0] || null;
}

export async function getLatestConfessionByUserId(userId) {
  const [rows] = await db.query(
    "SELECT * FROM `confessions` WHERE `telegram_id` = ? AND `status` = 'published' ORDER BY `created_at` DESC LIMIT 1",
    [userId]
  );
  return rows[0] || null;
}

// ─── Rate limit ──────────────────────────────────────────────────────────────

export async function countRecentActions(telegramId, actionType, windowMs = 8 * 60 * 60 * 1000) {
  const windowSec = Math.floor(windowMs / 1000);
  const [[{ total }]] = await db.query(
    `SELECT COUNT(*) AS total FROM \`action_rate_limits\`
      WHERE \`telegram_id\` = ?
        AND \`action_type\` = ?
        AND \`sent_at\` > DATE_SUB(NOW(), INTERVAL ? SECOND)`,
    [telegramId, actionType, windowSec]
  );
  return total;
}

export async function getOldestActionTime(telegramId, actionType, windowMs = 8 * 60 * 60 * 1000) {
  const windowSec = Math.floor(windowMs / 1000);
  const [[row]] = await db.query(
    `SELECT \`sent_at\` FROM \`action_rate_limits\`
      WHERE \`telegram_id\` = ?
        AND \`action_type\` = ?
        AND \`sent_at\` > DATE_SUB(NOW(), INTERVAL ? SECOND)
      ORDER BY \`sent_at\` ASC
      LIMIT 1`,
    [telegramId, actionType, windowSec]
  );
  return row ? new Date(row.sent_at) : new Date();
}

/**
 * Ambil satu slot batas harian SECARA ATOMIK (sebelum mengirim): hitung + INSERT dalam satu transaksi
 * yang mengunci baris user, sehingga pengiriman yang bersamaan / yang masih berjalan tidak bisa sama-sama lolos.
 * Panggil `releaseActionSlot(id)` bila pengiriman gagal.
 * @returns {Promise<{ok: true, id: number}|{ok: false, count: number}>}
 */
export async function reserveActionSlot(telegramId, actionType, maxCount, windowMs = 8 * 60 * 60 * 1000) {
  const windowSec = Math.floor(windowMs / 1000);
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query('SELECT `telegram_id` FROM `users` WHERE `telegram_id` = ? FOR UPDATE', [telegramId]);
    const [[{ total }]] = await conn.query(
      `SELECT COUNT(*) AS total FROM \`action_rate_limits\`
        WHERE \`telegram_id\` = ? AND \`action_type\` = ?
          AND \`sent_at\` > DATE_SUB(NOW(), INTERVAL ? SECOND)`,
      [telegramId, actionType, windowSec]
    );
    if (Number(total) >= maxCount) {
      await conn.rollback();
      return { ok: false, count: Number(total) };
    }
    const [res] = await conn.query('INSERT INTO `action_rate_limits` (`telegram_id`, `action_type`) VALUES (?, ?)', [telegramId, actionType]);
    await conn.commit();
    return { ok: true, id: res.insertId };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

/** Lepas slot yang diambil `reserveActionSlot` (pengiriman gagal). */
export async function releaseActionSlot(id) {
  await db.query('DELETE FROM `action_rate_limits` WHERE `id` = ?', [id]);
}

export async function recordActionSent(telegramId, actionType) {
  await db.query(
    'INSERT INTO `action_rate_limits` (`telegram_id`, `action_type`) VALUES (?, ?)',
    [telegramId, actionType]
  );
}

// PERHATIAN: jangan panggil dengan nilai bawaan dari job; masa simpan harus mencakup jendela rate limit yang
// dikonfigurasi dan statistik 24 jam/top (lihat jobs/rate-limit-cleanup.js).
export async function cleanupOldRateLimits(windowMs = 8 * 60 * 60 * 1000) {
  const windowSec = Math.floor(windowMs / 1000);
  const [result] = await db.query(
    `DELETE FROM \`action_rate_limits\`
      WHERE \`sent_at\` < DATE_SUB(NOW(), INTERVAL ? SECOND)`,
    [windowSec]
  );
  return result.affectedRows;
}

// ─── Rank limit ──────────────────────────────────────────────────────────────

/**
 * Batas aksi per rank (kolom rank_confession_limits). Rank tak dikenal -> 1.
 * @param {'confess'|'hitme'|'showme'} actionType
 */
export async function getActionLimitByRank(rank, actionType) {
  const colMap = {
    confess: 'max_count',
    hitme: 'hitme_max_count',
    showme: 'showme_max_count',
  };
  const col = colMap[actionType] || 'max_count';
  const [rows] = await db.query(
    `SELECT \`${col}\` AS max_count FROM \`rank_confession_limits\` WHERE \`rank\` = ?`,
    [rank]
  );
  return rows[0]?.max_count ?? 1; // baris tak ada atau kolom NULL -> 1
}

// Rank efektif user: jika rank system off ('rank_system_enabled' != '1'), selalu 'member'.
export async function getEffectiveRank(telegramId) {
  const rankEnabled = await getConfig('rank_system_enabled', '0');
  if (rankEnabled !== '1') return 'member';

  const user = await getUserById(telegramId);
  return user?.rank || 'member';
}

// ─── Stats ────────────────────────────────────────────────────────────────────

export async function getTotalConfessions() {
  const [[{ total }]] = await db.query(
    "SELECT COUNT(*) AS total FROM `confessions` WHERE `status` = 'published'"
  );
  return total;
}

// ─── Backward-compat aliases (confess.js) ────────────────────────────────────

export async function countRecentConfessions(telegramId, windowMs) {
  return countRecentActions(telegramId, 'confess', windowMs);
}

export async function getLastConfessionTime(telegramId, windowMs) {
  return getOldestActionTime(telegramId, 'confess', windowMs);
}

export async function recordConfessionSent(telegramId) {
  return recordActionSent(telegramId, 'confess');
}

/** Tandai menfess sudah dihapus admin dari channel (tidak lagi tampil di "Lihat Menfess"). */
export async function markConfessionDeleted(confessionId) {
  await db.query("UPDATE `confessions` SET `status` = 'deleted' WHERE `id` = ?", [confessionId]);
}

/**
 * Cari menfess TERBIT berdasarkan satu hashtag. Kolom `tags` menyimpan hashtag lengkap dengan '#',
 * dipisah koma (mis. "#cinta,#galau"), sehingga `tag` harus diberikan dengan '#'.
 * @returns {Promise<{rows: object[], total: number}>}
 */
export async function searchPublishedByTag(tag, limit = 5, offset = 0) {
  const where = "FIND_IN_SET(?, `tags`) AND `status` = 'published'";
  const [rows] = await db.query(
    `SELECT * FROM \`confessions\` WHERE ${where} ORDER BY \`created_at\` DESC, \`id\` DESC LIMIT ? OFFSET ?`,
    [tag, limit, offset]
  );
  const [[{ total }]] = await db.query(`SELECT COUNT(*) AS total FROM \`confessions\` WHERE ${where}`, [tag]);
  return { rows, total: Number(total) };
}

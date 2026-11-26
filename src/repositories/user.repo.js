/**
 * User repository — semua query terkait user, profile, privacy.
 * Phase 2: extracted from commands/database.js
 */
import { db } from '../services/db.js';
import { isUpgrade } from '../utils/rank-upgrade.js';

export async function getUserById(telegramId) {
  const [rows] = await db.query(
    `SELECT u.telegram_id, u.rank, u.gender, u.origin, u.username, u.hide_username, u.hide_gender, u.hide_origin, u.free_menfess_balance, u.referrer_id, u.is_cofounder, r.max_count
     FROM \`users\` u
     LEFT JOIN \`rank_confession_limits\` r ON r.\`rank\` = u.\`rank\`
     WHERE u.telegram_id = ?`,
    [telegramId]
  );
  return rows[0] || null;
}

export async function getUserFullProfile(telegramId) {
  const [rows] = await db.query(
    `SELECT u.telegram_id, u.rank, u.gender, u.origin, u.registered_at, u.is_active, r.max_count, r.hitme_max_count, r.showme_max_count
     FROM \`users\` u
     LEFT JOIN \`rank_confession_limits\` r ON u.rank = r.rank
     WHERE u.telegram_id = ?`,
    [telegramId]
  );
  return rows[0] || null;
}

export async function getUsersPaginated(limit = 10, offset = 0) {
  const [rows] = await db.query(
    `SELECT u.telegram_id, u.username, u.rank, u.gender, u.origin, u.registered_at, u.is_active, u.confession_count AS total_confessions
    FROM \`users\` u
    ORDER BY u.registered_at DESC
    LIMIT ? OFFSET ?`,
    [limit, offset]
  );
  return rows;
}

export async function countAllUsers() {
  const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM `users`');
  return total;
}

/**
 * Normalisasi kueri cari user: ID numerik -> pencarian id; selain itu username (awalan "@" dibuang,
 * karakter wildcard LIKE (% _ dan backslash) di-escape agar dicari apa adanya).
 */
function parseUserQuery(query) {
  const q = String(query ?? '').trim().replace(/^@/, '');
  if (/^\d+$/.test(q)) return { id: Number(q) };
  return { like: `%${q.replace(/[\\%_]/g, '\\$&')}%` };
}

export async function searchUsers(query, limit = 10, offset = 0) {
  const { id, like } = parseUserQuery(query);
  const cols = 'u.telegram_id, u.username, u.rank, u.gender, u.origin, u.registered_at, u.is_active, u.confession_count AS total_confessions';
  const [rows] = id !== undefined
    ? await db.query(`SELECT ${cols} FROM \`users\` u WHERE u.telegram_id = ? LIMIT ? OFFSET ?`, [id, limit, offset])
    : await db.query(`SELECT ${cols} FROM \`users\` u WHERE u.username LIKE ? ORDER BY u.registered_at DESC, u.telegram_id DESC LIMIT ? OFFSET ?`, [like, limit, offset]);
  return rows;
}

export async function countSearchUsers(query) {
  const { id, like } = parseUserQuery(query);
  const [[{ total }]] = id !== undefined
    ? await db.query('SELECT COUNT(*) AS total FROM `users` WHERE `telegram_id` = ?', [id])
    : await db.query('SELECT COUNT(*) AS total FROM `users` WHERE `username` LIKE ?', [like]);
  return Number(total);
}

/** Daftar user yang SEDANG di-ban (ban aktif di user_bans; konsisten dengan getBannedUsersCount). */
export async function getBannedUsersPaginated(limit = 10, offset = 0) {
  const [rows] = await db.query(
    `SELECT u.telegram_id, u.username, u.rank, u.gender, u.origin, u.registered_at
    FROM \`users\` u
    WHERE EXISTS (
      SELECT 1 FROM \`user_bans\` b
      WHERE b.telegram_id = u.telegram_id AND b.is_active = 1
        AND (b.ban_type = 'permanent' OR b.expires_at > NOW())
    )
    ORDER BY u.registered_at DESC, u.telegram_id DESC
    LIMIT ? OFFSET ?`,
    [limit, offset]
  );
  return rows;
}

/** Detail lengkap satu user untuk halaman admin (null jika tidak ada). */
export async function getAdminUserDetail(telegramId) {
  const [rows] = await db.query(
    `SELECT u.telegram_id, u.username, u.rank, u.gender, u.origin, u.registered_at, u.is_active,
            u.confession_count, u.free_menfess_balance, u.referrer_id, u.is_cofounder,
            COALESCE(w.balance, 0) AS coin_balance,
            (SELECT COUNT(*) FROM \`users\` r WHERE r.referrer_id = u.telegram_id) AS referral_count,
            (SELECT COUNT(*) FROM \`reports\` rp JOIN \`confessions\` c ON rp.target_message_id = c.id
              WHERE c.telegram_id = u.telegram_id) AS reports_against
     FROM \`users\` u
     LEFT JOIN \`user_wallets\` w ON w.user_id = u.telegram_id
     WHERE u.telegram_id = ?`,
    [telegramId]
  );
  const r = rows[0];
  if (!r) return null;
  return {
    ...r,
    confession_count: Number(r.confession_count),
    free_menfess_balance: Number(r.free_menfess_balance),
    coin_balance: Number(r.coin_balance),
    referral_count: Number(r.referral_count),
    reports_against: Number(r.reports_against),
  };
}

export async function countNewUsers() {
    const [[result]] = await db.query(
        `SELECT
            SUM(CASE WHEN registered_at >= NOW() - INTERVAL 1 DAY THEN 1 ELSE 0 END) AS day1,
            SUM(CASE WHEN registered_at >= NOW() - INTERVAL 7 DAY THEN 1 ELSE 0 END) AS day7,
            SUM(CASE WHEN registered_at >= NOW() - INTERVAL 30 DAY THEN 1 ELSE 0 END) AS day30
        FROM \`users\``,
    );
    return { day1: result.day1 || 0, day7: result.day7 || 0, day30: result.day30 || 0 };
}

/**
 * User aktif dalam 24 jam terakhir = user berbeda yang melakukan aksi (menfess / hit me / show me)
 * menurut action_rate_limits. (Sebelumnya menghitung user BARU 24 jam; itu ada di countNewUsers.)
 */
export async function getActiveUsersToday() {
  const [[{ total }]] = await db.query(
    'SELECT COUNT(DISTINCT `telegram_id`) AS total FROM `action_rate_limits` WHERE `sent_at` >= NOW() - INTERVAL 1 DAY'
  );
  return Number(total);
}

/**
 * Jumlah user yang SEDANG di-ban (ban aktif di user_bans, sumber kebenaran yang dibaca middleware).
 * Ban sementara yang sudah lewat tidak dihitung. Tidak mengubah data.
 */
export async function getBannedUsersCount() {
  const [[{ total }]] = await db.query(
    "SELECT COUNT(DISTINCT `telegram_id`) AS total FROM `user_bans` WHERE `is_active` = 1 AND (`ban_type` = 'permanent' OR `expires_at` > NOW())"
  );
  return Number(total);
}

export async function getTotalUserConfessions(telegramId) {
  const [rows] = await db.query(
    'SELECT confession_count AS total FROM `users` WHERE `telegram_id` = ?',
    [telegramId]
  );
  return rows[0]?.total ?? 0;
}

export async function getTopUsersByAction(actionType, limit = 5) {
  const [rows] = await db.query(
    `SELECT u.telegram_id, u.username, u.rank, COUNT(a.id) AS total
    FROM \`action_rate_limits\` a
    JOIN \`users\` u ON a.telegram_id = u.telegram_id
    WHERE a.action_type = ?
    GROUP BY u.telegram_id, u.username, u.rank
    ORDER BY total DESC
    LIMIT ?`,
    [actionType, limit]
  );
  return rows;
}

export async function getPrivacySettings(telegramId) {
  const [rows] = await db.query(
    'SELECT `hide_username`, `hide_gender`, `hide_origin` FROM `users` WHERE `telegram_id` = ?',
    [telegramId]
  );
  return rows[0] || { hide_username: 0, hide_gender: 0, hide_origin: 0 };
}

export async function setPrivacyField(telegramId, field, value) {
  const allowed = ['hide_username', 'hide_gender', 'hide_origin'];
  if (!allowed.includes(field)) throw new Error('Invalid privacy field');
  await db.query(
    `UPDATE \`users\` SET \`${field}\` = ? WHERE \`telegram_id\` = ?`,
    [value, telegramId]
  );
}

export async function updateOrigin(telegramId, origin) {
  await db.query(
    'UPDATE `users` SET `origin` = ? WHERE `telegram_id` = ?',
    [origin, telegramId]
  );
}

export async function updateUserRank(telegramId, rank) {
  await db.query(
    'UPDATE `users` SET `rank` = ? WHERE `telegram_id` = ?',
    [rank, telegramId]
  );
}

export async function updateGender(telegramId, gender) {
  await db.query(
    'UPDATE `users` SET `gender` = ? WHERE `telegram_id` = ?',
    [gender, telegramId]
  );
}

export async function updateUsername(telegramId, username) {
  await db.query(
    'UPDATE `users` SET `username` = ? WHERE `telegram_id` = ?',
    [username || null, telegramId]
  );
}

export async function recordReferralPayout(recipientId, newUserId, level, rewardAmount) {
  await db.query(
    'INSERT INTO `referral_payouts` (`recipient_id`, `new_user_id`, `level`, `reward_amount`) VALUES (?, ?, ?, ?)',
    [recipientId, newUserId, level, rewardAmount]
  );
}

export async function getCoFounders() {
  const [rows] = await db.query(
    'SELECT `telegram_id`, `username` FROM `users` WHERE `is_cofounder` = 1'
  );
  return rows;
}

export async function setUserCoFounderStatus(userId, status) {
  const isCoFounder = status ? 1 : 0;
  await db.query(
    'UPDATE `users` SET `is_cofounder` = ? WHERE `telegram_id` = ?',
    [isCoFounder, userId]
  );
}

/**
 * Ambil 1 saldo menfess gratis secara atomik (UPDATE bersyarat saldo > 0): dua pengiriman bersamaan tidak bisa
 * memakai saldo yang sama. @returns {Promise<number|null>} sisa saldo, atau null bila saldo kosong.
 */
export async function claimFreeMenfess(telegramId) {
  const [res] = await db.query(
    'UPDATE `users` SET `free_menfess_balance` = `free_menfess_balance` - 1 WHERE `telegram_id` = ? AND `free_menfess_balance` > 0',
    [telegramId]
  );
  if (res.affectedRows !== 1) return null;
  const [[row]] = await db.query('SELECT `free_menfess_balance` AS balance FROM `users` WHERE `telegram_id` = ?', [telegramId]);
  return Number(row.balance);
}

/** Kembalikan saldo gratis yang sudah diambil (pengiriman gagal). */
export async function refundFreeMenfess(telegramId) {
  await db.query('UPDATE `users` SET `free_menfess_balance` = `free_menfess_balance` + 1 WHERE `telegram_id` = ?', [telegramId]);
}

export async function decrementFreeMenfessBalance(telegramId, amount = 1) {
  await db.query(
    'UPDATE `users` SET `free_menfess_balance` = GREATEST(0, `free_menfess_balance` - ?) WHERE `telegram_id` = ?',
    [amount, telegramId]
  );
}

/**
 * Assign a rank to a user, with an optional expiration date.
 * @param {object} options - The options object.
 * @param {number} options.userId - The ID of the user.
 * @param {string} options.rank - The name of the rank.
 * @param {string|null} [options.expiresAt=null] - The expiration date in ISO 8601 format.
 */
/**
 * Kunci baris user (FOR UPDATE) lalu cek apakah `rank` lebih tinggi dari rank sekarang (aturan `isUpgrade`),
 * pada koneksi yang sudah berada di dalam transaksi. Karena dikunci, dua pembelian bersamaan (webhook Rupiah +
 * koin) dibandingkan dengan rank terbaru dan tidak saling menurunkan. Pemanggil yang menerapkan rank
 * (`assignRank`) pada koneksi yang sama sebelum commit.
 * @returns {Promise<{upgrade: boolean, currentRank: string|null}>} currentRank = rank sekarang (null bila user tidak ada)
 */
export async function lockAndCheckRankUpgrade(connection, telegramId, rank) {
  const [users] = await connection.query('SELECT `rank` FROM `users` WHERE `telegram_id` = ? FOR UPDATE', [telegramId]);
  if (users.length !== 1) return { upgrade: false, currentRank: null };
  const currentRank = users[0].rank || 'member';
  if (currentRank === rank) return { upgrade: false, currentRank };

  const [limits] = await connection.query(
    'SELECT `rank`, `max_count`, `hitme_max_count`, `showme_max_count` FROM `rank_confession_limits` WHERE `rank` IN (?, ?)',
    [currentRank, rank]
  );
  const target = limits.find((r) => r.rank === rank);
  const current = limits.find((r) => r.rank === currentRank);
  return { upgrade: Boolean(target) && isUpgrade(current, target), currentRank };
}

/**
 * Naikkan rank HANYA bila lebih tinggi, dalam transaksinya sendiri (dipakai webhook pembelian rank Rupiah).
 * @returns {Promise<{applied: boolean, currentRank: string|null}>}
 */
export async function applyRankUpgrade(telegramId, rank) {
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    const { upgrade, currentRank } = await lockAndCheckRankUpgrade(connection, telegramId, rank);
    if (upgrade) await assignRank({ userId: telegramId, rank }, connection);
    await connection.commit();
    return { applied: upgrade, currentRank };
  } catch (err) {
    await connection.rollback().catch(() => {});
    throw err;
  } finally {
    connection.release();
  }
}

export async function assignRank({ userId, rank }, connection = db) {
  await connection.query(
    `UPDATE \`users\` SET \`rank\` = ? WHERE \`telegram_id\` = ?`,
    [rank, userId]
  );
}

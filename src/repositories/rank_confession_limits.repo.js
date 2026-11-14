/**
 * Rank Confession Limits repository — query-query terkait rank_confession_limits.
 */
import { db } from '../services/db.js';

/**
 * Mendapatkan semua rank confession limits.
 * @returns {Promise<Array<object>>}
 */
export async function getActiveRankLimits() {
  const [rows] = await db.query('SELECT * FROM `rank_confession_limits`');
  return rows;
}

/**
 * Mendapatkan satu rank confession limit berdasarkan namanya.
 * @param {string} rank - Nama rank yang dicari.
 * @returns {Promise<object|null>}
 */
export async function getRankLimitByName(rank) {
  const [rows] = await db.query('SELECT * FROM `rank_confession_limits` WHERE `rank` = ?', [rank]);
  return rows[0] || null;
}

/**
 * Membuat rank confession limit baru.
 * @param {object} limitData - Data untuk rank confession limit baru.
 * @returns {Promise<object>}
 */
export async function createRankLimit(limitData) {
  const { rank, max_count, hitme_max_count, showme_max_count, price_coins, price_idr } = limitData;
  // is_active = 1: rank baru langsung bisa dipakai (tanpa ini kolom NULL = nonaktif).
  const [result] = await db.query(
    `INSERT INTO \`rank_confession_limits\` (\`rank\`, max_count, is_active, hitme_max_count, showme_max_count, price_coins, price_idr) VALUES (?, ?, 1, ?, ?, ?, ?)`,
    [rank, max_count, hitme_max_count, showme_max_count, price_coins, price_idr]
  );
  return result;
}

/**
 * Memperbarui rank confession limit yang ada.
 * @param {string} rankName - Nama rank yang akan diperbarui.
 * @param {object} limitData - Data rank confession limit yang baru.
 * @returns {Promise<object>}
 */
export async function updateRankLimit(rankName, limitData) {
  const [result] = await db.query('UPDATE `rank_confession_limits` SET ? WHERE `rank` = ?', [
    limitData,
    rankName,
  ]);
  return result;
}

/** Emoji rank buatan admin (hanya baris yang emojinya terisi). @returns {Promise<Map<string,string>>} */
export async function getRankEmojis() {
  const [rows] = await db.query("SELECT `rank`, `emoji` FROM `rank_confession_limits` WHERE `emoji` IS NOT NULL AND `emoji` <> ''");
  return new Map(rows.map((r) => [String(r.rank).trim().toLowerCase(), r.emoji]));
}

/** Setel emoji rank (null = hapus). @returns {Promise<boolean>} false jika rank tidak ada. */
export async function setRankEmoji(rankName, emoji) {
  const [res] = await db.query('UPDATE `rank_confession_limits` SET `emoji` = ? WHERE `rank` = ?', [emoji ?? null, rankName]);
  return res.affectedRows === 1;
}

/** Jumlah user yang memakai sebuah rank. */
export async function countUsersWithRank(rankName) {
  const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM `users` WHERE `rank` = ?', [rankName]);
  return Number(total);
}

/**
 * Hapus rank hanya jika TIDAK ada user yang memakainya (satu statement atomik: tidak ada celah
 * antara pengecekan dan penghapusan).
 * @returns {Promise<boolean>} true jika terhapus.
 */
export async function deleteRankLimitIfUnused(rankName) {
  const [res] = await db.query(
    'DELETE FROM `rank_confession_limits` WHERE `rank` = ? AND NOT EXISTS (SELECT 1 FROM `users` WHERE `rank` = ?)',
    [rankName, rankName]
  );
  return res.affectedRows === 1;
}

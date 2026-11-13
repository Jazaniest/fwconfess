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
  const [result] = await db.query(
    `INSERT INTO \`rank_confession_limits\` (\`rank\`, max_count, hitme_max_count, showme_max_count, price_coins, price_idr) VALUES (?, ?, ?, ?, ?, ?)`,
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

/**
 * Menghapus rank confession limit.
 * @param {string} rankName - Nama rank yang akan dihapus.
 * @returns {Promise<void>}
 */
export async function deleteRankLimit(rankName) {
  await db.query('DELETE FROM `rank_confession_limits` WHERE `rank` = ?', [rankName]);
}

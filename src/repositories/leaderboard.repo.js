import { db } from '../services/db.js';
import { getWeek, getWeekYear } from 'date-fns';

/**
 * Kunci minggu (Senin-Minggu) untuk sebuah tanggal. `year` adalah tahun-minggu, bukan tahun kalender:
 * 29-31 Des bisa masuk minggu 1 tahun berikutnya; getFullYear() akan mencampurnya dengan minggu 1 tahun ini.
 */
export function getWeekKey(date = new Date()) {
  return {
    week: getWeek(date, { weekStartsOn: 1 }),
    year: getWeekYear(date, { weekStartsOn: 1 }),
  };
}

/**
 * Peringkat teratas untuk satu jenis papan di satu minggu. Seri diurutkan siapa yang lebih dulu tercatat.
 * @returns {Promise<Array<{user_id:number, username:string|null, hide_username:number, score:number}>>}
 */
export async function getTop(type, week, year, limit = 5) {
  const [rows] = await db.query(
    `SELECT l.user_id, u.username, u.hide_username, l.score
     FROM leaderboards l
     JOIN users u ON l.user_id = u.telegram_id
     WHERE l.type = ? AND l.week_of_year = ? AND l.year = ?
     ORDER BY l.score DESC, l.id ASC
     LIMIT ?`,
    [type, week, year, limit]
  );
  return rows;
}

/** Nama tampilan di papan: user yang menyembunyikan username tampil "Anonim". */
export function displayName(row) {
  if (Number(row.hide_username) === 1) return 'Anonim';
  return row.username ? `@${row.username}` : `User (${String(row.user_id).slice(-4)})`;
}

/**
 * Mencatat sebuah aksi yang akan dihitung di papan peringkat.
 * @param {number} userId ID Telegram pengguna.
 * @param {'weekly_confessions' | 'weekly_donations' | 'weekly_hitme_received'} type Jenis aksi.
 * @param {number} score Nilai yang akan ditambahkan.
 */
export async function recordAction(userId, type, score = 1) {
  if (!userId || !type) return;

  const { week: weekOfYear, year } = getWeekKey();

  try {
    const query = `
      INSERT INTO leaderboards (user_id, type, score, week_of_year, year)
      VALUES (?, ?, ?, ?, ?)
      ON DUPLICATE KEY UPDATE score = score + VALUES(score);
    `;
    await db.query(query, [userId, type, score, weekOfYear, year]);
    console.log(`🏆 Leaderboard: Aksi '${type}' untuk user ${userId} berhasil dicatat.`);
  } catch (error) {
    console.error(`❌ Gagal mencatat aksi leaderboard untuk user ${userId}:`, error);
  }
}

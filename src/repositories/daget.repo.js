/**
 * Daget repository — query daget (undian) dan pemenang.
 * Phase 2: extracted from commands/database.js (standalone functions)
 */
import { db } from '../services/db.js';

// ─── Dagetan ────────────────────────────────────────────────────────────────

export async function dbCreateDaget(title, winnerCount, ranks, drawAt, createdBy) {
  const [result] = await db.query(
    `INSERT INTO \`dagetan\`
      (\`title\`, \`winner_count\`, \`ranks\`, \`draw_at\`, \`created_by\`)
     VALUES (?, ?, ?, ?, ?)`,
    [title, winnerCount, JSON.stringify(ranks), drawAt, createdBy] // Date: mysql2 memformat sesuai zona waktu pool, sama dengan saat dibaca
  );
  return result.insertId;
}

export async function dbGetDagetById(id) {
  const [rows] = await db.query(
    'SELECT * FROM `dagetan` WHERE `id` = ?',
    [id]
  );
  return rows[0] || null;
}

export async function dbGetActiveDagetan() {
  const [rows] = await db.query(
    "SELECT * FROM `dagetan` WHERE `status` = 'waiting' ORDER BY `draw_at` ASC"
  );
  return rows;
}

export async function dbMarkDagetDrawn(id) {
  await db.query(
    "UPDATE `dagetan` SET `status` = 'drawn', `drawn_at` = NOW() WHERE `id` = ?",
    [id]
  );
}

/** Batalkan daget yang masih 'waiting'. Mengembalikan false jika sudah bukan 'waiting'. */
export async function dbMarkDagetCancelled(id) {
  const [res] = await db.query(
    "UPDATE `dagetan` SET `status` = 'cancelled' WHERE `id` = ? AND `status` = 'waiting'",
    [id]
  );
  return res.affectedRows === 1;
}

/**
 * Undi secara atomik: klaim daget ('waiting' -> 'drawn') dan simpan pemenang dalam satu transaksi.
 * Hanya satu pemanggil yang berhasil walau undian dipicu bersamaan (dua timer / restart).
 * @returns {Promise<boolean>} false jika daget sudah diundi / dibatalkan.
 */
export async function dbDrawDaget(id, winners) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [res] = await conn.query(
      "UPDATE `dagetan` SET `status` = 'drawn', `drawn_at` = NOW() WHERE `id` = ? AND `status` = 'waiting'",
      [id]
    );
    if (res.affectedRows !== 1) {
      await conn.rollback();
      return false;
    }
    if (winners.length) {
      await conn.query(
        'INSERT INTO `daget_winners` (`daget_id`, `telegram_id`, `username`) VALUES ?',
        [winners.map(w => [id, w.telegram_id, w.username || null])]
      );
    }
    await conn.commit();
    return true;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

/** Rank yang bisa dipilih sebagai syarat peserta: rank aktif di rank_confession_limits. */
export async function dbGetSelectableRanks() {
  const [rows] = await db.query('SELECT `rank` FROM `rank_confession_limits` WHERE `is_active` = 1 ORDER BY `max_count` ASC, `rank` ASC');
  return rows.map(r => r.rank);
}

// ─── Pemenang ───────────────────────────────────────────────────────────────

export async function dbSaveDagetWinners(dagetId, winners) {
  if (!winners.length) return;
  const values = winners.map(w => [dagetId, w.telegram_id, w.username || null]);
  await db.query(
    'INSERT INTO `daget_winners` (`daget_id`, `telegram_id`, `username`) VALUES ?',
    [values]
  );
}

export async function dbGetDagetWinners(dagetId) {
  const [rows] = await db.query(
    'SELECT * FROM `daget_winners` WHERE `daget_id` = ? ORDER BY `id` ASC',
    [dagetId]
  );
  return rows;
}

// ─── Pool peserta ───────────────────────────────────────────────────────────

export async function dbGetEligibleUsers(ranks) {
  if (!ranks.length) return [];
  const placeholders = ranks.map(() => '?').join(', ');
  const [rows] = await db.query(
    `SELECT \`telegram_id\`, \`username\`
     FROM   \`users\`
     WHERE  \`is_active\` = 1
       AND  \`rank\` IN (${placeholders})`,
    ranks
  );
  return rows;
}

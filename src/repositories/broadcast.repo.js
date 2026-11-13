/**
 * Broadcast repository — penerima broadcast, riwayat, dan log admin.
 */
import { db } from '../services/db.js';

const TARGET_WHERE = {
  all: '',
  active: 'WHERE is_active = 1',
  banned: 'WHERE is_active = 0',
};

export const BROADCAST_TARGETS = Object.keys(TARGET_WHERE);

/** Hitungan audience: total, aktif, nonaktif/banned. */
export async function getAudienceCounts() {
  const [[row]] = await db.query(
    `SELECT COUNT(*) AS totalUsers,
            COALESCE(SUM(is_active = 1), 0) AS activeUsers,
            COALESCE(SUM(is_active = 0), 0) AS bannedUsers
     FROM users`
  );
  return {
    totalUsers: Number(row.totalUsers),
    activeUsers: Number(row.activeUsers),
    bannedUsers: Number(row.bannedUsers),
  };
}

/** ID Telegram penerima untuk satu target ('all' | 'active' | 'banned'). */
export async function getRecipientIds(target) {
  if (!(target in TARGET_WHERE)) throw new Error(`Target broadcast tidak dikenal: ${target}`);
  const [rows] = await db.query(`SELECT telegram_id FROM users ${TARGET_WHERE[target]} ORDER BY telegram_id`);
  return rows.map((r) => r.telegram_id);
}

/** Simpan riwayat broadcast. */
export async function saveBroadcast(target, text) {
  await db.query('INSERT INTO broadcasts (message_text) VALUES (?)', [`[${target}] ${text}`]);
}

/** Catat tindakan admin. */
export async function logAdminAction(action, target) {
  await db.query('INSERT INTO admin_logs (admin_action, target) VALUES (?, ?)', [action, String(target).slice(0, 100)]);
}

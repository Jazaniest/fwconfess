/**
 * Stats repository — angka ringkasan untuk panel admin (bot dan web).
 */
import { db } from '../services/db.js';

/** Menfess terbit dalam 24 jam / 7 hari / 30 hari terakhir. */
export async function getConfessionCounts() {
  const [[r]] = await db.query(
    `SELECT COALESCE(SUM(created_at >= NOW() - INTERVAL 1 DAY), 0) AS day1,
            COALESCE(SUM(created_at >= NOW() - INTERVAL 7 DAY), 0) AS day7,
            COALESCE(SUM(created_at >= NOW() - INTERVAL 30 DAY), 0) AS day30
     FROM \`confessions\` WHERE \`status\` = 'published'`
  );
  return { day1: Number(r.day1), day7: Number(r.day7), day30: Number(r.day30) };
}

/** Request Hit Me yang masih menunggu jawaban pemilik menfess. */
export async function getPendingHitmeCount() {
  const [[{ total }]] = await db.query("SELECT COUNT(*) AS total FROM `hitme_requests` WHERE `status` = 'pending'");
  return Number(total);
}

/** Chat anonim untuk halaman web (bentuk kolom disesuaikan dengan view: is_active). */
export async function listAnonymousChats(limit, offset) {
  const [rows] = await db.query(
    `SELECT id, confession_id, confessor_id, hitter_id, (status = 'active') AS is_active, created_at, ended_at
     FROM \`anonymous_chats\` ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    [limit, offset]
  );
  return rows;
}

export async function countAnonymousChats() {
  const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM `anonymous_chats`');
  return Number(total);
}

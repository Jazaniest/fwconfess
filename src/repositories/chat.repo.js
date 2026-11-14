/**
 * Chat repository — statistik chat anonim (tabel anonymous_chats) dan hit yang diterima.
 * Fungsi untuk sistem lama (chat_sessions, anonymous_messages, reveal_status) dihapus (A6);
 * chat anonim kini dikelola handlers/chat/chat-manager.js + anonymous_chats.
 */
import { db } from '../services/db.js';

export async function getTotalHitsReceived(userId) {
    const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM `hitme_requests` WHERE `confession_author_id` = ?', [userId]);
    return total;
}

export async function getSessionStats() {
  try {
    // Chat anonim kini disimpan di anonymous_chats (chat_sessions = tabel lama). Isi pesan tidak
    // disimpan (hanya diteruskan), jadi `messages` selalu 0.
    const [[row]] = await db.query(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(status = 'active'), 0) AS active,
              COALESCE(SUM(status <> 'active'), 0) AS completed,
              COALESCE(SUM(revealed_at IS NOT NULL), 0) AS reveals
       FROM \`anonymous_chats\``
    );
    return {
      total: Number(row.total), active: Number(row.active), completed: Number(row.completed),
      messages: 0, reveals: Number(row.reveals),
    };
  } catch (error) {
    console.error('Error getting session stats:', error);
    return { total: 0, active: 0, completed: 0, messages: 0, reveals: 0 };
  }
}


/**
 * Showme repository — permintaan Show Me (tabel showme_requests).
 * Antrian per owner = baris 'pending' terurut id; yang pertama = aktif.
 * Perpindahan status memakai UPDATE bersyarat (status='pending') supaya aman dari klik ganda.
 */
import { db } from '../services/db.js';

export const REQUEST_EXPIRY_HOURS = 24;

export async function createRequest({ requestId, fromUserId, toUserId, messageId, pendingMsgId }) {
  await db.query(
    'INSERT INTO `showme_requests` (`request_id`, `from_user_id`, `to_user_id`, `message_id`, `pending_msg_id`) VALUES (?, ?, ?, ?, ?)',
    [requestId, fromUserId, toUserId, messageId, pendingMsgId ?? null]
  );
}

export async function getPendingRequest(requestId) {
  const [rows] = await db.query(
    "SELECT * FROM `showme_requests` WHERE `request_id` = ? AND `status` = 'pending'",
    [requestId]
  );
  return rows[0] || null;
}

/** Request pertama di antrian owner (yang aktif / sedang menunggu aksi). */
export async function getActiveForOwner(ownerId) {
  const [rows] = await db.query(
    "SELECT * FROM `showme_requests` WHERE `to_user_id` = ? AND `status` = 'pending' ORDER BY `id` ASC LIMIT 1",
    [ownerId]
  );
  return rows[0] || null;
}

export async function hasPendingDuplicate(fromUserId, toUserId, messageId) {
  const [rows] = await db.query(
    "SELECT 1 FROM `showme_requests` WHERE `from_user_id` = ? AND `to_user_id` = ? AND `message_id` = ? AND `status` = 'pending' LIMIT 1",
    [fromUserId, toUserId, messageId]
  );
  return rows.length > 0;
}

export async function countPending(ownerId = null) {
  const [[{ total }]] = ownerId === null
    ? await db.query("SELECT COUNT(*) AS total FROM `showme_requests` WHERE `status` = 'pending'")
    : await db.query("SELECT COUNT(*) AS total FROM `showme_requests` WHERE `status` = 'pending' AND `to_user_id` = ?", [ownerId]);
  return total;
}

export async function markNotified(requestId) {
  await db.query('UPDATE `showme_requests` SET `notified_at` = NOW() WHERE `request_id` = ?', [requestId]);
}

/** Pindahkan pending -> status akhir. true bila berhasil (tepat satu pemenang saat klik bersamaan). */
export async function resolve(requestId, status, ownerId = null) {
  const [result] = ownerId === null
    ? await db.query(
        "UPDATE `showme_requests` SET `status` = ?, `resolved_at` = NOW() WHERE `request_id` = ? AND `status` = 'pending'",
        [status, requestId]
      )
    : await db.query(
        "UPDATE `showme_requests` SET `status` = ?, `resolved_at` = NOW() WHERE `request_id` = ? AND `status` = 'pending' AND `to_user_id` = ?",
        [status, requestId, ownerId]
      );
  return result.affectedRows === 1;
}

/** Batalkan resolve (mis. pengiriman data gagal setelah di-klaim) agar owner bisa mencoba lagi. */
export async function reopen(requestId, fromStatus) {
  await db.query(
    "UPDATE `showme_requests` SET `status` = 'pending', `resolved_at` = NULL WHERE `request_id` = ? AND `status` = ?",
    [requestId, fromStatus]
  );
}

/** Tandai pending yang lebih tua dari 24 jam sebagai 'expired'; kembalikan baris yang benar-benar berhasil. */
export async function expireOld(hours = REQUEST_EXPIRY_HOURS) {
  const [rows] = await db.query(
    "SELECT * FROM `showme_requests` WHERE `status` = 'pending' AND `created_at` < DATE_SUB(NOW(), INTERVAL ? HOUR) ORDER BY `id` ASC",
    [hours]
  );
  const expired = [];
  for (const row of rows) {
    if (await resolve(row.request_id, 'expired')) expired.push(row);
  }
  return expired;
}

export async function listPendingByOwner() {
  const [rows] = await db.query(
    "SELECT `to_user_id`, `request_id` FROM `showme_requests` WHERE `status` = 'pending' ORDER BY `to_user_id`, `id`"
  );
  return rows;
}

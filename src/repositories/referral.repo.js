/**
 * Referral repository: pembayaran reward referral.
 */
import { db } from '../services/db.js';
import { creditOnConnection } from './economy.repo.js';

/** Sudah pernah ada reward yang dibayar untuk pendaftaran user ini? */
export async function hasReferralPayout(newUserId) {
  const [rows] = await db.query('SELECT `id` FROM `referral_payouts` WHERE `new_user_id` = ? LIMIT 1', [newUserId]);
  return rows.length > 0;
}

/**
 * Ringkasan untuk halaman "Ajak Teman": jumlah user yang mendaftar lewat link `userId`, dan total koin
 * referral yang pernah diterima `userId` (semua level + bonus co-founder).
 * @returns {Promise<{invited: number, earned: number}>}
 */
export async function getReferralStats(userId) {
  const [[row]] = await db.query(
    'SELECT (SELECT COUNT(*) FROM `users` WHERE `referrer_id` = ?) AS invited, ' +
      '(SELECT COALESCE(SUM(`reward_amount`), 0) FROM `referral_payouts` WHERE `recipient_id` = ?) AS earned',
    [userId, userId]
  );
  return { invited: Number(row.invited), earned: Number(row.earned) };
}

/**
 * Bayar SEMUA reward referral untuk satu user baru dalam satu transaksi: kredit koin + catat
 * `referral_payouts` per penerima. Semua atau tidak sama sekali: gagal di tengah rantai -> rollback,
 * tidak ada koin yang masuk dan pemicu berikutnya bisa mencoba lagi.
 *
 * Baris user baru dikunci (FOR UPDATE) sebelum cek "sudah dibayar", jadi pemicu bersamaan
 * (webhook Rupiah + beli dengan koin, atau retry) antre di sini dan hanya yang pertama membayar.
 *
 * @param {number} newUserId
 * @param {Array<{recipientId: number, level: number, amount: number, type: string, description: string}>} payouts
 * @returns {Promise<boolean>} true bila dibayar; false bila daftar kosong atau sudah pernah dibayar
 */
export async function payReferralRewards(newUserId, payouts) {
  if (payouts.length === 0) return false;
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    await connection.query('SELECT `telegram_id` FROM `users` WHERE `telegram_id` = ? FOR UPDATE', [newUserId]);
    const [done] = await connection.query(
      'SELECT `id` FROM `referral_payouts` WHERE `new_user_id` = ? LIMIT 1 FOR UPDATE',
      [newUserId]
    );
    if (done.length > 0) {
      await connection.rollback();
      return false;
    }

    for (const p of payouts) {
      await creditOnConnection(connection, p.recipientId, p.amount, p.type, p.description);
      await connection.query(
        'INSERT INTO `referral_payouts` (`recipient_id`, `new_user_id`, `level`, `reward_amount`) VALUES (?, ?, ?, ?)',
        [p.recipientId, newUserId, p.level, p.amount]
      );
    }

    await connection.commit();
    return true;
  } catch (err) {
    await connection.rollback().catch(() => {});
    throw err;
  } finally {
    connection.release();
  }
}

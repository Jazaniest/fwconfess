import { db } from '../services/db.js';
import { randomUUID } from 'crypto';
import { assignRank, lockAndCheckRankUpgrade } from './user.repo.js';

/**
 * Mendapatkan atau membuat dompet untuk pengguna.
 * @param {number} userId ID Telegram pengguna.
 * @returns {Promise<{user_id: number, balance: number}>}
 */
export async function getWallet(userId) {
  const [wallets] = await db.query('SELECT * FROM user_wallets WHERE user_id = ?', [userId]);
  if (wallets.length > 0) {
    // DECIMAL dikembalikan mysql2 sebagai string; ubah ke number.
    return { ...wallets[0], balance: Number(wallets[0].balance) };
  }
  // Jika dompet belum ada, buatkan yang baru.
  await db.query('INSERT INTO user_wallets (user_id, balance) VALUES (?, 0) ON DUPLICATE KEY UPDATE user_id = user_id', [userId]);
  return { user_id: userId, balance: 0 };
}

/**
 * Menambah koin ke dompet pengguna.
 * @param {number} userId ID Telegram pengguna.
 * @param {number} amount Jumlah koin yang ditambahkan.
 * @param {'referral_bonus' | 'cofounder_bonus' | 'refund_super_hit' | 'refund_rank_purchase'} type Jenis transaksi.
 * @param {string} description Deskripsi transaksi.
 * @param {string} transactionId ID transaksi eksternal jika ada.
 * @returns {Promise<boolean>}
 */
export async function addCoins(userId, amount, type, description, transactionId = null) {
  if (amount <= 0) return false;
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();
    await creditOnConnection(connection, userId, amount, type, description, transactionId);
    await connection.commit();
    console.log(`💰 Ekonomi: ${amount} koin ditambahkan ke user ${userId} untuk '${description}'.`);
    return true;
  } catch (error) {
    await connection.rollback();
    console.error(`❌ Gagal menambah koin untuk user ${userId}:`, error);
    return false;
  } finally {
    connection.release();
  }
}

/**
 * Tambah saldo + catat coin_transactions pada koneksi/transaksi yang sudah berjalan (tanpa commit).
 * Melempar bila gagal, agar pemanggil bisa me-rollback seluruh transaksinya.
 */
export async function creditOnConnection(connection, userId, amount, type, description, transactionId = null) {
  await connection.query(
    'INSERT INTO user_wallets (user_id, balance) VALUES (?, ?) ON DUPLICATE KEY UPDATE balance = balance + ?',
    [userId, amount, amount]
  );
  await connection.query(
    'INSERT INTO coin_transactions (id, user_id, type, amount, description) VALUES (?, ?, ?, ?, ?)',
    [transactionId || randomUUID(), userId, type, amount, description]
  );
}

/**
 * Potong saldo secara atomik pada koneksi/transaksi yang sudah berjalan.
 * Kondisi `balance >= ?` ada di dalam UPDATE, jadi saldo tidak pernah negatif.
 * @returns {Promise<boolean>} false jika saldo tidak cukup (tidak ada yang berubah).
 */
async function deductOnConnection(connection, userId, amount, type, description) {
  const [result] = await connection.query(
    'UPDATE user_wallets SET balance = balance - ? WHERE user_id = ? AND balance >= ?',
    [amount, userId, amount]
  );
  if (result.affectedRows !== 1) return false;

  await connection.query(
    'INSERT INTO coin_transactions (id, user_id, type, amount, description) VALUES (?, ?, ?, ?, ?)',
    [randomUUID(), userId, type, -amount, description] // Simpan sebagai angka negatif
  );
  return true;
}

/**
 * Menggunakan koin dari dompet pengguna.
 * @param {number} userId ID Telegram pengguna.
 * @param {number} amount Jumlah koin yang digunakan.
 * @param {'spend_super_hit' | 'spend_rank_purchase'} type Jenis transaksi.
 * @param {string} description Deskripsi transaksi.
 * @returns {Promise<boolean>} True jika berhasil, false jika saldo tidak cukup atau error.
 */
export async function spendCoins(userId, amount, type, description) {
  return spendCoinsAndRun(userId, amount, type, description, null);
}

/**
 * Potong koin lalu jalankan `action(connection)` dalam SATU transaksi DB.
 * Jika saldo kurang -> false (rollback, data tidak berubah). Jika action melempar
 * error -> rollback (koin kembali) dan error dilempar ulang ke pemanggil.
 * @param {(connection: import('mysql2/promise').PoolConnection) => Promise<void>} action
 * @returns {Promise<boolean>} true jika potong + action sukses.
 */
export async function spendCoinsAndRun(userId, amount, type, description, action) {
  if (!(amount > 0)) return false;
  const connection = await db.getConnection();
  try {
    await connection.beginTransaction();

    const ok = await deductOnConnection(connection, userId, amount, type, description);
    if (!ok) {
      await connection.rollback();
      return false; // Saldo tidak cukup
    }

    if (action) await action(connection);

    await connection.commit();
    console.log(`💸 Ekonomi: ${amount} koin digunakan oleh user ${userId} untuk '${description}'.`);
    return true;
  } catch (error) {
    await connection.rollback().catch(() => {});
    console.error(`❌ Gagal menggunakan koin untuk user ${userId}:`, error);
    if (action) throw error; // action gagal: pemanggil perlu tahu (koin sudah di-rollback)
    return false;
  } finally {
    connection.release();
  }
}

/**
 * Beli rank dengan koin secara atomik: potong koin + assignRank dalam satu transaksi.
 * @returns {Promise<boolean>} false jika saldo tidak cukup. Melempar error (code 'RANK_NOT_CHANGED' jika user tidak ada / sudah rank itu) dan koin kembali.
 */
export async function purchaseRankWithCoins(userId, rank, priceCoins) {
  return spendCoinsAndRun(
    userId,
    priceCoins,
    'spend_rank_purchase',
    `Pembelian rank ${rank}`,
    async (connection) => {
      // Kunci baris user lalu cek rank sekarang. Dua klik cepat: yang kedua menunggu, melihat
      // rank sudah berubah -> error -> koin di-rollback (tidak kena potong dua kali).
      // Rank yang baru saja naik lewat jalur lain (mis. webhook Rupiah) juga tidak bisa diturunkan.
      const { upgrade } = await lockAndCheckRankUpgrade(connection, userId, rank);
      if (!upgrade) {
        throw Object.assign(new Error(`User ${userId} tidak ada, sudah rank ${rank}, atau rank itu tidak lebih tinggi`), { code: 'RANK_NOT_CHANGED' });
      }
      await assignRank({ userId, rank }, connection);
    }
  );
}

/**
 * Kembalikan koin yang sebelumnya dipotong (mis. Super Hit gagal diproses).
 * @param {'refund_super_hit' | 'refund_rank_purchase'} type
 */
export async function refundCoins(userId, amount, type, description) {
  return addCoins(userId, amount, type, description);
}

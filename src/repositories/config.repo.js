/**
 * Config repository — bot config, rank limits, donations.
 * Phase 2: extracted from commands/database.js
 */
import { db } from '../services/db.js';
import { configService } from '../services/config.service.js';

// ─── Bot config ─────────────────────────────────────────────────────────────

export async function getConfig(key, defaultValue = null) {
  const [rows] = await db.query(
    'SELECT `value` FROM `bot_config` WHERE `key` = ?',
    [key]
  );
  return rows[0] ? rows[0].value : defaultValue;
}

export async function getConfigs(keys) {
  const [rows] = await db.query(
    'SELECT `key`, `value` FROM `bot_config` WHERE `key` IN (?)',
    [keys]
  );
  return Object.fromEntries(rows.map(r => [r.key, r.value]));
}

export async function setConfig(key, value) {
  await db.query(
    'INSERT INTO `bot_config` (`key`, `value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)',
    [key, value]
  );
  // Write-through: configService (cache memori) dipakai middleware/fitur lain; tanpa ini nilai baru
  // baru terbaca setelah bot restart.
  configService.cache.set(key, value);
}

// ─── Rank limits ────────────────────────────────────────────────────────────

export async function getAllRankLimits() {
  const [rows] = await db.query(
    'SELECT * FROM `rank_confession_limits` ORDER BY `max_count` ASC'
  );
  return rows;
}

export async function updateRankLimit(rank, actionType, maxCount, isActive) {
  const colMap = {
    confess: 'max_count',
    hitme: 'hitme_max_count',
    showme: 'showme_max_count',
  };
  const col = colMap[actionType] || 'max_count';
  await db.query(
    `UPDATE \`rank_confession_limits\` SET \`${col}\` = ?, \`is_active\` = ? WHERE \`rank\` = ?`,
    [maxCount, isActive, rank]
  );
}

export async function updateRankPrices(rank, priceCoins, priceIdr) {
  await db.query(
    'UPDATE `rank_confession_limits` SET `price_coins` = ?, `price_idr` = ? WHERE `rank` = ?',
    [priceCoins, priceIdr, rank]
  );
}


export async function getAllReferralRewards() {
  const [rows] = await db.query('SELECT * FROM `referral_rewards`');
  return rows;
}

export async function updateReferralReward(level, amount) {
  await db.query(
    'UPDATE `referral_rewards` SET `reward_amount` = ? WHERE `level` = ?',
    [amount, level]
  );
}

// ─── Donations ──────────────────────────────────────────────────────────────

export async function saveDonation({ transactionId, supporterName, supporterMessage, unit, quantity, price, userId }) {
  try {
    // `price` dari webhook Trakteer adalah TOTAL pembayaran (bukan harga satuan); dikonfirmasi pemilik.
    // Sebelumnya quantity * price menggelembungkan donasi lebih dari satu unit.
    const totalAmount = price;
    const [result] = await db.query(
      `INSERT INTO \`donations\`
        (\`transaction_id\`, \`supporter_name\`, \`supporter_message\`, \`unit\`, \`quantity\`, \`price\`, \`total_amount\`, \`user_id\`)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [transactionId, supporterName || 'Anonim', supporterMessage || null, unit, quantity, price, totalAmount, userId || null]
    );
    const [rows] = await db.query('SELECT * FROM `donations` WHERE `id` = ?', [result.insertId]);
    return rows[0];
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') return null;
    throw err;
  }
}


export async function getTotalDonations() {
  const [[{ total }]] = await db.query('SELECT COALESCE(SUM(`total_amount`), 0) AS total FROM `donations`');
  return total;
}

// Nama yang berarti "tidak menyebut nama": tidak diranking di Top Donator (docs/01: leaderboard donatur
// hanya "jika nama diberikan"). 'Anonim' adalah nama bawaan webhook saat Trakteer tidak mengirim nama.
const ANONYMOUS_DONOR_NAMES = ['anonim', 'anonymous'];
const NAMED_DONOR_SQL =
  `NULLIF(TRIM(\`supporter_name\`), '') IS NOT NULL AND LOWER(TRIM(\`supporter_name\`)) NOT IN (${ANONYMOUS_DONOR_NAMES.map(() => '?').join(', ')})`;

/**
 * Top donatur bernama, digabung per nama (spasi tepi diabaikan; huruf besar/kecil sama karena collation).
 * Donatur anonim tidak diranking (lihat getAnonymousDonationStats). Dua orang bernama sama tetap dianggap satu:
 * donasi tidak terhubung ke akun, jadi tidak bisa dibedakan.
 */
export async function getTopDonators(limit = 5) {
  const [rows] = await db.query(
    `SELECT TRIM(\`supporter_name\`) AS supporter_name,
            SUM(\`total_amount\`) AS total,
            COUNT(\`id\`)         AS donation_count
    FROM \`donations\`
    WHERE ${NAMED_DONOR_SQL}
    GROUP BY TRIM(\`supporter_name\`)
    ORDER BY total DESC
    LIMIT ?`,
    [...ANONYMOUS_DONOR_NAMES, limit]
  );
  return rows;
}

/** Ringkasan donasi tanpa nama: { donation_count, total } (0 bila tidak ada). */
export async function getAnonymousDonationStats() {
  const [[row]] = await db.query(
    `SELECT COUNT(\`id\`) AS donation_count, COALESCE(SUM(\`total_amount\`), 0) AS total
     FROM \`donations\`
     WHERE NOT (${NAMED_DONOR_SQL})`,
    ANONYMOUS_DONOR_NAMES
  );
  return { donation_count: Number(row.donation_count), total: Number(row.total) };
}

export async function getRecentDonations(limit = 5) {
  const [rows] = await db.query(
    `SELECT * FROM \`donations\` ORDER BY \`created_at\` DESC LIMIT ?`,
    [limit]
  );
  return rows;
}

export async function getTotalDonationCount() {
  const [[{ total }]] = await db.query('SELECT COUNT(*) AS total FROM `donations`');
  return total;
}


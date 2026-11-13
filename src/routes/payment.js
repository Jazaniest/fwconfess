import express from 'express';
import crypto from 'node:crypto';
import { db } from '../services/db.js';
import { Database } from '../commands/database.js';
import { formatRupiah } from '../utils/formatters.js';
import * as LeaderboardRepo from '../repositories/leaderboard.repo.js';
import * as EconomyRepo from '../repositories/economy.repo.js';
import * as UserRepo from '../repositories/user.repo.js';
import { processReferralRewards } from '../services/referral.service.js';
import { COIN_PACKAGES, parseTopupMessage } from '../utils/coin-packages.js';


// Header yang dikirim Trakteer berisi token webhook dari dashboard (Integrasi > Webhook).
export const WEBHOOK_TOKEN_HEADER = 'x-webhook-token';

function sha256(value) {
    return crypto.createHash('sha256').update(String(value)).digest();
}

// Fail closed: secret kosong atau header tidak ada/tidak cocok => false.
export function isValidWebhookToken(secret, token) {
    if (!secret || typeof token !== 'string' || token === '') return false;
    // Hash dulu agar panjang sama (timingSafeEqual melempar error jika beda panjang).
    return crypto.timingSafeEqual(sha256(secret), sha256(token));
}

export function createPaymentRouter(bot, webhookSecret) {
    const router = express.Router();

    // Verifikasi dijalankan SEBELUM body diparse/diproses.
    const verifyWebhook = (req, res, next) => {
        if (!webhookSecret) {
            console.error('❌ [PAYMENT] Webhook ditolak: TRAKTEER_WEBHOOK_SECRET belum diset.');
            return res.status(401).json({ error: 'Unauthorized' });
        }
        if (!isValidWebhookToken(webhookSecret, req.get(WEBHOOK_TOKEN_HEADER))) {
            console.warn('⚠️ [PAYMENT] Webhook ditolak: token tidak valid.');
            return res.status(401).json({ error: 'Unauthorized' });
        }
        next();
    };

    router.post('/webhook', verifyWebhook, express.json(), async (req, res) => {
        const payload = req.body;
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            return res.status(400).json({ error: 'Bad Request' });
        }

        try {
            const { supporter_message } = payload;
            const isRank = typeof supporter_message === 'string' && supporter_message.startsWith('UPGRADE;');

            const isTopup = typeof supporter_message === 'string' && supporter_message.startsWith('TOPUP;');

            if (isRank) {
                await handleRankPurchase(bot, payload);
            } else if (isTopup) {
                await handleCoinTopup(bot, payload);
            } else {
                await handleDonation(bot, payload);
            }
        } catch (err) {
            console.error('❌ [PAYMENT] Error tak terduga:', err);
            return res.status(500).json({ error: 'Internal Error' });
        }

        return res.status(200).json({ status: 'ok' });
    });

    // Body JSON rusak => 400, bukan crash.
    // eslint-disable-next-line no-unused-vars
    router.use((err, req, res, next) => {
        if (err && err.type === 'entity.parse.failed') {
            return res.status(400).json({ error: 'Bad Request' });
        }
        console.error('❌ [PAYMENT] Error:', err);
        return res.status(500).json({ error: 'Internal Error' });
    });

    return router;
}



async function handleRankPurchase(bot, payload) {
    console.log('💎 [RANK] Menerima webhook pembelian rank...');
    const { supporter_message, price, transaction_id } = payload;

    // Idempotensi: tanpa ID transaksi tidak bisa dideduplikasi => tolak.
    if (!transaction_id) {
        console.warn('⚠️ [RANK] transaction_id tidak ada, diabaikan.');
        return;
    }

    // Format: UPGRADE;{RANK_NAME};{USER_ID}
    const parts = supporter_message.split(';');
    if (parts.length !== 3 || parts[0] !== 'UPGRADE') {
        console.warn('⚠️ [RANK] Format supporter_message tidak valid:', supporter_message);
        return;
    }

    const rank = parts[1];
    const userId = parts[2];

    if (!userId || !rank) {
        console.warn('⚠️ [RANK] Payload (dari message) tidak lengkap:', payload);
        return;
    }

    let claimed = false;
    let rankApplied = false;
    try {
        const [ranks] = await db.query('SELECT price_idr FROM rank_confession_limits WHERE `rank` = ?', [rank]);
        if (ranks.length === 0) {
            return console.warn(`⚠️ [RANK] Rank '${rank}' tidak ditemukan.`);
        }
        const rankData = ranks[0];

        // Harga dari webhook adalah total, quantity-nya adalah harga / 1000
        const expectedPrice = rankData.price_idr;
        if (parseInt(price) < expectedPrice) {
            return console.warn(`⚠️ [RANK] Harga tidak sesuai untuk rank '${rank}'. Diharapkan: ${expectedPrice}, Diterima: ${price}`);
        }

        // Klaim transaction_id (UNIQUE) sebelum efek apa pun; duplikat => berhenti.
        try {
            await db.query('INSERT INTO `processed_payments` (`transaction_id`, `type`) VALUES (?, ?)', [String(transaction_id), 'rank_purchase']);
            claimed = true;
        } catch (e) {
            if (e.code === 'ER_DUP_ENTRY') {
                console.log(`⏭️ [RANK] Duplicate transaction_id: ${transaction_id}`);
                return;
            }
            throw e;
        }

        await UserRepo.updateUserRank(parseInt(userId), rank);
        rankApplied = true;

        // [BARU] Proses reward referral setelah pembelian rank pertama
        triggerReferralReward(parseInt(userId)).catch(e => console.error(`[REFERRAL_TRIGGER] Gagal memproses trigger referral: ${e.message}`));

        await bot.telegram.sendMessage(
            userId,
            `🎉 *Upgrade Berhasil!*\n\nSelamat, rank kamu sekarang adalah *${rank}*!`,
            { parse_mode: 'Markdown' }
        );
    } catch (error) {
        console.error(`❌ [RANK] Gagal memproses pembelian rank untuk user ${userId}:`, error);
        // Lepas klaim agar retry dari Trakteer bisa diproses jika rank belum diterapkan.
        if (claimed && !rankApplied) {
            await db.query('DELETE FROM `processed_payments` WHERE `transaction_id` = ?', [String(transaction_id)]).catch(() => {});
        }
    }
}

/**
 * Memicu proses reward referral jika ini adalah pembelian pertama.
 * @param {number} userId - ID Telegram pengguna yang membeli rank.
 */
async function triggerReferralReward(userId) {
    try {
        // 1. Cek apakah reward sudah pernah diberikan untuk user ini
        const [existingPayouts] = await db.query(
            'SELECT `id` FROM `referral_payouts` WHERE `new_user_id` = ? LIMIT 1',
            [userId]
        );

        if (existingPayouts.length > 0) {
            console.log(`[REFERRAL_TRIGGER] Reward untuk user ${userId} sudah pernah diproses. Skipping.`);
            return;
        }

        // 2. Ambil data pengguna, terutama referrer_id
        const user = await UserRepo.getUserById(userId);
        if (!user || !user.referrer_id) {
            console.log(`[REFERRAL_TRIGGER] User ${userId} tidak ditemukan atau tidak memiliki referrer. Skipping.`);
            return;
        }

        console.log(`[REFERRAL_TRIGGER] Memicu reward referral untuk user ${userId} dengan referrer ${user.referrer_id}.`);

        // 3. Panggil proses reward
        // Kita membuat objek `newUser` yang kompatibel dengan `processReferralRewards`
        const newUserPayload = {
            telegram_id: user.telegram_id,
            referrer_id: user.referrer_id
        };
        await processReferralRewards(newUserPayload);

    } catch (error) {
        console.error(`❌ [REFERRAL_TRIGGER] Error saat memicu referral reward untuk user ${userId}:`, error);
    }
}


/**
 * Top up koin. supporter_message = TOPUP;{item};{USER_ID}. Idempotent per transaction_id
 * (klaim di processed_payments sebelum koin ditambah; klaim dilepas bila gagal agar retry Trakteer bisa masuk).
 */
async function handleCoinTopup(bot, payload) {
    console.log('🪙 [TOPUP] Menerima webhook top up koin...');
    const { supporter_message, price, transaction_id } = payload;

    if (!transaction_id) {
        console.warn('⚠️ [TOPUP] transaction_id tidak ada, diabaikan.');
        return;
    }
    const parsed = parseTopupMessage(supporter_message);
    if (!parsed) {
        console.warn('⚠️ [TOPUP] Format supporter_message tidak valid:', supporter_message);
        return;
    }
    const pkg = COIN_PACKAGES[parsed.item];
    if (!(parseInt(price) >= pkg.price)) {
        console.warn(`⚠️ [TOPUP] Harga tidak sesuai untuk '${parsed.item}'. Diharapkan: ${pkg.price}, Diterima: ${price}`);
        return;
    }

    let claimed = false;
    let credited = false;
    try {
        const user = await UserRepo.getUserById(parsed.userId);
        if (!user) {
            console.warn(`⚠️ [TOPUP] User ${parsed.userId} tidak terdaftar, diabaikan (transaksi ${transaction_id}).`);
            return;
        }

        try {
            await db.query('INSERT INTO `processed_payments` (`transaction_id`, `type`) VALUES (?, ?)', [String(transaction_id), 'coin_topup']);
            claimed = true;
        } catch (e) {
            if (e.code === 'ER_DUP_ENTRY') {
                console.log(`⏭️ [TOPUP] Duplicate transaction_id: ${transaction_id}`);
                return;
            }
            throw e;
        }

        credited = await EconomyRepo.addCoins(parsed.userId, pkg.coins, 'topup', `Top up ${pkg.label} (Trakteer ${transaction_id})`);
        if (!credited) {
            console.error(`❌ [TOPUP] Gagal menambah koin: user ${parsed.userId}, ${pkg.coins} koin, transaksi ${transaction_id}`);
            return;
        }

        try {
            await bot.telegram.sendMessage(
                parsed.userId,
                `✅ *Top Up Berhasil!*

+${pkg.coins} koin sudah masuk ke saldo kamu. Cek dengan /saldo.`,
                { parse_mode: 'Markdown' }
            );
        } catch (e) {
            console.error(`[TOPUP] Notifikasi ke user ${parsed.userId} gagal:`, e.message);
        }
    } catch (error) {
        console.error(`❌ [TOPUP] Gagal memproses top up user ${parsed.userId}:`, error);
    } finally {
        // Koin belum masuk: lepas klaim supaya retry dari Trakteer bisa diproses.
        if (claimed && !credited) {
            await db.query('DELETE FROM `processed_payments` WHERE `transaction_id` = ?', [String(transaction_id)]).catch(() => {});
        }
    }
}

async function handleDonation(bot, payload) {
    console.log('❤️ [DONATION] Menerima webhook donasi...');
    const { transaction_id, unit, quantity, price } = payload;
    const channelId = process.env.TARGET_CHANNEL_ID;

    if (!transaction_id || !unit || quantity == null || price == null) {
        console.warn('⚠️ [DONATION] Payload tidak lengkap:', payload);
        return;
    }

    try {
        const donation = await Database.saveDonation({
            transactionId: transaction_id,
            supporterName: payload.supporter_name || 'Anonim',
            supporterMessage: payload.supporter_message || null,
            unit,
            quantity: parseInt(quantity),
            price: parseInt(price),
            userId: null,
        });

        if (!donation) {
            console.log(`⏭️ [DONATION] Duplicate transaction_id: ${transaction_id}`);
            return;
        }

        console.log(`✅ [DONATION] Donasi masuk: ${donation.supporter_name}`);

        const notifText =
            `❤️ *Donasi Masuk!*\n\n` +
            `👤 Dari: *${donation.supporter_name}*\n` +
            `☕ Unit: *${donation.quantity}x ${donation.unit}*\n` +
            `💰 Nominal: *${formatRupiah(donation.total_amount)}*` +
            (donation.supporter_message ? `\n💬 _"${donation.supporter_message}"_` : '');

        await bot.telegram.sendMessage(channelId, notifText, { parse_mode: 'Markdown' });

        const adminId = process.env.ADMIN_ID;
        if (adminId) {
            await bot.telegram.sendMessage(adminId, notifText + `\n\n🆔 \`${transaction_id}\``, { parse_mode: 'Markdown' });
        }

    } catch (err) {
        console.error('❌ [DONATION] Error proses webhook:', err);
    }
}

import express from 'express';
import crypto from 'node:crypto';
import { db } from '../services/db.js';
import { Database } from '../commands/database.js';
import { formatRupiah, inBoldLegacyMd, inItalicLegacyMd } from '../utils/formatters.js';
import * as LeaderboardRepo from '../repositories/leaderboard.repo.js';
import * as EconomyRepo from '../repositories/economy.repo.js';
import * as UserRepo from '../repositories/user.repo.js';
import { triggerReferralReward } from '../services/referral.service.js';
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
        const [ranks] = await db.query('SELECT price_idr, is_active FROM rank_confession_limits WHERE `rank` = ?', [rank]);
        if (ranks.length === 0) {
            return console.warn(`⚠️ [RANK] Rank '${rank}' tidak ditemukan.`);
        }
        const rankData = ranks[0];

        // Sama dengan jalur koin (commands/rank.js): hanya rank AKTIF yang memang dijual dengan Rupiah.
        // Tanpa ini, rank tanpa harga (price_idr 0/NULL) bisa didapat dengan membayar berapa pun.
        const expectedPrice = Number(rankData.price_idr);
        if (!rankData.is_active || !(expectedPrice > 0)) {
            return console.warn(`⚠️ [RANK] Rank '${rank}' tidak aktif atau tidak dijual dengan Rupiah, diabaikan (transaksi ${transaction_id}).`);
        }

        // Harga dari webhook adalah total. Bentuk `!(a >= b)` juga menolak harga yang bukan angka (NaN).
        if (!(parseInt(price) >= expectedPrice)) {
            return console.warn(`⚠️ [RANK] Harga tidak sesuai untuk rank '${rank}'. Diharapkan: ${expectedPrice}, Diterima: ${price}`);
        }

        // User harus terdaftar: tanpa ini transaksi diklaim dan pesan "Upgrade Berhasil" dikirim ke id sembarang.
        if (!/^\d{1,15}$/.test(userId) || !(await UserRepo.getUserById(parseInt(userId)))) {
            return console.warn(`⚠️ [RANK] User '${userId}' tidak terdaftar, diabaikan (transaksi ${transaction_id}).`);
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

        // Hanya NAIK: link pembayaran lama untuk rank yang sama/lebih rendah tidak boleh menurunkan rank.
        const { applied, currentRank } = await UserRepo.applyRankUpgrade(parseInt(userId), rank);
        rankApplied = true; // keputusan sudah final (naik atau tidak): klaim transaksi dipertahankan
        if (!applied) {
            await notifyRankNotApplied(bot, { userId, rank, currentRank, price, transactionId: transaction_id });
            return;
        }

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
 * Pembayaran rank diterima tetapi rank tidak diubah (rank sekarang sama/lebih tinggi). Uang sudah masuk,
 * jadi user dan admin diberi tahu dengan ID transaksi agar bisa diselesaikan manual (refund atau kompensasi).
 * Gagal kirim ke satu pihak tidak membatalkan pihak lain.
 */
async function notifyRankNotApplied(bot, { userId, rank, currentRank, price, transactionId }) {
    console.warn(`⚠️ [RANK] Pembayaran rank '${rank}' dari user ${userId} tidak diterapkan: rank sekarang '${currentRank}' (transaksi ${transactionId}).`);
    const toUser =
        `ℹ️ *Pembayaran Diterima, Rank Tidak Diubah*\n\n` +
        `Pembayaran untuk rank *${inBoldLegacyMd(rank)}* sudah kami terima, tetapi rank kamu sekarang ` +
        `(*${inBoldLegacyMd(currentRank)}*) sudah setara atau lebih tinggi, jadi rank tidak diubah.\n\n` +
        `Admin sudah diberi tahu. Hubungi admin untuk penyelesaian dan sebutkan ID transaksi ini:\n\`${transactionId}\``;
    const toAdmin =
        `⚠️ *Pembayaran Rank Perlu Ditangani Manual*\n\n` +
        `User: \`${userId}\`\nRank dibayar: *${inBoldLegacyMd(rank)}*\nRank sekarang: *${inBoldLegacyMd(currentRank)}*\n` +
        `Nominal: *${formatRupiah(parseInt(price))}*\nTransaksi: \`${transactionId}\`\n\n` +
        `Rank tidak diubah agar tidak turun. Silakan refund atau beri kompensasi.`;
    const targets = [[userId, toUser]];
    if (process.env.ADMIN_ID) targets.push([process.env.ADMIN_ID, toAdmin]);
    await Promise.all(targets.map(([chatId, text]) =>
        bot.telegram.sendMessage(chatId, text, { parse_mode: 'Markdown' })
            .catch((err) => console.error(`❌ [RANK] Gagal mengirim pemberitahuan ke ${chatId}:`, err.message))
    ));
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

    // Angka harus bilangan bulat wajar (parseInt('abc') = NaN merusak query; negatif/raksasa merusak total).
    const qty = Number(quantity);
    const unitPrice = Number(price);
    if (!Number.isInteger(qty) || qty < 1 || qty > 100000 || !Number.isInteger(unitPrice) || unitPrice < 0 || unitPrice > 1_000_000_000) {
        console.warn('⚠️ [DONATION] quantity/price tidak valid, diabaikan:', { quantity, price });
        return;
    }

    let donation;
    try {
        donation = await Database.saveDonation({
            transactionId: String(transaction_id).slice(0, 255),
            // Teks bebas dari donatur: dibatasi panjangnya agar muat di kolom & pesan Telegram.
            supporterName: String(payload.supporter_name || 'Anonim').slice(0, 100),
            supporterMessage: payload.supporter_message ? String(payload.supporter_message).slice(0, 500) : null,
            unit: String(unit).slice(0, 50),
            quantity: qty,
            price: unitPrice,
            userId: null,
        });
    } catch (err) {
        console.error('❌ [DONATION] Gagal menyimpan donasi:', err);
        return;
    }

    if (!donation) {
        console.log(`⏭️ [DONATION] Duplicate transaction_id: ${transaction_id}`);
        return;
    }

    console.log(`✅ [DONATION] Donasi masuk: ${donation.supporter_name}`);

    // Nama/pesan donatur di-escape: karakter Markdown membuat Telegram menolak notifikasi.
    const notifText =
        `❤️ *Donasi Masuk!*\n\n` +
        `👤 Dari: *${inBoldLegacyMd(donation.supporter_name)}*\n` +
        `☕ Unit: *${donation.quantity}x ${inBoldLegacyMd(donation.unit)}*\n` +
        `💰 Nominal: *${formatRupiah(donation.total_amount)}*` +
        (donation.supporter_message ? `\n💬 _"${inItalicLegacyMd(donation.supporter_message)}"_` : '');

    // Pengiriman terpisah: gagal ke channel tidak boleh membuat admin tidak diberi tahu (dan sebaliknya).
    const targets = [[channelId, notifText]];
    if (process.env.ADMIN_ID) targets.push([process.env.ADMIN_ID, notifText + `\n\n🆔 \`${donation.transaction_id}\``]);
    for (const [chatId, text] of targets) {
        try {
            await bot.telegram.sendMessage(chatId, text, { parse_mode: 'Markdown' });
        } catch (err) {
            console.error(`❌ [DONATION] Gagal mengirim notifikasi ke ${chatId}:`, err.message);
        }
    }
}

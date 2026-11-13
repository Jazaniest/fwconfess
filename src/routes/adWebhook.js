import express from 'express';
import { db } from '../services/db.js';
import { configService } from '../services/config.service.js';
import * as AdRepo from '../repositories/ad.repo.js';
import { getDailyLimit } from '../commands/watchAd.js';
import { isValidWebhookToken } from './payment.js';

// Token dibuat dari 20 byte acak (hex 40 karakter); kolom DB VARCHAR(64).
const TOKEN_FORMAT = /^[0-9a-f]{1,64}$/;

export function createAdWebhookRouter(bot) {
    const router = express.Router();

    router.post('/iklan-selesai', express.json(), async (req, res) => {
        // Tanpa body JSON, express 5 membiarkan req.body undefined.
        const { token, secret } = req.body ?? {};
        const webhookSecret = process.env.AD_CALLBACK_SECRET;

        // 1. Validasi secret dari website (fail closed, perbandingan waktu-konstan)
        if (!isValidWebhookToken(webhookSecret, secret)) {
            console.warn('⚠️ [AD_WEBHOOK] Request ditolak: secret tidak valid.');
            return res.status(401).json({ error: 'Unauthorized' });
        }

        if (typeof token !== 'string' || !TOKEN_FORMAT.test(token)) {
            console.warn('⚠️ [AD_WEBHOOK] Request ditolak: token tidak ada / format salah.');
            return res.status(400).json({ error: 'Bad Request: Missing or malformed token' });
        }

        // Fitur dimatikan admin: tidak ada hadiah baru, termasuk untuk token yang sudah terbit.
        if (!configService.isFeatureEnabled('watch_ad')) {
            return res.status(403).json({ error: 'Feature disabled' });
        }

        const connection = await db.getConnection();

        try {
            await connection.beginTransaction();

            // 2. Cari token di database
            const tokenData = await AdRepo.lockActiveToken(connection, token);

            if (!tokenData) {
                await connection.rollback();
                console.log('[AD_WEBHOOK] Token tidak valid atau kedaluwarsa.');
                return res.status(404).json({ error: 'Token not found or expired' });
            }

            if (tokenData.status !== 'pending') {
                await connection.rollback();
                console.log('[AD_WEBHOOK] Token sudah pernah diklaim.');
                return res.status(409).json({ error: 'Token already claimed' });
            }

            // 3. Kunci user: klaim bersamaan milik user yang sama berjalan satu per satu,
            //    sehingga batas harian di bawah tidak bisa dilewati dengan token paralel.
            if (!(await AdRepo.lockUser(connection, tokenData.user_id))) {
                await connection.rollback();
                return res.status(404).json({ error: 'User not found' });
            }

            // 4. Batas harian dicek saat klaim (bukan hanya saat token diminta)
            const dailyLimit = getDailyLimit();
            if ((await AdRepo.countTodayViews(tokenData.user_id, connection)) >= dailyLimit) {
                await connection.rollback();
                console.log(`[AD_WEBHOOK] User ${tokenData.user_id} sudah mencapai batas harian.`);
                return res.status(429).json({ error: 'Daily limit reached' });
            }

            // 5-7. Token diklaim, saldo +1, riwayat dicatat - semuanya satu transaksi
            await AdRepo.markTokenClaimed(connection, tokenData.id);
            await AdRepo.addFreeMenfess(connection, tokenData.user_id, 1);
            await AdRepo.recordView(connection, tokenData.user_id);

            await connection.commit();

            console.log(`✅ [AD_WEBHOOK] Hadiah menfess gratis diberikan ke user ${tokenData.user_id}.`);

            // 8. Kirim notifikasi ke user (gagal tidak membatalkan hadiah)
            bot.telegram.sendMessage(
                tokenData.user_id,
                '🎉 Selamat! Kamu telah menerima 1 menfess gratis. Kamu bisa langsung mengirim menfess tanpa terkena limit harian.'
            ).catch(e => console.error(`[AD_WEBHOOK] Gagal kirim notifikasi ke ${tokenData.user_id}: ${e.message}`));

            return res.status(200).json({ status: 'success' });

        } catch (error) {
            await connection.rollback().catch(() => {});
            console.error('❌ [AD_WEBHOOK] Gagal memproses token:', error);
            return res.status(500).json({ error: 'Internal Server Error' });
        } finally {
            connection.release();
        }
    });

    return router;
}

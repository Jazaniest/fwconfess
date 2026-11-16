import { Markup } from 'telegraf';
import { db } from '../../services/db.js';
import * as UserRepo from '../../repositories/user.repo.js';

// Fungsi helper untuk query database
async function getActiveChatByUserId(userId) {
    const [rows] = await db.query(
        "SELECT * FROM `anonymous_chats` WHERE (`confessor_id` = ? OR `hitter_id` = ?) AND `status` = 'active' LIMIT 1",
        [userId, userId]
    );
    return rows[0] || null;
}

/**
 * Chat Manager - Handles anonymous chat sessions and messaging using the database as the source of truth.
 */
export class ChatManager {
    constructor(bot) {
        this.bot = bot;
    }

    /**
     * Send anonymous message between users
     */
    async sendAnonymousMessage(ctx, userId, text) {
        try {
            const session = await getActiveChatByUserId(userId);
            if (!session) {
                await ctx.reply('❌ Kamu tidak sedang dalam chat anonymous.');
                return false;
            }

            const partnerId = session.confessor_id === userId ? session.hitter_id : session.confessor_id;
            const senderRole = session.confessor_id === userId ? 'confessor' : 'hitter';

            // Di masa depan, pesan bisa disimpan di sini jika diperlukan.
            // await db.query('INSERT INTO anonymous_messages ...');

            let senderLabel = senderRole === 'confessor' ? '👤 Confessor' : '💝 Hitter';
            if (session.revealed_at) {
                // Setelah reveal mutual, pesan menampilkan identitas pengirim
                const sender = await UserRepo.getUserById(userId);
                if (sender?.username) senderLabel = `@${sender.username}`;
            }

            // Tanpa parse_mode: teks bebas dari user (mis. "*", "_", "`") membuat parse Markdown gagal
            await ctx.telegram.sendMessage(partnerId, `${senderLabel}: ${text}`);

            // Update last message timestamp
            await db.query("UPDATE `anonymous_chats` SET `last_message_at` = NOW() WHERE `id` = ?", [session.id]);

            return true;
        } catch (error) {
            console.error('Error sending anonymous message:', error);
            await ctx.reply('❌ Gagal mengirim pesan. Lawan chat mungkin telah memblokir bot.');
            return false;
        }
    }

    /**
     * Buat sesi chat baru SECARA ATOMIK: satu user tidak pernah punya dua chat aktif.
     * Pengecekan "sedang chat" + INSERT berjalan dalam satu transaksi yang mengunci baris kedua user
     * (urut menurut id agar dua transaksi tidak saling tunggu / deadlock), sehingga dua persetujuan yang
     * bersamaan tidak sama-sama lolos pengecekan. Tidak ada UNIQUE di DB (MySQL tak punya indeks parsial).
     * @param {{notify?: boolean}} [opts] notify=false: pemanggil mengirim notifySessionStart() sendiri
     *   (mis. bersamaan dengan panggilan Telegram lain, agar tidak berurutan).
     * @returns {Promise<{id:number}|null>} null bila salah satu pihak sudah punya chat aktif (tidak ada yang dibuat).
     */
    async createChatSession(confessionId, confessorId, hitterId, { notify = true } = {}) {
        let sessionId;
        const conn = await db.getConnection();
        try {
            await conn.beginTransaction();
            const ids = [...new Set([confessorId, hitterId].map(Number))].sort((a, b) => a - b);
            await conn.query('SELECT `telegram_id` FROM `users` WHERE `telegram_id` IN (?) ORDER BY `telegram_id` FOR UPDATE', [ids]);
            const [busy] = await conn.query(
                "SELECT `id` FROM `anonymous_chats` WHERE `status` = 'active' AND (`confessor_id` IN (?) OR `hitter_id` IN (?)) LIMIT 1 FOR UPDATE",
                [ids, ids]
            );
            if (busy.length) {
                await conn.rollback();
                return null;
            }
            const [result] = await conn.query(
                'INSERT INTO `anonymous_chats` (`confession_id`, `confessor_id`, `hitter_id`, `status`, `last_message_at`) VALUES (?, ?, ?, ?, NOW())',
                [confessionId, confessorId, hitterId, 'active']
            );
            sessionId = result.insertId;
            await conn.commit();
        } catch (error) {
            await conn.rollback().catch(() => {});
            console.error('Error creating chat session:', error);
            throw error;
        } finally {
            conn.release();
        }

        // Notifikasi di luar transaksi (jaringan Telegram tidak boleh menahan kunci baris).
        if (notify) await this.notifySessionStart(confessorId, hitterId, sessionId);
        return { id: sessionId };
    }

    /**
     * End a chat session
     */
    async endChatSession(ctx, userId) {
        try {
            const session = await getActiveChatByUserId(userId);
            if (!session) {
                return ctx.reply('❌ Kamu tidak sedang dalam chat anonymous.');
            }

            const [ended] = await db.query("UPDATE `anonymous_chats` SET `status` = 'ended', `ended_at` = NOW() WHERE `id` = ? AND `status` = 'active'", [session.id]);
            if (ended.affectedRows !== 1) {
                return ctx.reply('❌ Kamu tidak sedang dalam chat anonymous.');
            }

            const endMessage = '❌ *Chat Anonymous Berakhir*\n\n👋 Chat session telah diakhiri.';

            // Kedua pihak diberi tahu BERSAMAAN (1 round-trip Telegram, bukan 2 berurutan).
            // Gagal memberi tahu lawan chat (mis. dia memblokir bot) tidak membatalkan apa pun.
            const partnerId = session.confessor_id === userId ? session.hitter_id : session.confessor_id;
            await Promise.all([
                ctx.reply(endMessage, { parse_mode: 'Markdown' }),
                this.bot.telegram.sendMessage(partnerId, endMessage, { parse_mode: 'Markdown' })
                    .catch((e) => console.error(`Could not notify partner ${partnerId} of chat end:`, e.message)),
            ]);
            return true;
        } catch (error) {
            console.error('Error ending chat session:', error);
            await ctx.reply('❌ Terjadi kesalahan saat mengakhiri chat.');
            return false;
        }
    }

    /**
     * Notify both users about session start
     */
    async notifySessionStart(confessorId, hitterId, sessionId) {
        const commonKeyboard = Markup.inlineKeyboard([
            [Markup.button.callback('🎭 Reveal', `reveal_request_${sessionId}`)],
            [Markup.button.callback('❌ End Chat', `end_chat_${sessionId}`)]
        ]);

        const startMessage = (role) => `✅ *Permintaan Diterima!*\n\n` +
            `🔐 Chat anonymous telah dimulai! Kamu adalah *${role}*.\n` +
            `📝 Ketik pesan untuk memulai percakapan.\n` +
            `💡 Gunakan /endchat untuk mengakhiri.`;

        // Kedua pihak diberi tahu BERSAMAAN. Tiap kiriman menangkap error-nya sendiri: gagal ke satu pihak
        // (mis. dia memblokir bot) tidak membatalkan pemberitahuan pihak lain. Tidak pernah melempar.
        const send = (userId, role) => this.bot.telegram
            .sendMessage(userId, startMessage(role), { parse_mode: 'Markdown', reply_markup: commonKeyboard.reply_markup })
            .catch((error) => console.error(`Error notifying session start to ${userId}:`, error.message));
        await Promise.all([send(confessorId, 'Confessor'), send(hitterId, 'Hitter')]);
    }

    /**
     * Check if a user is currently in an active chat.
     * @param {number} userId - The user's Telegram ID.
     * @returns {Promise<boolean>}
     */
    async isUserInChat(userId) {
        const session = await getActiveChatByUserId(userId);
        return !!session;
    }

    /** Baris sesi aktif user (anonymous_chats) atau null. */
    async getActiveSession(userId) {
        return getActiveChatByUserId(userId);
    }

    /** Baris anonymous_chats by id atau null. */
    async getSessionById(sessionId) {
        const [rows] = await db.query('SELECT * FROM `anonymous_chats` WHERE `id` = ?', [sessionId]);
        return rows[0] || null;
    }

    /**
     * Catat permintaan reveal dari userId. Atomik: gagal bila sesi tidak aktif, sudah reveal, atau sudah ada permintaan.
     * @returns {Promise<boolean>}
     */
    async setRevealRequest(sessionId, userId) {
        const [r] = await db.query(
            "UPDATE `anonymous_chats` SET `reveal_requested_by` = ? WHERE `id` = ? AND `status` = 'active' AND `revealed_at` IS NULL AND `reveal_requested_by` IS NULL",
            [userId, sessionId]
        );
        return r.affectedRows === 1;
    }

    /** Hapus permintaan reveal yang belum selesai (ditolak / gagal terkirim). */
    async clearRevealRequest(sessionId) {
        await db.query('UPDATE `anonymous_chats` SET `reveal_requested_by` = NULL WHERE `id` = ? AND `revealed_at` IS NULL', [sessionId]);
    }

    /**
     * Setujui reveal oleh accepterId (bukan peminta). Atomik: hanya satu pemenang.
     * @returns {Promise<boolean>}
     */
    async completeReveal(sessionId, accepterId) {
        const [r] = await db.query(
            "UPDATE `anonymous_chats` SET `revealed_at` = NOW() WHERE `id` = ? AND `status` = 'active' AND `revealed_at` IS NULL AND `reveal_requested_by` IS NOT NULL AND `reveal_requested_by` <> ?",
            [sessionId, accepterId]
        );
        return r.affectedRows === 1;
    }

    /**
     * Bersihkan sesi aktif user secara diam-diam (tanpa notifikasi). true bila tidak ada lagi sesi aktif.
     */
    async forceCleanupUserSession(userId) {
        try {
            await db.query(
                "UPDATE `anonymous_chats` SET `status` = 'ended', `ended_at` = NOW() WHERE (`confessor_id` = ? OR `hitter_id` = ?) AND `status` = 'active'",
                [userId, userId]
            );
            return true;
        } catch (error) {
            console.error('Error force cleanup user session:', error);
            return false;
        }
    }

    /** Jumlah sesi chat aktif. */
    async getActiveSessionCount() {
        const [[{ total }]] = await db.query("SELECT COUNT(*) AS total FROM `anonymous_chats` WHERE `status` = 'active'");
        return total;
    }

    /** Semua sesi aktif: [{ sessionId, users: [{ userId, role }] }] */
    async getAllActiveSessions() {
        const [rows] = await db.query("SELECT * FROM `anonymous_chats` WHERE `status` = 'active' ORDER BY `id`");
        return rows.map((r) => ({
            sessionId: r.id,
            users: [
                { userId: r.confessor_id, role: 'confessor' },
                { userId: r.hitter_id, role: 'hitter' },
            ],
        }));
    }

    /** Id semua user yang sedang dalam chat. */
    async getActiveUsers() {
        const sessions = await this.getAllActiveSessions();
        return sessions.flatMap((s) => s.users.map((u) => u.userId));
    }

    async debugActiveUsers() {
        console.log('🔍 Active chat sessions:', JSON.stringify(await this.getAllActiveSessions()));
    }

    /**
     * Force end a session by admin.
     * @param {number} userId The ID of one of the users in the chat.
     */
    async forceEndSession(userId) {
        const session = await getActiveChatByUserId(userId);
        if (!session) return false;

        await db.query("UPDATE `anonymous_chats` SET `status` = 'ended', `ended_at` = NOW() WHERE `id` = ?", [session.id]);

        const endMessage = 'ℹ️ Sesi chat ini telah diakhiri oleh administrator.';
        try {
            await this.bot.telegram.sendMessage(session.confessor_id, endMessage);
            await this.bot.telegram.sendMessage(session.hitter_id, endMessage);
        } catch(e) {
            console.error("Failed to notify users on force end:", e.message);
        }
        return true;
    }

    /**
     * Gets the active chat session for a user.
     * @param {number} userId
     * @returns {Promise<object|null>}
     */
    async getUserChatInfo(userId) {
        const session = await getActiveChatByUserId(userId);
        if (!session) return null;

        const partnerId = session.confessor_id === userId ? session.hitter_id : session.confessor_id;
        const role = session.confessor_id === userId ? 'confessor' : 'hitter';

        return {
            sessionId: session.id,
            partnerId,
            role,
            startTime: session.created_at
        };
    }

    /**
     * A job to clean up sessions that have been inactive for too long.
     */
    static async cleanupInactiveSessions() {
        try {
            const [result] = await db.query(
                "UPDATE `anonymous_chats` SET `status` = 'expired' WHERE `status` = 'active' AND `last_message_at` < NOW() - INTERVAL 1 HOUR"
            );
            if (result.affectedRows > 0) {
                console.log(`Cleaned up ${result.affectedRows} inactive chat sessions.`);
            }
        } catch (error) {
            console.error('Error in cleanupInactiveSessions job:', error);
        }
    }
}

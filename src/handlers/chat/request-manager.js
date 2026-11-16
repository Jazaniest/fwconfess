import { Markup } from 'telegraf';
import { db } from '../../services/db.js';
import * as UserRepo from '../../repositories/user.repo.js';
import * as ConfessionRepo from '../../repositories/confession.repo.js';

// Helper to get the next pending request for a user, prioritizing super hits.
async function getNextPendingRequest(ownerId) {
    const [rows] = await db.query(
        "SELECT * FROM `hitme_requests` WHERE `confession_author_id` = ? AND `status` = 'pending' ORDER BY `is_super_hit` DESC, `created_at` ASC LIMIT 1",
        [ownerId]
    );
    return rows[0] || null;
}


/**
 * Request Manager - Handles Hit Me requests and approvals using the database.
 */
export class RequestManager {
    constructor(bot, chatManager) {
        this.bot = bot;
        this.chatManager = chatManager;
    }

    /**
     * Setup request handlers
     */
    setupHandlers() {
        this.bot.action(/^approve_hitme_(\d+)$/, async (ctx) => {
            await ctx.answerCbQuery();
            await this.approveHitMeRequest(ctx, parseInt(ctx.match[1]));
        });

        this.bot.action(/^decline_hitme_(\d+)$/, async (ctx) => {
            await ctx.answerCbQuery();
            await this.declineHitMeRequest(ctx, parseInt(ctx.match[1]));
        });
    }

    /**
     * Create hit me request
     * @param {(text: string, extra?: object) => Promise<object|null>} [dm] pengirim DM hitter yang TIDAK melempar:
     *   mengembalikan pesan terkirim, atau null bila gagal (lihat hitterMessenger di commands/hitme.js).
     */
    async createHitMeRequest(ctx, confessionAuthorId, hitterId, confession, isSuperHit = false, dm = null) {
        // Tombol Hit Me bisa diklik di channel/grup: balasan harus ke DM hitter, bukan ke chat umum.
        const reply = dm ?? ((text, extra) => (ctx.chat?.type === 'private'
            ? ctx.reply(text, extra)
            : this.bot.telegram.sendMessage(hitterId, text, extra)
        ).catch(() => null));

        try {
            // Rate limit check (not for Super Hit)
            if (!isSuperHit) {
                const rank = await ConfessionRepo.getEffectiveRank(hitterId);
                const limit = await ConfessionRepo.getActionLimitByRank(rank, 'hitme');
                const recentCount = await ConfessionRepo.countRecentActions(hitterId, 'hitme'); // Assuming default window
                if (recentCount >= limit) {
                    await reply(`⏰ Kamu sudah mencapai batas maksimal Hit Me untuk rank kamu. Coba lagi nanti.`);
                    return false;
                }
            }

            // Check for existing pending request
            const [existing] = await db.query(
                "SELECT id FROM `hitme_requests` WHERE `hitter_id` = ? AND `confession_author_id` = ? AND `status` = 'pending' LIMIT 1",
                [hitterId, confessionAuthorId]
            );
            if (existing.length > 0) {
                await reply('⏳ Kamu sudah mengirim permintaan Hit Me ke orang ini. Harap tunggu respon mereka.');
                return false;
            }

            // Check if there are other pending requests for the confessor
            const isFirstRequest = !(await getNextPendingRequest(confessionAuthorId));

            // Insert new request
            const [result] = await db.query(
                "INSERT INTO `hitme_requests` (`confession_author_id`, `hitter_id`, `confession_id`, `is_super_hit`) VALUES (?, ?, ?, ?)",
                [confessionAuthorId, hitterId, confession.id, isSuperHit]
            );
            const requestId = result.insertId;

            // Tanda terima ke hitter DULU. Ini sekaligus memastikan hitter bisa menerima DM sebelum pembuat
            // confession dihubungi (pengganti pesan uji terpisah, hemat satu round-trip Telegram): bila gagal,
            // permintaan dibatalkan dan pembuat confession tidak menerima apa pun.
            const successMessage = isSuperHit ? '🌟 *Super Hit Terkirim!*' : '📤 *Permintaan Hit Me Terkirim!*';
            if (!(await reply(successMessage, { parse_mode: 'Markdown' }))) {
                await db.query("DELETE FROM `hitme_requests` WHERE id = ?", [requestId]);
                return false;
            }

            // Notify confessor ONLY if this is the first request in their queue
            if (isFirstRequest) {
                const delivered = await this.sendApprovalRequest(ctx, requestId, confessionAuthorId, hitterId, isSuperHit);
                if (!delivered) {
                    await reply('❌ Permintaan gagal dikirim ke pembuat confession (mungkin dia memblokir bot). Coba lagi nanti.');
                    return false;
                }
            }

            if (!isSuperHit) {
                await ConfessionRepo.recordActionSent(hitterId, 'hitme');
            }

            return true;
        } catch (error) {
            console.error('Error creating hit me request:', error);
            await reply('❌ Terjadi kesalahan saat membuat permintaan.');
            return false;
        }
    }

    /** @returns {Promise<boolean>} true bila notifikasi sampai ke pembuat confession */
    async sendApprovalRequest(ctx, requestId, confessorId, hitterId, isSuperHit) {
        const hitter = (await UserRepo.getUserById(hitterId)) || {};
        const messagePrefix = isSuperHit ? `🌟 *Super Hit Request!*` : `💝 *Hit Me Request!*`;

        const message = `${messagePrefix}\n\nSeseorang ingin chat denganmu.\n\n` +
            `👤 **Info Hitter:**\n` +
            `• Gender: ${hitter.gender || 'Rahasia'}\n` +
            `• Origin: ${hitter.origin || 'Rahasia'}\n` +
            `• Rank: ${hitter.rank || 'Member'}\n\n` +
            `🤔 Apakah kamu mau chat anonymous?`;

        try {
            await this.bot.telegram.sendMessage(confessorId, message, {
                parse_mode: 'Markdown',
                reply_markup: Markup.inlineKeyboard([
                    [Markup.button.callback('✅ Terima', `approve_hitme_${requestId}`)],
                    [Markup.button.callback('❌ Tolak', `decline_hitme_${requestId}`)]
                ]).reply_markup
            });
            return true;
        } catch (e) {
            console.error(`Failed to send approval request to ${confessorId}:`, e.message);
            // Kirim gagal: hapus request agar antrian tidak macet
            await db.query("DELETE FROM `hitme_requests` WHERE id = ?", [requestId]);
            return false;
        }
    }


    /**
     * Approve hit me request
     */
    async approveHitMeRequest(ctx, requestId) {
        const [requests] = await db.query("SELECT * FROM `hitme_requests` WHERE `id` = ? AND `status` = 'pending'", [requestId]);
        const request = requests[0];

        if (!request) {
            return ctx.editMessageText('❌ Permintaan sudah tidak valid atau sudah diproses.');
        }
        if (String(request.confession_author_id) !== String(ctx.from.id)) {
            return; // bukan pemilik permintaan
        }

        // Check if either user is already in a chat
        const confessorInChat = await this.chatManager.isUserInChat(request.confession_author_id);
        const hitterInChat = await this.chatManager.isUserInChat(request.hitter_id);

        if (confessorInChat || hitterInChat) {
             await this.declineHitMeRequest(ctx, requestId, true); // Decline silently
             return ctx.editMessageText('❌ Salah satu dari kalian sudah berada dalam chat. Permintaan ditolak.');
        }

        // Klaim atomik: klik ganda / paralel hanya membuat satu sesi
        const [claimed] = await db.query("UPDATE `hitme_requests` SET `status` = 'approved' WHERE `id` = ? AND `status` = 'pending'", [requestId]);
        if (claimed.affectedRows !== 1) return;
        const session = await this.chatManager.createChatSession(
            request.confession_id, request.confession_author_id, request.hitter_id, { notify: false }
        );
        if (!session) {
            // Kalah balapan: salah satu pihak baru saja mendapat chat aktif dari persetujuan lain. Kembalikan klaim
            // agar request tidak tersangkut 'approved' tanpa chat, lalu tolak dengan jelas.
            await db.query("UPDATE `hitme_requests` SET `status` = 'declined' WHERE `id` = ? AND `status` = 'approved'", [requestId]);
            await this.bot.telegram.sendMessage(request.hitter_id, '😔 Chat tidak bisa dimulai karena salah satu pihak sedang dalam chat lain.').catch(() => {});
            await ctx.editMessageText('❌ Salah satu dari kalian sudah berada dalam chat. Permintaan ditolak.');
            const next = await getNextPendingRequest(request.confession_author_id);
            if (next) {
                await this.sendApprovalRequest(ctx, next.id, next.confession_author_id, next.hitter_id, next.is_super_hit);
            }
            return;
        }

        // Pemberitahuan ke kedua pihak dan edit pesan persetujuan dikirim BERSAMAAN
        // (1 round-trip Telegram, bukan 3 berurutan). notifySessionStart tidak pernah melempar.
        const notified = this.chatManager.notifySessionStart(request.confession_author_id, request.hitter_id, session.id);
        try {
            await ctx.editMessageText('✅ *Permintaan Diterima!*\n\nChat anonymous telah dimulai. Silakan cek chat personal dari bot.');
        } finally {
            await notified;
        }

        // Process next in queue for the confessor
        const nextRequest = await getNextPendingRequest(request.confession_author_id);
        if (nextRequest) {
            await this.sendApprovalRequest(ctx, nextRequest.id, nextRequest.confession_author_id, nextRequest.hitter_id, nextRequest.is_super_hit);
        }
    }

    /**
     * Decline hit me request
     */
    async declineHitMeRequest(ctx, requestId, silent = false) {
        const [requests] = await db.query("SELECT * FROM `hitme_requests` WHERE `id` = ? AND `status` = 'pending'", [requestId]);
        const request = requests[0];

        if (!request) {
            if (!silent) await ctx.editMessageText('❌ Permintaan sudah tidak valid atau sudah diproses.');
            return;
        }

        if (!silent && String(request.confession_author_id) !== String(ctx.from.id)) return;

        const [claimed] = await db.query("UPDATE `hitme_requests` SET `status` = 'declined' WHERE `id` = ? AND `status` = 'pending'", [requestId]);
        if (claimed.affectedRows !== 1) return;

        if (!silent) {
            await ctx.editMessageText('❌ Permintaan Hit Me ditolak.');
            try {
                await this.bot.telegram.sendMessage(request.hitter_id, '😔 Permintaan Hit Me kamu ditolak.');
            } catch (e) {
                console.error("Could not notify hitter of decline: ", e.message);
            }
        }

        // Process next in queue for the confessor
        const nextRequest = await getNextPendingRequest(request.confession_author_id);
        if (nextRequest) {
            await this.sendApprovalRequest(ctx, nextRequest.id, nextRequest.confession_author_id, nextRequest.hitter_id, nextRequest.is_super_hit);
        }
    }

    /** Jumlah permintaan Hit Me yang masih pending. */
    async getPendingRequestCount() {
        const [[{ total }]] = await db.query("SELECT COUNT(*) AS total FROM `hitme_requests` WHERE `status` = 'pending'");
        return total;
    }

    /**
     * Job: tandai request pending > 10 menit sebagai expired, beri tahu hitter, dan majukan antrian
     * pembuat confession bila request yang kedaluwarsa adalah yang tertua (yang sedang ditampilkan).
     * @returns {Promise<number>} jumlah request yang kedaluwarsa
     */
    async cleanupExpired() {
        try {
            const [pendingBefore] = await db.query("SELECT `id`, `confession_author_id` FROM `hitme_requests` WHERE `status` = 'pending'");
            const [expiredRows] = await db.query(
                "SELECT * FROM `hitme_requests` WHERE `status` = 'pending' AND `created_at` < NOW() - INTERVAL 10 MINUTE ORDER BY `id`"
            );

            const expired = [];
            for (const row of expiredRows) {
                const [res] = await db.query("UPDATE `hitme_requests` SET `status` = 'expired' WHERE `id` = ? AND `status` = 'pending'", [row.id]);
                if (res.affectedRows === 1) expired.push(row);
            }
            if (expired.length === 0) return 0;
            console.log(`Cleaned up ${expired.length} expired hit me requests.`);

            for (const row of expired) {
                try {
                    await this.bot.telegram.sendMessage(row.hitter_id, '⌛ Permintaan Hit Me kamu kedaluwarsa karena tidak direspon.');
                } catch (e) {
                    console.error('Could not notify hitter of expiry:', e.message);
                }
            }

            const authors = new Set(expired.map((r) => String(r.confession_author_id)));
            for (const authorId of authors) {
                const ids = pendingBefore.filter((r) => String(r.confession_author_id) === authorId).map((r) => Number(r.id));
                const oldest = Math.min(...ids);
                if (!expired.some((r) => Number(r.id) === oldest)) continue; // yang tampil ke pembuat masih hidup
                const next = await getNextPendingRequest(authorId);
                if (next) await this.sendApprovalRequest(null, next.id, next.confession_author_id, next.hitter_id, next.is_super_hit);
            }
            return expired.length;
        } catch (error) {
            console.error('Error in cleanupExpired job:', error);
            return 0;
        }
    }
}

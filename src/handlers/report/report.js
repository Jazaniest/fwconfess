import { Markup } from 'telegraf';
import { Database } from '../../commands/database.js';

const REPORT_REASONS = [
  { label: '🚫 Spam',            value: 'spam' },
  { label: '☠️ SARA / Hate Speech', value: 'sara' },
  { label: '🔞 Konten Tidak Pantas', value: 'inappropriate' },
  { label: '🎭 Identitas Palsu',  value: 'fake_identity' },
  { label: '⚠️ Lainnya',          value: 'other' },
];

/** Label alasan untuk ditampilkan (nilai tak dikenal ditampilkan apa adanya). */
export function reportReasonLabel(value) {
  return REPORT_REASONS.find(r => r.value === value)?.label ?? String(value ?? '-');
}

/**
 * Handler untuk sistem Report
 * @param {Telegraf} bot
 * @param {string|number} targetChannelId
 */
export default function reportHandler(bot, targetChannelId) {
    // State sementara: userId → { channelMessageId, confessionId }
    const pendingReport = new Map();

    /**
     * Buat tombol Report untuk ditempel di pesan channel.
     * @param {number} channelMessageId
     */
    function createReportButton(channelMessageId) {
        return {
        text: '🚩 Report',
        callback_data: `report_start_${channelMessageId}`
        };
    }

    // ── Langkah 1: User klik tombol Report di channel ──────────────────────────
    // Setiap cabang menjawab callback TEPAT SEKALI: jawaban kedua ditolak Telegram, sehingga
    // alert (belum terdaftar, report sendiri, dst.) tidak akan pernah tampil bila sudah dijawab di awal.
    bot.action(/^report_start_(\d+)$/, async (ctx) => {
        const channelMessageId = parseInt(ctx.match[1], 10);
        const userId = ctx.from.id;
        const alert = (text) => ctx.answerCbQuery(text, { show_alert: true });

        // Cek apakah user terdaftar
        const user = await Database.getUserById(userId);
        if (!user) {
            return alert('❌ Kamu belum terdaftar!\n\nDaftar terlebih dahulu untuk bisa melaporkan confession.');
        }

        // Cek confession ada di DB
        const confession = await Database.getConfessionByChannelMessageId(channelMessageId);
        if (!confession) {
            return alert('❌ Confession tidak ditemukan.');
        }

        // Cegah self-report
        if (String(confession.telegram_id) === String(userId)) {
            return alert('❌ Kamu tidak bisa melaporkan confession milik sendiri.');
        }

        // Cek apakah sudah pernah report confession ini
        const alreadyReported = await Database.hasUserReported(userId, confession.id);
        if (alreadyReported) {
            return alert('⚠️ Kamu sudah pernah melaporkan confession ini sebelumnya.');
        }

        // Kirim pilihan alasan ke chat pribadi user
        const buttons = REPORT_REASONS.map(r => ([
            Markup.button.callback(r.label, `report_reason_${r.value}`)
        ]));
        buttons.push([Markup.button.callback('❌ Batal', 'report_cancel')]);

        try {
            await ctx.telegram.sendMessage(
                userId,
                '🚩 *Laporkan Confession*\n\nPilih alasan laporan kamu:',
                {
                    parse_mode: 'Markdown',
                    reply_markup: { inline_keyboard: buttons }
                }
            );
        } catch (error) {
            // Bot tidak bisa mengirim DM (user belum pernah /start atau memblokir bot).
            console.warn(`⚠️ [REPORT] Gagal mengirim pilihan alasan ke ${userId}: ${error.message}`);
            return alert('⚠️ Bot tidak bisa mengirim pesan ke kamu. Buka chat dengan bot, tekan /start, lalu klik Report lagi.');
        }

        // State disimpan setelah DM terkirim (jika DM gagal, tidak ada sesi yang menggantung)
        pendingReport.set(userId, { channelMessageId, confessionId: confession.id });
        await ctx.answerCbQuery('📩 Cek chat pribadi dengan bot untuk memilih alasan.');
    });

    // ── Langkah 2: User pilih alasan ───────────────────────────────────────────
    bot.action(/^report_reason_(.+)$/, async (ctx) => {
        await ctx.answerCbQuery();
        const userId = ctx.from.id;
        const reasonValue = ctx.match[1];

        const pending = pendingReport.get(userId);
        if (!pending) {
            return ctx.editMessageText('⚠️ Sesi report sudah kedaluwarsa. Silakan klik tombol Report lagi.');
        }

        const reason = REPORT_REASONS.find(r => r.value === reasonValue);
        if (!reason) {
            return ctx.editMessageText('❌ Alasan tidak valid.');
        }

        // Ambil sesi dulu (klik ganda tidak boleh menyimpan dua laporan); kembalikan jika gagal.
        pendingReport.delete(userId);

        try {
            if (await Database.hasUserReported(userId, pending.confessionId)) {
                return await ctx.editMessageText('⚠️ Kamu sudah pernah melaporkan confession ini sebelumnya.');
            }
            await Database.saveReport(userId, pending.confessionId, reason.value);

            await ctx.editMessageText(
                `✅ *Laporan berhasil dikirim!*\n\n` +
                `Alasan: ${reason.label}\n\n` +
                `_Terima kasih, tim kami akan meninjau laporan ini._`,
                { parse_mode: 'Markdown' }
            );
        } catch (error) {
            console.error('❌ Error saving report:', error);
            pendingReport.set(userId, pending); // user bisa memilih alasan lagi tanpa mengulang dari channel
            await ctx.editMessageText(
                '❌ Gagal mengirim laporan. Silakan coba lagi nanti.',
                { reply_markup: { inline_keyboard: [[Markup.button.callback('🔁 Coba lagi', `report_reason_${reason.value}`)]] } }
            ).catch(() => {});
        }
    });

    // ── Batal ──────────────────────────────────────────────────────────────────
    bot.action('report_cancel', async (ctx) => {
        await ctx.answerCbQuery('❌ Dibatalkan');
        const userId = ctx.from.id;
        pendingReport.delete(userId);
        await ctx.editMessageText('❌ Laporan dibatalkan.');
    });

    return { createReportButton };
}
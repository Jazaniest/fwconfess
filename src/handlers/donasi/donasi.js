import { Markup } from 'telegraf';
import { Database } from '../../commands/database.js';
import { formatRupiah, escLegacyMd, inBoldLegacyMd, inItalicLegacyMd } from '../../utils/formatters.js';

/** Tautan donasi Trakteer + step=2; null bila TRAKTEER_URL kosong/tidak valid (Telegram menolak tombol URL rusak). */
export function buildDonationUrl(trakteerUrl) {
    try {
        const url = new URL(trakteerUrl);
        url.searchParams.set('step', '2');
        return url.toString();
    } catch {
        return null;
    }
}

export default function donasiCommand(bot, trakteerUrl = 'https://trakteer.id/jzxyzx/tip') {

    /** Teks + keyboard halaman donasi (dipakai /donasi, tombol menu, dan Refresh). */
    async function buildDonasiView() {
        const [topDonators, anonymous, recent] = await Promise.all([
            Database.getTopDonators(5),
            Database.getAnonymousDonationStats(),
            Database.getRecentDonations(3),
        ]);

        let text =
            `❤️ *Donasi*\n\n` +
            `Terima kasih sudah mendukung bot ini!\n\n`;

        // Nama & pesan donatur ditulis bebas di Trakteer: wajib di-escape agar Markdown tidak rusak.
        if (topDonators.length > 0) {
            text += `🏆 *Top Donator:*\n`;
            topDonators.forEach((d, i) => {
                text += `${i + 1}. *${inBoldLegacyMd(d.supporter_name)}* — ${formatRupiah(d.total)} (${d.donation_count}x)\n`;
            });
            text += '\n';
        }

        // Donasi tanpa nama tidak diranking (semuanya akan tergabung menjadi satu "Anonim" palsu), tetapi tetap terhitung.
        if (anonymous.donation_count > 0) {
            text += `🕶️ Donasi anonim: ${anonymous.donation_count}x — ${formatRupiah(anonymous.total)}\n\n`;
        }

        if (recent.length > 0) {
            text += `🕐 *Donasi Terbaru:*\n`;
            recent.forEach(d => {
                const msg = d.supporter_message ? ` _"${inItalicLegacyMd(d.supporter_message)}"_` : '';
                text += `• *${inBoldLegacyMd(d.supporter_name)}* — ${d.quantity}x ${escLegacyMd(d.unit)} (${formatRupiah(d.total_amount)})${msg}\n`;
            });
            text += '\n';
        }

        text += `_Setiap donasi sangat berarti untuk pengembangan bot ini!_ 🙏`;

        const donateUrl = buildDonationUrl(trakteerUrl);
        const keyboard = Markup.inlineKeyboard([
            ...(donateUrl ? [[Markup.button.url('❤️ Donasi Sekarang', donateUrl)]] : []),
            [Markup.button.callback('🔄 Refresh', 'donasi_refresh')],
            [Markup.button.callback('🏠 Menu Utama', 'back_to_main')],
        ]).reply_markup;

        return { text, keyboard };
    }

    // ── /donasi & tombol menu ───────────────────────────────────────────────────
    async function showDonasiMenu(ctx) {
        try {
            const { text, keyboard } = await buildDonasiView();
            await ctx.reply(text, { parse_mode: 'Markdown', reply_markup: keyboard });
        } catch (err) {
            console.error('❌ [DONASI] Error memuat menu donasi:', err);
            await ctx.reply('❌ Gagal memuat halaman donasi. Coba lagi nanti.');
        }
    }

    bot.command('donasi', async (ctx) => {
        if (ctx.chat.type !== 'private') return;
        await showDonasiMenu(ctx);
    });

    bot.action('btn_donasi', async (ctx) => {
        await ctx.answerCbQuery();
        await showDonasiMenu(ctx);
    });

    bot.action('donasi_refresh', async (ctx) => {
        // Callback dijawab tepat sekali, setelah hasil edit diketahui.
        let answer = '🔄 Diperbarui';
        try {
            const { text, keyboard } = await buildDonasiView();
            await ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: keyboard });
        } catch (err) {
            if (/message is not modified/i.test(err?.description || err?.message || '')) {
                answer = '✅ Sudah yang terbaru';
            } else {
                console.error('❌ [DONASI] Error refresh:', err);
                answer = '❌ Gagal memperbarui.';
            }
        }
        await ctx.answerCbQuery(answer).catch(() => {});
    });

    return { showDonasiMenu };
}

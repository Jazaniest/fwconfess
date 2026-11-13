import { Markup } from 'telegraf';
import { db } from '../services/db.js';
import * as EconomyRepo from '../repositories/economy.repo.js';
import * as UserRepo from '../repositories/user.repo.js';
import * as RankLimitRepo from '../repositories/rank_confession_limits.repo.js';
import { privateChatOnly } from '../middleware/private-chat-only.js';
import { configService } from '../services/config.service.js';
import { triggerReferralReward } from '../services/referral.service.js';

async function getAvailableRanks() {
    const [rows] = await db.query('SELECT * FROM rank_confession_limits WHERE is_active = 1 AND `rank` != ? ORDER BY price_idr ASC', ['member']);
    return rows;
}

const LIMIT_FIELDS = ['max_count', 'hitme_max_count', 'showme_max_count'];

/**
 * Rank target dianggap peningkatan jika melebihi rank sekarang di minimal satu batas
 * (menfess / hit me / show me). Rank yang sama atau lebih rendah di semua batas ditolak.
 * Rank sekarang tanpa baris di rank_confession_limits (mis. sudah dihapus) -> boleh.
 */
export function isUpgrade(currentLimits, targetLimits) {
    if (!currentLimits) return true;
    return LIMIT_FIELDS.some(f => Number(targetLimits[f] ?? 0) > Number(currentLimits[f] ?? 0));
}

/** Tautan Trakteer untuk beli rank dengan Rupiah; null jika harga kosong atau TRAKTEER_URL tidak valid. */
function buildRankPaymentUrl(rank, userId) {
    const priceIdr = Number(rank.price_idr);
    if (!(priceIdr > 0)) return null;
    try {
        const url = new URL(process.env.TRAKTEER_URL);
        url.searchParams.set('quantity', priceIdr / 1000);
        url.searchParams.set('supporter_message', `UPGRADE;${rank.rank};${userId}`);
        url.searchParams.set('step', '2');
        return url.toString();
    } catch {
        return null;
    }
}

export default function rankCommand(bot) {
    const showRankMenu = async (ctx) => {
        if (!configService.isFeatureEnabled('rank_purchase')) {
            return ctx.reply('ℹ️ Fitur peningkatan rank sedang tidak aktif saat ini.');
        }
        try {
            const userId = ctx.from.id;
            // User dicek dulu: getWallet membuat dompet baru (FK ke users) dan gagal untuk user tak terdaftar.
            const user = await UserRepo.getUserById(userId);
            if (!user) {
                return ctx.reply('❌ Kamu belum terdaftar. Ketik /register untuk mendaftar.');
            }
            const [allRanks, wallet] = await Promise.all([
                getAvailableRanks(),
                EconomyRepo.getWallet(userId)
            ]);

            const currentLimits = (await RankLimitRepo.getRankLimitByName(user.rank || 'member'));

            // Rank tanpa harga tidak dijual; rank yang bukan peningkatan (sama / lebih rendah) disembunyikan.
            const ranks = allRanks
                .filter(r => Number(r.price_coins) > 0 || Number(r.price_idr) > 0)
                .filter(r => isUpgrade(currentLimits, r));

            // Fallback for user without rank
            const currentUserRank = user.rank || 'member';

            let message = `🏆 *Pusat Peningkatan Rank*\n\nRank kamu saat ini: *${currentUserRank.charAt(0).toUpperCase() + currentUserRank.slice(1)}*\nSaldo Koin: *${wallet.balance} 🪙*\n\nPilih rank di bawah untuk mendapatkan keuntungan lebih!\n\n`;

            if (ranks.length === 0) {
                message += 'Kamu sudah berada di rank tertinggi yang tersedia. 🎉';
            }

            ranks.forEach(rank => {
                const prices = [];
                if (Number(rank.price_coins) > 0) prices.push(`${rank.price_coins} 🪙`);
                if (Number(rank.price_idr) > 0) prices.push(`Rp ${Number(rank.price_idr).toLocaleString('id-ID')}`);
                message += `*${rank.rank.charAt(0).toUpperCase() + rank.rank.slice(1)}* - ${rank.max_count}x menfess\n`;
                message += `Harga: ${prices.join(' atau ')}\n\n`;
            });

            const buttons = ranks.map(rank => {
                const row = [];
                if (Number(rank.price_coins) > 0) {
                    row.push(Markup.button.callback(`Beli ${rank.rank} (${rank.price_coins} 🪙)`, `buy_rank_coin_${rank.rank}`));
                }
                const url = buildRankPaymentUrl(rank, userId);
                if (url) row.push(Markup.button.url(`Beli dgn Rp`, url));
                return row;
            }).filter(row => row.length > 0);

            await ctx.reply(message, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: buttons } });
        } catch (error) {
            console.error('❌ Gagal menampilkan menu rank:', error);
            await ctx.reply('❌ Terjadi kesalahan saat memuat menu rank.');
        }
    };

    bot.command('rank', privateChatOnly(), showRankMenu);

    bot.action('show_rank_menu', privateChatOnly(), async (ctx) => {
        await ctx.answerCbQuery();
        await showRankMenu(ctx);
    });

    bot.action(/^buy_rank_coin_(.+)$/, privateChatOnly(), async (ctx) => {
        const rankName = ctx.match[1];
        const userId = ctx.from.id;

        try {
            await ctx.answerCbQuery(' memproses...');

            if (!configService.isFeatureEnabled('rank_purchase')) {
                return ctx.reply('ℹ️ Fitur peningkatan rank sedang tidak aktif saat ini.');
            }

            const user = await UserRepo.getUserById(userId);
            if (!user) {
                return ctx.reply('❌ Kamu belum terdaftar. Ketik /register untuk mendaftar.');
            }

            const rank = await RankLimitRepo.getRankLimitByName(rankName);
            if (!rank || !rank.is_active || !(Number(rank.price_coins) > 0)) {
                return ctx.reply('❌ Rank tidak valid atau sudah tidak tersedia.');
            }
            if ((user.rank || 'member') === rank.rank) {
                return ctx.reply(`ℹ️ Kamu sudah memiliki rank *${rank.rank}*.`, { parse_mode: 'Markdown' });
            }
            const currentLimits = await RankLimitRepo.getRankLimitByName(user.rank || 'member');
            if (!isUpgrade(currentLimits, rank)) {
                return ctx.reply(`ℹ️ Rank *${rank.rank}* tidak lebih tinggi dari rank kamu saat ini (*${user.rank || 'member'}*), jadi tidak bisa dibeli.`, { parse_mode: 'Markdown' });
            }

            const wallet = await EconomyRepo.getWallet(userId);
            if (wallet.balance < rank.price_coins) {
                return ctx.editMessageText(
                    `⚠️ *Gagal Membeli Rank*\n\nKoin kamu tidak cukup untuk membeli rank *${rank.rank}*.\n` +
                    `Harga: ${rank.price_coins} 🪙\n` +
                    `Saldo kamu: ${wallet.balance} 🪙\n\n` +
                    `Silakan top up koin terlebih dahulu.`,
                    { parse_mode: 'Markdown' }
                );
            }

            // Potong koin + assign rank dalam satu transaksi (rollback jika gagal)
            const spendResult = await EconomyRepo.purchaseRankWithCoins(userId, rank.rank, rank.price_coins);

            if (!spendResult) {
                 return ctx.editMessageText(
                    `⚠️ *Gagal Membeli Rank*\n\nTerjadi kesalahan saat memproses pembayaran koin. Saldo mungkin tidak cukup.`,
                    { parse_mode: 'Markdown' }
                );
            }


            const successMessage = `🎉 *Upgrade Berhasil!*\n\nSelamat, rank kamu sekarang adalah *${rank.rank}*!`;

            await ctx.editMessageText(successMessage, { parse_mode: 'Markdown' });

            // Pembelian rank pertama memicu reward referral (sama seperti pembelian lewat Rupiah).
            await triggerReferralReward(userId);

        } catch (error) {
            if (error.code === 'RANK_NOT_CHANGED') {
                // Klik ganda / sudah rank itu: koin sudah di-rollback.
                return ctx.reply('ℹ️ Rank kamu sudah diperbarui, tidak ada koin yang dipotong lagi.');
            }
            console.error(`❌ Gagal memproses pembelian rank via koin untuk user ${userId}:`, error);
            await ctx.reply('❌ Terjadi kesalahan saat memproses pembelian. Silakan coba lagi.');
        }
    });
}

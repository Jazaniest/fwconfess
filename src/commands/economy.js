import { Markup } from 'telegraf';
import * as EconomyRepo from '../repositories/economy.repo.js';
import { privateChatOnly } from '../middleware/private-chat-only.js';
import { COIN_PACKAGES, TRAKTEER_UNIT_IDR, buildTopupMessage } from '../utils/coin-packages.js';

export default function economyCommand(bot) {
  bot.command('saldo', privateChatOnly(), async (ctx) => {
    try {
      const wallet = await EconomyRepo.getWallet(ctx.from.id);
      await ctx.reply(
        `💰 *Saldoku*\n\nSaldo koin kamu saat ini adalah: *${wallet.balance} koin*.\n\n` +
        `Gunakan koin untuk fitur-fitur spesial di masa depan!`,
        {
          parse_mode: 'Markdown',
          reply_markup: Markup.inlineKeyboard([
            [Markup.button.callback('➕ Top Up Koin', 'topup')]
          ]).reply_markup
        }
      );
    } catch (error) {
      console.error('❌ Gagal mengambil saldo:', error);
      await ctx.reply('❌ Terjadi kesalahan saat memeriksa saldo.');
    }
  });

  const topupHandler = async (ctx) => {
    const userId = ctx.from.id;

    let baseUrl;
    try {
      baseUrl = new URL(process.env.TRAKTEER_URL);
    } catch {
      console.error('❌ TRAKTEER_URL tidak diset / tidak valid, top up tidak tersedia.');
      return ctx.reply('❌ Top up belum tersedia saat ini. Hubungi admin.');
    }

    const message = ['*➕ Top Up Koin*', '', 'Pilih salah satu paket di bawah ini untuk melakukan top up. Kamu akan diarahkan ke halaman Trakteer.', '', 'Koin masuk otomatis setelah pembayaran terkonfirmasi.'].join('\n');

    // Sama dengan pembelian rank: jumlah (quantity) = harga / 1000, user & paket di supporter_message.
    const buttons = Object.entries(COIN_PACKAGES).map(([item, pkg]) => {
      const url = new URL(baseUrl);
      url.searchParams.set('quantity', pkg.price / TRAKTEER_UNIT_IDR);
      url.searchParams.set('supporter_message', buildTopupMessage(item, userId));
      url.searchParams.set('step', '2');
      return [Markup.button.url(`💰 ${pkg.label} - Rp ${pkg.price / 1000}rb`, url.toString())];
    });

    buttons.push([Markup.button.callback('Kembali', 'saldo_back')]);

    await ctx.reply(message, {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: buttons }
    });
  };

  bot.command('topup', privateChatOnly(), topupHandler);
  bot.action('topup', privateChatOnly(), async (ctx) => {
      await ctx.answerCbQuery();
      await topupHandler(ctx);
  });

  bot.action('saldo_back', privateChatOnly(), async (ctx) => {
      await ctx.answerCbQuery();
      const wallet = await EconomyRepo.getWallet(ctx.from.id);
      await ctx.editMessageText(
        `💰 *Saldoku*\n\nSaldo koin kamu saat ini adalah: *${wallet.balance} koin*.\n\n` +
        `Gunakan koin untuk fitur-fitur spesial di masa depan!`,
        {
          parse_mode: 'Markdown',
          reply_markup: Markup.inlineKeyboard([
            [Markup.button.callback('➕ Top Up Koin', 'topup')]
          ]).reply_markup
        }
      );
  });
}

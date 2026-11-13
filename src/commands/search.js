import { Markup } from 'telegraf';
import { configService } from '../services/config.service.js';
import * as ConfessionRepo from '../repositories/confession.repo.js';
import { escLegacyMd } from '../utils/formatters.js';

const PAGE_SIZE = 5;
const MAX_TAG_LENGTH = 40; // callback_data Telegram dibatasi 64 byte
const TAG_FORMAT = new RegExp(`^#?(\\w{1,${MAX_TAG_LENGTH}})$`); // sama dengan hashtag yang disimpan menfess (#\w+)

/** Tautan ke pesan di channel (format channel privat t.me/c/<id>/<pesan>). null jika tidak bisa dibuat. */
function channelLink(messageId) {
  const channelId = String(process.env.TARGET_CHANNEL_ID ?? '').replace(/^-100/, '');
  if (!channelId || !messageId) return null;
  return `https://t.me/c/${channelId}/${messageId}`;
}

async function buildResult(name, offset) {
  const { rows, total } = await ConfessionRepo.searchPublishedByTag(`#${name}`, PAGE_SIZE, offset);
  const tagLabel = `#${escLegacyMd(name)}`;

  if (total === 0) {
    return { text: `Tidak ada menfess yang ditemukan dengan tag *${tagLabel}*`, keyboard: null };
  }
  if (rows.length === 0) {
    // Halaman di luar jangkauan (mis. tombol lama setelah menfess dihapus): kembali ke halaman pertama.
    return buildResult(name, 0);
  }

  const totalPages = Math.ceil(total / PAGE_SIZE);
  const page = Math.floor(offset / PAGE_SIZE) + 1;
  let text = `🔎 Hasil pencarian untuk tag *${tagLabel}* (${total} ditemukan` + (totalPages > 1 ? `, halaman ${page}/${totalPages}` : '') + `):\n\n`;
  for (const c of rows) {
    const shortText = c.message_text.length > 100 ? c.message_text.substring(0, 100) + '...' : c.message_text;
    const link = channelLink(c.channel_message_id);
    text += `📝 "${escLegacyMd(shortText)}"\n` + (link ? `🔗 [Lihat di Channel](${link})\n` : '') + `\n`;
  }

  const nav = [];
  if (offset > 0) nav.push(Markup.button.callback('⬅️ Sebelumnya', `tag_page_${name}_${Math.max(0, offset - PAGE_SIZE)}`));
  if (offset + PAGE_SIZE < total) nav.push(Markup.button.callback('➡️ Selanjutnya', `tag_page_${name}_${offset + PAGE_SIZE}`));
  return { text, keyboard: nav.length ? Markup.inlineKeyboard([nav]).reply_markup : null };
}

export default function searchCommand(bot) {
  bot.command(['caritagar', 'tag'], async (ctx) => {
    if (!configService.isFeatureEnabled('tagging')) {
      return ctx.reply('ℹ️ Fitur pencarian tag sedang tidak aktif saat ini.');
    }
    // Pisah per spasi/baris apa pun; "/tag@namabot cinta" dan spasi ganda juga tertangani.
    const args = ctx.message.text.trim().split(/\s+/);
    const match = args[1] && TAG_FORMAT.exec(args[1]);
    if (!match) {
      return ctx.reply(
        'Gunakan: `/tag <namatag>` atau `/caritagar <namatag>`\n\nNama tag hanya huruf, angka, dan garis bawah (maks. 40 karakter).',
        { parse_mode: 'Markdown' }
      );
    }
    const name = match[1];

    try {
      const { text, keyboard } = await buildResult(name, 0);
      await ctx.reply(text, {
        parse_mode: 'Markdown',
        disable_web_page_preview: true,
        ...(keyboard ? { reply_markup: keyboard } : {}),
      });
    } catch (error) {
      console.error(`❌ Gagal mencari tag '#${name}':`, error);
      await ctx.reply('❌ Terjadi kesalahan saat melakukan pencarian.');
    }
  });

  bot.action(new RegExp(`^tag_page_(\\w{1,${MAX_TAG_LENGTH}})_(\\d+)$`), async (ctx) => {
    if (!configService.isFeatureEnabled('tagging')) {
      return ctx.answerCbQuery('ℹ️ Fitur pencarian tag sedang tidak aktif.', { show_alert: true });
    }
    let answer = '';
    try {
      const { text, keyboard } = await buildResult(ctx.match[1], parseInt(ctx.match[2], 10));
      await ctx.editMessageText(text, {
        parse_mode: 'Markdown',
        disable_web_page_preview: true,
        ...(keyboard ? { reply_markup: keyboard } : {}),
      });
    } catch (error) {
      if (!/message is not modified/i.test(error?.description || error?.message || '')) {
        console.error('❌ Gagal memuat halaman hasil tag:', error);
        answer = '❌ Gagal memuat halaman.';
      }
    }
    await ctx.answerCbQuery(answer).catch(() => {});
  });
}

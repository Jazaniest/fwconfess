/**
 * Admin broadcast handler — kirim pesan ke banyak user lewat panel admin Telegram.
 *
 * Alur: menu -> pilih target -> ketik pesan -> konfirmasi -> kirim (di latar belakang, dengan jeda
 * antar pesan agar tidak kena batas Telegram) -> laporan hasil.
 */
import * as BroadcastRepo from '../../repositories/broadcast.repo.js';
import { startFlow, FLOW_TTL_MS } from '../../utils/flow-state.js';

const TARGET_LABEL = { all: '👥 Semua User', active: '✅ User Aktif', banned: '🚫 User Banned' };
const MAX_TEXT = 4096; // batas Telegram
const MIN_TEXT = 5;
const MAX_RETRIES_429 = 3;

let running = null; // Promise broadcast yang sedang berjalan (hanya satu pada satu waktu)

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const delayMs = () => {
  const n = Number(process.env.BROADCAST_DELAY_MS);
  return Number.isFinite(n) && n >= 0 ? n : 40; // ~25 pesan/detik (batas Telegram ~30/detik)
};

/**
 * Draf broadcast disimpan di sesi admin (ctx.session.adminBroadcast = { step, target?, text?, at }): ikut
 * tersimpan di MySQL, dibatalkan oleh perintah "/..." dan alur teks lain (flowGuard), dan kedaluwarsa
 * setelah FLOW_TTL_MS (10 menit) tanpa aktivitas.
 */
function setPending(ctx, data) {
  startFlow(ctx, 'admin'); // membatalkan alur teks lain; menandai alur admin aktif
  delete ctx.session.adminInput;
  ctx.session.adminBroadcast = { ...data, at: Date.now() };
}

/** Draf milik admin bila masih berlaku; draf kedaluwarsa dihapus. */
function getPending(ctx) {
  const p = ctx.session?.adminBroadcast;
  if (!p) return null;
  if (Date.now() - p.at > FLOW_TTL_MS) {
    delete ctx.session.adminBroadcast;
    return null;
  }
  return p;
}

function clearPending(ctx) {
  if (ctx.session) delete ctx.session.adminBroadcast;
}

/** Untuk test / debugging: Promise broadcast yang sedang berjalan (atau null). */
export function whenBroadcastIdle() {
  return running ?? Promise.resolve();
}

const isParseError = (err) =>
  /can't parse entities|can not parse entities|parse entities/i.test(err?.description || err?.response?.description || err?.message || '');
const retryAfterOf = (err) => err?.parameters?.retry_after ?? err?.response?.parameters?.retry_after;
const isRateLimited = (err) => err?.code === 429 || err?.response?.error_code === 429;
const isBlocked = (err) => err?.code === 403 || err?.response?.error_code === 403;

/**
 * Kirim satu pesan: Markdown dulu; jika format Markdown rusak, kirim ulang sebagai teks biasa
 * (satu typo `_` oleh admin tidak boleh menggagalkan seluruh broadcast).
 * @returns {Promise<{ok: true, plain: boolean}>} melempar error asli bila gagal.
 */
export async function sendSmart(telegram, chatId, text, extra = {}) {
  try {
    await telegram.sendMessage(chatId, text, { ...extra, parse_mode: 'Markdown' });
    return { ok: true, plain: false };
  } catch (err) {
    if (!isParseError(err)) throw err;
    await telegram.sendMessage(chatId, text, extra);
    return { ok: true, plain: true };
  }
}

/**
 * Kirim `text` ke semua `userIds`, berurutan dengan jeda. 429 (terlalu cepat) ditunggu sesuai
 * retry_after lalu dicoba lagi. Tidak mengubah data user (pemblokir bot hanya dihitung).
 * @returns {Promise<{total:number, sent:number, blocked:number, failed:number, plain:number}>}
 */
export async function sendBroadcast(telegram, userIds, text) {
  const result = { total: userIds.length, sent: 0, blocked: 0, failed: 0, plain: 0 };
  const gap = delayMs();

  for (let i = 0; i < userIds.length; i++) {
    const uid = userIds[i];
    for (let attempt = 0; ; attempt++) {
      try {
        const r = await sendSmart(telegram, uid, text);
        result.sent++;
        if (r.plain) result.plain++;
        break;
      } catch (err) {
        if (isRateLimited(err) && attempt < MAX_RETRIES_429) {
          await sleep(Math.min(Number(retryAfterOf(err) ?? 1), 60) * 1000);
          continue;
        }
        if (isBlocked(err)) result.blocked++;
        else result.failed++;
        break;
      }
    }
    if (gap > 0 && i < userIds.length - 1) await sleep(gap);
  }
  return result;
}

// ─── Menu ───────────────────────────────────────────────────────────────────

export async function handleAdminBroadcast(ctx) {
  clearPending(ctx);
  await ctx.editMessageText(
    '📢 *Broadcast Message*\n\n' +
    'Pilih jenis broadcast yang ingin dikirim:\n\n' +
    '⚠️ *Perhatian:* Gunakan fitur ini dengan bijak!',
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '📢 Broadcast Baru', callback_data: 'admin_broadcast_all' },
            { text: '📊 Preview Audience', callback_data: 'admin_broadcast_preview' }
          ],
          [
            { text: '📝 Tulis Pesan Langsung', callback_data: 'admin_broadcast_write' }
          ],
          [{ text: '🏠 Kembali', callback_data: 'back_to_admin' }]
        ]
      }
    }
  );
}

/** Preview audience — estimasi jumlah penerima broadcast. */
export async function handleAdminBroadcastPreview(ctx) {
  try {
    const { totalUsers, activeUsers, bannedUsers } = await BroadcastRepo.getAudienceCounts();

    const text =
      `📊 *Estimasi Audience Broadcast*\n\n` +
      `👥 Total semua user: *${totalUsers}*\n` +
      `✅ User aktif: *${activeUsers}*\n` +
      `🚫 User banned: *${bannedUsers}*\n\n` +
      `📢 *Rekomendasi target:*\n` +
      `• "Semua User" → ${totalUsers} penerima\n` +
      `• "User Aktif" → ${activeUsers} penerima`;

    await ctx.editMessageText(text, {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [{ text: '📢 Lanjut Broadcast', callback_data: 'admin_broadcast_all' }],
          [{ text: '🔙 Kembali', callback_data: 'admin_broadcast' }]
        ]
      }
    });
  } catch (error) {
    console.error('❌ Error preview audience:', error);
    await ctx.editMessageText('❌ Gagal memuat estimasi audience.').catch(() => {});
  }
}

/** Mulai alur broadcast: minta target. */
export async function handleAdminBroadcastAll(ctx) {
  setPending(ctx, { step: 'target' });

  await ctx.editMessageText(
    '📢 *Broadcast — Pilih Target*\n\n' +
    'Pilih target penerima broadcast:',
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [{ text: '👥 Semua User', callback_data: 'admin_bc_target_all' }],
          [{ text: '✅ User Aktif Saja', callback_data: 'admin_bc_target_active' }],
          [{ text: '🚫 User Banned Saja', callback_data: 'admin_bc_target_banned' }],
          [{ text: '🔙 Kembali', callback_data: 'admin_broadcast' }]
        ]
      }
    }
  );
}

/** Alur "tulis pesan langsung" (dari menu): pilih target dulu. */
export async function handleAdminBroadcastWrite(ctx) {
  setPending(ctx, { step: 'write_target' });

  await ctx.editMessageText(
    '📝 *Tulis Pesan Broadcast*\n\n' +
    'Pilih target penerima terlebih dahulu:',
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [{ text: '👥 Semua User', callback_data: 'admin_bc_write_all' }],
          [{ text: '✅ User Aktif', callback_data: 'admin_bc_write_active' }],
          [{ text: '🚫 User Banned', callback_data: 'admin_bc_write_banned' }],
          [{ text: '🔙 Kembali', callback_data: 'admin_broadcast' }]
        ]
      }
    }
  );
}

/** Set target dan minta input teks pesan. */
export async function handleAdminBroadcastSetTarget(ctx, target) {
  if (!BroadcastRepo.BROADCAST_TARGETS.includes(target)) return;
  setPending(ctx, { step: 'message', target });

  await ctx.editMessageText(
    `📢 *Broadcast ke ${TARGET_LABEL[target]}*\n\n` +
    'Kirimkan teks pesan broadcast.\n\n' +
    '💡 *Support Markdown Telegram:*\n' +
    '• *bold* • _italic_ • `code`\n\n' +
    '_Ketik /cancel untuk membatalkan_',
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [{ text: '❌ Batal', callback_data: 'admin_broadcast' }]
        ]
      }
    }
  );
}

// ─── Input teks ───────────────────────────────────────────────────────────────

/**
 * Proses input teks dari admin (dipanggil dari text handler di admin.js).
 * Return true jika pesan diproses, false jika bukan.
 */
export async function handleAdminBroadcastText(ctx) {
  // Hanya chat pribadi: teks admin di grup tidak boleh ditelan sebagai draf broadcast.
  if (ctx.chat?.type !== 'private') return false;
  const userId = ctx.from.id;
  const pending = getPending(ctx);
  if (!pending || !['message', 'write_target'].includes(pending.step)) return false;

  const text = ctx.message.text.trim();

  if (text === '/cancel') {
    clearPending(ctx);
    await ctx.reply('❌ Broadcast dibatalkan.');
    return true;
  }

  // Target wajib dipilih lewat tombol (jangan menebak "semua user").
  if (pending.step === 'write_target' || !pending.target) {
    await ctx.reply('⚠️ Pilih target penerima dulu lewat tombol pada pesan sebelumnya, atau ketik /cancel.');
    return true;
  }

  if (text.length < MIN_TEXT) {
    await ctx.reply(`⚠️ Pesan terlalu pendek. Minimal ${MIN_TEXT} karakter.\n\n_Ketik /cancel untuk membatalkan_`, { parse_mode: 'Markdown' });
    return true;
  }
  if (text.length > MAX_TEXT) {
    await ctx.reply(`⚠️ Pesan terlalu panjang (${text.length} karakter). Maksimal ${MAX_TEXT}.`);
    return true;
  }

  const { target } = pending;
  const counts = await BroadcastRepo.getAudienceCounts();
  const recipients = { all: counts.totalUsers, active: counts.activeUsers, banned: counts.bannedUsers }[target];

  setPending(ctx, { step: 'confirm', target, text });

  // Pratinjau persis seperti yang akan diterima user (format Markdown rusak -> teks biasa).
  let previewNote = '';
  try {
    const r = await sendSmart(ctx.telegram, ctx.chat.id, text);
    if (r.plain) previewNote = '\n⚠️ Format Markdown pada pesan tidak valid; pesan akan dikirim sebagai teks biasa.';
  } catch (err) {
    console.error('❌ Gagal mengirim pratinjau broadcast:', err.message);
  }

  await ctx.reply(
    `📋 *Konfirmasi Broadcast*\n\n` +
    `📢 Target: ${TARGET_LABEL[target]}\n` +
    `👥 Penerima: *${recipients}* user\n` +
    `📝 Panjang pesan: ${text.length} karakter (pratinjau ada di atas)${previewNote}\n\n` +
    `_Apakah kamu yakin ingin mengirim broadcast ini?_`,
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Kirim', callback_data: 'admin_bc_confirm_yes' },
            { text: '❌ Batal', callback_data: 'admin_bc_confirm_no' }
          ]
        ]
      }
    }
  );
  return true;
}

// ─── Eksekusi ───────────────────────────────────────────────────────────────

/**
 * Eksekusi broadcast. Pengiriman berjalan di latar belakang (handler update Telegraf dibatasi
 * 90 detik dan broadcast besar bisa jauh lebih lama); hasil dilaporkan lewat edit pesan.
 */
export async function handleAdminBroadcastConfirmYes(ctx) {
  const userId = ctx.from.id;
  const pending = getPending(ctx);
  if (!pending || pending.step !== 'confirm') {
    return ctx.reply('❌ Tidak ada broadcast yang menunggu konfirmasi.');
  }

  // Ambil draf SEKARANG: klik ganda "Kirim" tidak boleh mengirim dua kali.
  clearPending(ctx);

  if (running) {
    return ctx.reply('⏳ Masih ada broadcast yang sedang berjalan. Tunggu sampai selesai.');
  }

  const { target, text } = pending;
  let userIds;
  try {
    userIds = await BroadcastRepo.getRecipientIds(target);
  } catch (error) {
    console.error('❌ Error mengambil penerima broadcast:', error);
    return ctx.reply('❌ Gagal mengambil daftar penerima: ' + error.message);
  }

  if (userIds.length === 0) {
    return ctx.editMessageText('⚠️ Tidak ada penerima untuk target ini. Broadcast tidak dikirim.', {
      reply_markup: { inline_keyboard: [[{ text: '🏠 Kembali ke Admin', callback_data: 'back_to_admin' }]] }
    });
  }

  await ctx.editMessageText(
    `⏳ *Mengirim broadcast ke ${userIds.length} user...*\n\n` +
    'Proses berjalan di latar belakang. Hasil akan ditampilkan di sini setelah selesai.',
    { parse_mode: 'Markdown' }
  );

  const telegram = ctx.telegram;
  running = (async () => {
    try {
      const r = await sendBroadcast(telegram, userIds, text);

      try {
        await BroadcastRepo.logAdminAction('broadcast_send', `${target} — ${r.sent} sent, ${r.blocked} blocked, ${r.failed} failed`);
        await BroadcastRepo.saveBroadcast(target, text);
      } catch (err) {
        console.error('⚠️ Broadcast terkirim tetapi gagal dicatat:', err.message);
      }

      const report =
        `✅ *Broadcast Selesai!*\n\n` +
        `📊 *Hasil:*\n` +
        `• Total target: *${r.total}*\n` +
        `• ✅ Terkirim: *${r.sent}*\n` +
        `• 🚫 Memblokir bot: *${r.blocked}*\n` +
        `• ❌ Gagal lainnya: *${r.failed}*` +
        (r.plain > 0 ? `\n• ℹ️ Dikirim sebagai teks biasa (format Markdown tidak valid): *${r.plain}*` : '');
      const markup = {
        inline_keyboard: [
          [{ text: '📢 Broadcast Lagi', callback_data: 'admin_broadcast' }],
          [{ text: '🏠 Kembali ke Admin', callback_data: 'back_to_admin' }]
        ]
      };
      await ctx.editMessageText(report, { parse_mode: 'Markdown', reply_markup: markup })
        .catch(() => ctx.telegram.sendMessage(ctx.from.id, report, { parse_mode: 'Markdown', reply_markup: markup }))
        .catch((err) => console.error('⚠️ Gagal melaporkan hasil broadcast:', err.message));
    } catch (error) {
      console.error('❌ Error sending broadcast:', error);
      await ctx.telegram.sendMessage(ctx.from.id, '❌ Gagal mengirim broadcast: ' + error.message).catch(() => {});
    } finally {
      running = null;
    }
  })();
}

/** Batal broadcast. */
export async function handleAdminBroadcastConfirmNo(ctx) {
  clearPending(ctx);
  await ctx.editMessageText('❌ Broadcast dibatalkan.', {
    reply_markup: {
      inline_keyboard: [
        [{ text: '📢 Broadcast Lagi', callback_data: 'admin_broadcast' }],
        [{ text: '🏠 Kembali ke Admin', callback_data: 'back_to_admin' }]
      ]
    }
  });
}

/**
 * Admin Rank Management Handler
 *
 * CRUD definisi rank (tabel rank_confession_limits): daftar, tambah (wizard 5 langkah), ubah, hapus.
 * Callback dijawab oleh pembungkus `ack` di commands/admin.js (handler tidak menjawab sendiri).
 */
import { Markup } from 'telegraf';
import * as RankLimitRepo from '../../repositories/rank_confession_limits.repo.js';
import { escLegacyMd, inBoldLegacyMd, getRankEmoji } from '../../utils/formatters.js';
import { forgetRankEmoji } from '../../services/rank-emoji.js';
import { handleAdminRankLimitEdit } from './admin-settings.js';

export const PROTECTED_RANK = 'member'; // rank bawaan semua user baru: tidak boleh dihapus
const RANK_NAME_FORMAT = /^[a-z0-9]{2,20}$/;
const MAX_COUNT = 10000;
const MAX_PRICE_COINS = 100000;
const COIN_TO_IDR = 1000; // 1 koin = Rp 1000 (sama dengan paket top up)

const backToManagement = (text = '🔙 Kembali') => [[{ text, callback_data: 'admin_rank_management' }]];

/**
 * Nama rank dipakai di callback_data, pesan webhook "UPGRADE;rank;userId" (dipisah ';') dan Markdown,
 * jadi dibatasi huruf kecil + angka. Mengembalikan nama ternormalisasi atau null.
 */
export function normalizeRankName(input) {
  const name = String(input ?? '').trim().toLowerCase();
  return RANK_NAME_FORMAT.test(name) ? name : null;
}

/** Daftar rank + tombol Ubah/Hapus/Tambah. `notice` ditampilkan di atas daftar. */
export async function handleAdminRankManagement(ctx, adminInputState = null, notice = '') {
  // Keluar dari wizard (tombol Batal / Kembali): hapus state agar teks berikutnya tidak ditelan.
  adminInputState?.delete(ctx.from.id);
  try {
    const ranks = await RankLimitRepo.getActiveRankLimits(); // (nama lama) mengembalikan semua rank, termasuk nonaktif

    let message = (notice ? `${notice}\n\n` : '') + '🛠️ *Kelola Definisi Rank*\n\nBerikut adalah daftar rank yang ada di sistem.\n\n';
    if (ranks.length === 0) message += '_Belum ada rank._\n';
    ranks.forEach(rank => {
      message += `${getRankEmoji(rank.rank)} *${inBoldLegacyMd(rank.rank)}* ${rank.is_active ? '✅' : '⛔ nonaktif'}\n` +
                 `  ├ Confess: ${rank.max_count}x\n` +
                 `  ├ Hit Me: ${rank.hitme_max_count}x\n` +
                 `  ├ Show Me: ${rank.showme_max_count}x\n` +
                 `  └ Harga: ${rank.price_coins ?? 0} 🪙 / Rp ${Number(rank.price_idr ?? 0).toLocaleString('id-ID')}\n`;
    });

    const buttons = [
      ...ranks.map(rank => ([
        Markup.button.callback(`✏️ Ubah ${rank.rank}`, `admin_rank_edit_${rank.rank}`),
        ...(rank.rank === PROTECTED_RANK ? [] : [Markup.button.callback(`🗑️ Hapus ${rank.rank}`, `admin_rank_delete_${rank.rank}`)]),
      ])),
      [Markup.button.callback('➕ Tambah Rank Baru', 'admin_rank_create_new')],
      [Markup.button.callback('🔙 Kembali ke Pengaturan', 'admin_rank_settings')],
    ];

    await ctx.editMessageText(message, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: buttons } });
  } catch (error) {
    console.error('Error in handleAdminRankManagement:', error);
    await ctx.reply('Terjadi kesalahan saat memuat manajemen rank.').catch(() => {});
  }
}

// ─── Tambah (wizard) ─────────────────────────────────────────────────────────

export async function handleAdminCreateRank(ctx, adminInputState) {
  adminInputState.set(ctx.from.id, { action: 'rank_create_name', data: {} });
  await ctx.editMessageText(
    '➕ *Tambah Rank Baru — Langkah 1 dari 5: Nama Rank*\n\n' +
    'Kirimkan nama untuk rank baru (huruf kecil dan angka saja, 2–20 karakter; contoh: gold, vip2). ' +
    'Nama ini harus unik.',
    { parse_mode: 'Markdown', reply_markup: { inline_keyboard: backToManagement('❌ Batal') } }
  );
}

const STEPS = {
  rank_create_max_count: { key: 'max_count', max: MAX_COUNT, next: 'rank_create_hitme_max_count', prompt: '✏️ *Langkah 3 dari 5: Limit Hit Me*\n\nBerapa kali user bisa menggunakan Hit Me per hari?' },
  rank_create_hitme_max_count: { key: 'hitme_max_count', max: MAX_COUNT, next: 'rank_create_showme_max_count', prompt: '✏️ *Langkah 4 dari 5: Limit Show Me*\n\nBerapa kali user bisa menggunakan Show Me per hari?' },
  rank_create_showme_max_count: { key: 'showme_max_count', max: MAX_COUNT, next: 'rank_create_price_coins', prompt: '✏️ *Langkah 5 dari 5: Harga (Koin)*\n\nBerapa harga rank ini dalam koin? (Ketik 0 jika tidak dijual dengan koin)' },
};

/**
 * Proses teks pada wizard tambah rank. Mengembalikan true jika `state.action` adalah langkah wizard.
 * Angka harus bilangan bulat tanpa karakter lain ("12abc" ditolak) dan dalam batas wajar.
 */
export async function handleRankCreateInput(ctx, state, adminInputState) {
  if (!state.action?.startsWith('rank_create_')) return false;
  const userId = ctx.from.id;
  const text = ctx.message.text.trim();
  const retry = (msg) => ctx.reply(`❌ ${msg}\n\nCoba lagi atau ketik /cancel.`);

  if (state.action === 'rank_create_name') {
    const name = normalizeRankName(text);
    if (!name) {
      await retry('Nama rank harus 2–20 karakter huruf kecil/angka (tanpa spasi atau simbol).');
      return true;
    }
    if (await RankLimitRepo.getRankLimitByName(name)) {
      await retry('Nama rank tersebut sudah ada. Gunakan nama lain.');
      return true;
    }
    state.data.rank = name;
    state.action = 'rank_create_max_count';
    adminInputState.set(userId, state);
    await ctx.reply(`✅ Nama: ${name}\n\n✏️ Langkah 2 dari 5: Limit Menfess\n\nBerapa kali user dengan rank ini bisa mengirim menfess per hari?`);
    return true;
  }

  if (state.action in STEPS) {
    const step = STEPS[state.action];
    const n = /^\d{1,6}$/.test(text) ? parseInt(text, 10) : NaN;
    if (isNaN(n) || n > step.max) {
      await retry(`Masukkan bilangan bulat 0–${step.max}.`);
      return true;
    }
    state.data[step.key] = n;
    state.action = step.next;
    adminInputState.set(userId, state);
    await ctx.reply(step.prompt.replace(/\*/g, ''));
    return true;
  }

  if (state.action === 'rank_create_price_coins') {
    const n = /^\d{1,7}$/.test(text) ? parseInt(text, 10) : NaN;
    if (isNaN(n) || n > MAX_PRICE_COINS) {
      await retry(`Masukkan bilangan bulat 0–${MAX_PRICE_COINS}.`);
      return true;
    }
    state.data.price_coins = n;
    state.data.price_idr = n * COIN_TO_IDR;
    adminInputState.set(userId, { action: 'rank_create_confirm', data: state.data });

    const d = state.data;
    await ctx.reply(
      `🔎 *Konfirmasi Rank Baru*\n\n` +
      `Nama: ${escLegacyMd(d.rank)}\n` +
      `Limit Menfess: ${d.max_count}x\n` +
      `Limit Hit Me: ${d.hitme_max_count}x\n` +
      `Limit Show Me: ${d.showme_max_count}x\n` +
      `Harga: ${d.price_coins} 🪙 (Rp ${d.price_idr.toLocaleString('id-ID')})\n\n` +
      `Apakah data sudah benar?`,
      {
        parse_mode: 'Markdown',
        reply_markup: { inline_keyboard: [[
          { text: '✅ Ya, Simpan', callback_data: 'admin_rank_create_confirm_yes' },
          { text: '❌ Batal', callback_data: 'admin_rank_management' },
        ]] },
      }
    );
    return true;
  }

  // 'rank_create_confirm': menunggu tombol, bukan teks
  await ctx.reply('ℹ️ Gunakan tombol pada pesan konfirmasi (Simpan / Batal), atau ketik /cancel.');
  return true;
}

export async function handleAdminCreateRankConfirm(ctx, adminInputState) {
  const userId = ctx.from.id;
  const state = adminInputState.get(userId);
  if (!state || state.action !== 'rank_create_confirm') {
    return ctx.answerCbQuery('⚠️ Sesi input sudah berakhir atau tidak valid.', { show_alert: true });
  }

  adminInputState.delete(userId); // klik ganda tidak boleh menyimpan dua kali
  const { rank } = state.data;
  try {
    await RankLimitRepo.createRankLimit(state.data);
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return ctx.editMessageText(`❌ Rank "${rank}" sudah ada (baru saja dibuat).`, { reply_markup: { inline_keyboard: backToManagement() } });
    }
    console.error('Gagal membuat rank baru:', error);
    return ctx.editMessageText('❌ Gagal menyimpan rank baru ke database.', { reply_markup: { inline_keyboard: backToManagement() } });
  }
  await handleAdminRankManagement(ctx, null, `✅ Rank *${inBoldLegacyMd(rank)}* berhasil dibuat dan aktif.`);
}

// ─── Ubah ────────────────────────────────────────────────────────────────────

/** "Ubah": layar edit rank (aktif/nonaktif, tiga limit, harga) yang sama dengan menu "Atur Limit per Rank". */
export async function handleAdminEditRank(ctx, rank) {
  return handleAdminRankLimitEdit(ctx, rank);
}

// ─── Hapus ───────────────────────────────────────────────────────────────────

export async function handleAdminDeleteRank(ctx, rank) {
  if (rank === PROTECTED_RANK) {
    return ctx.answerCbQuery(`❌ Rank "${PROTECTED_RANK}" adalah rank bawaan dan tidak bisa dihapus.`, { show_alert: true });
  }
  const def = await RankLimitRepo.getRankLimitByName(rank);
  if (!def) {
    return ctx.editMessageText('❌ Rank tidak ditemukan.', { reply_markup: { inline_keyboard: backToManagement() } });
  }
  const users = await RankLimitRepo.countUsersWithRank(rank);
  if (users > 0) {
    return ctx.editMessageText(
      `🚫 *Rank ${inBoldLegacyMd(rank)} tidak bisa dihapus*\n\n` +
      `Masih ada *${users}* user yang memakai rank ini. Pindahkan mereka ke rank lain dulu ` +
      `(Promote User), atau cukup *nonaktifkan* rank ini lewat tombol Ubah.`,
      { parse_mode: 'Markdown', reply_markup: { inline_keyboard: [
        [{ text: '✏️ Ubah / Nonaktifkan', callback_data: `admin_rank_edit_${rank}` }],
        ...backToManagement(),
      ] } }
    );
  }
  await ctx.editMessageText(
    `🗑️ *Konfirmasi Hapus Rank*\n\nHapus rank *${inBoldLegacyMd(rank)}* secara permanen?\n\n⚠️ _Tindakan ini tidak bisa dibatalkan._`,
    { parse_mode: 'Markdown', reply_markup: { inline_keyboard: [[
      { text: '✅ Ya, Hapus', callback_data: `admin_rank_delete_confirm_${rank}` },
      { text: '❌ Batal', callback_data: 'admin_rank_management' },
    ]] } }
  );
}

export async function handleAdminDeleteRankConfirm(ctx, rank) {
  if (rank === PROTECTED_RANK) {
    return ctx.answerCbQuery(`❌ Rank "${PROTECTED_RANK}" tidak bisa dihapus.`, { show_alert: true });
  }
  const deleted = await RankLimitRepo.deleteRankLimitIfUnused(rank);
  if (!deleted) {
    // Tidak ada barisnya, atau ada user yang memakainya (statement atomik menolak).
    return ctx.editMessageText(
      `❌ Rank *${inBoldLegacyMd(rank)}* tidak dihapus (tidak ditemukan atau masih dipakai user).`,
      { parse_mode: 'Markdown', reply_markup: { inline_keyboard: backToManagement() } }
    );
  }
  forgetRankEmoji(rank);
  await handleAdminRankManagement(ctx, null, `🗑️ Rank *${inBoldLegacyMd(rank)}* berhasil dihapus.`);
}

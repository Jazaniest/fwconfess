/**
 * Admin Rank Management Handler
 *
 * Mengelola CRUD untuk definisi rank (tabel rank_confession_limits)
 */
import { Markup } from 'telegraf';
import * as RankLimitRepo from '../../repositories/rank_confession_limits.repo.js';

export async function handleAdminRankManagement(ctx) {
  try {
    await ctx.answerCbQuery();
    const ranks = await RankLimitRepo.getActiveRankLimits();

    let message = '🛠️ *Kelola Definisi Rank*\\n\\nBerikut adalah daftar rank yang ada di sistem.\\n\\n';
    ranks.forEach(rank => {
        message += `*${rank.rank}*\\n` +
                   `  ├ Confess: ${rank.max_count}x\\n` +
                   `  ├ Hit Me: ${rank.hitme_max_count}x\\n` +
                   `  └ Show Me: ${rank.showme_max_count}x\\n`;
    });

    const buttons = [
        ...ranks.map(rank => ([
            Markup.button.callback(`✏️ Ubah ${rank.rank}`, `admin_rank_edit_${rank.rank}`),
            Markup.button.callback(`🗑️ Hapus ${rank.rank}`, `admin_rank_delete_${rank.rank}`),
        ])),
        [Markup.button.callback('➕ Tambah Rank Baru', 'admin_rank_create_new')],
        [Markup.button.callback('🔙 Kembali ke Pengaturan', 'admin_rank_settings')],
    ];

    await ctx.editMessageText(message, {
        parse_mode: 'Markdown',
        reply_markup: {
            inline_keyboard: buttons,
        },
    });
  } catch (error) {
      console.error("Error in handleAdminRankManagement:", error);
      await ctx.reply('Terjadi kesalahan saat memuat manajemen rank.');
  }
}

// Placeholder functions for CRUD operations
export async function handleAdminCreateRank(ctx, adminInputState) {
    await ctx.answerCbQuery();
    adminInputState.set(ctx.from.id, { action: 'rank_create_name', data: {} });
    await ctx.editMessageText(
        '➕ *Tambah Rank Baru — Langkah 1: Nama Rank*\n\n' +
        'Kirimkan nama untuk rank baru (contoh: Gold, Platinum). Nama ini harus unik.',
        {
            parse_mode: 'Markdown',
            reply_markup: {
                inline_keyboard: [[{ text: '❌ Batal', callback_data: 'admin_rank_management' }]]
            }
        }
    );
}

export async function handleAdminEditRank(ctx) {
    await ctx.answerCbQuery('Fitur "Ubah Rank" sedang dalam pengembangan.', { show_alert: true });
}

export async function handleAdminDeleteRank(ctx) {
    await ctx.answerCbQuery('Fitur "Hapus Rank" sedang dalam pengembangan.', { show_alert: true });
}

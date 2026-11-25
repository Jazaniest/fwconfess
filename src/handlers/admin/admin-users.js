/**
 * Admin users handler — business logic untuk kelola user.
 */
import { Markup } from 'telegraf';
import { Database } from '../../commands/database.js';
import * as UserRepo from '../../repositories/user.repo.js';
import * as BanRepo from '../../repositories/ban.repo.js';
import { isAdmin } from '../../middleware/admin-auth.js';
import { escLegacyMd, inBoldLegacyMd, formatDate } from '../../utils/formatters.js';

const esc = escLegacyMd; // teks di luar entitas
const inBold = inBoldLegacyMd; // teks di dalam *tebal*
const unameOf = (u) => (u.username ? `@${esc(u.username)}` : '_no username_');

export async function handleAdminUsers(ctx) {
  await ctx.editMessageText(
    '👥 *Kelola User*\n\nPilih opsi pengelolaan user:',
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '📋 Daftar User', callback_data: 'admin_list_users_0' },
            { text: '🔍 Cari User', callback_data: 'admin_search_user' }
          ],
          [
            { text: '📊 User Stats', callback_data: 'admin_user_stats' },
            { text: '🚫 User Banned', callback_data: 'admin_banned_users_0' }
          ],
          [
            { text: '🆕 User Baru', callback_data: 'admin_new_users' }
          ],
          [{ text: '🏠 Kembali', callback_data: 'back_to_admin' }]
        ]
      }
    }
  );
}

export async function handleAdminListUsers(ctx, offset) {
  const limit = 10;
  const [users, total] = await Promise.all([
    Database.getUsersPaginated(limit + 1, offset),
    Database.countAllUsers()
  ]);

  const hasMore = users.length > limit;
  const page = users.slice(0, limit);
  const pageNum = Math.floor(offset / limit) + 1;
  const totalPages = Math.ceil(total / limit);

  let text = `📋 *Daftar User* (hal. ${pageNum}/${totalPages}, total: ${total})\n\n`;
  page.forEach((u, i) => {
    const uname = unameOf(u);
    const status = u.is_active ? '✅' : '🚫';
    text += `${status} \`${u.telegram_id}\` ${uname}\n`;
    text += `   Rank: *${inBold(u.rank)}* | Gender: ${esc(u.gender || '-')} | Menfess: ${u.total_confessions}\n`;
    text += `   Daftar: ${new Date(u.registered_at).toLocaleDateString('id-ID')}\n\n`;
  });

  const navButtons = [];
  if (offset > 0) navButtons.push({ text: '⬅️ Sebelumnya', callback_data: `admin_list_users_${offset - limit}` });
  if (hasMore) navButtons.push({ text: '➡️ Selanjutnya', callback_data: `admin_list_users_${offset + limit}` });

  const detailButtons = page.map(u => ([{
    text: `👤 ${u.telegram_id}${u.username ? ' @' + u.username : ''}`,
    callback_data: `admin_user_detail_${u.telegram_id}_list_${offset}`
  }]));

  await ctx.editMessageText(text, {
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [
        ...detailButtons,
        ...(navButtons.length ? [navButtons] : []),
        [{ text: '🔙 Kembali', callback_data: 'admin_users' }]
      ]
    }
  });
}

export async function handleAdminUserDetail(ctx, targetId, backSource, backOffset) {
  const user = await UserRepo.getAdminUserDetail(targetId);
  if (!user) {
    return ctx.editMessageText('❌ User tidak ditemukan.', { reply_markup: { inline_keyboard: [[{ text: '🔙 Kembali', callback_data: 'admin_users' }]] } });
  }

  // Sumber kebenaran status ban = user_bans (dibaca juga oleh middleware), bukan cache users.is_active.
  const ban = await BanRepo.getActiveBan(targetId);
  const status = ban
    ? `🚫 Di-ban (${ban.ban_type === 'permanent' ? 'permanen' : `sementara, sampai ${formatDate(ban.expires_at)}`})` +
      `\n📝 Alasan: ${esc(ban.reason || '-')}`
    : '✅ Aktif';

  // Teks bebas dari user (username, asal) wajib di-escape: karakter Markdown membuat pesan ditolak
  // Telegram dan admin tidak bisa membuka (atau mem-ban) user itu.
  const text =
    `👤 *Detail User*\n\n` +
    `🆔 Telegram ID: \`${user.telegram_id}\`\n` +
    `👤 Username: ${user.username ? '@' + esc(user.username) : '_tidak ada_'}\n` +
    `📊 Rank: *${inBold(user.rank || 'member')}*${user.is_cofounder ? ' ⭐ co-founder' : ''}\n` +
    `⚧ Gender: ${esc(user.gender || '-')}\n` +
    `📍 Asal: ${esc(user.origin || '-')}\n` +
    `📅 Daftar: ${formatDate(user.registered_at)}\n\n` +
    `📝 Total Menfess: *${user.confession_count}*\n` +
    `🪙 Saldo Koin: *${user.coin_balance}*\n` +
    `🎁 Menfess Gratis: *${user.free_menfess_balance}*\n` +
    `🤝 Referrer: ${user.referrer_id ? `\`${user.referrer_id}\`` : '-'} | Mengundang: *${user.referral_count}* user\n` +
    `🚩 Laporan atas menfess user ini: *${user.reports_against}*\n\n` +
    `Status: ${status}`;

  const backCb = backSource === 'banned'
    ? `admin_banned_users_${backOffset}`
    : backSource === 'search'
    ? `admin_search_results_${backOffset}`
    : `admin_list_users_${backOffset}`;

  const banButton = ban
    ? { text: '✅ Unban User', callback_data: `admin_unban_confirm_${targetId}_${backSource}_${backOffset}` }
    : { text: '🚫 Ban User', callback_data: `admin_ban_confirm_${targetId}_${backSource}_${backOffset}` };

  await ctx.editMessageText(text, {
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [
        [banButton],
        [{ text: '🔙 Kembali', callback_data: backCb }]
      ]
    }
  });
}

export async function handleAdminBanConfirm(ctx, targetId, backSource, backOffset) {
  await ctx.editMessageText(
    `🚫 *Konfirmasi Ban*\n\nYakin ingin mem-ban user \`${targetId}\`?\n\n_User tidak akan bisa menggunakan bot._`,
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Ya, Ban', callback_data: `admin_do_ban_${targetId}_${backSource}_${backOffset}` },
            { text: '❌ Batal', callback_data: `admin_user_detail_${targetId}_${backSource}_${backOffset}` }
          ]
        ]
      }
    }
  );
}

export async function handleAdminDoBan(ctx, targetId, backSource, backOffset) {
  const back = { inline_keyboard: [[{ text: '🔙 Kembali ke Detail', callback_data: `admin_user_detail_${targetId}_${backSource}_${backOffset}` }]] };
  // Admin tidak boleh di-ban (middleware ban melewati admin, tetapi cache is_active dan daftar banned jadi menyesatkan).
  if (isAdmin(targetId)) {
    return ctx.editMessageText('❌ Admin tidak bisa di-ban.', { reply_markup: back });
  }
  if (!(await UserRepo.getAdminUserDetail(targetId))) {
    return ctx.editMessageText('❌ User tidak ditemukan.', { reply_markup: { inline_keyboard: [[{ text: '🔙 Kembali', callback_data: 'admin_users' }]] } });
  }
  await Database.banUser(targetId, ctx.from.id);
  await ctx.editMessageText(
    `✅ User \`${targetId}\` berhasil di-ban.`,
    { parse_mode: 'Markdown', reply_markup: back }
  );
}

export async function handleAdminUnbanConfirm(ctx, targetId, backSource, backOffset) {
  await ctx.editMessageText(
    `✅ *Konfirmasi Unban*\n\nYakin ingin meng-unban user \`${targetId}\`?`,
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Ya, Unban', callback_data: `admin_do_unban_${targetId}_${backSource}_${backOffset}` },
            { text: '❌ Batal', callback_data: `admin_user_detail_${targetId}_${backSource}_${backOffset}` }
          ]
        ]
      }
    }
  );
}

export async function handleAdminDoUnban(ctx, targetId, backSource, backOffset) {
  await Database.unbanUser(targetId, ctx.from.id);
  await ctx.editMessageText(
    `✅ User \`${targetId}\` berhasil di-unban.`,
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [{ text: '🔙 Kembali ke Detail', callback_data: `admin_user_detail_${targetId}_${backSource}_${backOffset}` }]
        ]
      }
    }
  );
}

export async function handleAdminSearchUser(ctx, adminInputState) {
  adminInputState.set(ctx.from.id, { action: 'search_user' });

  await ctx.editMessageText(
    `🔍 *Cari User*\n\nKirimkan Telegram ID (angka) atau username (tanpa @).\n\n_Ketik /cancel untuk membatalkan_`,
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [{ text: '❌ Batal', callback_data: 'admin_users' }]
        ]
      }
    }
  );
}

export async function handleAdminSearchResults(ctx, adminInputState, offset) {
  const state = adminInputState.get(ctx.from.id);
  if (!state?.searchQuery) return ctx.editMessageText('❌ Sesi pencarian habis. Silakan cari ulang.');
  await showSearchResults(ctx, adminInputState, state.searchQuery, offset);
}

export async function showSearchResults(ctx, adminInputState, query, offset = 0) {
  const limit = 10;
  const [results, total] = await Promise.all([
    Database.searchUsers(query, limit + 1, offset),
    Database.countSearchUsers(query)
  ]);

  const hasMore = results.length > limit;
  const page = results.slice(0, limit);

  adminInputState.set(ctx.from.id, { searchQuery: query });

  const emptyMarkup = {
    inline_keyboard: [
      [{ text: '🔍 Cari Lagi', callback_data: 'admin_search_user' }],
      [{ text: '🔙 Kembali', callback_data: 'admin_users' }]
    ]
  };

  if (page.length === 0) {
    const emptyText = `🔍 *Hasil Pencarian: "${inBold(query)}"*\n\nTidak ada user ditemukan.`;
    if (ctx.callbackQuery) {
      return ctx.editMessageText(emptyText, { parse_mode: 'Markdown', reply_markup: emptyMarkup });
    } else {
      return ctx.reply(emptyText, { parse_mode: 'Markdown', reply_markup: emptyMarkup });
    }
  }

  let text = `🔍 *Hasil: "${inBold(query)}"* (${total} user)\n\n`;
  page.forEach((u) => {
    const uname = unameOf(u);
    const status = u.is_active ? '✅' : '🚫';
    text += `${status} \`${u.telegram_id}\` ${uname} — *${inBold(u.rank)}*\n`;
  });

  const detailButtons = page.map(u => ([{
    text: `👤 ${u.telegram_id}${u.username ? ' @' + u.username : ''}`,
    callback_data: `admin_user_detail_${u.telegram_id}_search_${offset}`
  }]));

  const navButtons = [];
  if (offset > 0) navButtons.push({ text: '⬅️ Sebelumnya', callback_data: `admin_search_results_${offset - limit}` });
  if (hasMore) navButtons.push({ text: '➡️ Selanjutnya', callback_data: `admin_search_results_${offset + limit}` });

  const finalMarkup = {
    inline_keyboard: [
      ...detailButtons,
      ...(navButtons.length ? [navButtons] : []),
      [{ text: '🔍 Cari Lagi', callback_data: 'admin_search_user' }],
      [{ text: '🔙 Kembali', callback_data: 'admin_users' }]
    ]
  };

  if (ctx.callbackQuery) {
    await ctx.editMessageText(text, { parse_mode: 'Markdown', reply_markup: finalMarkup });
  } else {
    await ctx.reply(text, { parse_mode: 'Markdown', reply_markup: finalMarkup });
  }
}

export async function handleAdminBannedUsers(ctx, offset) {
  const limit = 10;
  const [users, totalBanned] = await Promise.all([
    Database.getBannedUsersPaginated(limit + 1, offset),
    Database.getBannedUsersCount()
  ]);

  const hasMore = users.length > limit;
  const page = users.slice(0, limit);

  let text = `🚫 *User Banned* (total: ${totalBanned})\n\n`;
  if (page.length === 0) {
    text += 'Tidak ada user yang di-ban.';
  } else {
    page.forEach(u => {
      text += `\`${u.telegram_id}\` ${unameOf(u)} — *${inBold(u.rank)}*\n`;
    });
  }

  const detailButtons = page.map(u => ([{
    text: `👤 ${u.telegram_id}${u.username ? ' @' + u.username : ''}`,
    callback_data: `admin_user_detail_${u.telegram_id}_banned_${offset}`
  }]));

  const navButtons = [];
  if (offset > 0) navButtons.push({ text: '⬅️ Sebelumnya', callback_data: `admin_banned_users_${offset - limit}` });
  if (hasMore) navButtons.push({ text: '➡️ Selanjutnya', callback_data: `admin_banned_users_${offset + limit}` });

  await ctx.editMessageText(text, {
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [
        ...detailButtons,
        ...(navButtons.length ? [navButtons] : []),
        [{ text: '🔙 Kembali', callback_data: 'admin_users' }]
      ]
    }
  });
}

export async function handleAdminNewUsers(ctx) {
  const stats = await Database.countNewUsers();
  const text =
    `🆕 *Registrasi User Baru*\n\n` +
    `📅 24 jam terakhir : *${stats.day1}* user\n` +
    `📅 7 hari terakhir : *${stats.day7}* user\n` +
    `📅 30 hari terakhir: *${stats.day30}* user`;

  await ctx.editMessageText(text, {
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [
        [
          { text: '🔄 Refresh', callback_data: 'admin_new_users' },
          { text: '🔙 Kembali', callback_data: 'admin_users' }
        ]
      ]
    }
  });
}

export async function handleAdminUserStats(ctx) {
  const [topConfess, topHitme, topShowme] = await Promise.all([
    Database.getTopUsersByAction('confess', 5),
    Database.getTopUsersByAction('hitme', 5),
    Database.getTopUsersByAction('showme', 5)
  ]);

  function formatTop(arr) {
    if (!arr.length) return '_Belum ada data_\n';
    return arr.map((u, i) => {
      const uname = u.username ? `@${esc(u.username)}` : `\`${u.telegram_id}\``;
      return `${i + 1}. ${uname} — *${u.total}x*`;
    }).join('\n') + '\n';
  }

  const text =
    `📊 *User Stats*\n\n` +
    `📝 *Top Menfess:*\n${formatTop(topConfess)}\n` +
    `💘 *Top Hit Me:*\n${formatTop(topHitme)}\n` +
    `👁️ *Top Show Me:*\n${formatTop(topShowme)}\n` +
    `💬 *Top Komentar:*\n_Sistem komentar belum tersedia_\n`;

  await ctx.editMessageText(text, {
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [
        [
          { text: '🔄 Refresh', callback_data: 'admin_user_stats' },
          { text: '🔙 Kembali', callback_data: 'admin_users' }
        ]
      ]
    }
  });
}

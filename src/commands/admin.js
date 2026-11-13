/**
 * Admin command — entry point, hanya registrasi handler ke bot.
 * Business logic ada di handlers/admin/*.js
 */
import { Markup } from 'telegraf';
import { Database } from './database.js';
import { configService } from '../services/config.service.js';
import { handleAdminInputText } from '../handlers/admin/admin-input.js';
import { isAdmin, adminMiddleware } from '../middleware/admin-auth.js';
import * as RankLimitRepo from '../repositories/rank_confession_limits.repo.js';

// Import Handlers
import { handleAdminStats, handleAdminDetailedStats } from '../handlers/admin/admin-stats.js';
import {
  handleAdminReports, handleAdminReportsFilter, handleAdminReportDetail,
  handleAdminReportStatus, handleAdminReportDelete, handleAdminReportDeleteConfirm,
} from '../handlers/admin/admin-reports.js';
import {
  handleAdminUsers, handleAdminListUsers, handleAdminUserDetail,
  handleAdminBanConfirm, handleAdminDoBan, handleAdminUnbanConfirm, handleAdminDoUnban,
  handleAdminSearchUser, handleAdminSearchResults, handleAdminBannedUsers,
  handleAdminNewUsers, handleAdminUserStats,
} from '../handlers/admin/admin-users.js';
import {
  handleAdminBanMenu, handleAdminBanUser, handleAdminTempbanUser,
  handleAdminUnbanUser, handleAdminCheckBan, handleAdminTempbanDuration,
  handleAdminTempbanCustom, handleAdminBanSkipReason, handleAdminBanExec,
  handleAdminUnbanExec,
} from '../handlers/admin/admin-ban.js';
import {
  handleAdminSettings, handleAdminSetRatelimit,
  handleAdminRlSetHours, handleAdminRlSetMsgHit,
  handleAdminRlSetMsgSuccess, handleAdminRlReset, handleAdminRlResetConfirm,
  handleAdminRankSettings, handleAdminRankToggle, handleAdminRankLimits, handleAdminRankLimitEdit,
  handleAdminRankToggleOne, handleAdminRankSetLimit,
  handleAdminPromoteUser, handleAdminDoPromote, handleAdminRankPrices, handleAdminRankEditPrice,
  handleAdminReferralSettings, handleAdminReferralToggle, handleAdminRefRewardsPublic,
  handleAdminRefEditPublicReward, handleAdminRefRewardCoFounder, handleAdminManageCoFounder,
  handleAdminAddCoFounder, handleAdminRemoveCoFounder,
  handleFeatureFlagsMenu, handleToggleMaintenance, handleToggleFeature,
  handleAdminAdSettings, handleAdminAdSetLimit,
} from '../handlers/admin/admin-settings.js';
import {
  handleAdminBroadcast,
  handleAdminBroadcastPreview,
  handleAdminBroadcastAll,
  handleAdminBroadcastWrite,
  handleAdminBroadcastSetTarget,
  handleAdminBroadcastConfirmYes,
  handleAdminBroadcastConfirmNo,
  handleAdminBroadcastText,
} from '../handlers/admin/admin-broadcast.js';
import {
  handleAdminRankManagement,
  handleAdminCreateRank,
  handleAdminEditRank,
  handleAdminDeleteRank,
} from '../handlers/admin/admin-rank-management.js';


export default function adminPanel(bot, targetChannelId) {
  // Jawab callback dulu agar spinner tombol berhenti, lalu jalankan handler.
  const ack = (fn) => async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    return fn(ctx);
  };
  console.log('👑 Admin panel initialized');
  const adminInputState = new Map();

  async function showAdminMenu(ctx) {
    const adminText = `👑 *Admin Panel*\n\nSelamat datang Admin ${String(ctx.from.first_name || '').replace(/[_*`[]/g, '')}!\n\nPilih opsi pengelolaan:`;
    const buttons = [
      [Markup.button.callback('📊 Statistik Bot', 'admin_stats'), Markup.button.callback('👥 Kelola User', 'admin_users')],
      [Markup.button.callback('📋 Laporan User', 'admin_reports'), Markup.button.callback('🚫 Ban/Unban User', 'admin_ban')],
      [Markup.button.callback('📢 Broadcast', 'admin_broadcast'), Markup.button.callback('⚙️ Pengaturan Bot', 'admin_settings')],
    ];
    await ctx.reply(adminText, { parse_mode: 'Markdown', reply_markup: { inline_keyboard: buttons } });
  }

  // General Admin
  bot.action('admin_stats', adminMiddleware, ack(handleAdminStats));
  bot.action('admin_detailed_stats', adminMiddleware, ack(handleAdminDetailedStats));
  bot.action('admin_settings', adminMiddleware, handleAdminSettings);
  bot.action('back_to_admin', adminMiddleware, async (ctx) => {
    await ctx.answerCbQuery();
    await showAdminMenu(ctx);
   });

  // Reports
  bot.action('admin_reports', adminMiddleware, ack(handleAdminReports));
  bot.action(/^admin_reports_filter_(\w+)_(\d+)$/, adminMiddleware, ack((ctx) => handleAdminReportsFilter(ctx, ctx.match[1], parseInt(ctx.match[2]))));
  bot.action(/^admin_report_detail_(\d+)_(\w+)_(\d+)$/, adminMiddleware, ack((ctx) => handleAdminReportDetail(ctx, parseInt(ctx.match[1]), ctx.match[2], ctx.match[3])));
  bot.action(/^admin_report_status_(\d+)_(handled|rejected)_(\w+)_(\d+)$/, adminMiddleware, ack((ctx) => handleAdminReportStatus(ctx, parseInt(ctx.match[1]), ctx.match[2], ctx.match[3], ctx.match[4])));
  bot.action(/^admin_report_delete_(\d+)_(\w+)_(\d+)$/, adminMiddleware, ack((ctx) => handleAdminReportDelete(ctx, parseInt(ctx.match[1]), ctx.match[2], ctx.match[3])));
  bot.action(/^admin_report_delete_confirm_(\d+)_(\w+)_(\d+)$/, adminMiddleware, ack((ctx) => handleAdminReportDeleteConfirm(ctx, parseInt(ctx.match[1]), targetChannelId, ctx.match[2], ctx.match[3])));

  // Users
  bot.action('admin_users', adminMiddleware, handleAdminUsers);
  bot.action(/^admin_list_users_(\d+)$/, adminMiddleware, (ctx) => handleAdminListUsers(ctx, parseInt(ctx.match[1])));
  bot.action(/^admin_user_detail_(\d+)_(\w+)_(\d+)$/, adminMiddleware, (ctx) => handleAdminUserDetail(ctx, parseInt(ctx.match[1]), ctx.match[2], ctx.match[3]));
  bot.action(/^admin_ban_confirm_(\d+)_(\w+)_(\d+)$/, adminMiddleware, (ctx) => handleAdminBanConfirm(ctx, ctx.match[1], ctx.match[2], ctx.match[3]));
  bot.action(/^admin_do_ban_(\d+)_(\w+)_(\d+)$/, adminMiddleware, (ctx) => handleAdminDoBan(ctx, parseInt(ctx.match[1]), ctx.match[2], ctx.match[3]));
  bot.action(/^admin_unban_confirm_(\d+)_(\w+)_(\d+)$/, adminMiddleware, (ctx) => handleAdminUnbanConfirm(ctx, ctx.match[1], ctx.match[2], ctx.match[3]));
  bot.action(/^admin_do_unban_(\d+)_(\w+)_(\d+)$/, adminMiddleware, (ctx) => handleAdminDoUnban(ctx, parseInt(ctx.match[1]), ctx.match[2], ctx.match[3]));
  bot.action('admin_search_user', adminMiddleware, (ctx) => handleAdminSearchUser(ctx, adminInputState));
  bot.action(/^admin_search_results_(\d+)$/, adminMiddleware, (ctx) => handleAdminSearchResults(ctx, adminInputState, parseInt(ctx.match[1])));
  bot.action(/^admin_banned_users_(\d+)$/, adminMiddleware, (ctx) => handleAdminBannedUsers(ctx, parseInt(ctx.match[1])));
  bot.action('admin_new_users', adminMiddleware, handleAdminNewUsers);
  bot.action('admin_user_stats', adminMiddleware, handleAdminUserStats);

  // Ban
  bot.action('admin_ban', adminMiddleware, handleAdminBanMenu);
  bot.action('admin_ban_user', adminMiddleware, (ctx) => handleAdminBanUser(ctx, adminInputState));
  bot.action('admin_tempban_user', adminMiddleware, (ctx) => handleAdminTempbanUser(ctx, adminInputState));
  bot.action('admin_unban_user', adminMiddleware, (ctx) => handleAdminUnbanUser(ctx, adminInputState));
  bot.action('admin_check_ban', adminMiddleware, (ctx) => handleAdminCheckBan(ctx, adminInputState));
  bot.action(/^admin_tempban_duration_(\d+)_(\d+)$/, adminMiddleware, (ctx) => handleAdminTempbanDuration(ctx, ctx.match[1], parseInt(ctx.match[2])));
  bot.action(/^admin_tempban_custom_(\d+)$/, adminMiddleware, (ctx) => handleAdminTempbanCustom(ctx, ctx.match[1], adminInputState));
  bot.action(/^admin_ban_skip_reason_(\d+)_(permanent|temporary)_?(\d*)$/, adminMiddleware, (ctx) => handleAdminBanSkipReason(ctx, parseInt(ctx.match[1]), ctx.match[2], ctx.match[3]));
  bot.action(/^admin_ban_exec_(\d+)_(permanent|temporary)_?(\d*)$/, adminMiddleware, (ctx) => handleAdminBanExec(ctx, parseInt(ctx.match[1]), ctx.match[2], ctx.match[3], adminInputState));
  bot.action(/^admin_unban_exec_(\d+)$/, adminMiddleware, (ctx) => handleAdminUnbanExec(ctx, parseInt(ctx.match[1])));

  // Broadcast
  // (dulu hanya menu yang terdaftar: semua tombol di bawahnya tidak berfungsi)
  bot.action('admin_broadcast', adminMiddleware, ack(handleAdminBroadcast));
  bot.action('admin_broadcast_preview', adminMiddleware, ack(handleAdminBroadcastPreview));
  bot.action('admin_broadcast_all', adminMiddleware, ack(handleAdminBroadcastAll));
  bot.action('admin_broadcast_write', adminMiddleware, ack(handleAdminBroadcastWrite));
  bot.action(/^admin_bc_(?:target|write)_(all|active|banned)$/, adminMiddleware, ack((ctx) => handleAdminBroadcastSetTarget(ctx, ctx.match[1])));
  bot.action('admin_bc_confirm_yes', adminMiddleware, ack(handleAdminBroadcastConfirmYes));
  bot.action('admin_bc_confirm_no', adminMiddleware, ack(handleAdminBroadcastConfirmNo));

  // Feature Flags & Maintenance
  bot.action('admin_feature_flags', adminMiddleware, handleFeatureFlagsMenu);
  bot.action('toggle_maintenance_mode', adminMiddleware, handleToggleMaintenance);
  bot.action(/^toggle_feature_(.+)$/, adminMiddleware, (ctx) => handleToggleFeature(ctx, ctx.match[1]));

  // Ratelimit
  bot.action('admin_set_ratelimit', adminMiddleware, handleAdminSetRatelimit);
  bot.action('admin_rl_set_hours', adminMiddleware, (ctx) => handleAdminRlSetHours(ctx, adminInputState));
  bot.action('admin_rl_set_msg_hit', adminMiddleware, (ctx) => handleAdminRlSetMsgHit(ctx, adminInputState));
  bot.action('admin_rl_set_msg_success', adminMiddleware, (ctx) => handleAdminRlSetMsgSuccess(ctx, adminInputState));
  bot.action('admin_rl_reset', adminMiddleware, handleAdminRlReset);
  bot.action('admin_rl_reset_confirm', adminMiddleware, handleAdminRlResetConfirm);

  bot.action('admin_rank_create_confirm_yes', adminMiddleware, async (ctx) => {
    const userId = ctx.from.id;
    if (!adminInputState.has(userId) || adminInputState.get(userId).action !== 'rank_create_confirm') {
      return ctx.answerCbQuery('⚠️ Sesi input sudah berakhir atau tidak valid.', { show_alert: true });
    }

    const { data } = adminInputState.get(userId);
    try {
      await RankLimitRepo.createRankLimit(data);
      adminInputState.delete(userId);
      await ctx.editMessageText('✅ Rank baru berhasil dibuat!');
      // Panggil kembali menu manajemen untuk menampilkan daftar yang diperbarui
      await handleAdminRankManagement(ctx);
    } catch (error) {
      console.error("Gagal membuat rank baru:", error);
      adminInputState.delete(userId);
      await ctx.editMessageText('❌ Gagal menyimpan rank baru ke database.');
    }
  });

  // Rank System Settings (Limits)
  bot.action('admin_rank_management', adminMiddleware, handleAdminRankManagement);
  bot.action('admin_rank_create_new', adminMiddleware, (ctx) => handleAdminCreateRank(ctx, adminInputState));
  bot.action(/^admin_rank_edit_(.+)$/, adminMiddleware, handleAdminEditRank);
  bot.action(/^admin_rank_delete_(.+)$/, adminMiddleware, handleAdminDeleteRank);
  bot.action('admin_rank_settings', adminMiddleware, handleAdminRankSettings);
  bot.action('admin_rank_prices', adminMiddleware, handleAdminRankPrices);
  bot.action(/^admin_rank_price_edit_(.+)$/, adminMiddleware, (ctx) => handleAdminRankEditPrice(ctx, ctx.match[1], adminInputState));
  bot.action('admin_rank_toggle', adminMiddleware, handleAdminRankToggle);
  bot.action('admin_rank_limits', adminMiddleware, handleAdminRankLimits);
  bot.action(/^admin_rank_limit_edit_(.+)$/, adminMiddleware, (ctx) => handleAdminRankLimitEdit(ctx, ctx.match[1].trim()));
  // Tombol di layar "Edit Rank" (admin_rank_limit_edit_*): aktif/nonaktif & ubah limit (sebelumnya tidak terdaftar -> tombol mati)
  bot.action(/^admin_rank_toggle_(.+)$/, adminMiddleware, (ctx) => handleAdminRankToggleOne(ctx, ctx.match[1].trim()));
  bot.action(/^admin_rank_setlimit_(.+)_(confess|hitme|showme)$/, adminMiddleware, (ctx) => handleAdminRankSetLimit(ctx, ctx.match[1].trim(), ctx.match[2], adminInputState));
  bot.action('admin_promote_user', adminMiddleware, (ctx) => handleAdminPromoteUser(ctx, adminInputState));
  bot.action(/^admin_do_promote_(\d+)_(.+)$/, adminMiddleware, (ctx) => handleAdminDoPromote(ctx, ctx.match[1], ctx.match[2]));

  // Referral System
  bot.action('admin_referral_settings', adminMiddleware, handleAdminReferralSettings);
  bot.action('admin_ref_toggle_feature', adminMiddleware, async (ctx) => {
      const key = 'feature_referral_enabled';
      const current = configService.get(key, '0');
      const newValue = current === '1' ? '0' : '1';
      await configService.set(key, newValue);
      await ctx.answerCbQuery(`Fitur referral ${newValue === '1' ? 'diaktifkan' : 'dinonaktifkan'}`);
      await handleAdminReferralSettings(ctx);
  });
  bot.action('admin_ref_rewards_public', adminMiddleware, handleAdminRefRewardsPublic);
  bot.action(/^admin_ref_edit_public_(\d)$/, adminMiddleware, (ctx) => handleAdminRefEditPublicReward(ctx, parseInt(ctx.match[1]), adminInputState));
  bot.action('admin_ref_reward_cofounder', adminMiddleware, (ctx) => handleAdminRefRewardCoFounder(ctx, adminInputState));
  bot.action('admin_ref_manage_cofounder', adminMiddleware, handleAdminManageCoFounder);
  bot.action('admin_ref_add_cofounder', adminMiddleware, (ctx) => handleAdminAddCoFounder(ctx, adminInputState));
  bot.action('admin_ref_remove_cofounder', adminMiddleware, handleAdminRemoveCoFounder);
  bot.action(/^admin_ref_remove_confirm_(\d+)$/, adminMiddleware, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    await Database.setUserCoFounderStatus(userId, false);
    await ctx.answerCbQuery(`✅ User ${userId} dihapus dari co-founder.`);
    await handleAdminManageCoFounder(ctx);
  });

  // Watch Ad Settings
  bot.action('admin_ad_settings', adminMiddleware, handleAdminAdSettings);
  bot.action('admin_ad_set_limit', adminMiddleware, (ctx) => handleAdminAdSetLimit(ctx, adminInputState));
  bot.action('admin_ad_toggle_feature', adminMiddleware, async (ctx) => {
    const key = 'feature_watch_ad_enabled';
    const current = configService.get(key, '0');
    const newValue = current === '1' ? '0' : '1';
    await configService.set(key, newValue);
    await ctx.answerCbQuery(`Fitur tonton iklan ${newValue === '1' ? 'diaktifkan' : 'dinonaktifkan'}.`);
    await handleAdminAdSettings(ctx);
  });

  // Text input handler
  bot.on('text', async (ctx, next) => {
    if (!isAdmin(ctx.from.id)) return next();
    if (!adminInputState.has(ctx.from.id)) {
        const handled = await handleAdminBroadcastText(ctx);
        return handled ? null : next();
    };

    const text = ctx.message.text.trim();
    if (text === '/cancel') {
      adminInputState.delete(ctx.from.id);
      return ctx.reply('❌ Dibatalkan.');
    }

    const state = adminInputState.get(ctx.from.id);
    const userId = ctx.from.id;

    try {
      if (state.action === 'rank_create_name') {
        const name = text;
        const existing = await RankLimitRepo.getRankLimitByName(name);
        if (existing) {
            return ctx.reply('❌ Nama rank tersebut sudah ada. Silakan gunakan nama lain.');
        }
        state.data.rank = name;
        state.action = 'rank_create_emoji';
        adminInputState.set(userId, state);
        await ctx.reply('✏️ *Langkah 2: Emoji Rank*\n\nKirimkan emoji untuk rank ini (opsional, ketik - untuk melewati).');
      } else if (state.action === 'rank_create_emoji') {
        state.data.emoji = text === '-' ? null : text;
        state.action = 'rank_create_max_count';
        adminInputState.set(userId, state);
        await ctx.reply('✏️ *Langkah 3: Limit Menfess*\n\nBerapa kali user dengan rank ini bisa mengirim menfess per hari?');
      } else if (state.action === 'rank_create_max_count') {
        const max_count = parseInt(text, 10);
        if (isNaN(max_count) || max_count < 0) return ctx.reply('❌ Masukkan angka yang valid (>= 0).');
        state.data.max_count = max_count;
        state.action = 'rank_create_hitme_max_count';
        adminInputState.set(userId, state);
        await ctx.reply('✏️ *Langkah 4: Limit Hit Me*\n\nBerapa kali user bisa menggunakan /hitme per hari?');
      } else if (state.action === 'rank_create_hitme_max_count') {
        const hitme_max_count = parseInt(text, 10);
        if (isNaN(hitme_max_count) || hitme_max_count < 0) return ctx.reply('❌ Masukkan angka yang valid (>= 0).');
        state.data.hitme_max_count = hitme_max_count;
        state.action = 'rank_create_showme_max_count';
        adminInputState.set(userId, state);
        await ctx.reply('✏️ *Langkah 5: Limit Show Me*\n\nBerapa kali user bisa menggunakan /showme per hari?');
      } else if (state.action === 'rank_create_showme_max_count') {
        const showme_max_count = parseInt(text, 10);
        if (isNaN(showme_max_count) || showme_max_count < 0) return ctx.reply('❌ Masukkan angka yang valid (>= 0).');
        state.data.showme_max_count = showme_max_count;
        state.action = 'rank_create_price_coins';
        adminInputState.set(userId, state);
        await ctx.reply('✏️ *Langkah 6: Harga (Koin)*\n\nBerapa harga rank ini dalam koin? (Ketik 0 jika gratis)');
      } else if (state.action === 'rank_create_price_coins') {
        const price_coins = parseInt(text, 10);
        if (isNaN(price_coins) || price_coins < 0) return ctx.reply('❌ Masukkan angka yang valid (>= 0).');
        state.data.price_coins = price_coins;
        state.data.price_idr = price_coins * 1000; // Asumsi konversi 1 koin = Rp 1000

        // Konfirmasi
        const { rank, emoji, max_count, hitme_max_count, showme_max_count, price_coins: final_price_coins, price_idr: final_price_idr } = state.data;
        let confText = `🔎 *Konfirmasi Rank Baru*\n\n` +
                       `Nama: ${rank}\n` +
                       (emoji ? `Emoji: ${emoji}\n` : '') +
                       `Limit Menfess: ${max_count}x\n` +
                       `Limit Hit Me: ${hitme_max_count}x\n` +
                       `Limit Show Me: ${showme_max_count}x\n` +
                       `Harga: ${final_price_coins} 🪙 (Rp ${final_price_idr.toLocaleString('id-ID')})\n\n` +
                       `Apakah data sudah benar?`;

        adminInputState.set(userId, { action: 'rank_create_confirm', data: state.data });
        await ctx.reply(confText, {
            parse_mode: 'Markdown',
            reply_markup: { inline_keyboard: [[{ text: '✅ Ya, Simpan', callback_data: 'admin_rank_create_confirm_yes' }, { text: '❌ Batal', callback_data: 'admin_rank_management' }]] },
        });
      } else {
        const handled = await handleAdminInputText(ctx, state, adminInputState);
        if (!handled) return next();
      }
    } catch (error) {
      console.error('❌ Error in text handler:', error);
      adminInputState.delete(userId);
      await ctx.reply('❌ Gagal memproses input.');
    }
  });

  return { showAdminMenu, adminMiddleware, isAdmin };
}

/**
 * Admin command — entry point, hanya registrasi handler ke bot.
 * Business logic ada di handlers/admin/*.js
 */
import { Markup } from 'telegraf';
import { Database } from './database.js';
import { configService } from '../services/config.service.js';
import { handleAdminInputText } from '../handlers/admin/admin-input.js';
import { isAdmin, adminMiddleware } from '../middleware/admin-auth.js';
import { adminInput } from '../utils/flow-state.js';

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
  handleAdminPromoteUser, handleAdminDoPromote, handleAdminRankPrices, handleAdminRankEditPrice, handleAdminRankEditEmoji,
  handleAdminReferralSettings, handleAdminReferralToggle, handleAdminRefRewardsPublic,
  handleAdminRefMinRank, handleAdminRefSetMinRank,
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
  handleAdminCreateRankConfirm,
  handleRankCreateInput,
  handleAdminEditRank,
  handleAdminDeleteRank,
  handleAdminDeleteRankConfirm,
} from '../handlers/admin/admin-rank-management.js';


export default function adminPanel(bot, targetChannelId) {
  // Jawab callback dulu agar spinner tombol berhenti, lalu jalankan handler.
  const ack = (fn) => async (ctx) => {
    await ctx.answerCbQuery().catch(() => {});
    return fn(ctx);
  };
  console.log('👑 Admin panel initialized');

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
  bot.action('admin_users', adminMiddleware, ack(handleAdminUsers));
  bot.action(/^admin_list_users_(\d+)$/, adminMiddleware, ack((ctx) => handleAdminListUsers(ctx, parseInt(ctx.match[1]))));
  bot.action(/^admin_user_detail_(\d+)_(\w+)_(\d+)$/, adminMiddleware, ack((ctx) => handleAdminUserDetail(ctx, parseInt(ctx.match[1]), ctx.match[2], ctx.match[3])));
  bot.action(/^admin_ban_confirm_(\d+)_(\w+)_(\d+)$/, adminMiddleware, ack((ctx) => handleAdminBanConfirm(ctx, ctx.match[1], ctx.match[2], ctx.match[3])));
  bot.action(/^admin_do_ban_(\d+)_(\w+)_(\d+)$/, adminMiddleware, ack((ctx) => handleAdminDoBan(ctx, parseInt(ctx.match[1]), ctx.match[2], ctx.match[3])));
  bot.action(/^admin_unban_confirm_(\d+)_(\w+)_(\d+)$/, adminMiddleware, ack((ctx) => handleAdminUnbanConfirm(ctx, ctx.match[1], ctx.match[2], ctx.match[3])));
  bot.action(/^admin_do_unban_(\d+)_(\w+)_(\d+)$/, adminMiddleware, ack((ctx) => handleAdminDoUnban(ctx, parseInt(ctx.match[1]), ctx.match[2], ctx.match[3])));
  bot.action('admin_search_user', adminMiddleware, ack((ctx) => handleAdminSearchUser(ctx, adminInput(ctx))));
  bot.action(/^admin_search_results_(\d+)$/, adminMiddleware, ack((ctx) => handleAdminSearchResults(ctx, adminInput(ctx), parseInt(ctx.match[1]))));
  bot.action(/^admin_banned_users_(\d+)$/, adminMiddleware, ack((ctx) => handleAdminBannedUsers(ctx, parseInt(ctx.match[1]))));
  bot.action('admin_new_users', adminMiddleware, ack(handleAdminNewUsers));
  bot.action('admin_user_stats', adminMiddleware, ack(handleAdminUserStats));

  // Ban
  bot.action('admin_ban', adminMiddleware, handleAdminBanMenu);
  bot.action('admin_ban_user', adminMiddleware, (ctx) => handleAdminBanUser(ctx, adminInput(ctx)));
  bot.action('admin_tempban_user', adminMiddleware, (ctx) => handleAdminTempbanUser(ctx, adminInput(ctx)));
  bot.action('admin_unban_user', adminMiddleware, (ctx) => handleAdminUnbanUser(ctx, adminInput(ctx)));
  bot.action('admin_check_ban', adminMiddleware, (ctx) => handleAdminCheckBan(ctx, adminInput(ctx)));
  bot.action(/^admin_tempban_duration_(\d+)_(\d+)$/, adminMiddleware, (ctx) => handleAdminTempbanDuration(ctx, ctx.match[1], parseInt(ctx.match[2])));
  bot.action(/^admin_tempban_custom_(\d+)$/, adminMiddleware, (ctx) => handleAdminTempbanCustom(ctx, ctx.match[1], adminInput(ctx)));
  bot.action(/^admin_ban_skip_reason_(\d+)_(permanent|temporary)_?(\d*)$/, adminMiddleware, (ctx) => handleAdminBanSkipReason(ctx, parseInt(ctx.match[1]), ctx.match[2], ctx.match[3]));
  bot.action(/^admin_ban_exec_(\d+)_(permanent|temporary)_?(\d*)$/, adminMiddleware, (ctx) => handleAdminBanExec(ctx, parseInt(ctx.match[1]), ctx.match[2], ctx.match[3], adminInput(ctx)));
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
  bot.action('admin_rl_set_hours', adminMiddleware, (ctx) => handleAdminRlSetHours(ctx, adminInput(ctx)));
  bot.action('admin_rl_set_msg_hit', adminMiddleware, (ctx) => handleAdminRlSetMsgHit(ctx, adminInput(ctx)));
  bot.action('admin_rl_set_msg_success', adminMiddleware, (ctx) => handleAdminRlSetMsgSuccess(ctx, adminInput(ctx)));
  bot.action('admin_rl_reset', adminMiddleware, handleAdminRlReset);
  bot.action('admin_rl_reset_confirm', adminMiddleware, handleAdminRlResetConfirm);

  bot.action('admin_rank_create_confirm_yes', adminMiddleware, ack((ctx) => handleAdminCreateRankConfirm(ctx, adminInput(ctx))));

  // Rank System Settings (Limits)
  bot.action('admin_rank_management', adminMiddleware, ack((ctx) => handleAdminRankManagement(ctx, adminInput(ctx))));
  bot.action('admin_rank_create_new', adminMiddleware, ack((ctx) => handleAdminCreateRank(ctx, adminInput(ctx))));
  bot.action(/^admin_rank_edit_(.+)$/, adminMiddleware, ack((ctx) => handleAdminEditRank(ctx, ctx.match[1])));
  // 'delete_confirm' harus didaftarkan SEBELUM 'delete' (pola (.+) akan menelan "confirm_<rank>" sebagai nama rank).
  bot.action(/^admin_rank_delete_confirm_(.+)$/, adminMiddleware, ack((ctx) => handleAdminDeleteRankConfirm(ctx, ctx.match[1])));
  bot.action(/^admin_rank_delete_(.+)$/, adminMiddleware, ack((ctx) => handleAdminDeleteRank(ctx, ctx.match[1])));
  bot.action('admin_rank_settings', adminMiddleware, handleAdminRankSettings);
  bot.action('admin_rank_prices', adminMiddleware, handleAdminRankPrices);
  bot.action(/^admin_rank_emoji_(.+)$/, adminMiddleware, (ctx) => handleAdminRankEditEmoji(ctx, ctx.match[1].trim(), adminInput(ctx)));
  bot.action(/^admin_rank_price_edit_(.+)$/, adminMiddleware, (ctx) => handleAdminRankEditPrice(ctx, ctx.match[1], adminInput(ctx)));
  bot.action('admin_rank_toggle', adminMiddleware, handleAdminRankToggle);
  bot.action('admin_rank_limits', adminMiddleware, handleAdminRankLimits);
  bot.action(/^admin_rank_limit_edit_(.+)$/, adminMiddleware, (ctx) => handleAdminRankLimitEdit(ctx, ctx.match[1].trim()));
  // Tombol di layar "Edit Rank" (admin_rank_limit_edit_*): aktif/nonaktif & ubah limit (sebelumnya tidak terdaftar -> tombol mati)
  bot.action(/^admin_rank_toggle_(.+)$/, adminMiddleware, (ctx) => handleAdminRankToggleOne(ctx, ctx.match[1].trim()));
  bot.action(/^admin_rank_setlimit_(.+)_(confess|hitme|showme)$/, adminMiddleware, (ctx) => handleAdminRankSetLimit(ctx, ctx.match[1].trim(), ctx.match[2], adminInput(ctx)));
  bot.action('admin_promote_user', adminMiddleware, (ctx) => handleAdminPromoteUser(ctx, adminInput(ctx)));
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
  bot.action('admin_ref_min_rank', adminMiddleware, handleAdminRefMinRank);
  bot.action(/^admin_ref_min_rank_set_(.+)$/, adminMiddleware, (ctx) => handleAdminRefSetMinRank(ctx, ctx.match[1]));
  bot.action('admin_ref_rewards_public', adminMiddleware, handleAdminRefRewardsPublic);
  bot.action(/^admin_ref_edit_public_(\d)$/, adminMiddleware, (ctx) => handleAdminRefEditPublicReward(ctx, parseInt(ctx.match[1]), adminInput(ctx)));
  bot.action('admin_ref_reward_cofounder', adminMiddleware, (ctx) => handleAdminRefRewardCoFounder(ctx, adminInput(ctx)));
  bot.action('admin_ref_manage_cofounder', adminMiddleware, handleAdminManageCoFounder);
  bot.action('admin_ref_add_cofounder', adminMiddleware, (ctx) => handleAdminAddCoFounder(ctx, adminInput(ctx)));
  bot.action('admin_ref_remove_cofounder', adminMiddleware, handleAdminRemoveCoFounder);
  bot.action(/^admin_ref_remove_confirm_(\d+)$/, adminMiddleware, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    await Database.setUserCoFounderStatus(userId, false);
    await ctx.answerCbQuery(`✅ User ${userId} dihapus dari co-founder.`);
    await handleAdminManageCoFounder(ctx);
  });

  // Watch Ad Settings
  bot.action('admin_ad_settings', adminMiddleware, handleAdminAdSettings);
  bot.action('admin_ad_set_limit', adminMiddleware, (ctx) => handleAdminAdSetLimit(ctx, adminInput(ctx)));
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
    if (!adminInput(ctx).has(ctx.from.id)) {
        const handled = await handleAdminBroadcastText(ctx);
        return handled ? null : next();
    };

    const text = ctx.message.text.trim();
    if (text === '/cancel') {
      adminInput(ctx).delete(ctx.from.id);
      return ctx.reply('❌ Dibatalkan.');
    }

    const state = adminInput(ctx).get(ctx.from.id);
    const userId = ctx.from.id;

    try {
      if (state.action?.startsWith('rank_create_')) {
        await handleRankCreateInput(ctx, state, adminInput(ctx));
      } else {
        const handled = await handleAdminInputText(ctx, state, adminInput(ctx));
        if (!handled) return next();
      }
    } catch (error) {
      console.error('❌ Error in text handler:', error);
      adminInput(ctx).delete(userId);
      await ctx.reply('❌ Gagal memproses input.');
    }
  });

  return { showAdminMenu, adminMiddleware, isAdmin };
}

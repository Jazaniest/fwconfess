import { Markup } from 'telegraf';
import { Database } from './database.js';
import { privateChatOnly } from '../middleware/private-chat-only.js';
import { isAdmin } from '../middleware/admin-auth.js';
import { checkMembership, showJoinRequirement } from '../middleware/membership.js';
import {
  showProfile, showEditProfile, showGenderOptions, setGender, askOrigin,
  cancelEditOrigin, showPrivacyMenu, togglePrivacy, handleOriginText,
} from '../handlers/profile.handler.js';

export default function profileCommand(bot) {
  async function membershipMiddleware(ctx, next) {
    if (isAdmin(ctx.from.id)) return next();
    const membershipStatus = await checkMembership(ctx, ctx.from.id);
    if (!membershipStatus.isChannelMember || !membershipStatus.isGroupMember) {
      await ctx.answerCbQuery().catch(() => {}); // hentikan spinner tombol
      await showJoinRequirement(ctx, membershipStatus);
      return;
    }
    return next();
  }

  bot.action('btn_profile', privateChatOnly(), async (ctx) => {
    await ctx.answerCbQuery('📋 Memuat profile...');
    try {
      await showProfile(ctx, true);
    } catch (error) {
      console.error('Error showing profile:', error);
      await ctx.editMessageText('❌ Error memuat profile.', { reply_markup: Markup.inlineKeyboard([[{ text: '🔄 Coba Lagi', callback_data: 'btn_profile' }], [{ text: '🏠 Menu Utama', callback_data: 'back_to_main' }]]) });
    }
  });

  bot.command('profile', privateChatOnly(), async (ctx) => {
    try {
      await showProfile(ctx, false);
    } catch (error) {
      console.error('Error loading profile via command:', error);
      await ctx.reply('❌ Terjadi kesalahan saat memuat profile.');
    }
  });

  bot.action('edit_profile', privateChatOnly(), membershipMiddleware, async (ctx) => { await ctx.answerCbQuery(); await showEditProfile(ctx); });
  bot.action('edit_gender', privateChatOnly(), membershipMiddleware, async (ctx) => { await ctx.answerCbQuery(); await showGenderOptions(ctx); });
  bot.action(/^set_gender_(.+)$/, privateChatOnly(), membershipMiddleware, async (ctx) => { await ctx.answerCbQuery(); await setGender(ctx, ctx.match[1]); });
  bot.action('edit_origin', privateChatOnly(), membershipMiddleware, async (ctx) => { await ctx.answerCbQuery(); await askOrigin(ctx); });
  bot.action('cancel_edit_origin', privateChatOnly(), async (ctx) => { await cancelEditOrigin(ctx); });
  bot.action('privacy_settings', privateChatOnly(), membershipMiddleware, async (ctx) => { await ctx.answerCbQuery(); const p = await Database.getPrivacySettings(ctx.from.id); await showPrivacyMenu(ctx, p, false); });
  bot.action(/^toggle_hide_(username|gender|origin)$/, privateChatOnly(), membershipMiddleware, async (ctx) => { await ctx.answerCbQuery(); await togglePrivacy(ctx, `hide_${ctx.match[1]}`); });
  return { handleProfileText: handleOriginText };
}

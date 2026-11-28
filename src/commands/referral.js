/**
 * Command: /ajakteman dan tombol "🤝 Ajak Teman" (btn_referral) di menu utama.
 */
import { privateChatOnly } from '../middleware/private-chat-only.js';
import { showReferralPage, isReferralEnabled, REFERRAL_DISABLED } from '../handlers/referral.handler.js';

const PRIVATE_ONLY = 'Fitur ini hanya tersedia di chat pribadi.';

async function safeShow(ctx) {
  try {
    await showReferralPage(ctx);
  } catch (error) {
    console.error('❌ Gagal menampilkan halaman ajak teman:', error);
    await ctx.reply('❌ Terjadi kesalahan. Silakan coba lagi nanti.');
  }
}

export default function referralCommand(bot) {
  bot.command('ajakteman', privateChatOnly(PRIVATE_ONLY), async (ctx) => {
    if (!isReferralEnabled()) return ctx.reply(REFERRAL_DISABLED);
    return safeShow(ctx);
  });

  // Menu lama (dibuka sebelum fitur dimatikan) bisa masih menampilkan tombol ini.
  bot.action('btn_referral', privateChatOnly(PRIVATE_ONLY), async (ctx) => {
    if (!isReferralEnabled()) {
      await ctx.answerCbQuery(REFERRAL_DISABLED, { show_alert: true });
      return;
    }
    await ctx.answerCbQuery();
    return safeShow(ctx);
  });
}

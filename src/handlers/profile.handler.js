/**
 * Profile handler — business logic untuk profile, edit, privacy.
 */
import { Markup } from 'telegraf';
import * as UserRepo from '../repositories/user.repo.js';
import * as RankLimitRepo from '../repositories/rank_confession_limits.repo.js';
import { configService } from '../services/config.service.js';

const pendingOriginEdit = new Map();

export { pendingOriginEdit };

export async function showProfile(ctx, isEdit = false) {
  const userId = ctx.from.id;
  const botUsername = ctx.botInfo.username;

  await UserRepo.updateUsername(userId, ctx.from.username);

  const userProfile = await UserRepo.getUserFullProfile(userId);
  const totalConfessions = await UserRepo.getTotalUserConfessions(userId);
  const privacy = await UserRepo.getPrivacySettings(userId);

  if (!userProfile) {
    return ctx.reply('❌ Profile tidak ditemukan! Silakan daftar terlebih dahulu dengan /start.');
  }

  const joinDate = new Date(userProfile.registered_at).toLocaleDateString('id-ID', {
    year: 'numeric', month: 'long', day: 'numeric'
  });

  let profileText = `👤 *Profile Anda*\n\n` +
    `🆔 User ID: \`${userId}\`\n` +
    `👤 Username: ${ctx.from.username ? `@${ctx.from.username.replace(/_/g, '\\_')}` : '_Tidak ada_'}\n` +
    `📅 Bergabung: ${joinDate}\n` +
    `📝 Total Menfess: *${totalConfessions}*\n` +
    `🏆 Rank: *${userProfile.rank || 'Member'}*\n` +
    `\n📈 *Limit Harian:*\n` +
    `• Menfess: *${userProfile.max_count ?? 'N/A'}x*\n` +
    `• Hit Me: *${userProfile.hitme_max_count ?? 'N/A'}x*\n` +
    `• Show Me: *${userProfile.showme_max_count ?? 'N/A'}x*\n\n` +
    `🔒 *Privacy:*\n` +
    `• Username : ${privacy.hide_username ? '🙈 Tersembunyi' : '👁 Terlihat'}\n` +
    `• Gender   : ${privacy.hide_gender ? '🙈 Tersembunyi' : '👁 Terlihat'}\n` +
    `• Origin   : ${privacy.hide_origin ? '🙈 Tersembunyi' : '👁 Terlihat'}`;

  // --- [BARU] Logika Referral ---
  const isReferralEnabled = await configService.isFeatureEnabled('referral_enabled');
  if (isReferralEnabled) {
      const isRestrictionEnabled = await configService.isFeatureEnabled('referral_rank_restriction_enabled');
      const canRefer = !isRestrictionEnabled || userProfile.rank !== 'Member';

      profileText += `\n\n🤝 *Referral*:\n`;
      if (canRefer) {
          const referralLink = `https://t.me/${botUsername}?start=${userId}`;
          profileText += `Ajak teman menggunakan link ini dan dapatkan hadiah!\n${referralLink}`;
      } else {
          profileText += `Upgrade rank kamu dari *Member* untuk bisa menggunakan fitur referral!`;
      }
  }
  // --- Akhir Logika Referral ---

  const keyboard = [
    [
      Markup.button.callback('✏️ Edit Profile', 'edit_profile'),
      Markup.button.callback('🔒 Atur Privacy', 'privacy_settings')
    ],
    [ Markup.button.callback('🏆 Upgrade Rank', 'show_rank_menu') ],
    [{ text: '🏠 Menu Utama', callback_data: 'back_to_main' }]
  ];

  const opts = { parse_mode: 'Markdown', reply_markup: { inline_keyboard: keyboard } };

  if (isEdit) {
    await ctx.editMessageText(profileText, opts).catch(() => {});
  } else {
    await ctx.reply(profileText, opts);
  }
}

// ... (sisa fungsi tetap sama)
export async function showEditProfile(ctx) {
  await ctx.reply('✏️ *Edit Profile*\n\nPilih data yang ingin diubah:', {
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [
        [
          { text: '👥 Ubah Gender', callback_data: 'edit_gender' },
          { text: '📍 Ubah Origin', callback_data: 'edit_origin' }
        ],
        [{ text: '🔙 Kembali ke Profile', callback_data: 'btn_profile' }]
      ]
    }
  });
}

export async function showGenderOptions(ctx) {
  await ctx.reply('👥 *Ubah Gender*\n\nPilih gender kamu:', {
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [
        [
          { text: 'Laki-laki', callback_data: 'set_gender_male' },
          { text: 'Perempuan', callback_data: 'set_gender_female' }
        ],
        [{ text: 'Lainnya', callback_data: 'set_gender_other' }],
        [{ text: '🔙 Kembali', callback_data: 'edit_profile' }]
      ]
    }
  });
}

export async function setGender(ctx, gender) {
  await UserRepo.updateGender(ctx.from.id, gender);
  await ctx.editMessageText(`✅ Gender berhasil diubah ke *${gender}*.`, {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: [[{ text: '🔙 Kembali ke Profile', callback_data: 'btn_profile' }]] }
  });
}

export async function askOrigin(ctx) {
  pendingOriginEdit.set(ctx.from.id, true);
  await ctx.reply('📍 *Ubah Origin*\n\nKetik asal kamu yang baru.\nKetik `-` jika ingin mengosongkan.', {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'cancel_edit_origin' }]] }
  });
}

export async function handleOriginText(ctx, next) {
  const userId = ctx.from.id;
  if (!pendingOriginEdit.has(userId)) return next();
  const input = ctx.message.text.trim();
  const origin = input === '-' ? null : input;
  pendingOriginEdit.delete(userId);
  await UserRepo.updateOrigin(userId, origin);
  await ctx.reply(`✅ Origin berhasil diubah ke *${origin || 'kosong'}*.`, {
      parse_mode: 'Markdown',
      reply_markup: { inline_keyboard: [[{ text: '🔙 Kembali ke Profile', callback_data: 'btn_profile' }]] }
  });
}

export async function cancelEditOrigin(ctx) {
  await ctx.answerCbQuery();
  pendingOriginEdit.delete(ctx.from.id);
  await ctx.editMessageText('❌ Edit origin dibatalkan.', {
    reply_markup: { inline_keyboard: [[{ text: '🔙 Kembali ke Profile', callback_data: 'btn_profile' }]] }
  });
}

export async function showPrivacyMenu(ctx, privacy, isEdit) {
  const text = `🔒 *Pengaturan Privacy*\n\n` + `Pilih field yang ingin kamu sembunyikan atau tampilkan di confession.\n\n` +
    `• Username : ${privacy.hide_username ? '🙈 Tersembunyi' : '👁 Terlihat'}\n` +
    `• Gender   : ${privacy.hide_gender ? '🙈 Tersembunyi' : '👁 Terlihat'}\n` +
    `• Origin   : ${privacy.hide_origin ? '🙈 Tersembunyi' : '👁 Terlihat'}`;
  const keyboard = {
    inline_keyboard: [
      [{ text: `${privacy.hide_username ? '👁 Tampilkan' : '🙈 Sembunyikan'} Username`, callback_data: 'toggle_hide_username' }],
      [{ text: `${privacy.hide_gender ? '👁 Tampilkan' : '🙈 Sembunyikan'} Gender`, callback_data: 'toggle_hide_gender' }],
      [{ text: `${privacy.hide_origin ? '👁 Tampilkan' : '🙈 Sembunyikan'} Origin`, callback_data: 'toggle_hide_origin' }],
      [{ text: '🔙 Kembali ke Profile', callback_data: 'btn_profile' }]
    ]
  };
  const opts = { parse_mode: 'Markdown', reply_markup: keyboard };
  if (isEdit) {
    await ctx.editMessageText(text, opts);
  } else {
    await ctx.reply(text, opts);
  }
}

export async function togglePrivacy(ctx, field) {
  const privacy = await UserRepo.getPrivacySettings(ctx.from.id);
  const newValue = privacy[field] ? 0 : 1;
  await UserRepo.setPrivacyField(ctx.from.id, field, newValue);
  const updated = await UserRepo.getPrivacySettings(ctx.from.id);
  await showPrivacyMenu(ctx, updated, true);
}
/**
 * Profile handler — business logic untuk profile, edit, privacy.
 */
import { Markup } from 'telegraf';
import * as UserRepo from '../repositories/user.repo.js';
import * as AchievementRepo from '../repositories/achievement.repo.js';
import { configService } from '../services/config.service.js';
import { escLegacyMd as mdEscape, inBoldLegacyMd } from '../utils/formatters.js';
import { buildReferralLink, canUseReferral, getReferralMinRank } from '../utils/referral-link.js';

import { isEditingOrigin, setEditingOrigin, clearOriginEdit, startFlow } from '../utils/flow-state.js';


export const VALID_GENDERS = ['male', 'female', 'other'];
export const MAX_ORIGIN_LENGTH = 100;

const NOT_REGISTERED = '❌ Kamu belum terdaftar. Ketik /register untuk mendaftar.';

export { mdEscape };

/** Balas "belum terdaftar" dan kembalikan null jika user tidak ada di DB. */
async function requireRegistered(ctx) {
  const user = await UserRepo.getUserById(ctx.from.id);
  if (!user) {
    await ctx.reply(NOT_REGISTERED);
    return null;
  }
  return user;
}

export async function showProfile(ctx, isEdit = false) {
  const userId = ctx.from.id;
  const botUsername = ctx.botInfo.username;

  const userProfile = await UserRepo.getUserFullProfile(userId);
  if (!userProfile) {
    return ctx.reply('❌ Profile tidak ditemukan! Silakan daftar terlebih dahulu dengan /register.', {
      reply_markup: { inline_keyboard: [[{ text: '📝 Daftar Sekarang', callback_data: 'btn_register' }]] },
    });
  }

  await UserRepo.updateUsername(userId, ctx.from.username);
  const [totalConfessions, privacy, achievements] = await Promise.all([
    UserRepo.getTotalUserConfessions(userId),
    UserRepo.getPrivacySettings(userId),
    AchievementRepo.getUserAchievements(userId),
  ]);

  const joinDate = userProfile.registered_at
    ? new Date(userProfile.registered_at).toLocaleDateString('id-ID', { year: 'numeric', month: 'long', day: 'numeric' })
    : '-';
  const memberStatus = Number(userProfile.is_active) === 1 ? '✅ Active' : '❌ Inactive';
  const achievementText = achievements.length > 0
    ? `\n\n🏅 *Achievements:*\n${achievements.map((a) => `${a.icon} ${mdEscape(a.title)}`).join('\n')}`
    : '';

  let profileText = `👤 *Profile Anda*\n\n` +
    `🆔 User ID: \`${userId}\`\n` +
    `👤 Username: ${ctx.from.username ? `@${mdEscape(ctx.from.username)}` : '_Tidak ada_'}\n` +
    `📅 Bergabung: ${joinDate}\n` +
    `📝 Total Menfess: *${totalConfessions}*\n` +
    `🎯 Status: ${memberStatus}\n` +
    `📍 Origin: ${mdEscape(userProfile.origin) || 'Tidak diisi'}\n` +
    `👥 Gender: ${mdEscape(userProfile.gender) || 'Tidak diisi'}\n` +
    `🏆 Rank: *${inBoldLegacyMd(userProfile.rank || 'Member')}*` +
    achievementText +
    `\n\n📈 *Limit Harian:*\n` +
    `• Menfess: *${userProfile.max_count ?? 'N/A'}x*\n` +
    `• Hit Me: *${userProfile.hitme_max_count ?? 'N/A'}x*\n` +
    `• Show Me: *${userProfile.showme_max_count ?? 'N/A'}x*\n\n` +
    `🔒 *Privacy:*\n` +
    `• Username : ${privacy.hide_username ? '🙈 Tersembunyi' : '👁 Terlihat'}\n` +
    `• Gender   : ${privacy.hide_gender ? '🙈 Tersembunyi' : '👁 Terlihat'}\n` +
    `• Origin   : ${privacy.hide_origin ? '🙈 Tersembunyi' : '👁 Terlihat'}`;

  // --- Logika Referral ---
  // isFeatureEnabled menambah awalan/akhiran sendiri: 'referral' -> feature_referral_enabled (kunci yang ditulis
  // panel admin). Dulu 'referral_enabled' -> feature_referral_enabled_enabled: bagian ini tidak pernah tampil.
  if (configService.isFeatureEnabled('referral')) {
    const canRefer = await canUseReferral(userProfile.rank);

    profileText += `\n\n🤝 *Referral*:\n`;
    if (canRefer) {
      // Username bot biasanya berisi "_": wajib di-escape di Markdown gaya lama, kalau tidak seluruh pesan ditolak.
      const referralLink = mdEscape(buildReferralLink(botUsername, userId));
      profileText += `Ajak teman menggunakan link ini dan dapatkan hadiah!\n${referralLink}\n` +
        `Cara kerja & hadiahnya: /ajakteman`;
    } else {
      profileText += `Fitur referral khusus rank *${inBoldLegacyMd(getReferralMinRank())}* ke atas. ` +
        `Upgrade rank kamu untuk bisa mengajak teman!`;
    }
  }

  const keyboard = [
    [
      Markup.button.callback('✏️ Edit Profile', 'edit_profile'),
      Markup.button.callback('🔒 Atur Privacy', 'privacy_settings'),
    ],
    [Markup.button.callback('🏆 Upgrade Rank', 'show_rank_menu')],
    [{ text: '🏠 Menu Utama', callback_data: 'back_to_main' }],
  ];

  const opts = { parse_mode: 'Markdown', reply_markup: { inline_keyboard: keyboard } };

  if (isEdit) {
    await ctx.editMessageText(profileText, opts).catch(() => {});
  } else {
    await ctx.reply(profileText, opts);
  }
}

export async function showEditProfile(ctx) {
  await ctx.reply('✏️ *Edit Profile*\n\nPilih data yang ingin diubah:', {
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [
        [
          { text: '👥 Ubah Gender', callback_data: 'edit_gender' },
          { text: '📍 Ubah Origin', callback_data: 'edit_origin' },
        ],
        [{ text: '🔙 Kembali ke Profile', callback_data: 'btn_profile' }],
      ],
    },
  });
}

export async function showGenderOptions(ctx) {
  await ctx.reply('👥 *Ubah Gender*\n\nPilih gender kamu:', {
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [
        [
          { text: 'Laki-laki', callback_data: 'set_gender_male' },
          { text: 'Perempuan', callback_data: 'set_gender_female' },
        ],
        [{ text: 'Lainnya', callback_data: 'set_gender_other' }],
        [{ text: '🔙 Kembali', callback_data: 'edit_profile' }],
      ],
    },
  });
}

export async function setGender(ctx, gender) {
  if (!VALID_GENDERS.includes(gender)) {
    return ctx.reply('❌ Pilihan gender tidak valid.');
  }
  if (!(await requireRegistered(ctx))) return;
  await UserRepo.updateGender(ctx.from.id, gender);
  await ctx.editMessageText(`✅ Gender berhasil diubah ke *${gender}*.`, {
    parse_mode: 'Markdown',
    reply_markup: { inline_keyboard: [[{ text: '🔙 Kembali ke Profile', callback_data: 'btn_profile' }]] },
  });
}

export async function askOrigin(ctx) {
  if (!(await requireRegistered(ctx))) return;
  startFlow(ctx, 'origin'); // membatalkan alur lain (menfess, registrasi, daget)
  setEditingOrigin(ctx);
  await ctx.reply('📍 *Ubah Origin*\n\nKetik asal kamu yang baru.\nKetik `-` jika ingin mengosongkan.', {
    parse_mode: 'Markdown',
    reply_markup: { inline_keyboard: [[{ text: '❌ Batal', callback_data: 'cancel_edit_origin' }]] },
  });
}

export async function handleOriginText(ctx, next) {
  const userId = ctx.from.id;
  // Hanya chat pribadi: teks di grup dari user yang sedang mengedit tidak boleh jadi origin.
  if (!isEditingOrigin(ctx) || ctx.chat?.type !== 'private') return next();
  const input = ctx.message.text.trim();
  if (input.startsWith('/')) return next(); // perintah bukan origin
  if (input.length > MAX_ORIGIN_LENGTH) {
    await ctx.reply(`❌ Origin terlalu panjang (maksimal ${MAX_ORIGIN_LENGTH} karakter). Coba lagi atau tekan Batal.`);
    return;
  }
  const origin = input === '-' ? null : input;
  clearOriginEdit(ctx);
  await UserRepo.updateOrigin(userId, origin);
  // Teks polos: origin dari user bisa berisi karakter Markdown.
  await ctx.reply(`✅ Origin berhasil diubah ke ${origin || 'kosong'}.`, {
    reply_markup: { inline_keyboard: [[{ text: '🔙 Kembali ke Profile', callback_data: 'btn_profile' }]] },
  });
}

export async function cancelEditOrigin(ctx) {
  await ctx.answerCbQuery();
  clearOriginEdit(ctx);
  await ctx.editMessageText('❌ Edit origin dibatalkan.', {
    reply_markup: { inline_keyboard: [[{ text: '🔙 Kembali ke Profile', callback_data: 'btn_profile' }]] },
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
      [{ text: '🔙 Kembali ke Profile', callback_data: 'btn_profile' }],
    ],
  };
  const opts = { parse_mode: 'Markdown', reply_markup: keyboard };
  if (isEdit) {
    await ctx.editMessageText(text, opts);
  } else {
    await ctx.reply(text, opts);
  }
}

export async function togglePrivacy(ctx, field) {
  if (!(await requireRegistered(ctx))) return;
  const privacy = await UserRepo.getPrivacySettings(ctx.from.id);
  const newValue = privacy[field] ? 0 : 1;
  await UserRepo.setPrivacyField(ctx.from.id, field, newValue);
  const updated = await UserRepo.getPrivacySettings(ctx.from.id);
  await showPrivacyMenu(ctx, updated, true);
}

/**
 * Halaman "Ajak Teman" (/ajakteman dan tombol 🤝 di menu utama): link undangan, cara kerja hadiah, dan
 * ringkasan hasil. Teks polos (tanpa parse_mode): link berisi "_" dari username bot.
 *
 * Aturan hadiah mengikuti services/referral.service.js: koin cair saat teman yang diundang MEMBELI RANK
 * PERTAMA KALI (Rupiah atau koin), bukan saat mendaftar; hingga 5 tingkat ke atas.
 */
import { Markup } from 'telegraf';
import * as UserRepo from '../repositories/user.repo.js';
import * as ReferralRepo from '../repositories/referral.repo.js';
import { Database } from '../commands/database.js';
import { configService } from '../services/config.service.js';
import { buildReferralLink, canUseReferral, getReferralMinRank } from '../utils/referral-link.js';

const fmtCoins = (n) => Number(n).toLocaleString('id-ID', { maximumFractionDigits: 2 });

/** Baris hadiah per tingkat (hanya yang > 0), urut tingkat. */
export function rewardLines(rewards) {
  return [...rewards]
    .map((r) => ({ level: Number(r.level), amount: Number(r.reward_amount) }))
    .filter((r) => r.level >= 1 && r.level <= 5 && r.amount > 0)
    .sort((a, b) => a.level - b.level)
    .map((r) => (r.level === 1
      ? `• Teman yang kamu undang langsung: ${fmtCoins(r.amount)} koin`
      : `• Tingkat ${r.level} (diundang oleh teman tingkat ${r.level - 1}): ${fmtCoins(r.amount)} koin`));
}

/** Teks halaman untuk user yang boleh membagikan link. */
export function buildReferralPageText({ link, rewards, stats }) {
  const lines = rewardLines(rewards);
  const rewardText = lines.length > 0
    ? `Hadiah yang kamu dapat saat teman membeli rank pertamanya:\n${lines.join('\n')}`
    : 'Hadiah koin belum diatur admin saat ini. Teman yang kamu undang tetap tercatat.';
  return [
    '🤝 Ajak Teman',
    '',
    'Link undangan kamu:',
    link,
    '',
    'Cara kerjanya:',
    '1. Bagikan link di atas ke teman.',
    '2. Teman membuka link, lalu mendaftar di bot ini (hanya berlaku untuk pengguna baru).',
    '3. Saat teman itu membeli rank untuk pertama kali, koin masuk otomatis ke saldomu.',
    '',
    rewardText,
    '',
    `👥 Teman yang mendaftar lewat link kamu: ${stats.invited}`,
    `💰 Total koin dari ajak teman: ${fmtCoins(stats.earned)}`,
  ].join('\n');
}

export const REFERRAL_DISABLED = 'ℹ️ Fitur ajak teman sedang tidak aktif.';
const NOT_REGISTERED = '❌ Kamu belum terdaftar. Daftar dulu untuk mendapatkan link undangan.';
const restrictedText = (minRank) => `🤝 Ajak Teman\n\nFitur ini khusus pengguna rank ${minRank} ke atas. ` +
  'Upgrade rank dulu untuk mendapatkan link undangan.';

const menuRow = [Markup.button.callback('🏠 Menu Utama', 'back_to_main')];

/** Kirim halaman Ajak Teman (pemeriksaan saklar dilakukan pemanggil). */
export async function showReferralPage(ctx) {
  const userId = ctx.from.id;
  const user = await UserRepo.getUserById(userId);
  if (!user) {
    return ctx.reply(NOT_REGISTERED, Markup.inlineKeyboard([
      [Markup.button.callback('📝 Daftar Sekarang', 'btn_register')], menuRow,
    ]));
  }
  if (!(await canUseReferral(user.rank))) {
    return ctx.reply(restrictedText(getReferralMinRank()), Markup.inlineKeyboard([
      [Markup.button.callback('🏆 Upgrade Rank', 'show_rank_menu')], menuRow,
    ]));
  }

  const link = buildReferralLink(ctx.botInfo.username, userId);
  const [rewards, stats] = await Promise.all([
    Database.getAllReferralRewards(),
    ReferralRepo.getReferralStats(userId),
  ]);
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(link)}` +
    `&text=${encodeURIComponent('Yuk gabung FWB Confess, kirim menfess anonim lewat bot ini!')}`;
  return ctx.reply(buildReferralPageText({ link, rewards, stats }), {
    link_preview_options: { is_disabled: true },
    ...Markup.inlineKeyboard([[Markup.button.url('📤 Bagikan Link', shareUrl)], menuRow]),
  });
}

/** Saklar referral aktif? (kunci panel admin: feature_referral_enabled) */
export const isReferralEnabled = () => configService.isFeatureEnabled('referral');

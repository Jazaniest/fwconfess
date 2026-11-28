/**
 * Aturan bersama fitur referral untuk tampilan user (profil, halaman "Ajak Teman").
 * Kode referral = telegram_id pengundang; dibaca kembali oleh /start (commands/start.js).
 */
import { configService } from '../services/config.service.js';

/** Link undangan: https://t.me/<bot>?start=<telegram_id>. */
export function buildReferralLink(botUsername, userId) {
  return `https://t.me/${botUsername}?start=${userId}`;
}

/**
 * Boleh membagikan link? Saat saklar "pembatasan rank" (feature_referral_rank_restriction_enabled) aktif,
 * rank member tidak boleh. Nama rank di DB huruf kecil ('member'); dibandingkan tanpa peduli huruf besar/kecil.
 */
export function canUseReferral(rank) {
  if (!configService.isFeatureEnabled('referral_rank_restriction')) return true;
  return String(rank || 'member').toLowerCase() !== 'member';
}

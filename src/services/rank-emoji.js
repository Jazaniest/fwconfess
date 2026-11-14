/**
 * Emoji rank buatan admin: dimuat dari rank_confession_limits.emoji ke cache formatter (sinkron),
 * dan diperbarui di sini setiap kali admin mengubahnya. Cache di memori: satu instance bot.
 */
import * as RankLimitRepo from '../repositories/rank_confession_limits.repo.js';
import { setRankEmojiOverrides, setRankEmojiOverride } from '../utils/formatters.js';

const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });

/**
 * Validasi input emoji: tepat satu karakter emoji (boleh dengan modifier/ZWJ), bukan teks biasa.
 * @returns {string|null} emoji bersih, atau null jika tidak sah.
 */
export function parseRankEmoji(input) {
  const text = String(input ?? '').trim();
  if (!text) return null;
  const graphemes = [...segmenter.segment(text)];
  if (graphemes.length !== 1) return null;
  if (!/[\p{Extended_Pictographic}\p{Regional_Indicator}]/u.test(text)) return null; // bendera = Regional_Indicator
  return text.length <= 16 ? text : null;
}

/**
 * Muat semua emoji rank dari DB ke cache. Tidak pernah melempar: kegagalan (mis. kolom `emoji`
 * belum ada karena `npm run db:sync` belum dijalankan) hanya membuat bot memakai emoji bawaan.
 */
export async function loadRankEmojis() {
  try {
    setRankEmojiOverrides(await RankLimitRepo.getRankEmojis());
  } catch (err) {
    console.warn('⚠️ Gagal memuat emoji rank (memakai emoji bawaan):', err.message);
  }
}

/**
 * Simpan emoji rank (null = hapus) ke DB lalu cache.
 * @returns {Promise<boolean>} false jika rank tidak ada.
 */
export async function saveRankEmoji(rank, emoji) {
  const ok = await RankLimitRepo.setRankEmoji(rank, emoji);
  if (ok) setRankEmojiOverride(rank, emoji);
  return ok;
}

/** Hapus emoji dari cache (rank dihapus). */
export function forgetRankEmoji(rank) {
  setRankEmojiOverride(rank, null);
}

/**
 * Aturan bersama fitur referral untuk tampilan user (profil, halaman "Ajak Teman") dan registrasi.
 * Kode referral = telegram_id pengundang; dibaca kembali oleh /start (commands/start.js).
 *
 * Siapa yang boleh mengajak: rank minimum (bot_config `referral_min_rank`, diatur admin; bawaan `gold`).
 * Tingkat rank = harga Rupiah (`rank_confession_limits.price_idr`), urutan yang sama dengan menu Upgrade Rank,
 * sehingga rank yang lebih mahal dari rank minimum (mis. platinum, diamond, rank buatan admin) tetap boleh.
 * Nilai `member` = semua rank boleh.
 */
import { configService } from '../services/config.service.js';
import * as ConfigRepo from '../repositories/config.repo.js';

export const REFERRAL_MIN_RANK_KEY = 'referral_min_rank';
export const DEFAULT_REFERRAL_MIN_RANK = 'gold';
/** Nilai rank minimum yang berarti "semua rank boleh". */
export const ALL_RANKS_ALLOWED = 'member';

const norm = (rank) => String(rank ?? '').trim().toLowerCase();

/** Link undangan: https://t.me/<bot>?start=<telegram_id>. */
export function buildReferralLink(botUsername, userId) {
  return `https://t.me/${botUsername}?start=${userId}`;
}

/** Rank minimum yang berlaku (huruf kecil). */
export function getReferralMinRank() {
  return norm(configService.get(REFERRAL_MIN_RANK_KEY, DEFAULT_REFERRAL_MIN_RANK)) || DEFAULT_REFERRAL_MIN_RANK;
}

/**
 * Rank `userRank` setingkat atau di atas `minRank`? `rankRows` = baris rank_confession_limits (rank, price_idr).
 * Rank minimum `member` = semua boleh. Rank (user atau minimum) yang tidak ada di tabel = tidak boleh: rank
 * minimum yang terhapus menutup referral, bukan membukanya untuk semua.
 */
export function isRankAtLeast(rankRows, userRank, minRank) {
  const min = norm(minRank);
  if (min === ALL_RANKS_ALLOWED) return true;
  const priceOf = (name) => {
    const row = rankRows.find((r) => norm(r.rank) === name);
    if (!row || row.price_idr === null || row.price_idr === undefined) return null;
    const n = Number(row.price_idr);
    return Number.isFinite(n) ? n : null;
  };
  const minPrice = priceOf(min);
  const userPrice = priceOf(norm(userRank));
  if (minPrice === null || userPrice === null) return false;
  return userPrice >= minPrice;
}

/** Rank urut tingkat (harga Rupiah naik, lalu nama): pilihan rank minimum di panel admin bot & web. */
export async function getRanksByTier() {
  const rows = await ConfigRepo.getAllRankLimits();
  return [...rows].sort((a, b) => Number(a.price_idr ?? 0) - Number(b.price_idr ?? 0) || String(a.rank).localeCompare(String(b.rank)));
}

/** Boleh membagikan link / tercatat sebagai pengundang? */
export async function canUseReferral(rank) {
  const minRank = getReferralMinRank();
  if (minRank === ALL_RANKS_ALLOWED) return true;
  return isRankAtLeast(await ConfigRepo.getAllRankLimits(), rank, minRank);
}

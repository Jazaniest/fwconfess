/**
 * Utility formatter functions — shared across all modules.
 * Phase 1 extraction: single source of truth untuk fungsi format/emoji/helper.
 */

// ─── ALL_RANKS (dari daget.js) ──────────────────────────────────────────────

export const ALL_RANKS = [
  'ascendant', 'bronze', 'diamond', 'gold',
  'member', 'mythos', 'platinum', 'silver',
];

// ─── Confession formatters (dari confess.js) ────────────────────────────────

/**
 * Format pesan confession untuk dikirim ke channel.
 */
export function formatConfessionMessage(text, user) {
  const genderEmoji = getGenderEmoji(user.gender);
  const rankEmoji = getRankEmoji(user.rank);

  // Pesan ini dikirim dengan parse_mode 'Markdown' (gaya lama): teks di luar entitas memakai escLegacyMd,
  // teks di dalam *tebal* memakai inBoldLegacyMd (lihat catatan di kedua fungsi itu).
  const displayUsername = user.hide_username || !user.username
    ? '*xxxxx*'
    : `@${escLegacyMd(user.username)}`;

  const displayGender = user.hide_gender
    ? '*xxxxx*'
    : `*${inBoldLegacyMd(user.gender || 'Unknown')}*`;

  const displayOrigin = user.hide_origin
    ? '*xxxxx*'
    : `*${inBoldLegacyMd(user.origin || 'Unknown')}*`;

  const safeRank = user.rank || 'member';

  return `💭 *ANONYMOUS CONFESSION*\n\n` +
    `${escLegacyMd(text)}\n\n` +
    `━━━━━━━━━━━━━━━━━━━\n` +
    `👤 By: ${displayUsername}\n` +
    `${genderEmoji} Gender: ${displayGender}\n` +
    `${rankEmoji} Rank: *${inBoldLegacyMd(safeRank)}*\n` +
    `📍 Origin: ${displayOrigin}`;
}

/**
 * Dapatkan emoji berdasarkan gender.
 */
export function getGenderEmoji(gender) {
  const genderEmojis = {
    'male': '👨', 'female': '👩',
    'laki-laki': '👨', 'perempuan': '👩',
    'pria': '👨', 'wanita': '👩',
    'l': '👨', 'p': '👩'
  };
  return genderEmojis[gender?.toLowerCase()] || '👤';
}

// Emoji rank buatan admin (kolom rank_confession_limits.emoji), diisi oleh services/rank-emoji.js.
// Disimpan di sini agar formatter tetap sinkron dan tanpa akses DB. Menimpa emoji bawaan.
let customRankEmojis = new Map();

/** Ganti seluruh daftar emoji rank buatan admin. @param {Map<string,string>} map nama rank -> emoji */
export function setRankEmojiOverrides(map) {
  customRankEmojis = new Map(map);
}

/** Setel atau hapus (emoji falsy) emoji satu rank. */
export function setRankEmojiOverride(rank, emoji) {
  const key = String(rank || '').toLowerCase();
  if (emoji) customRankEmojis.set(key, emoji);
  else customRankEmojis.delete(key);
}

/** Emoji untuk rank yang tidak dikenal (rank buatan admin tanpa emoji). */
export const DEFAULT_CUSTOM_RANK_EMOJI = '🏅';

/**
 * Dapatkan emoji berdasarkan rank. Urutan: emoji buatan admin, emoji bawaan, '🏅' untuk rank lain
 * (tanpa rank = '👤').
 */
export function getRankEmoji(rank) {
  if (!rank) return '👤';
  const custom = customRankEmojis.get(String(rank).toLowerCase());
  if (custom) return custom;
  const rankEmojis = {
    'admin': '👑',
    'moderator': '🛡️',
    'vip': '⭐',
    'premium': '💎',
    'member': '👤',
    'newbie': '🌱',
    'bronze': '🥉',
    'silver': '🥈',
    'gold': '🥇',
    'platinum': '💠',
    'diamond': '💎',
    'ascendant': '🪽',
    'mythos': '🌌'
  };
  return rankEmojis[String(rank).toLowerCase()] || DEFAULT_CUSTOM_RANK_EMOJI;
}

/**
 * Render template string dengan placeholder {key}.
 */
export function renderMsg(template, vars = {}) {
  return Object.entries(vars).reduce(
    (str, [k, v]) => str.replaceAll(`{${k}}`, v),
    template
  );
}

// ─── Rupiah formatter (dari donasi.js / routes/donation.js) ─────────────────

/** Format angka ke Rupiah */
export function formatRupiah(amount) {
  return new Intl.NumberFormat('id-ID', {
    style: 'currency', currency: 'IDR', minimumFractionDigits: 0
  }).format(amount);
}

// ─── Date formatters (dari daget.js) ────────────────────────────────────────

/** Format Date ke string lokal Indonesia + WIB */
export function formatDate(date) {
  return new Date(date).toLocaleString('id-ID', {
    day: '2-digit', month: 'long', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
    timeZone: 'Asia/Jakarta',
  }) + ' WIB';
}

/** Format Date ke string YYYY-MM-DD HH:MM:SS untuk MySQL */
export function formatMySqlDateTime(date) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

// ─── Markdown helpers ───────────────────────────────────────────────────────
// Semua pesan bot memakai parse_mode 'Markdown' (gaya lama), kecuali Show Me (MarkdownV2, escape sendiri).
// Aturan Telegram untuk gaya lama:
//   - di LUAR entitas, backslash hanya meng-escape _ * ` [ ; backslash di depan karakter lain TAMPIL apa adanya
//     (jadi escape gaya MarkdownV2 seperti "\." atau "\!" muncul sebagai backslash di pesan)
//   - di DALAM entitas (mis. *tebal*) tidak ada escape sama sekali: isi disalin sampai karakter penutup

/** Label rank untuk ditampilkan */
export function ranksLabel(ranks) {
  return ranks.length === ALL_RANKS.length ? 'Semua rank' : ranks.join(', ');
}

/**
 * Escape teks yang diletakkan di LUAR entitas pada parse_mode 'Markdown' (gaya lama):
 * hanya _ * ` [ yang perlu di-escape.
 */
export function escLegacyMd(text) {
  return String(text ?? '').replace(/([_*`[])/g, '\\$1');
}

/**
 * Siapkan teks yang diletakkan DI DALAM *tebal* pada parse_mode 'Markdown' (gaya lama), mis.
 * `*${inBoldLegacyMd(judul)}*` atau `*Daget "${inBoldLegacyMd(judul)}" Dibatalkan*`.
 * Di dalam entitas hanya `*` yang merusak (menutup tebal terlalu cepat); _ ` [ aman dan TIDAK boleh
 * di-escape. Tiap `*` ditulis dengan menutup tebal, `\*`, lalu membuka tebal lagi: cara resmi Telegram
 * (`*2*\**2=4*` menampilkan "2*2=4").
 */
export function inBoldLegacyMd(text) {
  return String(text ?? '').replace(/\*/g, '*\\**');
}

/**
 * Siapkan teks yang diletakkan DI DALAM _miring_ pada parse_mode 'Markdown' (gaya lama), mis.
 * `_"${inItalicLegacyMd(pesan)}"_`. Sama seperti inBoldLegacyMd, tetapi yang merusak di sini `_`:
 * tiap `_` ditulis dengan menutup miring, `\_`, lalu membuka miring lagi (`_snake_\__case_`).
 */
export function inItalicLegacyMd(text) {
  return String(text ?? '').replace(/_/g, '_\\__');
}

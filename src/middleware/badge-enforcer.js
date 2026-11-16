import { db } from '../services/db.js';

const DEFAULT_TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 5000; // di atas ini entri yang sudah kedaluwarsa dibuang

/**
 * Middleware untuk memeriksa dan menerapkan badge pengguna sebagai custom title di grup.
 *
 * Pemeriksaan (1 query + 1 panggilan Telegram `getChatMember`) dilakukan paling sering sekali per user per
 * chat tiap `ttlMs` (bawaan 10 menit), bukan di setiap pesan: tanpa cache, grup yang ramai membayar satu
 * round-trip Telegram per pesan dan bisa terkena batas laju Telegram (429) yang memperlambat seluruh bot.
 * Akibatnya badge baru / kedaluwarsa diterapkan paling lambat `ttlMs` setelah pesan user berikutnya.
 * Pemeriksaan yang gagal (mis. bot bukan admin) juga tidak diulang sampai masa cache lewat.
 *
 * @param {{ttlMs?: number, now?: () => number}} [opts] `now` hanya untuk test
 */
export function badgeEnforcer({ ttlMs = DEFAULT_TTL_MS, now = Date.now } = {}) {
  const checkedAt = new Map(); // `${chatId}:${userId}` -> waktu pemeriksaan terakhir (ms)

  return async (ctx, next) => {
    // Hanya berjalan di grup dan supergrup, dan hanya untuk pesan teks
    if ((ctx.chat?.type !== 'group' && ctx.chat?.type !== 'supergroup') || !ctx.message?.text) {
      return next();
    }

    const userId = ctx.from.id;
    const chatId = ctx.chat.id;

    const key = `${chatId}:${userId}`;
    const t = now();
    const last = checkedAt.get(key);
    if (last !== undefined && t - last < ttlMs) return next();
    if (checkedAt.size >= MAX_ENTRIES) {
      for (const [k, at] of checkedAt) if (t - at >= ttlMs) checkedAt.delete(k);
    }
    checkedAt.set(key, t);

    try {
      // Ambil badge aktif dari database
      const [rows] = await db.query('SELECT * FROM user_badges WHERE user_id = ? AND expires_at > NOW() LIMIT 1', [userId]);
      const activeBadge = rows[0];

      // Ambil custom title pengguna saat ini
      const chatMember = await ctx.getChatMember(userId);
      const currentTitle = chatMember.custom_title || '';

      if (activeBadge) {
        const newTitle = `${activeBadge.badge_icon} ${activeBadge.badge_title}`;
        // Hanya update jika title berbeda, untuk menghindari panggilan API yang tidak perlu
        if (currentTitle !== newTitle) {
          // Telegraf: ctx.setChatAdministratorCustomTitle(userId, title) - chat id diisi otomatis
          await ctx.setChatAdministratorCustomTitle(userId, newTitle);
          console.log(`🎖️ Badge '${newTitle}' diterapkan untuk user ${userId} di chat ${chatId}.`);
        }
      } else {
        // Jika tidak ada badge aktif tapi ada custom title, hapus
        if (currentTitle !== '') {
          await ctx.setChatAdministratorCustomTitle(userId, '');
          console.log(`🚫 Badge dihapus untuk user ${userId} di chat ${chatId}.`);
        }
      }
    } catch (error) {
      // Seringkali error karena bot tidak punya hak admin atau pengguna bukan admin.
      // Kita bisa abaikan error ini di log agar tidak berisik.
      if (error.code !== 400 && error.code !== 403) {
        console.error(`❌ Gagal menerapkan badge untuk user ${userId}:`, error.description || error.message);
      }
    }

    return next();
  };
}

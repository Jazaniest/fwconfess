/**
 * Alur input teks bot (menfess, edit origin, registrasi, pembuatan daget): pada satu waktu hanya satu
 * yang boleh aktif per user. Memulai alur baru membatalkan yang lain ("yang terakhir menang"), perintah
 * "/..." membatalkan alur yang tertinggal, dan alur yang dibiarkan lebih dari FLOW_TTL_MS kedaluwarsa.
 *
 * Tanpa ini, satu tombol "Kirim Menfess" yang ditinggalkan membuat teks apa pun yang diketik user
 * berhari-hari kemudian (mis. judul daget, origin, balasan lain) terbit sebagai menfess publik.
 */

/** Edit origin yang sedang menunggu teks, per user id (state global karena kunci = user, bukan sesi). */
export const pendingOriginEdit = new Map();

export const FLOW_TTL_MS = 10 * 60 * 1000;

export const FLOWS = ['confess', 'origin', 'register', 'daget'];

/** Batalkan semua alur teks user ini, kecuali `except`. */
export function clearTextFlows(ctx, except = null) {
  const s = ctx.session;
  if (s) {
    if (except !== 'confess') {
      delete s.isWritingConfession;
      delete s.confessionUser;
    }
    if (except !== 'register' && s.registration && !s.registration.done) delete s.registration;
    if (except !== 'daget') s.daget = null;
  }
  if (except !== 'origin' && ctx.from) pendingOriginEdit.delete(ctx.from.id);
  if (s && (!except || s.textFlow?.name !== except)) delete s.textFlow;
}

/** Tandai `name` sebagai satu-satunya alur aktif (membatalkan alur lain) dan mulai hitung kedaluwarsa. */
export function startFlow(ctx, name) {
  clearTextFlows(ctx, name);
  if (ctx.session) ctx.session.textFlow = { name, at: Date.now() };
}

/** Batalkan alur yang sudah lewat FLOW_TTL_MS. Mengembalikan true bila ada yang dibatalkan. */
export function expireStaleFlow(ctx, now = Date.now()) {
  const flow = ctx.session?.textFlow;
  if (!flow) return false;
  if (now - flow.at <= FLOW_TTL_MS) return false;
  clearTextFlows(ctx);
  return true;
}

/** Middleware Telegraf: kedaluwarsa + pembatalan oleh perintah, dijalankan sebelum handler teks. */
export function flowGuard() {
  return (ctx, next) => {
    const text = ctx.message?.text;
    if (typeof text === 'string') {
      expireStaleFlow(ctx);
      // Perintah ("/start", "/profile", ...) berarti user berpindah urusan. /cancel ditangani handler-nya
      // sendiri (membatalkan semua alur dan memberi tahu user).
      const isCommand = ctx.message.entities?.some((e) => e.type === 'bot_command' && e.offset === 0);
      if (isCommand && !/^\/cancel(@\w+)?(\s|$)/i.test(text)) clearTextFlows(ctx);
    }
    return next();
  };
}

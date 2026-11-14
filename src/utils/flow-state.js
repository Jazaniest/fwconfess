/**
 * Alur input teks bot (menfess, edit origin, registrasi, pembuatan daget): pada satu waktu hanya satu
 * yang boleh aktif per user. Memulai alur baru membatalkan yang lain ("yang terakhir menang"), perintah
 * "/..." membatalkan alur yang tertinggal, dan alur yang dibiarkan lebih dari FLOW_TTL_MS kedaluwarsa.
 *
 * Tanpa ini, satu tombol "Kirim Menfess" yang ditinggalkan membuat teks apa pun yang diketik user
 * berhari-hari kemudian (mis. judul daget, origin, balasan lain) terbit sebagai menfess publik.
 */

/**
 * Edit origin yang sedang menunggu teks. Disimpan di sesi (ctx.session.originEdit) sehingga ikut
 * tersimpan di MySQL dan bertahan saat bot restart.
 */
export const isEditingOrigin = (ctx) => ctx.session?.originEdit === true;
export function setEditingOrigin(ctx) {
  if (ctx.session) ctx.session.originEdit = true;
}
export function clearOriginEdit(ctx) {
  if (ctx.session) delete ctx.session.originEdit;
}

export const FLOW_TTL_MS = 10 * 60 * 1000;

export const FLOWS = ['confess', 'origin', 'register', 'daget', 'admin'];

/** Batalkan semua alur teks user ini, kecuali `except`. */
export function clearTextFlows(ctx, except = null) {
  const s = ctx.session;
  if (s) {
    if (except !== 'confess') {
      delete s.isWritingConfession;
      delete s.confessionUser;
    }
    if (except !== 'register' && s.registration && !s.registration.done) delete s.registration;
    if (except !== 'daget') delete s.daget;
    if (except !== 'origin') delete s.originEdit;
    if (except !== 'admin') {
      delete s.adminInput;
      delete s.adminBroadcast;
    }
  }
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

/**
 * Input teks panel admin bot (ban, setelan, rank, cari user, ...) disimpan di sesi sebagai
 * ctx.session.adminInput = { state, at }. Antarmuka mirip Map (get/has/set/delete) agar handler lama
 * tetap bisa dipakai; kunci user diabaikan karena sesi sudah per user.
 * Menyimpan state = memulai alur 'admin' (membatalkan alur lain); kedaluwarsa setelah FLOW_TTL_MS tanpa aktivitas.
 */
export function adminInput(ctx) {
  const s = ctx.session;
  const read = () => {
    const entry = s?.adminInput;
    if (!entry) return undefined;
    if (Date.now() - entry.at > FLOW_TTL_MS) {
      delete s.adminInput;
      return undefined;
    }
    return entry.state;
  };
  return {
    get: () => read(),
    has: () => read() !== undefined,
    set(_userId, state) {
      if (!s) return this;
      startFlow(ctx, 'admin');
      delete s.adminBroadcast;
      s.adminInput = { state, at: Date.now() };
      return this;
    },
    delete() {
      if (s) delete s.adminInput;
      return true;
    },
  };
}

/**
 * Buang sisa alur yang sudah selesai (registrasi `done`, penanda `textFlow` tanpa alur aktif) agar sesi
 * kembali kosong ({}) dan tidak menyisakan baris di tabel bot_sessions.
 */
export function pruneFinishedFlows(ctx) {
  const s = ctx.session;
  if (!s) return;
  if (s.registration?.done) delete s.registration;
  if (s.textFlow && !(s.isWritingConfession || s.registration || s.daget || s.originEdit || s.adminInput || s.adminBroadcast)) delete s.textFlow;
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
    return Promise.resolve(next()).finally(() => pruneFinishedFlows(ctx));
  };
}

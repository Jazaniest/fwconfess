/**
 * Penyimpanan sesi di MySQL (tabel `bot_sessions`) untuk:
 *  - sesi bot Telegram (Telegraf `session({ store })`): alur teks setengah jalan (menfess, registrasi,
 *    edit origin, pembuatan daget) tidak hilang saat bot restart;
 *  - sesi panel admin web (express-session): admin tidak perlu login ulang setelah restart.
 *
 * Perilaku penting:
 *  - Hanya chat PRIVAT yang disimpan di DB (kunci Telegraf "userId:chatId" dengan userId == chatId).
 *    Sesi dari grup/channel hanya di memori terbatas, agar tiap pesan di grup tidak memicu query.
 *  - Tulis tanpa perubahan dilewati; sesi kosong ({}) tidak disimpan (dan baris lama dihapus).
 *  - Sesi kedaluwarsa (TTL) tidak dibaca; baris basi dibersihkan berkala (cleanupExpiredSessions).
 *  - Bila DB bermasalah (tabel belum dibuat, koneksi putus), store jatuh ke memori dan memberi peringatan
 *    (maksimal 1x/menit): bot tetap jalan, hanya tanpa ketahanan terhadap restart.
 */
import session from 'express-session';
import * as defaultRepo from '../repositories/session.repo.js';
import { logger } from './logger.js';

export const TG_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 hari (alur teks punya TTL sendiri 10 menit)
export const WEB_SESSION_TTL_MS = 8 * 60 * 60 * 1000;
export const SESSION_REFRESH_MS = 5 * 60 * 1000; // perpanjang kedaluwarsa di DB paling sering sekali per 5 menit
export const MAX_CACHED_SESSIONS = 5000;
const WARN_EVERY_MS = 60 * 1000;

/** Kunci Telegraf bawaan "fromId:chatId": chat privat jika keduanya sama. */
export function isPrivateSessionKey(key) {
  const [from, chat] = String(key).split(':');
  return from !== '' && from === chat;
}

export class MysqlSessionStore {
  /**
   * @param {object} opts
   * @param {'tg'|'web'} opts.scope
   * @param {number} opts.ttlMs
   * @param {object} [opts.repo]
   * @param {() => number} [opts.now]
   * @param {(key: string) => boolean} [opts.persistKey]  false = hanya di memori
   * @param {number} [opts.maxEntries]
   * @param {Console} [opts.log]
   */
  constructor({ scope, ttlMs, repo = defaultRepo, now = Date.now, persistKey = () => true, maxEntries = MAX_CACHED_SESSIONS, log = console }) {
    this.scope = scope;
    this.ttlMs = ttlMs;
    this.repo = repo;
    this.now = now;
    this.persistKey = persistKey;
    this.maxEntries = maxEntries;
    this.log = log;
    /** key -> { json: string|null, expiresAt }  (apa yang terakhir diketahui ada di DB; json null = tidak ada) */
    this.known = new Map();
    /** key -> { json, expiresAt }  (sesi non-persisten, atau data yang gagal ditulis ke DB) */
    this.memory = new Map();
    this.lastWarnAt = 0;
  }

  // ---- antarmuka Telegraf: get / set / delete ----

  async get(key) {
    const mem = this.memGet(key);
    if (mem !== undefined) return mem;
    if (!this.persistKey(key)) return undefined;
    try {
      const row = await this.repo.getSession(this.scope, key, this.now());
      if (!row) {
        this.remember(key, null, 0);
        return undefined;
      }
      let value;
      try {
        value = JSON.parse(row.data);
      } catch {
        this.log.warn(`⚠️ Sesi ${this.scope}:${key} rusak (bukan JSON), diabaikan.`);
        this.remember(key, null, 0);
        return undefined;
      }
      this.remember(key, row.data, row.expiresAt);
      return value;
    } catch (err) {
      this.warn(err);
      return undefined;
    }
  }

  async set(key, value, ttlMs = this.ttlMs) {
    const json = JSON.stringify(value ?? {});
    const now = this.now();
    const expiresAt = now + ttlMs;

    if (!this.persistKey(key)) {
      if (json === '{}') this.memory.delete(key);
      else this.memPut(key, json, expiresAt);
      return;
    }

    const known = this.known.get(key);
    if (json === '{}') {
      if (known && known.json === null && !this.memory.has(key)) return; // memang belum ada di DB
      return this.delete(key);
    }
    if (known && known.json === json && !this.memory.has(key)) {
      // tidak berubah: hanya perpanjang masa berlaku bila sudah lama
      if (known.expiresAt - now > ttlMs - SESSION_REFRESH_MS) return;
      return this.touch(key, ttlMs);
    }
    try {
      await this.repo.saveSession(this.scope, key, json, expiresAt, now);
      this.memory.delete(key);
      this.remember(key, json, expiresAt);
    } catch (err) {
      this.warn(err);
      this.memPut(key, json, expiresAt); // jangan hilangkan data user hanya karena DB sedang bermasalah
    }
  }

  async delete(key) {
    this.memory.delete(key);
    if (!this.persistKey(key)) return;
    try {
      await this.repo.deleteSession(this.scope, key);
      this.remember(key, null, 0);
    } catch (err) {
      this.warn(err);
      this.known.delete(key);
    }
  }

  /** Perpanjang kedaluwarsa tanpa menulis data (dipakai express-session). */
  async touch(key, ttlMs = this.ttlMs) {
    if (!this.persistKey(key)) return;
    const now = this.now();
    const known = this.known.get(key);
    if (known && known.json !== null && known.expiresAt - now > ttlMs - SESSION_REFRESH_MS) return;
    try {
      const ok = await this.repo.touchSession(this.scope, key, now + ttlMs, now);
      if (ok && known) this.remember(key, known.json, now + ttlMs);
    } catch (err) {
      this.warn(err);
    }
  }

  // ---- internal ----

  remember(key, json, expiresAt) {
    this.known.delete(key); // pindahkan ke posisi terbaru
    this.known.set(key, { json, expiresAt });
    if (this.known.size > this.maxEntries) this.known.delete(this.known.keys().next().value);
  }

  memPut(key, json, expiresAt) {
    this.memory.delete(key);
    this.memory.set(key, { json, expiresAt });
    if (this.memory.size > this.maxEntries) this.memory.delete(this.memory.keys().next().value);
  }

  memGet(key) {
    const m = this.memory.get(key);
    if (!m) return undefined;
    if (m.expiresAt <= this.now()) {
      this.memory.delete(key);
      return undefined;
    }
    return JSON.parse(m.json);
  }

  warn(err) {
    const now = this.now();
    if (now - this.lastWarnAt < WARN_EVERY_MS) return;
    this.lastWarnAt = now;
    this.log.warn(`⚠️ Penyimpanan sesi ${this.scope} di MySQL bermasalah, sementara memakai memori (jalankan "npm run db:sync" bila tabel bot_sessions belum ada): ${err?.message ?? err}`);
  }
}

/** Sisa umur sesi express (ms) dari cookie-nya; dipakai sebagai TTL baris di DB. */
function ttlFromCookie(sess, fallbackMs, now) {
  const cookie = sess?.cookie;
  let ms = fallbackMs;
  if (cookie?.expires) ms = new Date(cookie.expires).getTime() - now;
  else if (typeof cookie?.maxAge === 'number') ms = cookie.maxAge;
  return Number.isFinite(ms) && ms > 1000 ? ms : fallbackMs;
}

/** Adaptor express-session (get/set/destroy/touch dengan callback) di atas MysqlSessionStore. */
export class ExpressMysqlStore extends session.Store {
  constructor(core) {
    super();
    this.core = core;
  }

  get(sid, cb) {
    this.core.get(sid).then((s) => cb(null, s ?? null), cb);
  }

  set(sid, sess, cb = () => {}) {
    this.core.set(sid, sess, ttlFromCookie(sess, this.core.ttlMs, this.core.now())).then(() => cb(null), cb);
  }

  destroy(sid, cb = () => {}) {
    this.core.delete(sid).then(() => cb(null), cb);
  }

  touch(sid, sess, cb = () => {}) {
    this.core.touch(sid, ttlFromCookie(sess, this.core.ttlMs, this.core.now())).then(() => cb(null), cb);
  }
}

/** Store untuk `session({ store })` Telegraf. */
export function createTelegrafSessionStore(opts = {}) {
  return new MysqlSessionStore({ scope: 'tg', ttlMs: TG_SESSION_TTL_MS, persistKey: isPrivateSessionKey, ...opts });
}

/** Store untuk express-session (panel admin web). */
export function createWebSessionStore(opts = {}) {
  return new ExpressMysqlStore(new MysqlSessionStore({ scope: 'web', ttlMs: WEB_SESSION_TTL_MS, ...opts }));
}

/** Hapus baris sesi yang sudah kedaluwarsa (dijadwalkan berkala dari startBot). Tidak pernah melempar. */
const jobLog = {
  log: (msg) => logger.info(msg, { source: 'job' }),
  warn: (msg) => logger.warn(msg, { source: 'job' }),
};

export async function cleanupExpiredSessions({ repo = defaultRepo, now = Date.now, log = jobLog } = {}) {
  try {
    const n = await repo.deleteExpiredSessions(now());
    if (n > 0) log.log(`🧹 ${n} sesi kedaluwarsa dibersihkan.`);
    return n;
  } catch (err) {
    log.warn(`⚠️ Gagal membersihkan sesi kedaluwarsa: ${err.message}`);
    return 0;
  }
}

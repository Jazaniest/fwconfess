/**
 * Logger terpusat bertingkat: debug < info < warn < error < fatal.
 *
 *   logger.error('Gagal kirim', { source: 'bot', err, updateId });
 *
 * - `context.source` (bawaan 'app') dan `context.err` (Error) dikeluarkan dari context; `err` mengisi stack dan
 *   pesan menjadi "<pesan>: <err.message>".
 * - Setiap panggilan sinkron dan murah: samarkan rahasia, cetak ke konsol, beri tahu alerter (peringatan Telegram),
 *   lalu masukkan ke sink (antrean DB). Tidak pernah melempar.
 * - Tanpa configureLogger (mis. di test fitur lain) logger hanya mencetak ke konsol: tidak menyentuh DB.
 *   `installLogging()` (logging-setup.js) memasang sink DB + alerter saat bot dijalankan sungguhan.
 *
 * Kapan memakai tingkat:
 *   debug  detail diagnosis (hanya bila LOG_LEVEL=debug), mis. satu baris per update
 *   info   kejadian normal yang penting: start/stop, job selesai, menfess terbit (id menfess saja), aksi admin
 *   warn   tak terduga tapi tertangani / fitur menurun: kirim ke satu user gagal, antrean penuh, login gagal
 *   error  operasi untuk satu user/request gagal: handler melempar, error Express, unhandledRejection
 *   fatal  proses tidak bisa lanjut: uncaughtException, start gagal, polling berhenti
 */
import util from 'node:util';
import { redactText, redactValue, firstAppFrame, fingerprint } from './log-redact.js';

export const LEVELS = ['debug', 'info', 'warn', 'error', 'fatal'];
const RANK = Object.fromEntries(LEVELS.map((l, i) => [l, i]));
const MAX_MESSAGE = 1000;
const MAX_TITLE = 255;
const MAX_BLOB = 8192;

const normalizeLevel = (level) => (RANK[level] === undefined ? 'info' : level);

let state = fresh();

function fresh() {
  return { level: normalizeLevel(process.env.LOG_LEVEL), sink: null, alerter: null, out: null };
}

/**
 * Konsol untuk mencetak. Bawaan: `console` global saat itu (agar spy di test tetap melihatnya). Setelah
 * pembungkus console dipasang, logging-setup memberikan fungsi asli lewat `out` supaya tidak tercatat dua kali.
 */
const outFor = () => state.out ?? console;

/** @param {{level?: string, sink?: {push: Function, flush?: Function}|null, alerter?: {notify: Function}|null, out?: object|null}} opts */
export function configureLogger(opts = {}) {
  if ('level' in opts) state.level = normalizeLevel(opts.level);
  if ('sink' in opts) state.sink = opts.sink;
  if ('alerter' in opts) state.alerter = opts.alerter;
  if ('out' in opts) state.out = opts.out;
}

/** Kembali ke keadaan awal: konsol saja, LOG_LEVEL dari env. */
export function resetLogger() {
  state = fresh();
}

export const getLogLevel = () => state.level;
export const getAlerter = () => state.alerter;
export const isLevelEnabled = (level) => RANK[level] >= RANK[state.level];

const cut = (s, n) => (typeof s === 'string' && s.length > n ? s.slice(0, n) : s);

function buildEntry(level, { message, source, err, stack, context, callSite }) {
  const msg = cut(redactText(String(message ?? '')), MAX_MESSAGE);
  const fullStack = cut(redactText(stack ?? (err instanceof Error ? err.stack : null) ?? null), MAX_BLOB) ?? null;
  let ctx = null;
  if (context && typeof context === 'object' && Object.keys(context).length) {
    try {
      ctx = cut(JSON.stringify(redactValue(context)), MAX_BLOB);
    } catch {
      ctx = '"[context tidak bisa diserialisasi]"';
    }
  }
  const fp = RANK[level] >= RANK.warn
    ? fingerprint({ level, source, errName: err instanceof Error ? err.name : undefined, message: msg, frame: firstAppFrame(fullStack) ?? callSite ?? null })
    : null;
  return { ts: Date.now(), level, source, message: msg, title: cut(msg, MAX_TITLE), context: ctx, stack: fullStack, fingerprint: fp };
}

function print(entry) {
  const o = outFor();
  const method = entry.level === 'debug' || entry.level === 'info' ? 'log' : entry.level === 'warn' ? 'warn' : 'error';
  let line = `[${new Date(entry.ts).toISOString()}] ${entry.level.toUpperCase()} ${entry.source}: ${entry.message}`;
  if (entry.context) line += ` ${entry.context}`;
  if (entry.stack && RANK[entry.level] >= RANK.error) line += `\n${entry.stack}`;
  o[method](line);
}

function dispatch(entry, { echo }) {
  if (echo) {
    try { print(entry); } catch { /* konsol gagal: tetap simpan */ }
  }
  try { state.alerter?.notify(entry); } catch { /* peringatan gagal tidak boleh menggagalkan log */ }
  try { state.sink?.push(entry); } catch { /* idem */ }
}

function emit(level, message, context) {
  if (!isLevelEnabled(level)) return;
  try {
    const { source = 'app', err, ...rest } = context && typeof context === 'object' ? context : {};
    let msg = String(message ?? '');
    if (err !== undefined && err !== null) msg += `: ${err instanceof Error ? err.message : String(err)}`;
    dispatch(buildEntry(level, { message: msg, source, err, context: rest }), { echo: true });
  } catch {
    // Jalur terakhir: logger tidak pernah melempar ke pemanggil.
  }
}

export const logger = {
  debug: (message, context) => emit('debug', message, context),
  info: (message, context) => emit('info', message, context),
  warn: (message, context) => emit('warn', message, context),
  error: (message, context) => emit('error', message, context),
  fatal: (message, context) => emit('fatal', message, context),

  /**
   * Catat argumen console.error/console.warn lama (pembungkus console). Tidak mencetak ulang: pemanggil sudah
   * mencetak lewat konsol asli. `callSite` (frame aplikasi pemanggil) membedakan pesan sama dari tempat berbeda.
   */
  capture(level, args, { source = 'console', callSite = null } = {}) {
    if (!isLevelEnabled(level)) return;
    try {
      const list = Array.isArray(args) ? args : [args];
      const err = list.find((a) => a instanceof Error);
      const message = util.format(...list.map((a) => (a instanceof Error ? a.message : a)));
      dispatch(buildEntry(level, { message, source, err, callSite }), { echo: false });
    } catch {
      // abaikan
    }
  },
};

/** Tunggu antrean DB dan peringatan Telegram terkirim, paling lama `timeoutMs`. Tidak pernah melempar. */
export async function flushLogs(timeoutMs = 2000) {
  const { sink, alerter } = state;
  if (!sink?.flush && !alerter?.flush) return;
  let timer;
  try {
    await Promise.race([
      Promise.allSettled([
        Promise.resolve().then(() => sink?.flush?.()),
        Promise.resolve().then(() => alerter?.flush?.(timeoutMs)),
      ]),
      new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); timer.unref?.(); }),
    ]);
  } catch {
    // abaikan
  } finally {
    clearTimeout(timer);
  }
}

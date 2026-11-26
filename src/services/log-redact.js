/**
 * Log aktivitas: penyamaran rahasia dan fingerprint pengelompokan masalah.
 * Fungsi murni (tanpa DB / jaringan); dipakai logger sebelum apa pun dicetak, disimpan, atau dikirim.
 */
import crypto from 'node:crypto';

/** Env yang nilainya tidak boleh muncul di log. Nilai < 6 karakter diabaikan (agar teks biasa tidak rusak). */
export const SECRET_ENV_KEYS = [
  'BOT_TOKEN', 'TRAKTEER_WEBHOOK_SECRET', 'SESSION_SECRET', 'DB_PASSWORD',
  'AD_CALLBACK_SECRET', 'ADMIN_PASSWORD_HASH', 'ADMIN_PASSWORD',
];
const MIN_SECRET_LENGTH = 6;
const SENSITIVE_KEY = /token|secret|password|passwd|cookie|authorization|hash|csrf/i;
const MAX_DEPTH = 5;

const BOT_TOKEN_PATTERN = /\d{6,}:[A-Za-z0-9_-]{30,}/g;
const WEBHOOK_PATH_PATTERN = /\/telegraf\/[A-Za-z0-9_-]{16,}/g;

function secretPairs(env) {
  return SECRET_ENV_KEYS
    .map((key) => [key, env?.[key] == null ? '' : String(env[key])])
    .filter(([, value]) => value.length >= MIN_SECRET_LENGTH)
    .sort((a, b) => b[1].length - a[1].length); // terpanjang dulu: nilai yang memuat nilai lain diganti utuh
}

/** Samarkan rahasia di dalam teks. Bukan string = dikembalikan apa adanya. */
export function redactText(text, env = process.env) {
  if (typeof text !== 'string' || text === '') return text;
  let out = text;
  for (const [key, value] of secretPairs(env)) {
    if (out.includes(value)) out = out.split(value).join(`[REDACTED:${key}]`);
  }
  return out
    .replace(BOT_TOKEN_PATTERN, '[REDACTED:BOT_TOKEN]')
    .replace(WEBHOOK_PATH_PATTERN, '/telegraf/[REDACTED]');
}

/**
 * Salinan aman-JSON dari nilai apa pun: objek melingkar, BigInt, Error, fungsi, dan kedalaman berlebih tidak
 * membuat JSON.stringify melempar. Kunci sensitif diganti '[REDACTED]', string disamarkan dengan redactText.
 */
export function redactValue(value, env = process.env) {
  const seen = new WeakSet();
  const walk = (v, depth) => {
    if (typeof v === 'string') return redactText(v, env);
    if (typeof v === 'bigint') return v.toString();
    if (typeof v === 'function' || typeof v === 'symbol') return undefined;
    if (v === null || typeof v !== 'object') return v;
    if (seen.has(v)) return '[Circular]';
    if (depth > MAX_DEPTH) return '[Depth]';
    seen.add(v);
    try {
      if (v instanceof Error) {
        return { name: v.name, message: redactText(String(v.message ?? ''), env) };
      }
      if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
      if (Array.isArray(v)) return v.map((item) => { const r = walk(item, depth + 1); return r === undefined ? null : r; });
      const out = {};
      for (const [key, item] of Object.entries(v)) {
        if (SENSITIVE_KEY.test(key)) { out[key] = '[REDACTED]'; continue; }
        const r = walk(item, depth + 1);
        if (r !== undefined) out[key] = r;
      }
      return out;
    } finally {
      seen.delete(v); // hanya leluhur yang dihitung melingkar; objek yang sama di dua cabang tetap disalin
    }
  };
  return walk(value, 0);
}

/** Bentuk pesan untuk pengelompokan: angka -> N, hex panjang -> X, isi tanda kutip -> "…". */
export function normalizeMessage(message) {
  return String(message ?? '')
    .replace(/"[^"]*"|'[^']*'|`[^`]*`/g, '"…"')
    .replace(/\b[0-9a-f]{8,}\b/gi, (m) => (/[a-f]/i.test(m) ? 'X' : m))
    .replace(/\d+/g, 'N')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Frame stack pertama milik aplikasi (`src/...` atau `server.js`), sebagai `path:fungsi` tanpa nomor baris
 * (agar fingerprint tidak berubah tiap kali file diedit). Tanpa frame aplikasi -> null.
 */
export function firstAppFrame(stack) {
  if (typeof stack !== 'string') return null;
  for (const line of stack.split('\n')) {
    const m = /^\s*at\s+(?:(.+?)\s+\()?(.+?):\d+:\d+\)?\s*$/.exec(line);
    if (!m) continue;
    const file = m[2].replace(/^file:\/\/\/?/, '').replace(/\\/g, '/');
    if (file.includes('/node_modules/')) continue;
    const app = /(?:^|\/)(src\/.+|server\.js)$/.exec(file);
    if (!app) continue;
    const fn = (m[1] ?? '<anon>').replace(/^async\s+/, '');
    return `${app[1]}:${fn}`;
  }
  return null;
}

/** 16 hex pertama SHA-1. `warn` terpisah dari `error`/`fatal` (yang digabung). */
export function fingerprint({ level, source, errName, message, frame }) {
  const group = level === 'warn' ? 'warn' : 'error';
  const key = [group, source ?? '', errName ?? '', normalizeMessage(message), frame ?? ''].join('|');
  return crypto.createHash('sha1').update(key).digest('hex').slice(0, 16);
}

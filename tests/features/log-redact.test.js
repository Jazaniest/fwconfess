// Log aktivitas: penyamaran rahasia dan fingerprint pengelompokan masalah (src/services/log-redact.js).
import { describe, it, expect } from 'vitest';
import { redactText, redactValue, normalizeMessage, firstAppFrame, fingerprint } from '../../src/services/log-redact.js';

const TOKEN = '123456:ABCDEFabcdef1234567890_-xyzXYZ0987';

describe('redactText', () => {
  it('nilai env rahasia diganti', () => {
    expect(redactText(`token ${TOKEN} bocor`, { BOT_TOKEN: TOKEN })).toBe('token [REDACTED:BOT_TOKEN] bocor');
  });

  it('semua env rahasia yang dikenal disamarkan', () => {
    const env = { TRAKTEER_WEBHOOK_SECRET: 'trk-secret-1', SESSION_SECRET: 'sess-secret-2', DB_PASSWORD: 'dbpass-3', AD_CALLBACK_SECRET: 'adsecret-4' };
    const out = redactText('a trk-secret-1 b sess-secret-2 c dbpass-3 d adsecret-4', env);
    expect(out).toBe('a [REDACTED:TRAKTEER_WEBHOOK_SECRET] b [REDACTED:SESSION_SECRET] c [REDACTED:DB_PASSWORD] d [REDACTED:AD_CALLBACK_SECRET]');
  });

  it('nilai env pendek (< 6) tidak disamarkan', () => {
    expect(redactText('abc def', { SESSION_SECRET: 'abc' })).toBe('abc def');
  });

  it('token di URL', () => {
    const secret = 'a'.repeat(35);
    const out = redactText(`GET https://api.telegram.org/bot999999:${secret}/sendMessage`, {});
    expect(out).not.toContain(secret);
    expect(out).toContain('[REDACTED:BOT_TOKEN]');
  });

  it('path webhook telegraf', () => {
    expect(redactText(`POST /telegraf/${'f'.repeat(64)} 500`, {})).toBe('POST /telegraf/[REDACTED] 500');
  });

  it('bukan string: dikembalikan apa adanya', () => {
    expect(redactText(undefined, {})).toBe(undefined);
  });
});

describe('redactValue', () => {
  it('kunci sensitif', () => {
    expect(redactValue({ headers: { 'x-webhook-token': 'zz', Cookie: 'c' }, password: 'p', ok: 1 }, {}))
      .toEqual({ headers: { 'x-webhook-token': '[REDACTED]', Cookie: '[REDACTED]' }, password: '[REDACTED]', ok: 1 });
  });

  it('string di dalam objek ikut disamarkan', () => {
    expect(redactValue({ url: `x/bot${TOKEN}/y` }, { BOT_TOKEN: TOKEN })).toEqual({ url: 'x/bot[REDACTED:BOT_TOKEN]/y' });
  });

  it('melingkar, BigInt, Error, fungsi', () => {
    const a = {};
    a.self = a;
    expect(redactValue(a, {})).toEqual({ self: '[Circular]' });
    expect(redactValue({ n: 10n }, {})).toEqual({ n: '10' });
    expect(redactValue(new Error('x'), {})).toEqual({ name: 'Error', message: 'x' });
    expect(redactValue({ f: () => 1, k: 2 }, {})).toEqual({ k: 2 });
  });

  it('kedalaman > 5 dipotong', () => {
    const deep = { a: { b: { c: { d: { e: { f: { g: 1 } } } } } } };
    expect(JSON.stringify(redactValue(deep, {}))).toContain('[Depth]');
  });

  it('array dipertahankan', () => {
    expect(redactValue([1, 'x', { token: 't' }], {})).toEqual([1, 'x', { token: '[REDACTED]' }]);
  });
});

describe('normalizeMessage', () => {
  it('angka dan isi kutipan disamakan', () => {
    expect(normalizeMessage('Gagal kirim DM ke 12345: "blocked"')).toBe(normalizeMessage('Gagal kirim DM ke 678: "chat not found"'));
  });

  it('hex panjang disamakan', () => {
    expect(normalizeMessage('sesi deadbeefcafe1234 hilang')).toBe(normalizeMessage('sesi 0123456789abcdef hilang'));
  });

  it('teks berbeda tetap berbeda', () => {
    expect(normalizeMessage('Gagal kirim DM')).not.toBe(normalizeMessage('Gagal hapus pesan'));
  });
});

describe('firstAppFrame', () => {
  it('frame pertama di src/ tanpa nomor baris', () => {
    const stack = [
      'Error: boom',
      '    at Object.callApi (file:///C:/x/proj/node_modules/telegraf/lib/core/network/client.js:300:19)',
      '    at sendIt (file:///C:/x/proj/src/handlers/a.js:10:5)',
      '    at next (file:///C:/x/proj/src/bot.js:3:1)',
    ].join('\n');
    expect(firstAppFrame(stack)).toBe('src/handlers/a.js:sendIt');
  });

  it('path Windows tanpa file:// dan frame anonim', () => {
    expect(firstAppFrame('Error\n    at C:\\x\\proj\\src\\jobs\\b.js:4:2')).toBe('src/jobs/b.js:<anon>');
  });

  it('server.js dihitung milik aplikasi', () => {
    expect(firstAppFrame('Error\n    at main (file:///C:/x/proj/server.js:30:3)')).toBe('server.js:main');
  });

  it('tanpa frame aplikasi -> null', () => {
    expect(firstAppFrame('Error\n    at x (node:internal/process:1:1)')).toBe(null);
    expect(firstAppFrame(undefined)).toBe(null);
  });
});

describe('fingerprint', () => {
  const base = { level: 'error', source: 'bot', errName: 'TypeError', message: 'x of undefined', frame: 'src/a.js:f' };

  it('stabil dan 16 hex', () => {
    expect(fingerprint(base)).toBe(fingerprint({ ...base }));
    expect(fingerprint(base)).toMatch(/^[0-9a-f]{16}$/);
  });

  it('warn dan error beda kelompok; error dan fatal sama', () => {
    expect(fingerprint({ ...base, level: 'warn' })).not.toBe(fingerprint(base));
    expect(fingerprint({ ...base, level: 'fatal' })).toBe(fingerprint(base));
  });

  it('angka di pesan tidak memecah kelompok; source dan frame memecah', () => {
    expect(fingerprint({ ...base, message: 'user 1 gagal' })).toBe(fingerprint({ ...base, message: 'user 2 gagal' }));
    expect(fingerprint({ ...base, source: 'http' })).not.toBe(fingerprint(base));
    expect(fingerprint({ ...base, frame: 'src/b.js:g' })).not.toBe(fingerprint(base));
  });
});

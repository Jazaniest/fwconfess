// Validasi variabel lingkungan (src/config/env.js) + kelengkapan .env.example terhadap kode.
import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcrypt';
import { describe, it, expect, vi } from 'vitest';
import { validateEnv, assertEnv } from '../../src/config/env.js';

const HASH = bcrypt.hashSync('rahasia', 4);

/** Env lengkap & valid (bukan env proses, supaya test tidak bergantung pada .env mesin ini). */
const good = (over = {}) => ({
  BOT_TOKEN: '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw',
  ADMIN_ID: '999000',
  TARGET_CHANNEL_ID: '-1001234567890',
  DISCUSSION_GROUP_ID: '-1009876543210',
  DB_HOST: 'localhost',
  DB_USER: 'root',
  DB_NAME: 'menfess_bot',
  TRAKTEER_URL: 'https://trakteer.id/contoh/tip',
  TRAKTEER_WEBHOOK_SECRET: 'rahasia-webhook',
  SESSION_SECRET: 'x'.repeat(32),
  ADMIN_USERNAME: 'admin',
  ADMIN_PASSWORD_HASH: HASH,
  ...over,
});
const without = (...keys) => Object.fromEntries(Object.entries(good()).filter(([k]) => !keys.includes(k)));
const errorsOf = (env) => validateEnv(env).errors;
const warningsOf = (env) => validateEnv(env).warnings;

describe('validateEnv: wajib', () => {
  it('env lengkap: tanpa error dan tanpa peringatan', () => {
    expect(validateEnv(good())).toEqual({ errors: [], warnings: [] });
  });

  it.each(['BOT_TOKEN', 'ADMIN_ID', 'TARGET_CHANNEL_ID', 'DISCUSSION_GROUP_ID', 'DB_HOST', 'DB_USER', 'DB_NAME'])('%s kosong/hilang: error menyebut nama variabel', (key) => {
    for (const env of [without(key), good({ [key]: '' }), good({ [key]: '   ' })]) {
      const e = errorsOf(env);
      expect(e).toHaveLength(1);
      expect(e[0]).toContain(`${key} belum diisi`);
    }
  });

  it('semua masalah dilaporkan sekaligus (bukan satu per satu)', () => {
    const e = errorsOf({});
    expect(e.length).toBeGreaterThanOrEqual(7);
  });

  it.each([
    ['BOT_TOKEN', 'bukan-token'],
    ['BOT_TOKEN', '123456:'],
    ['ADMIN_ID', '@admin'],
    ['ADMIN_ID', '-5'],
    ['TARGET_CHANNEL_ID', '@namachannel'],
    ['TARGET_CHANNEL_ID', '-123456'], // bukan format -100...
    ['TARGET_CHANNEL_ID', '1001234567890'],
    ['DISCUSSION_GROUP_ID', 'grupku'],
  ])('%s=%j: format salah ditolak', (key, value) => {
    const e = errorsOf(good({ [key]: value }));
    expect(e).toHaveLength(1);
    expect(e[0]).toContain(`${key} formatnya salah`);
  });

  it('grup diskusi lama (id negatif tanpa -100) diterima', () => {
    expect(errorsOf(good({ DISCUSSION_GROUP_ID: '-123456789' }))).toEqual([]);
  });

  it('NODE_ENV=test: DB_NAME tidak wajib (test selalu memakai menfess_bot_test)', () => {
    expect(errorsOf({ ...without('DB_NAME'), NODE_ENV: 'test' })).toEqual([]);
    expect(errorsOf({ ...without('DB_NAME'), NODE_ENV: 'production' })).toHaveLength(1);
  });

  it('nilai variabel tidak pernah muncul di pesan (token/secret tidak bocor)', () => {
    const env = good({ BOT_TOKEN: 'token-rahasia-salah-format', TARGET_CHANNEL_ID: 'kanal-rahasia' });
    const all = [...errorsOf(env), ...warningsOf(env)].join('\n');
    expect(all).not.toContain('token-rahasia-salah-format');
    expect(all).not.toContain('kanal-rahasia');
  });

  describe('PORT, DB_PORT, BOT_MODE', () => {
    it.each([['abc'], ['-1'], ['70000'], ['3000.5']])('PORT %j ditolak', (v) => {
      expect(errorsOf(good({ PORT: v }))[0]).toContain('PORT');
    });
    it.each([['0'], ['3000'], ['65535']])('PORT %j diterima', (v) => {
      expect(errorsOf(good({ PORT: v }))).toEqual([]);
    });
    it('DB_PORT bukan angka: peringatan', () => {
      expect(warningsOf(good({ DB_PORT: 'abc' })).join()).toContain('DB_PORT');
    });
    it('BOT_MODE tidak dikenal: error; polling/webhook/kosong diterima', () => {
      expect(errorsOf(good({ BOT_MODE: 'long-polling' }))[0]).toContain('BOT_MODE');
      expect(errorsOf(good({ BOT_MODE: 'polling' }))).toEqual([]);
      expect(errorsOf(good({ BOT_MODE: '' }))).toEqual([]);
    });
    it('mode webhook butuh BOT_WEBHOOK_URL https', () => {
      expect(errorsOf(good({ BOT_MODE: 'webhook' }))[0]).toContain('BOT_WEBHOOK_URL belum diisi');
      expect(errorsOf(good({ BOT_MODE: 'webhook', BOT_WEBHOOK_URL: 'http://bot.contoh.id' }))[0]).toContain('https');
      expect(errorsOf(good({ BOT_MODE: 'webhook', BOT_WEBHOOK_URL: 'bukan url' }))[0]).toContain('https');
      expect(errorsOf(good({ BOT_MODE: 'webhook', BOT_WEBHOOK_URL: 'https://bot.contoh.id' }))).toEqual([]);
    });
    it('BOT_WEBHOOK_URL tidak diperiksa pada mode polling', () => {
      expect(errorsOf(good({ BOT_MODE: 'polling', BOT_WEBHOOK_URL: 'ngawur' }))).toEqual([]);
    });
  });
});

describe('validateEnv: peringatan', () => {
  it('tanpa TRAKTEER_WEBHOOK_SECRET: peringatan webhook menolak semua request', () => {
    const w = warningsOf(without('TRAKTEER_WEBHOOK_SECRET'));
    expect(w).toHaveLength(1);
    expect(w[0]).toMatch(/menolak SEMUA request/);
  });

  it('TRAKTEER_URL kosong atau tidak valid: peringatan tombol bayar', () => {
    expect(warningsOf(without('TRAKTEER_URL')).join()).toMatch(/TRAKTEER_URL belum diisi/);
    expect(warningsOf(good({ TRAKTEER_URL: 'bukan-url' })).join()).toMatch(/bukan URL yang valid/);
    expect(warningsOf(good({ TRAKTEER_URL: 'ftp://x' })).join()).toMatch(/bukan URL yang valid/);
  });

  it('SESSION_SECRET hilang atau pendek', () => {
    expect(warningsOf(without('SESSION_SECRET')).join()).toMatch(/SESSION_SECRET belum diisi/);
    expect(warningsOf(good({ SESSION_SECRET: 'pendek' })).join()).toMatch(/terlalu pendek/);
  });

  describe('login admin web', () => {
    it('hash hilang: peringatan; jika ADMIN_PASSWORD teks biasa ada -> petunjuk membuat hash dan menghapusnya', () => {
      const w = warningsOf({ ...without('ADMIN_PASSWORD_HASH'), ADMIN_PASSWORD: 'polos' });
      expect(w).toHaveLength(1);
      expect(w[0]).toMatch(/Server configuration error/);
      expect(w[0]).toMatch(/ADMIN_PASSWORD \(teks biasa\) TIDAK dipakai/);
      expect(w[0]).toMatch(/npm run hash-password/);
      expect(w.join()).not.toContain('polos');
    });
    it('username hilang: peringatan', () => {
      expect(warningsOf(without('ADMIN_USERNAME')).join()).toMatch(/ADMIN_USERNAME/);
    });
    it('hash bukan bcrypt (mis. "$" rusak karena tak dikutip): peringatan', () => {
      expect(warningsOf(good({ ADMIN_PASSWORD_HASH: '.b/xyz' })).join()).toMatch(/bukan hash bcrypt/);
      expect(warningsOf(good({ ADMIN_PASSWORD_HASH: 'plaintext' })).join()).toMatch(/bukan hash bcrypt/);
    });
    it('hash valid + ADMIN_PASSWORD polos masih ada: peringatan hapus', () => {
      expect(warningsOf(good({ ADMIN_PASSWORD: 'polos' })).join()).toMatch(/hapus agar kata sandi tidak tersimpan polos/);
    });
  });

  describe('tonton iklan', () => {
    it('keduanya kosong: tanpa peringatan (fitur memang opsional)', () => {
      expect(warningsOf(good())).toEqual([]);
    });
    it('hanya salah satu: peringatan berpasangan', () => {
      expect(warningsOf(good({ AD_WEBSITE_URL: 'https://iklan.contoh.id' })).join()).toMatch(/berpasangan/);
      expect(warningsOf(good({ AD_CALLBACK_SECRET: 'abc' })).join()).toMatch(/berpasangan/);
    });
    it('keduanya terisi tetapi URL tidak valid', () => {
      expect(warningsOf(good({ AD_WEBSITE_URL: 'ngawur', AD_CALLBACK_SECRET: 'abc' })).join()).toMatch(/AD_WEBSITE_URL bukan URL/);
      expect(warningsOf(good({ AD_WEBSITE_URL: 'https://iklan.contoh.id', AD_CALLBACK_SECRET: 'abc' }))).toEqual([]);
    });
  });

  it('opsional bernilai salah: CHANNEL_URL/GROUP_URL/BROADCAST_DELAY_MS', () => {
    expect(warningsOf(good({ CHANNEL_URL: 'bukan url' })).join()).toMatch(/CHANNEL_URL/);
    expect(warningsOf(good({ GROUP_URL: 'bukan url' })).join()).toMatch(/GROUP_URL/);
    expect(warningsOf(good({ BROADCAST_DELAY_MS: '-5' })).join()).toMatch(/BROADCAST_DELAY_MS/);
    expect(warningsOf(good({ CHANNEL_URL: 'https://t.me/+AbC', GROUP_URL: 'https://t.me/grupku', BROADCAST_DELAY_MS: '0', TRUST_PROXY: '1' }))).toEqual([]);
  });
});

describe('assertEnv', () => {
  it('valid: mengembalikan peringatan (bila ada) tanpa melempar', () => {
    const log = { warn: vi.fn() };
    expect(assertEnv(good(), log)).toEqual([]);
    const w = assertEnv(without('SESSION_SECRET'), log);
    expect(w).toHaveLength(1);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('[env]'));
  });

  it('error: melempar satu Error berisi SEMUA masalah dan petunjuk .env.example', () => {
    const log = { warn: vi.fn() };
    expect(() => assertEnv({}, log)).toThrow(/Konfigurasi \.env tidak valid \(\d+ masalah\)/);
    try {
      assertEnv({ BOT_TOKEN: 'x' }, log);
    } catch (err) {
      expect(err.message).toContain('BOT_TOKEN formatnya salah');
      expect(err.message).toContain('ADMIN_ID belum diisi');
      expect(err.message).toContain('.env.example');
    }
  });
});

describe('.env.example', () => {
  const example = fs.readFileSync(path.resolve('.env.example'), 'utf8');
  const documented = new Set([...example.matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map((m) => m[1]));

  /** Semua variabel yang dibaca kode (process.env.X / env.X) di src, server.js, scripts. */
  function usedInCode() {
    const files = [];
    const walk = (dir) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name.endsWith('.js')) files.push(full);
      }
    };
    walk('src');
    walk('scripts');
    files.push('server.js');
    const used = new Set();
    for (const f of files) {
      for (const m of fs.readFileSync(f, 'utf8').matchAll(/(?:process\.env|[^A-Za-z.]env)\.([A-Z][A-Z0-9_]+)/g)) used.add(m[1]);
    }
    return used;
  }

  it('memuat SEMUA variabel yang dibaca kode', () => {
    // NODE_ENV: standar Node. ADMIN_PASSWORD: hanya DIDETEKSI oleh validator sebagai sisa lama (sengaja tidak didokumentasikan).
    const IGNORED = new Set(['NODE_ENV', 'ADMIN_PASSWORD']);
    const missing = [...usedInCode()].filter((k) => !IGNORED.has(k) && !documented.has(k));
    expect(missing).toEqual([]);
  });

  it('tidak memuat variabel yang tidak dibaca kode (mencegah dokumentasi menyesatkan)', () => {
    const used = usedInCode();
    const stale = [...documented].filter((k) => !used.has(k));
    expect(stale).toEqual([]);
  });

  it('tidak berisi rahasia sungguhan (nilai kosong atau contoh)', () => {
    for (const m of example.matchAll(/^([A-Z][A-Z0-9_]*)=(.*)$/gm)) {
      const [, key, value] = m;
      expect(value, key).not.toMatch(/^\d+:[\w-]{20,}$/); // bentuk token bot
      expect(value, key).not.toMatch(/^\$2[aby]\$/);       // hash bcrypt
    }
  });

  it('contoh bawaan: .env.example apa adanya gagal validasi hanya karena kolom wajib kosong', () => {
    const env = Object.fromEntries([...example.matchAll(/^([A-Z][A-Z0-9_]*)=(.*)$/gm)].map((m) => [m[1], m[2]]));
    const e = validateEnv(env).errors;
    expect(e.map((x) => x.split(' ')[0]).sort()).toEqual(['ADMIN_ID', 'BOT_TOKEN', 'DB_USER', 'DISCUSSION_GROUP_ID', 'TARGET_CHANNEL_ID']);
  });
});

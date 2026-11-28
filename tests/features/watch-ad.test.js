// Fitur P2: Tonton iklan (/tontoniklan) + webhook selesai (/webhook/iklan-selesai) -> saldo menfess gratis.
// Memakai kode asli + MySQL test; Telegram di-stub. Situs iklan eksternal tidak ada (hanya memanggil webhook).
import express from 'express';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import watchAdCommand from '../../src/commands/watchAd.js';
import { createAdWebhookRouter } from '../../src/routes/adWebhook.js';
import * as AdRepo from '../../src/repositories/ad.repo.js';
import { configService } from '../../src/services/config.service.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { command, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const U = 111111;
const SECRET = 'ad-secret-test';
const TABLES = ['users', 'ad_view_tokens', 'ad_view_history', 'bot_config'];
const q = async (sql, params = []) => (await db.query(sql, params))[0];
const freeBalance = async (id = U) => (await q('SELECT free_menfess_balance AS b FROM users WHERE telegram_id = ?', [id]))[0].b;
const tokens = () => q('SELECT token, user_id, status FROM ad_view_tokens ORDER BY id');
const history = (id = U) => q('SELECT * FROM ad_view_history WHERE user_id = ?', [id]);
const setCfg = (key, value) => configService.set(key, value);
const lastSent = (bot) => bot.callsTo('sendMessage').at(-1)?.payload;

const realEnv = { url: process.env.AD_WEBSITE_URL, secret: process.env.AD_CALLBACK_SECRET };

/** Minta link lewat command, kembalikan token dari URL tombol. */
async function requestToken(bot, userId = U) {
  await sendUpdate(bot, command('tontoniklan', '', { userId }));
  const url = lastSent(bot).reply_markup?.inline_keyboard?.[0]?.[0]?.url;
  return url ? new URL(url).searchParams.get('token') : null;
}

describe('fitur tonton iklan', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env.AD_WEBSITE_URL = 'https://iklan.example.test/tonton';
    process.env.AD_CALLBACK_SECRET = SECRET;
    await resetDb(TABLES);
    await configService.init();
    await setCfg('feature_watch_ad_enabled', '1');
    await setCfg('ads_watch_daily_limit', '3');
    await seedUser({ telegram_id: U, username: 'tono' });
  });
  afterEach(() => {
    process.env.AD_WEBSITE_URL = realEnv.url;
    process.env.AD_CALLBACK_SECRET = realEnv.secret;
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await setCfg('feature_watch_ad_enabled', '0');
    await setCfg('ads_watch_daily_limit', '3');
    await closeDb();
  });

  describe('/tontoniklan', () => {
    const makeBot = () => {
      const bot = createTestBot();
      watchAdCommand(bot);
      return bot;
    };

    it('membuat token pending (berlaku ~10 menit) dan mengirim tombol URL berisi token', async () => {
      const bot = makeBot();
      const token = await requestToken(bot);
      expect(token).toMatch(/^[0-9a-f]{40}$/);
      const rows = await tokens();
      expect(rows).toEqual([{ token, user_id: U, status: 'pending' }]);
      const [exp] = await q('SELECT TIMESTAMPDIFF(MINUTE, NOW(), expires_at) AS m FROM ad_view_tokens');
      expect(exp.m).toBeGreaterThanOrEqual(9);
      expect(exp.m).toBeLessThanOrEqual(10);
      const url = new URL(lastSent(bot).reply_markup.inline_keyboard[0][0].url);
      expect(url.origin + url.pathname).toBe('https://iklan.example.test/tonton');
    });

    it('token tidak muncul di log', async () => {
      const bot = makeBot();
      const token = await requestToken(bot);
      const logged = console.log.mock.calls.flat().join(' ');
      expect(logged).not.toContain(token);
    });

    it('setiap permintaan menghasilkan token berbeda', async () => {
      const bot = makeBot();
      const a = await requestToken(bot);
      const b = await requestToken(bot);
      expect(a).not.toBe(b);
    });

    it('AD_WEBSITE_URL sudah punya query: token ditambahkan dengan benar', async () => {
      process.env.AD_WEBSITE_URL = 'https://iklan.example.test/tonton?campaign=a';
      const bot = makeBot();
      const token = await requestToken(bot);
      const url = new URL(lastSent(bot).reply_markup.inline_keyboard[0][0].url);
      expect(url.searchParams.get('campaign')).toBe('a');
      expect(url.searchParams.get('token')).toBe(token);
    });

    it.each([[undefined], ['bukan-url'], ['']])('AD_WEBSITE_URL=%j: pesan konfigurasi, tanpa token tersimpan', async (value) => {
      if (value === undefined) delete process.env.AD_WEBSITE_URL;
      else process.env.AD_WEBSITE_URL = value;
      const bot = makeBot();
      await sendUpdate(bot, command('tontoniklan'));
      expect(lastSent(bot).text).toMatch(/kesalahan konfigurasi/);
      expect(await tokens()).toHaveLength(0);
      expect(bot.errors).toHaveLength(0);
    });

    it('tombol menu "Menfess Gratis" (btn_watch_ad) = /tontoniklan; fitur nonaktif: alert, tanpa token', async () => {
      const bot = makeBot();
      await sendUpdate(bot, callbackQuery('btn_watch_ad'));
      expect(await tokens()).toHaveLength(1);
      expect(lastSent(bot).reply_markup.inline_keyboard[0][0].url).toContain('token=');
      await setCfg('feature_watch_ad_enabled', '0');
      bot.resetCalls();
      await sendUpdate(bot, callbackQuery('btn_watch_ad'));
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
      expect(bot.callsTo('answerCallbackQuery')[0].payload.show_alert).toBe(true);
      expect(await tokens()).toHaveLength(1);
    });

    it('fitur nonaktif: pesan "tidak tersedia", tanpa token', async () => {
      await setCfg('feature_watch_ad_enabled', '0');
      const bot = makeBot();
      await sendUpdate(bot, command('tontoniklan'));
      expect(lastSent(bot).text).toMatch(/tidak tersedia/);
      expect(await tokens()).toHaveLength(0);
    });

    it('belum terdaftar: ajakan daftar, tanpa token', async () => {
      const bot = makeBot();
      await sendUpdate(bot, command('tontoniklan', '', { userId: 999999 }));
      expect(lastSent(bot).text).toMatch(/belum terdaftar/);
      expect(await tokens()).toHaveLength(0);
    });

    it('di grup ditolak', async () => {
      const bot = makeBot();
      await sendUpdate(bot, command('tontoniklan', '', { chatType: 'supergroup' }));
      expect(lastSent(bot).text).toMatch(/chat pribadi/);
      expect(await tokens()).toHaveLength(0);
    });

    it('batas harian tercapai: ditolak; tontonan kemarin tidak dihitung', async () => {
      await db.query('INSERT INTO ad_view_history (user_id, viewed_at) VALUES (?, NOW() - INTERVAL 1 DAY)', [U]);
      for (let i = 0; i < 3; i++) await db.query('INSERT INTO ad_view_history (user_id) VALUES (?)', [U]);
      const bot = makeBot();
      await sendUpdate(bot, command('tontoniklan'));
      expect(lastSent(bot).text).toMatch(/batas harian \(3x\)/);
      expect(await tokens()).toHaveLength(0);
    });

    it('batas harian 2 sisa 1: masih boleh', async () => {
      await setCfg('ads_watch_daily_limit', '2');
      await db.query('INSERT INTO ad_view_history (user_id) VALUES (?)', [U]);
      const bot = makeBot();
      expect(await requestToken(bot)).toBeTruthy();
    });

    it.each([['abc'], ['-5'], ['']])('config batas rusak (%j): memakai default 3', async (val) => {
      configService.cache.set('ads_watch_daily_limit', val);
      for (let i = 0; i < 3; i++) await db.query('INSERT INTO ad_view_history (user_id) VALUES (?)', [U]);
      const bot = makeBot();
      await sendUpdate(bot, command('tontoniklan'));
      expect(lastSent(bot).text).toMatch(/batas harian \(3x\)/);
    });

    it('error DB: pesan error, tidak melempar', async () => {
      const spy = vi.spyOn(AdRepo, 'createViewToken').mockRejectedValueOnce(new Error('db down'));
      const bot = makeBot();
      await sendUpdate(bot, command('tontoniklan'));
      expect(lastSent(bot).text).toMatch(/Terjadi kesalahan/);
      spy.mockRestore();
    });
  });

  describe('webhook /webhook/iklan-selesai', () => {
    const makeApp = (botOpts) => {
      const bot = createTestBot(botOpts);
      watchAdCommand(bot);
      const app = express();
      app.use('/webhook', createAdWebhookRouter(bot));
      return { app, bot };
    };
    const claim = (app, body) => request(app).post('/webhook/iklan-selesai').send(body);
    const good = (token) => ({ token, secret: SECRET });

    it('happy path: saldo +1, token claimed, riwayat tercatat, user diberi tahu', async () => {
      const { app, bot } = makeApp();
      const token = await requestToken(bot);
      bot.resetCalls();
      const res = await claim(app, good(token));
      expect(res.status).toBe(200);
      expect(await freeBalance()).toBe(1);
      expect((await tokens())[0].status).toBe('claimed');
      expect(await history()).toHaveLength(1);
      await vi.waitFor(() => expect(lastSent(bot).text).toMatch(/1 menfess gratis/));
    });

    it('klaim ulang token yang sama: 409, saldo tetap 1', async () => {
      const { app, bot } = makeApp();
      const token = await requestToken(bot);
      await claim(app, good(token));
      const res = await claim(app, good(token));
      expect(res.status).toBe(409);
      expect(await freeBalance()).toBe(1);
      expect(await history()).toHaveLength(1);
    });

    it('klaim bersamaan token yang sama: hanya satu berhasil', async () => {
      const { app, bot } = makeApp();
      const token = await requestToken(bot);
      const results = await Promise.all([claim(app, good(token)), claim(app, good(token)), claim(app, good(token))]);
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(await freeBalance()).toBe(1);
    });

    describe('autentikasi', () => {
      it.each([
        ['secret salah', { secret: 'salah' }],
        ['tanpa secret', { secret: undefined }],
        ['secret bukan string', { secret: 123 }],
      ])('%s: 401, tidak ada hadiah', async (_n, over) => {
        const { app, bot } = makeApp();
        const token = await requestToken(bot);
        const res = await claim(app, { ...good(token), ...over });
        expect(res.status).toBe(401);
        expect(await freeBalance()).toBe(0);
        expect((await tokens())[0].status).toBe('pending');
      });

      it('AD_CALLBACK_SECRET tidak diset: semua ditolak (fail closed), termasuk secret kosong', async () => {
        const { app, bot } = makeApp();
        const token = await requestToken(bot);
        delete process.env.AD_CALLBACK_SECRET;
        expect((await claim(app, { token, secret: '' })).status).toBe(401);
        expect((await claim(app, { token })).status).toBe(401);
        expect(await freeBalance()).toBe(0);
      });

      it('tanpa body JSON: 401 (bukan 500)', async () => {
        const { app } = makeApp();
        const res = await request(app).post('/webhook/iklan-selesai');
        expect(res.status).toBe(401);
      });
    });

    describe('token tidak valid', () => {
      it.each([
        ['tanpa token', {}],
        ['token objek (mencoba injeksi)', { token: { $ne: 1 } }],
        ['token array', { token: ['a'] }],
        ['token angka', { token: 123 }],
        ['token berisi karakter aneh', { token: "x' OR '1'='1" }],
        ['token terlalu panjang', { token: 'a'.repeat(65) }],
      ])('%s: 400', async (_n, over) => {
        const { app } = makeApp();
        const res = await claim(app, { secret: SECRET, ...over });
        expect(res.status).toBe(400);
        expect(console.error).not.toHaveBeenCalled();
      });

      it('token tidak dikenal: 404', async () => {
        const { app } = makeApp();
        expect((await claim(app, good('ab12'))).status).toBe(404);
      });

      it('token kedaluwarsa: 404, tidak ada hadiah', async () => {
        const { app, bot } = makeApp();
        const token = await requestToken(bot);
        await db.query('UPDATE ad_view_tokens SET expires_at = NOW() - INTERVAL 1 MINUTE');
        expect((await claim(app, good(token))).status).toBe(404);
        expect(await freeBalance()).toBe(0);
      });

      it('user sudah dihapus: 404, tidak ada hadiah, token tetap pending', async () => {
        const { app, bot } = makeApp();
        const token = await requestToken(bot);
        await db.query('SET FOREIGN_KEY_CHECKS = 0');
        await db.query('DELETE FROM users WHERE telegram_id = ?', [U]);
        await db.query('SET FOREIGN_KEY_CHECKS = 1');
        expect((await claim(app, good(token))).status).toBe(404);
        expect((await tokens())[0].status).toBe('pending');
      });
    });

    describe('batas harian saat klaim', () => {
      it('user sudah di batas: 429, tidak ada hadiah', async () => {
        const { app, bot } = makeApp();
        const token = await requestToken(bot);
        for (let i = 0; i < 3; i++) await db.query('INSERT INTO ad_view_history (user_id) VALUES (?)', [U]);
        const res = await claim(app, good(token));
        expect(res.status).toBe(429);
        expect(await freeBalance()).toBe(0);
        expect((await tokens())[0].status).toBe('pending');
      });

      it('meminta banyak token sekaligus lalu mengklaim semua: hanya sebanyak batas harian yang dihadiahi', async () => {
        const { app, bot } = makeApp();
        const issued = [];
        for (let i = 0; i < 6; i++) issued.push(await requestToken(bot)); // semua lolos karena belum ada tontonan selesai
        expect(issued.every(Boolean)).toBe(true);
        const results = await Promise.all(issued.map((t) => claim(app, good(t))));
        expect(results.filter((r) => r.status === 200)).toHaveLength(3);
        expect(results.filter((r) => r.status === 429)).toHaveLength(3);
        expect(await freeBalance()).toBe(3);
        expect(await history()).toHaveLength(3);
      });

      it('batas diubah admin jadi 1 setelah token terbit: berlaku saat klaim', async () => {
        const { app, bot } = makeApp();
        const t1 = await requestToken(bot);
        const t2 = await requestToken(bot);
        await setCfg('ads_watch_daily_limit', '1');
        expect((await claim(app, good(t1))).status).toBe(200);
        expect((await claim(app, good(t2))).status).toBe(429);
      });
    });

    it('fitur dimatikan setelah token terbit: 403, tidak ada hadiah', async () => {
      const { app, bot } = makeApp();
      const token = await requestToken(bot);
      await setCfg('feature_watch_ad_enabled', '0');
      expect((await claim(app, good(token))).status).toBe(403);
      expect(await freeBalance()).toBe(0);
    });

    it('atomik: gagal mencatat riwayat -> saldo & status token dikembalikan, 500', async () => {
      const { app, bot } = makeApp();
      const token = await requestToken(bot);
      const spy = vi.spyOn(AdRepo, 'recordView').mockRejectedValueOnce(new Error('disk full'));
      const res = await claim(app, good(token));
      expect(res.status).toBe(500);
      expect(await freeBalance()).toBe(0);
      expect((await tokens())[0].status).toBe('pending');
      spy.mockRestore();
      // setelah pulih, klaim yang sama bisa dicoba lagi
      expect((await claim(app, good(token))).status).toBe(200);
      expect(await freeBalance()).toBe(1);
    });

    it('notifikasi Telegram gagal: hadiah tetap diberikan, 200', async () => {
      const { app, bot } = makeApp({ responses: { sendMessage: () => { throw new Error('blocked'); } } });
      // requestToken butuh sendMessage sukses; buat token langsung.
      await AdRepo.createViewToken(U, 'abc123');
      const res = await claim(app, good('abc123'));
      expect(res.status).toBe(200);
      expect(await freeBalance()).toBe(1);
      void bot;
    });

    it('saldo bertambah per tontonan: dua token berbeda -> saldo 2', async () => {
      const { app, bot } = makeApp();
      const a = await requestToken(bot);
      const b = await requestToken(bot);
      await claim(app, good(a));
      await claim(app, good(b));
      expect(await freeBalance()).toBe(2);
    });

    it('token milik user lain hanya menambah saldo pemiliknya', async () => {
      await seedUser({ telegram_id: 222222, username: 'lain' });
      const { app, bot } = makeApp();
      const token = await requestToken(bot, 222222);
      await claim(app, good(token));
      expect(await freeBalance(222222)).toBe(1);
      expect(await freeBalance(U)).toBe(0);
    });
  });
});

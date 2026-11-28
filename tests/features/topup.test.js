// Fitur P1: Saldo (/saldo) + menu top up (/topup) + kredit koin lewat webhook Trakteer (TOPUP;item;userId).
// MySQL test asli; Telegram di-stub. Format supporter_message mengikuti pembelian rank (UPGRADE;rank;userId).
import express from 'express';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import economyCommand from '../../src/commands/economy.js';
import { createPaymentRouter } from '../../src/routes/payment.js';
import { COIN_PACKAGES, buildTopupMessage, parseTopupMessage } from '../../src/utils/coin-packages.js';
import * as EconomyRepo from '../../src/repositories/economy.repo.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { command, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const USER = 111111;
const SECRET = process.env.TRAKTEER_WEBHOOK_SECRET;
const TABLES = ['users', 'user_wallets', 'coin_transactions', 'processed_payments', 'donations'];
const q = async (sql, params = []) => (await db.query(sql, params))[0];
const balance = async (id = USER) => (await EconomyRepo.getWallet(id)).balance;

const topupPayload = (over = {}) => ({
  transaction_id: 'trx-topup-1',
  supporter_message: `TOPUP;koin_10;${USER}`,
  price: 10000,
  ...over,
});

describe('saldo & top up', () => {
  const realUrl = process.env.TRAKTEER_URL;
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
    await seedUser({ telegram_id: USER });
  });
  afterEach(() => {
    process.env.TRAKTEER_URL = realUrl;
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  describe('coin-packages util', () => {
    it('build/parse bolak-balik', () => {
      expect(parseTopupMessage(buildTopupMessage('koin_50', 42))).toEqual({ item: 'koin_50', userId: 42 });
    });
    it.each([
      ['UPGRADE;vip;1'], ['TOPUP;koin_10'], ['TOPUP;koin_10;1;x'], ['TOPUP;koin_999;1'], ['TOPUP;koin_10;abc'],
      ['TOPUP;koin_10;-5'], ['TOPUP;__proto__;1'], ['TOPUP;toString;1'], [''], [null], [undefined], [123],
    ])('format salah ditolak: %j', (m) => {
      expect(parseTopupMessage(m)).toBeNull();
    });
  });

  describe('/saldo', () => {
    it('menampilkan saldo dan tombol Top Up', async () => {
      await EconomyRepo.addCoins(USER, 7.5, 'test', 'seed');
      const bot = createTestBot();
      economyCommand(bot);
      await sendUpdate(bot, command('saldo'));
      const m = bot.callsTo('sendMessage')[0].payload;
      expect(m.text).toMatch(/7\.5 koin/);
      expect(m.reply_markup.inline_keyboard[0][0].callback_data).toBe('topup');
    });

    it('saldo baru 0 untuk user tanpa dompet', async () => {
      const bot = createTestBot();
      economyCommand(bot);
      await sendUpdate(bot, command('saldo'));
      expect(bot.callsTo('sendMessage')[0].payload.text).toMatch(/0 koin/);
    });

    it('user tidak terdaftar: pesan error, tidak melempar', async () => {
      const bot = createTestBot();
      economyCommand(bot);
      await sendUpdate(bot, command('saldo', '', { userId: 999999 }));
      expect(bot.errors).toHaveLength(0);
      expect(bot.callsTo('sendMessage')).toHaveLength(1);
    });

    it('di grup ditolak', async () => {
      const bot = createTestBot();
      economyCommand(bot);
      await sendUpdate(bot, command('saldo', '', { chatType: 'supergroup' }));
      expect(bot.callsTo('sendMessage')[0].payload.text).toMatch(/chat pribadi/);
    });

    it('tombol menu "Saldo Koin" (btn_saldo) = /saldo, dengan jalan kembali ke menu utama', async () => {
      await EconomyRepo.addCoins(USER, 2, 'test', 'seed');
      const bot = createTestBot();
      economyCommand(bot);
      await sendUpdate(bot, callbackQuery('btn_saldo'));
      const m = bot.callsTo('sendMessage')[0].payload;
      expect(m.text).toMatch(/2 koin/);
      expect(m.reply_markup.inline_keyboard.flat().map((b) => b.callback_data)).toEqual(['topup', 'back_to_main']);
    });

    it('saldo_back mengedit pesan kembali ke saldo', async () => {
      const bot = createTestBot();
      economyCommand(bot);
      await sendUpdate(bot, callbackQuery('saldo_back'));
      expect(bot.callsTo('editMessageText')[0].payload.text).toMatch(/Saldoku/);
    });
  });

  describe('/topup menu', () => {
    const urls = (bot) =>
      bot.callsTo('sendMessage')[0].payload.reply_markup.inline_keyboard.flat().filter((b) => b.url).map((b) => new URL(b.url));

    it('satu tombol URL per paket: quantity = harga/1000, supporter_message TOPUP;item;userId, step=2', async () => {
      const bot = createTestBot();
      economyCommand(bot);
      await sendUpdate(bot, command('topup'));
      const list = urls(bot);
      expect(list).toHaveLength(Object.keys(COIN_PACKAGES).length);
      Object.entries(COIN_PACKAGES).forEach(([item, pkg], i) => {
        expect(list[i].origin + list[i].pathname).toBe('https://trakteer.example.test/tip');
        expect(list[i].searchParams.get('quantity')).toBe(String(pkg.price / 1000));
        expect(list[i].searchParams.get('supporter_message')).toBe(`TOPUP;${item};${USER}`);
        expect(list[i].searchParams.get('step')).toBe('2');
      });
    });

    it('tombol topup (callback) sama dengan /topup', async () => {
      const bot = createTestBot();
      economyCommand(bot);
      await sendUpdate(bot, callbackQuery('topup'));
      expect(urls(bot)).toHaveLength(3);
    });

    it('TRAKTEER_URL tidak valid: pesan "belum tersedia", tidak melempar', async () => {
      process.env.TRAKTEER_URL = 'bukan-url';
      const bot = createTestBot();
      economyCommand(bot);
      await sendUpdate(bot, command('topup'));
      expect(bot.errors).toHaveLength(0);
      expect(bot.callsTo('sendMessage')[0].payload.text).toMatch(/belum tersedia/);
    });

    it('TRAKTEER_URL kosong: pesan "belum tersedia"', async () => {
      delete process.env.TRAKTEER_URL;
      const bot = createTestBot();
      economyCommand(bot);
      await sendUpdate(bot, command('topup'));
      expect(bot.callsTo('sendMessage')[0].payload.text).toMatch(/belum tersedia/);
    });
  });

  describe('webhook top up', () => {
    const makeApp = () => {
      const bot = createTestBot();
      const app = express();
      app.use('/payment', createPaymentRouter(bot, SECRET));
      return { app, bot };
    };
    const post = (app, body) => request(app).post('/payment/webhook').set('X-Webhook-Token', SECRET).send(body);

    it('happy path: koin masuk, transaksi tercatat, user diberi tahu', async () => {
      const { app, bot } = makeApp();
      const res = await post(app, topupPayload());
      expect(res.status).toBe(200);
      expect(await balance()).toBe(10);
      const tx = await q("SELECT type, amount FROM coin_transactions WHERE user_id = ?", [USER]);
      expect(tx).toHaveLength(1);
      expect(tx[0].type).toBe('topup');
      expect(Number(tx[0].amount)).toBe(10);
      expect(bot.callsTo('sendMessage')[0].payload.text).toMatch(/\+10 koin/);
      expect(await q('SELECT * FROM donations')).toHaveLength(0); // bukan donasi
    });

    it.each(Object.entries(COIN_PACKAGES))('paket %s memberi koin sesuai paket', async (item, pkg) => {
      const { app } = makeApp();
      await post(app, topupPayload({ transaction_id: `t-${item}`, supporter_message: `TOPUP;${item};${USER}`, price: pkg.price }));
      expect(await balance()).toBe(pkg.coins);
    });

    it('kirim ulang transaction_id sama (retry Trakteer): koin hanya sekali', async () => {
      const { app } = makeApp();
      await post(app, topupPayload());
      await post(app, topupPayload());
      await Promise.all([post(app, topupPayload()), post(app, topupPayload())]);
      expect(await balance()).toBe(10);
      expect(await q('SELECT * FROM coin_transactions')).toHaveLength(1);
    });

    it('transaksi berbeda dijumlahkan', async () => {
      const { app } = makeApp();
      await post(app, topupPayload({ transaction_id: 'a' }));
      await post(app, topupPayload({ transaction_id: 'b' }));
      expect(await balance()).toBe(20);
    });

    it('bayar kurang dari harga paket: ditolak, tanpa koin', async () => {
      const { app } = makeApp();
      const res = await post(app, topupPayload({ price: 9999 }));
      expect(res.status).toBe(200);
      expect(await balance()).toBe(0);
      expect(await q('SELECT * FROM processed_payments')).toHaveLength(0);
    });

    it('bayar lebih: tetap koin paket (tidak proporsional)', async () => {
      const { app } = makeApp();
      await post(app, topupPayload({ price: 50000 }));
      expect(await balance()).toBe(10);
    });

    it('price berupa string numerik diterima', async () => {
      const { app } = makeApp();
      await post(app, topupPayload({ price: '10000' }));
      expect(await balance()).toBe(10);
    });

    it('tanpa transaction_id / paket tak dikenal / format salah: diabaikan, 200', async () => {
      const { app } = makeApp();
      for (const p of [
        topupPayload({ transaction_id: undefined }),
        topupPayload({ supporter_message: `TOPUP;koin_999;${USER}` }),
        topupPayload({ supporter_message: `TOPUP;koin_10` }),
        topupPayload({ supporter_message: `TOPUP;koin_10;abc` }),
      ]) {
        const res = await post(app, p);
        expect(res.status).toBe(200);
      }
      expect(await balance()).toBe(0);
      expect(await q('SELECT * FROM donations')).toHaveLength(0);
    });

    it('user tidak terdaftar: tidak ada koin & klaim tidak tersimpan (bisa diproses ulang setelah daftar)', async () => {
      const { app } = makeApp();
      await post(app, topupPayload({ supporter_message: 'TOPUP;koin_10;777777' }));
      expect(await q('SELECT * FROM user_wallets WHERE user_id = 777777')).toHaveLength(0);
      expect(await q('SELECT * FROM processed_payments')).toHaveLength(0);

      await seedUser({ telegram_id: 777777, username: 'late' });
      await post(app, topupPayload({ supporter_message: 'TOPUP;koin_10;777777' }));
      expect(await balance(777777)).toBe(10);
    });

    it('notifikasi Telegram gagal: koin tetap masuk, 200', async () => {
      const bot = createTestBot({ responses: { sendMessage: () => { throw new Error('blocked'); } } });
      const app = express();
      app.use('/payment', createPaymentRouter(bot, SECRET));
      const res = await post(app, topupPayload());
      expect(res.status).toBe(200);
      expect(await balance()).toBe(10);
    });

    it('tanpa token ditolak 401, tanpa koin', async () => {
      const { app } = makeApp();
      const res = await request(app).post('/payment/webhook').send(topupPayload());
      expect(res.status).toBe(401);
      expect(await balance()).toBe(0);
    });

    it('rank dan donasi tetap berjalan (TOPUP tidak mengganggu routing)', async () => {
      const { app } = makeApp();
      await post(app, { transaction_id: 'd1', supporter_name: 'X', supporter_message: 'semangat', unit: 'Kopi', quantity: 1, price: 5000 });
      expect(await q('SELECT * FROM donations')).toHaveLength(1);
    });
  });
});

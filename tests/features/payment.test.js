// Webhook pembayaran Trakteer: verifikasi secret (fail closed), idempotensi, payload rusak.
// DB MySQL test asli; Telegram di-stub (tanpa jaringan).
import express from 'express';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { createPaymentRouter } from '../../src/routes/payment.js';
import { configService } from '../../src/services/config.service.js';
import { triggerReferralReward } from '../../src/services/referral.service.js';
import { createTestBot } from '../helpers/bot.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const SECRET = process.env.TRAKTEER_WEBHOOK_SECRET;
const HEADER = 'X-Webhook-Token';
const USER = 111111;
const TABLES = ['users', 'donations', 'processed_payments', 'rank_confession_limits'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];

function makeApp(secret = SECRET) {
  const bot = createTestBot();
  const app = express();
  app.use('/payment', createPaymentRouter(bot, secret));
  return { app, bot };
}

const donation = (over = {}) => ({
  transaction_id: 'trx-don-1',
  supporter_name: 'Budi',
  supporter_message: 'semangat',
  unit: 'Kopi',
  quantity: 2,
  price: 5000,
  ...over,
});

const rankPayload = (over = {}) => ({
  transaction_id: 'trx-rank-1',
  supporter_message: `UPGRADE;vip;${USER}`,
  price: 20000,
  ...over,
});

describe('POST /payment/webhook', () => {
  beforeEach(async () => {
    await resetDb(TABLES);
    await q("INSERT INTO rank_confession_limits (`rank`, max_count, is_active, price_idr) VALUES ('vip', 10, 1, 20000)");
    await seedUser({ telegram_id: USER, rank: 'member' });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterAll(async () => {
    await closeDb();
  });

  describe('verifikasi secret', () => {
    it('tanpa header ditolak 401 dan tidak memproses apa pun', async () => {
      const { app, bot } = makeApp();
      const res = await request(app).post('/payment/webhook').send(donation());
      expect(res.status).toBe(401);
      expect(await q('SELECT * FROM donations')).toHaveLength(0);
      expect(bot.calls).toHaveLength(0);
    });

    it('secret salah ditolak 401', async () => {
      const { app, bot } = makeApp();
      const res = await request(app).post('/payment/webhook').set(HEADER, 'salah').send(donation());
      expect(res.status).toBe(401);
      expect(await q('SELECT * FROM donations')).toHaveLength(0);
      expect(bot.calls).toHaveLength(0);
    });

    it('secret salah dengan panjang sama juga ditolak', async () => {
      const { app } = makeApp();
      const wrong = 'x'.repeat(SECRET.length);
      const res = await request(app).post('/payment/webhook').set(HEADER, wrong).send(donation());
      expect(res.status).toBe(401);
    });

    it('header lama (authorization / x-trakteer-token) tidak diterima', async () => {
      const { app } = makeApp();
      const res = await request(app)
        .post('/payment/webhook')
        .set('Authorization', SECRET)
        .set('X-Trakteer-Token', SECRET)
        .send(donation());
      expect(res.status).toBe(401);
    });

    it('env secret kosong ditolak walau header kosong/sama (fail closed)', async () => {
      const { app } = makeApp('');
      for (const token of [undefined, '', 'apa-saja']) {
        const req = request(app).post('/payment/webhook');
        if (token !== undefined) req.set(HEADER, token);
        const res = await req.send(donation());
        expect(res.status).toBe(401);
      }
      expect(await q('SELECT * FROM donations')).toHaveLength(0);
    });

    it('secret tidak muncul di log', async () => {
      const { app } = makeApp();
      await request(app).post('/payment/webhook').set(HEADER, 'rahasia-salah-xyz').send(donation());
      const logged = JSON.stringify([
        ...console.log.mock.calls, ...console.warn.mock.calls, ...console.error.mock.calls,
      ]);
      expect(logged).not.toContain('rahasia-salah-xyz');
      expect(logged).not.toContain(SECRET);
    });

    it('secret benar diproses (donasi)', async () => {
      const { app, bot } = makeApp();
      const res = await request(app).post('/payment/webhook').set(HEADER, SECRET).send(donation());
      expect(res.status).toBe(200);
      const rows = await q('SELECT * FROM donations');
      expect(rows).toHaveLength(1);
      expect(rows[0].total_amount).toBe(5000); // price = total pembayaran (bukan satuan)
      expect(bot.callsTo('sendMessage').length).toBeGreaterThanOrEqual(1);
    });

    it('secret benar diproses (rank)', async () => {
      const { app, bot } = makeApp();
      const res = await request(app).post('/payment/webhook').set(HEADER, SECRET).send(rankPayload());
      expect(res.status).toBe(200);
      const [u] = await q('SELECT `rank` FROM users WHERE telegram_id = ?', [USER]);
      expect(u.rank).toBe('vip');
      expect(bot.callsTo('sendMessage').filter((c) => String(c.payload.chat_id) === String(USER))).toHaveLength(1);
    });
  });

  describe('idempotensi', () => {
    it('donasi yang sama dua kali hanya berefek sekali', async () => {
      const { app, bot } = makeApp();
      const send = () => request(app).post('/payment/webhook').set(HEADER, SECRET).send(donation());
      expect((await send()).status).toBe(200);
      const after1 = bot.callsTo('sendMessage').length;
      expect((await send()).status).toBe(200);
      expect(await q('SELECT * FROM donations')).toHaveLength(1);
      expect(bot.callsTo('sendMessage')).toHaveLength(after1);
    });

    it('pembelian rank yang sama dua kali hanya berefek sekali', async () => {
      const { app, bot } = makeApp();
      const send = () => request(app).post('/payment/webhook').set(HEADER, SECRET).send(rankPayload());
      expect((await send()).status).toBe(200);
      // Simulasikan user turun rank; replay tidak boleh menaikkannya lagi.
      await q("UPDATE users SET `rank` = 'member' WHERE telegram_id = ?", [USER]);
      const notifs = () => bot.callsTo('sendMessage').filter((c) => String(c.payload.chat_id) === String(USER)).length;
      expect(notifs()).toBe(1);
      expect((await send()).status).toBe(200);
      const [u] = await q('SELECT `rank` FROM users WHERE telegram_id = ?', [USER]);
      expect(u.rank).toBe('member');
      expect(notifs()).toBe(1);
      expect(await q('SELECT * FROM processed_payments')).toHaveLength(1);
    });

    it('rank tanpa transaction_id diabaikan', async () => {
      const { app } = makeApp();
      const res = await request(app)
        .post('/payment/webhook').set(HEADER, SECRET)
        .send(rankPayload({ transaction_id: undefined }));
      expect(res.status).toBe(200);
      const [u] = await q('SELECT `rank` FROM users WHERE telegram_id = ?', [USER]);
      expect(u.rank).toBe('member');
    });

    it('harga kurang tidak mengklaim transaksi dan tidak mengubah rank', async () => {
      const { app } = makeApp();
      await request(app).post('/payment/webhook').set(HEADER, SECRET).send(rankPayload({ price: 1 }));
      const [u] = await q('SELECT `rank` FROM users WHERE telegram_id = ?', [USER]);
      expect(u.rank).toBe('member');
      expect(await q('SELECT * FROM processed_payments')).toHaveLength(0);
    });
  });

  describe('validasi pembelian rank (sama dengan jalur koin)', () => {
    const rankOf = async (id = USER) => (await q('SELECT `rank` FROM users WHERE telegram_id = ?', [id]))[0]?.rank;
    const send = (app, over) => request(app).post('/payment/webhook').set(HEADER, SECRET).send(rankPayload(over));
    const expectNothingHappened = async (bot) => {
      expect(await rankOf()).toBe('member');
      expect(await q('SELECT * FROM processed_payments')).toHaveLength(0); // tidak diklaim: bisa ditangani manual
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    };

    it('rank nonaktif tidak bisa dibeli walau harga cukup', async () => {
      await q("INSERT INTO rank_confession_limits (`rank`, max_count, is_active, price_idr) VALUES ('gold', 20, 0, 50000)");
      const { app, bot } = makeApp();
      expect((await send(app, { supporter_message: `UPGRADE;gold;${USER}`, price: 50000 })).status).toBe(200);
      await expectNothingHappened(bot);
    });

    it.each([['0', 0], ['NULL', null]])('rank tanpa harga Rupiah (price_idr %s) tidak bisa dibeli dengan bayar berapa pun', async (_label, priceIdr) => {
      await q("INSERT INTO rank_confession_limits (`rank`, max_count, is_active, price_idr) VALUES ('mythos', 99, 1, ?)", [priceIdr]);
      const { app, bot } = makeApp();
      await send(app, { supporter_message: `UPGRADE;mythos;${USER}`, price: 1000 });
      await expectNothingHappened(bot);
    });

    it('harga bukan angka ditolak', async () => {
      const { app, bot } = makeApp();
      await send(app, { price: 'abc' });
      await expectNothingHappened(bot);
    });

    it.each([['tidak terdaftar', '999999'], ['bukan angka', 'abc'], ['angka + teks', `${USER}abc`]])(
      'user id %s: tidak diklaim, tidak ada pesan "Upgrade Berhasil" ke siapa pun',
      async (_label, id) => {
        const { app, bot } = makeApp();
        await send(app, { supporter_message: `UPGRADE;vip;${id}` });
        await expectNothingHappened(bot);
      }
    );

    it('rank aktif + harga cukup + user terdaftar: tetap berhasil', async () => {
      const { app, bot } = makeApp();
      await send(app, {});
      expect(await rankOf()).toBe('vip');
      expect(bot.callsTo('sendMessage')).toHaveLength(1);
      expect(await q('SELECT * FROM processed_payments')).toHaveLength(1);
    });
  });

  describe('rank tidak pernah turun lewat link pembayaran lama', () => {
    const ADMIN = process.env.ADMIN_ID;
    const rankOf = async () => (await q('SELECT `rank` FROM users WHERE telegram_id = ?', [USER]))[0].rank;
    const send = (app, over) => request(app).post('/payment/webhook').set(HEADER, SECRET).send(rankPayload(over));
    const textsTo = (bot, id) => bot.callsTo('sendMessage').filter((c) => String(c.payload.chat_id) === String(id)).map((c) => c.payload.text);

    beforeEach(async () => {
      await q("INSERT INTO rank_confession_limits (`rank`, max_count, is_active, price_idr) VALUES ('gold', 20, 1, 50000)");
    });

    it('user sudah gold membayar link vip lama: rank tetap gold, user dan admin diberi tahu, transaksi dicatat', async () => {
      await q("UPDATE users SET `rank` = 'gold' WHERE telegram_id = ?", [USER]);
      const { app, bot } = makeApp();
      expect((await send(app, {})).status).toBe(200);
      expect(await rankOf()).toBe('gold');
      const toUser = textsTo(bot, USER);
      expect(toUser).toHaveLength(1);
      expect(toUser[0]).not.toMatch(/Upgrade Berhasil/);
      expect(toUser[0]).toMatch(/tidak diubah/);
      expect(toUser[0]).toContain('trx-rank-1');
      const toAdmin = textsTo(bot, ADMIN);
      expect(toAdmin).toHaveLength(1);
      expect(toAdmin[0]).toContain('trx-rank-1');
      expect(await q('SELECT * FROM processed_payments')).toHaveLength(1); // diklaim: retry Trakteer tidak mengulang pemberitahuan
      await send(app, {});
      expect(textsTo(bot, USER)).toHaveLength(1);
    });

    it('membayar rank yang sama dua kali (transaksi berbeda): rank tetap, tanpa "Upgrade Berhasil" kedua', async () => {
      const { app, bot } = makeApp();
      await send(app, {});
      await send(app, { transaction_id: 'trx-rank-2' });
      expect(await rankOf()).toBe('vip');
      const toUser = textsTo(bot, USER);
      expect(toUser).toHaveLength(2);
      expect(toUser[0]).toMatch(/Upgrade Berhasil/);
      expect(toUser[1]).not.toMatch(/Upgrade Berhasil/);
      expect(toUser[1]).toContain('trx-rank-2');
    });

    it('peningkatan sungguhan (vip -> gold) tetap berhasil', async () => {
      await q("UPDATE users SET `rank` = 'vip' WHERE telegram_id = ?", [USER]);
      const { app, bot } = makeApp();
      await send(app, { supporter_message: `UPGRADE;gold;${USER}`, price: 50000 });
      expect(await rankOf()).toBe('gold');
      expect(textsTo(bot, USER)[0]).toMatch(/Upgrade Berhasil/);
    });
  });

  describe('payload rusak', () => {
    it('JSON rusak => 400, server tidak crash', async () => {
      const { app } = makeApp();
      const res = await request(app)
        .post('/payment/webhook').set(HEADER, SECRET)
        .set('Content-Type', 'application/json').send('{bukan json');
      expect(res.status).toBe(400);
      const ok = await request(app).post('/payment/webhook').set(HEADER, SECRET).send(donation());
      expect(ok.status).toBe(200);
    });

    it('body kosong / array / supporter_message bukan string tidak crash', async () => {
      const { app } = makeApp();
      const empty = await request(app).post('/payment/webhook').set(HEADER, SECRET);
      expect(empty.status).toBe(400);
      const arr = await request(app).post('/payment/webhook').set(HEADER, SECRET).send([1, 2]);
      expect(arr.status).toBe(400);
      const weird = await request(app)
        .post('/payment/webhook').set(HEADER, SECRET)
        .send({ supporter_message: { a: 1 }, transaction_id: 'x' });
      expect(weird.status).toBe(200);
      expect(await q('SELECT * FROM donations')).toHaveLength(0);
    });

    it('format UPGRADE salah tidak mengubah apa pun', async () => {
      const { app } = makeApp();
      const res = await request(app)
        .post('/payment/webhook').set(HEADER, SECRET)
        .send(rankPayload({ supporter_message: 'UPGRADE;vip' }));
      expect(res.status).toBe(200);
      const [u] = await q('SELECT `rank` FROM users WHERE telegram_id = ?', [USER]);
      expect(u.rank).toBe('member');
    });
  });

  describe('reward referral setelah beli rank (Rupiah)', () => {
    const REF = 222222;
    const post = (app, body) => request(app).post('/payment/webhook').set(HEADER, SECRET).send(body);
    const refBalance = async () => {
      const rows = await q('SELECT balance FROM user_wallets WHERE user_id = ?', [REF]);
      return rows.length ? Number(rows[0].balance) : 0;
    };
    beforeEach(async () => {
      await resetDb(['user_wallets', 'coin_transactions', 'bot_config', 'referral_rewards', 'referral_payouts']);
      await configService.set('feature_referral_enabled', '1');
      await q('INSERT INTO referral_rewards (level, reward_amount) VALUES (1, 2)');
      await seedUser({ telegram_id: REF, username: 'ref' });
      await q('UPDATE users SET referrer_id = ? WHERE telegram_id = ?', [REF, USER]);
    });
    afterEach(() => configService.set('feature_referral_enabled', '0'));

    it('pembelian rank pertama: referrer dapat koin (asinkron)', async () => {
      const { app } = makeApp();
      await post(app, rankPayload());
      // Reward dipicu tanpa ditunggu webhook: tunggu sampai koin dan catatan payout (satu transaksi) terlihat.
      await vi.waitFor(async () => {
        expect(await refBalance()).toBe(2);
        expect(await q('SELECT * FROM referral_payouts')).toHaveLength(1);
      });
    });

    it('webhook dikirim ulang: reward tidak dobel', async () => {
      const { app } = makeApp();
      await post(app, rankPayload());
      await vi.waitFor(async () => expect(await refBalance()).toBe(2));
      await post(app, rankPayload());
      await post(app, rankPayload({ transaction_id: 'trx-rank-2' }));
      await new Promise((r) => setTimeout(r, 300));
      expect(await refBalance()).toBe(2);
    });

    it('dipicu bersamaan (mis. webhook + beli koin): reward tetap sekali', async () => {
      await Promise.all([triggerReferralReward(USER), triggerReferralReward(USER), triggerReferralReward(USER)]);
      expect(await refBalance()).toBe(2);
      expect(await q('SELECT * FROM referral_payouts')).toHaveLength(1);
    });

    it('gagal di tengah rantai: tidak ada koin yang masuk; pemicu berikutnya membayar semua level tepat sekali', async () => {
      const REF2 = 333333;
      await seedUser({ telegram_id: REF2, username: 'ref2' });
      await q('UPDATE users SET referrer_id = ? WHERE telegram_id = ?', [REF2, REF]);
      await q('INSERT INTO referral_rewards (level, reward_amount) VALUES (2, 1)');
      const balance = async (id) => Number((await q('SELECT balance FROM user_wallets WHERE user_id = ?', [id]))[0]?.balance ?? 0);

      // Simulasikan DB gagal saat mencatat payout level 2 (setelah level 1 diproses), lewat pool maupun koneksi.
      const isPayoutForRef2 = (sql, params) => /INSERT INTO `referral_payouts`/.test(String(sql)) && (params ?? []).includes(REF2);
      const boom = () => Promise.reject(new Error('simulasi DB gagal'));
      const poolQuery = db.query.bind(db);
      const poolGetConn = db.getConnection.bind(db);
      const querySpy = vi.spyOn(db, 'query').mockImplementation((sql, params) => (isPayoutForRef2(sql, params) ? boom() : poolQuery(sql, params)));
      const connSpy = vi.spyOn(db, 'getConnection').mockImplementation(async () => {
        const conn = await poolGetConn();
        const query = conn.query.bind(conn);
        const release = conn.release.bind(conn);
        conn.query = (sql, params) => (isPayoutForRef2(sql, params) ? boom() : query(sql, params));
        conn.release = () => { conn.query = query; conn.release = release; return release(); };
        return conn;
      });

      await triggerReferralReward(USER);
      querySpy.mockRestore();
      connSpy.mockRestore();
      expect(await balance(REF)).toBe(0);
      expect(await balance(REF2)).toBe(0);
      expect(await q('SELECT * FROM referral_payouts')).toHaveLength(0);

      await triggerReferralReward(USER);
      expect(await balance(REF)).toBe(2);
      expect(await balance(REF2)).toBe(1);
      expect(await q('SELECT level FROM referral_payouts ORDER BY level')).toEqual([{ level: 1 }, { level: 2 }]);
    });
  });
});

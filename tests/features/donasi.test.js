// Fitur P3: Donasi - menu /donasi (+ refresh) dan webhook donasi Trakteer (simpan + notifikasi channel/admin).
// Memakai donasiCommand & createPaymentRouter asli + MySQL test; hanya Telegram yang di-stub.
import fs from 'node:fs';
import express from 'express';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import donasiCommand, { buildDonationUrl } from '../../src/handlers/donasi/donasi.js';
import { createPaymentRouter } from '../../src/routes/payment.js';
import { Database } from '../../src/commands/database.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { renderLegacyMarkdown } from '../helpers/telegram-markdown.js';
import { command, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db } from '../helpers/db.js';

const SECRET = process.env.TRAKTEER_WEBHOOK_SECRET;
const CHANNEL = process.env.TARGET_CHANNEL_ID;
const ADMIN = process.env.ADMIN_ID;
const URL_BASE = 'https://trakteer.example.test/tip';
const TABLES = ['donations', 'processed_payments', 'user_wallets', 'users'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const same = (a, b) => String(a) === String(b);
let seq = 0;
const addDonation = (name, total, over = {}) =>
  db.query(
    'INSERT INTO donations (transaction_id, supporter_name, supporter_message, unit, quantity, price, total_amount, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [`t-${++seq}`, name, over.message ?? null, over.unit ?? 'Kopi', over.quantity ?? 1, over.price ?? total, total, over.at ?? new Date()]
  );

function buildBot(url = URL_BASE, opts) {
  const bot = createTestBot(opts);
  donasiCommand(bot, url);
  return bot;
}
const lastSent = (bot) => bot.callsTo('sendMessage').at(-1)?.payload;
const lastEdit = (bot) => bot.callsTo('editMessageText').at(-1)?.payload;
const buttons = (p) => (p?.reply_markup?.inline_keyboard ?? []).flat();

describe('fitur donasi', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  describe('buildDonationUrl', () => {
    it('menambah step=2 dan mempertahankan query yang sudah ada', () => {
      expect(buildDonationUrl('https://t.example/tip')).toBe('https://t.example/tip?step=2');
      const u = new URL(buildDonationUrl('https://t.example/tip?ref=a'));
      expect(u.searchParams.get('ref')).toBe('a');
      expect(u.searchParams.get('step')).toBe('2');
    });
    it.each([[''], ['bukan-url'], [undefined], [null]])('tidak valid %j -> null', (v) => {
      expect(buildDonationUrl(v)).toBeNull();
    });
  });

  describe('menu /donasi', () => {
    it('belum ada donasi: pesan ucapan terima kasih + tombol Donasi/Refresh/Menu', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('donasi'));
      const m = lastSent(bot);
      expect(m.text).toMatch(/Terima kasih/);
      expect(m.text).not.toMatch(/Top Donator|Donasi Terbaru/);
      expect(buttons(m).map((b) => b.url || b.callback_data)).toEqual([`${URL_BASE}?step=2`, 'donasi_refresh', 'back_to_main']);
    });

    it('urutan top donator menurun menurut total', async () => {
      await addDonation('Budi', 10000);
      await addDonation('Budi', 15000);
      await addDonation('Cici', 30000);
      await addDonation('Dodi', 5000);
      const bot = buildBot();
      await sendUpdate(bot, command('donasi'));
      const t = lastSent(bot).text;
      expect(t).toMatch(/1\. \*Cici\* — .*30\.000 \(1x\)/);
      expect(t).toMatch(/2\. \*Budi\* — .*25\.000 \(2x\)/);
      expect(t).toMatch(/3\. \*Dodi\*/);
    });

    describe('donatur anonim (A9)', () => {
      it('tidak diranking di Top Donator walau totalnya terbesar; tampil sebagai ringkasan terpisah', async () => {
        await addDonation('Anonim', 20000);
        await addDonation('Anonim', 30000);
        await addDonation('Anonim', 40000);
        await addDonation('Budi', 10000);
        const bot = buildBot();
        await sendUpdate(bot, command('donasi'));
        const top = lastSent(bot).text.split('Donasi Terbaru')[0];
        expect(top).toMatch(/1\. \*Budi\* — .*10\.000 \(1x\)/);
        expect(top).not.toMatch(/\*Anonim\* — /);
        expect(top).toMatch(/Donasi anonim: 3x — .*90\.000/);
      });

      it('semua donatur anonim: tanpa bagian Top Donator, ringkasan anonim tetap ada', async () => {
        await addDonation('Anonim', 5000);
        const bot = buildBot();
        await sendUpdate(bot, command('donasi'));
        const t = lastSent(bot).text;
        expect(t).not.toMatch(/Top Donator/);
        expect(t).toMatch(/Donasi anonim: 1x/);
      });

      it.each([['anonim'], ['ANONIM'], ['  Anonim  '], ['Anonymous'], ['   '], ['']])('nama %j dianggap anonim', async (name) => {
        await addDonation(name, 7000);
        expect(await Database.getTopDonators(5)).toEqual([]);
        expect(await Database.getAnonymousDonationStats()).toEqual({ donation_count: 1, total: 7000 });
      });

      it('nama yang hanya mirip ("Anonimus", "Anonim Sari") tetap donatur bernama', async () => {
        await addDonation('Anonimus', 1000);
        await addDonation('Anonim Sari', 2000);
        expect((await Database.getTopDonators(5)).map((d) => d.supporter_name)).toEqual(['Anonim Sari', 'Anonimus']);
        expect((await Database.getAnonymousDonationStats()).donation_count).toBe(0);
      });

      it('nama yang sama dengan spasi tepi / beda huruf besar digabung menjadi satu', async () => {
        await addDonation('Budi', 1000);
        await addDonation(' Budi ', 2000);
        await addDonation('budi', 3000);
        const top = await Database.getTopDonators(5);
        expect(top).toHaveLength(1);
        expect(top[0].supporter_name).toBe('Budi');
        expect(top[0].donation_count).toBe(3);
        expect(Number(top[0].total)).toBe(6000);
      });

      it('tanpa donasi: statistik anonim nol', async () => {
        expect(await Database.getAnonymousDonationStats()).toEqual({ donation_count: 0, total: 0 });
      });

      it('donasi anonim tetap muncul di Donasi Terbaru dan di total keseluruhan', async () => {
        await addDonation('Anonim', 12000);
        await addDonation('Budi', 3000, { at: '2020-01-01 00:00:00' });
        const bot = buildBot();
        await sendUpdate(bot, command('donasi'));
        expect(lastSent(bot).text.split('Donasi Terbaru')[1]).toMatch(/\*Anonim\*/);
        expect(Number(await Database.getTotalDonations())).toBe(15000);
      });
    });

    it('hanya 5 top donator dan 3 donasi terbaru', async () => {
      for (let i = 1; i <= 7; i++) await addDonation(`D${i}`, i * 1000, { at: `2025-01-0${i} 10:00:00` });
      const bot = buildBot();
      await sendUpdate(bot, command('donasi'));
      const t = lastSent(bot).text;
      const top = t.split('Donasi Terbaru')[0];
      expect(top.match(/^\d\. \*/gm)).toHaveLength(5);
      const recent = t.split('Donasi Terbaru')[1];
      expect(recent.match(/^• \*/gm)).toHaveLength(3);
      expect(recent.indexOf('D7')).toBeLessThan(recent.indexOf('D6'));
    });

    it('nama, unit, dan pesan donatur berisi karakter Markdown tampil persis seperti aslinya', async () => {
      await addDonation('Si_Raja*', 20000, { message: 'terima_kasih *banyak* [ya]', unit: 'Ko_pi' });
      const bot = buildBot();
      await sendUpdate(bot, command('donasi'));
      // nama ada di dalam *tebal* dan pesan di dalam _miring_: di sana backslash tampil apa adanya
      const shown = renderLegacyMarkdown(lastSent(bot).text); // melempar bila entitas tidak tertutup
      expect(shown).toContain('1. Si_Raja* — ');
      expect(shown).toContain('• Si_Raja* — 1x Ko_pi');
      expect(shown).toContain('"terima_kasih *banyak* [ya]"');
      expect(shown).not.toContain('\\');
      expect(bot.errors).toHaveLength(0);
    });

    it('TRAKTEER_URL kosong/tidak valid: menu tetap tampil tanpa tombol URL', async () => {
      for (const bad of ['', 'bukan-url']) {
        const bot = buildBot(bad);
        await sendUpdate(bot, command('donasi'));
        expect(lastSent(bot).text).toMatch(/Donasi/);
        expect(buttons(lastSent(bot)).some((b) => b.url)).toBe(false);
        expect(buttons(lastSent(bot)).map((b) => b.callback_data)).toContain('donasi_refresh');
      }
    });

    it('URL dengan query yang sudah ada tidak rusak', async () => {
      const bot = buildBot(`${URL_BASE}?ref=x`);
      await sendUpdate(bot, command('donasi'));
      const url = new URL(buttons(lastSent(bot))[0].url);
      expect(url.searchParams.get('ref')).toBe('x');
      expect(url.searchParams.get('step')).toBe('2');
    });

    it('di grup diabaikan; tombol menu utama bekerja', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('donasi', '', { chatType: 'supergroup' }));
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
      await sendUpdate(bot, callbackQuery('btn_donasi'));
      expect(lastSent(bot).text).toMatch(/Donasi/);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
    });

    it('error DB: pesan error, tidak melempar', async () => {
      const spy = vi.spyOn(Database, 'getTopDonators').mockRejectedValueOnce(new Error('db down'));
      const bot = buildBot();
      await sendUpdate(bot, command('donasi'));
      spy.mockRestore();
      expect(lastSent(bot).text).toMatch(/Gagal memuat/);
      expect(bot.errors).toHaveLength(0);
    });

    describe('refresh', () => {
      it('mengedit pesan, callback dijawab sekali', async () => {
        await addDonation('Budi', 10000);
        const bot = buildBot();
        await sendUpdate(bot, callbackQuery('donasi_refresh'));
        expect(lastEdit(bot).text).toContain('Budi');
        expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
      });

      it('isi tidak berubah: dijawab sekali, tanpa error', async () => {
        const bot = buildBot(URL_BASE, { responses: { editMessageText: () => { throw Object.assign(new Error('400: message is not modified'), { description: 'Bad Request: message is not modified' }); } } });
        await sendUpdate(bot, callbackQuery('donasi_refresh'));
        const ans = bot.callsTo('answerCallbackQuery');
        expect(ans).toHaveLength(1);
        expect(ans[0].payload.text).toMatch(/terbaru/);
        expect(bot.errors).toHaveLength(0);
      });

      it('error lain: dijawab sekali dengan pesan gagal', async () => {
        const spy = vi.spyOn(Database, 'getRecentDonations').mockRejectedValueOnce(new Error('db down'));
        const bot = buildBot();
        await sendUpdate(bot, callbackQuery('donasi_refresh'));
        spy.mockRestore();
        const ans = bot.callsTo('answerCallbackQuery');
        expect(ans).toHaveLength(1);
        expect(ans[0].payload.text).toMatch(/Gagal/);
      });
    });
  });

  describe('webhook donasi', () => {
    const makeApp = (botOpts) => {
      const bot = createTestBot(botOpts);
      const app = express();
      app.use('/payment', createPaymentRouter(bot, SECRET));
      return { app, bot };
    };
    const post = (app, body) => request(app).post('/payment/webhook').set('X-Webhook-Token', SECRET).send(body);
    const payload = (over = {}) => ({
      transaction_id: `trx-${++seq}`,
      supporter_name: 'Budi',
      supporter_message: 'semangat',
      unit: 'Kopi',
      quantity: 2,
      price: 5000,
      ...over,
    });
    const to = (bot, id) => bot.callsTo('sendMessage').filter((c) => same(c.payload.chat_id, id));

    it('menyimpan donasi, memberi tahu channel dan admin (admin + ID transaksi), tidak menambah koin', async () => {
      const { app, bot } = makeApp();
      const p = payload();
      const res = await post(app, p);
      expect(res.status).toBe(200);
      const [row] = await q('SELECT * FROM donations');
      expect(row.supporter_name).toBe('Budi');
      expect(row.supporter_message).toBe('semangat');
      expect(row.quantity).toBe(2);
      expect(to(bot, CHANNEL)).toHaveLength(1);
      expect(to(bot, CHANNEL)[0].payload.text).toMatch(/Donasi Masuk[\s\S]*Budi[\s\S]*2x Kopi/);
      expect(to(bot, ADMIN)).toHaveLength(1);
      expect(to(bot, ADMIN)[0].payload.text).toContain(p.transaction_id);
      expect(await q('SELECT * FROM user_wallets')).toHaveLength(0);
    });

    // `price` di payload Trakteer = TOTAL pembayaran (dikonfirmasi pemilik), sama seperti rank & top up koin.
    it('total_amount = price (total), bukan quantity x price', async () => {
      const { app, bot } = makeApp();
      await post(app, payload({ quantity: 3, price: 15000 }));
      const [row] = await q('SELECT quantity, price, total_amount FROM donations');
      expect(row).toMatchObject({ quantity: 3, price: 15000, total_amount: 15000 });
      expect(to(bot, CHANNEL)[0].payload.text).toMatch(/Nominal: \*Rp\s?15\.000/);
    });

    it('donasi 1 unit dan banyak unit dijumlahkan benar pada top donator dan total', async () => {
      const { app } = makeApp();
      await post(app, payload({ supporter_name: 'Sari', quantity: 1, price: 1000 }));
      await post(app, payload({ supporter_name: 'Sari', quantity: 5, price: 5000 }));
      expect(Number(await Database.getTotalDonations())).toBe(6000); // SUM() dikembalikan mysql2 sebagai string
      expect((await Database.getTopDonators(1))[0]).toMatchObject({ supporter_name: 'Sari', donation_count: 2 });
      expect(Number((await Database.getTopDonators(1))[0].total)).toBe(6000);
    });

    it('tanpa nama: "Anonim"; nama/pesan/unit panjang dipotong', async () => {
      const { app } = makeApp();
      await post(app, payload({ supporter_name: undefined, supporter_message: 'm'.repeat(800) }));
      await post(app, payload({ supporter_name: 'N'.repeat(300), unit: 'U'.repeat(100) }));
      const rows = await q('SELECT * FROM donations ORDER BY id');
      expect(rows[0].supporter_name).toBe('Anonim');
      expect(rows[0].supporter_message).toHaveLength(500);
      expect(rows[1].supporter_name).toHaveLength(100);
      expect(rows[1].unit).toHaveLength(50);
    });

    it('nama, unit & pesan berisi karakter Markdown tampil persis seperti aslinya pada notifikasi', async () => {
      const { app, bot } = makeApp();
      await post(app, payload({ supporter_name: 'Si_Raja*', supporter_message: 'terima_kasih *banyak*', unit: 'Ko_pi' }));
      for (const id of [CHANNEL, ADMIN]) {
        const shown = renderLegacyMarkdown(to(bot, id)[0].payload.text); // melempar bila entitas tidak tertutup
        expect(shown).toContain('Dari: Si_Raja*\n');
        expect(shown).toContain('Unit: 2x Ko_pi\n');
        expect(shown).toContain('"terima_kasih *banyak*"');
        expect(shown).not.toContain('\\');
      }
    });

    it('gagal kirim ke channel: admin tetap diberi tahu (dan sebaliknya); respons 200', async () => {
      let { app, bot } = makeApp({ responses: { sendMessage: (p) => { if (same(p.chat_id, CHANNEL)) throw new Error('chat not found'); return true; } } });
      expect((await post(app, payload())).status).toBe(200);
      expect(to(bot, ADMIN)).toHaveLength(1);
      expect(await q('SELECT * FROM donations')).toHaveLength(1);

      ({ app, bot } = makeApp({ responses: { sendMessage: (p) => { if (same(p.chat_id, ADMIN)) throw new Error('blocked'); return true; } } }));
      expect((await post(app, payload())).status).toBe(200);
      expect(to(bot, CHANNEL)).toHaveLength(1);
    });

    it.each([
      ['quantity bukan angka', { quantity: 'abc' }],
      ['quantity 0', { quantity: 0 }],
      ['quantity negatif', { quantity: -2 }],
      ['quantity pecahan', { quantity: 1.5 }],
      ['quantity raksasa', { quantity: 1e12 }],
      ['price negatif', { price: -5000 }],
      ['price bukan angka', { price: 'gratis' }],
      ['price raksasa', { price: 1e15 }],
      ['tanpa unit', { unit: undefined }],
      ['tanpa transaction_id', { transaction_id: undefined }],
    ])('%s: diabaikan (200), tidak disimpan dan tanpa notifikasi', async (_n, over) => {
      const { app, bot } = makeApp();
      const res = await post(app, payload(over));
      expect(res.status).toBe(200);
      expect(await q('SELECT * FROM donations')).toHaveLength(0);
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('angka berupa string numerik diterima', async () => {
      const { app } = makeApp();
      await post(app, payload({ quantity: '2', price: '5000' }));
      expect((await q('SELECT quantity, price FROM donations'))[0]).toMatchObject({ quantity: 2, price: 5000 });
    });

    it('transaction_id sama dikirim ulang (retry): satu donasi, satu notifikasi; paralel juga', async () => {
      const { app, bot } = makeApp();
      const p = payload();
      await post(app, p);
      await post(app, p);
      await Promise.all([post(app, p), post(app, p)]);
      expect(await q('SELECT * FROM donations')).toHaveLength(1);
      expect(to(bot, CHANNEL)).toHaveLength(1);
    });

    it('error DB saat menyimpan: tidak melempar, tanpa notifikasi', async () => {
      const spy = vi.spyOn(Database, 'saveDonation').mockRejectedValueOnce(new Error('db down'));
      const { app, bot } = makeApp();
      const res = await post(app, payload());
      spy.mockRestore();
      expect(res.status).toBe(200);
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });
  });

  it('server.js tidak lagi mendaftarkan donasiCommand kedua kali (sudah dipasang oleh src/bot.js)', () => {
    const src = fs.readFileSync('server.js', 'utf8');
    expect(src).not.toContain('donasiCommand');
    expect(fs.readFileSync('src/bot.js', 'utf8')).toContain('donasiCommand(bot');
  });
});

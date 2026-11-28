// Fitur P1: Registrasi (/register, btn_register, gender, asal) + penangkapan kode referral dari /start.
// Memakai registerCommand & startCommand asli + MySQL test; hanya Telegram yang di-stub.
// Reward referral TIDAK diberikan saat daftar, tetapi saat pembelian rank pertama (docs/02-referral-system.md,
// src/routes/payment.js triggerReferralReward); itu sebabnya panggilan di register.js dikomentari.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import registerCommand from '../../src/commands/register.js';
import startCommand from '../../src/commands/start.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { command, textMessage, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';
import { configService } from '../../src/services/config.service.js';

const U = 111111;
const REFERRER = 222222;
const TABLES = ['users', 'referral_payouts', 'user_wallets', 'coin_transactions', 'bot_config', 'rank_confession_limits'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const userRow = async (id = U) => (await q('SELECT * FROM users WHERE telegram_id = ?', [id]))[0];
const texts = (bot) => bot.callsTo('sendMessage').map((c) => c.payload.text);

// Rakit seperti src/bot.js: register.handleRegisterText di handler teks global.
function buildBot() {
  const bot = createTestBot();
  startCommand(bot);
  const register = registerCommand(bot);
  bot.on('text', async (ctx, next) => {
    if (ctx.session?.registration?.gender && !ctx.session?.registration?.done) {
      return register.handleRegisterText(ctx, next);
    }
    return next();
  });
  return bot;
}

const gender = (bot, g, userId = U) => sendUpdate(bot, callbackQuery(`gender_${g}`, { userId }));
const origin = (bot, text, userId = U) => sendUpdate(bot, textMessage(text, { userId }));
const fullRegister = async (bot, g = 'male', city = 'Bandung', userId = U) => {
  await sendUpdate(bot, command('register', '', { userId }));
  await gender(bot, g, userId);
  await origin(bot, city, userId);
};

describe('fitur registrasi', () => {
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

  describe('memulai', () => {
    it('/register -> tampil 3 tombol gender, belum ada baris di DB', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('register'));
      const [msg] = bot.callsTo('sendMessage');
      expect(msg.payload.text).toMatch(/Pilih gender/);
      const data = msg.payload.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(data).toEqual(['gender_male', 'gender_female', 'gender_other']);
      expect(await userRow()).toBeUndefined();
    });

    it('tombol btn_register sama dengan /register', async () => {
      const bot = buildBot();
      await sendUpdate(bot, callbackQuery('btn_register'));
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
      expect(texts(bot)[0]).toMatch(/Pilih gender/);
    });

    it('user sudah terdaftar: "Kamu sudah terdaftar", tanpa tombol gender', async () => {
      await seedUser({ telegram_id: U });
      const bot = buildBot();
      await sendUpdate(bot, command('register'));
      await sendUpdate(bot, callbackQuery('btn_register'));
      expect(texts(bot)).toEqual(['Kamu sudah terdaftar.', 'Kamu sudah terdaftar.']);
    });

    it('di grup: ditolak, tanpa sesi registrasi', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('register', '', { chatType: 'supergroup' }));
      expect(texts(bot)[0]).toMatch(/chat pribadi/);
      expect(bot.callsTo('sendMessage')[0].payload.reply_markup.inline_keyboard[0][0].url).toMatch(/t\.me\/test_bot/);
      // tombol gender tidak muncul; teks berikutnya di chat pribadi tidak diperlakukan sebagai asal
      await origin(bot, 'Jakarta');
      expect(await userRow()).toBeUndefined();
    });
  });

  describe('alur penuh', () => {
    it('gender -> asal -> tersimpan lengkap (rank member, tanpa referrer)', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('register'));
      await gender(bot, 'female');
      expect(bot.callsTo('editMessageText')[0].payload.text).toBe('Gender kamu: female.');
      expect(texts(bot).at(-1)).toMatch(/kota asal/);
      expect(await userRow()).toBeUndefined(); // belum disimpan sebelum asal diisi

      await origin(bot, '  Surabaya  ');
      const u = await userRow();
      expect(u).toMatchObject({
        username: `tester${U}`,
        gender: 'female',
        origin: 'Surabaya', // di-trim
        rank: 'member',
        is_active: 1,
        referrer_id: null,
      });
      expect(u.registered_at).toBeTruthy();
      expect(texts(bot).at(-1)).toMatch(/Pendaftaran berhasil/);
    });

    it('asal "-" disimpan NULL', async () => {
      const bot = buildBot();
      await fullRegister(bot, 'other', '-');
      expect((await userRow()).origin).toBeNull();
      expect((await userRow()).gender).toBe('other');
    });

    it('user tanpa username Telegram: username NULL', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('register', '', { from: { username: undefined } }));
      await sendUpdate(bot, callbackQuery('gender_male', { from: { username: undefined } }));
      await sendUpdate(bot, textMessage('Medan', { from: { username: undefined } }));
      expect((await userRow()).username).toBeNull();
    });

    it('teks asal hanya diproses sekali: teks berikutnya tidak menimpa/menambah baris', async () => {
      const bot = buildBot();
      await fullRegister(bot, 'male', 'Bandung');
      await origin(bot, 'Jakarta');
      const rows = await q('SELECT origin FROM users WHERE telegram_id = ?', [U]);
      expect(rows).toEqual([{ origin: 'Bandung' }]);
    });

    it('teks sebelum memilih gender tidak membuat user', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('register'));
      await origin(bot, 'Jakarta');
      expect(await userRow()).toBeUndefined();
    });

    it('dua user terdaftar bersamaan tidak saling bercampur (sesi per user)', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('register', '', { userId: 1 }));
      await sendUpdate(bot, command('register', '', { userId: 2 }));
      await gender(bot, 'male', 1);
      await gender(bot, 'female', 2);
      await origin(bot, 'A', 2);
      await origin(bot, 'B', 1);
      expect(await userRow(1)).toMatchObject({ gender: 'male', origin: 'B' });
      expect(await userRow(2)).toMatchObject({ gender: 'female', origin: 'A' });
    });
  });

  describe('input bermasalah', () => {
    it('asal > 100 karakter: ditolak, sesi tetap, bisa ulang dengan asal valid', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('register'));
      await gender(bot, 'male');
      await origin(bot, 'x'.repeat(101));
      expect(await userRow()).toBeUndefined();
      expect(texts(bot).at(-1)).toMatch(/maksimal 100/);

      await origin(bot, 'x'.repeat(100));
      expect((await userRow()).origin).toBe('x'.repeat(100));
      expect(texts(bot).at(-1)).toMatch(/Pendaftaran berhasil/);
    });

    it('tombol gender basi (sesi hilang, mis. bot restart): tidak crash, arahkan ke /register', async () => {
      const bot = buildBot();
      await gender(bot, 'male'); // tanpa /register sebelumnya: ctx.session.registration undefined
      expect(bot.errors).toHaveLength(0);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
      expect(texts(bot).join('\n')).toMatch(/\/register/);
      expect(await userRow()).toBeUndefined();
    });

    it('tombol gender basi dari user yang sudah terdaftar: tidak membuka sesi registrasi', async () => {
      await seedUser({ telegram_id: U, origin: 'Bandung' });
      const bot = buildBot();
      await gender(bot, 'female');
      await origin(bot, 'Jakarta');
      expect(await userRow()).toMatchObject({ origin: 'Bandung', gender: 'laki-laki' });
    });

    it('nilai gender di luar pilihan (callback palsu) ditolak', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('register'));
      await gender(bot, 'attacker');
      await origin(bot, 'Jakarta');
      expect(await userRow()).toBeUndefined();
    });

    it('sudah terdaftar di tengah alur (mis. dari tab lain): "sudah terdaftar", data lama utuh', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('register'));
      await gender(bot, 'male');
      await seedUser({ telegram_id: U, origin: 'Lama', gender: 'female' }); // terdaftar dari jalur lain
      await origin(bot, 'Baru');
      expect(await q('SELECT * FROM users WHERE telegram_id = ?', [U])).toHaveLength(1);
      expect(await userRow()).toMatchObject({ origin: 'Lama', gender: 'female' });
      expect(texts(bot).at(-1)).toMatch(/sudah terdaftar/);
    });

    it('teks asal dikirim paralel: hanya satu baris, tanpa error', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('register'));
      await gender(bot, 'male');
      await Promise.allSettled([origin(bot, 'A'), origin(bot, 'B')]);
      expect(await q('SELECT * FROM users WHERE telegram_id = ?', [U])).toHaveLength(1);
    });
  });

  describe('referral: kode dari /start', () => {
    const start = (bot, payload, userId = U) => sendUpdate(bot, command('start', payload, { userId }));

    // Rank minimum referral bawaan: gold (tingkat = price_idr). Pengundang di test ini gold.
    beforeEach(async () => {
      configService.cache.clear();
      await db.query(
        "INSERT INTO rank_confession_limits (`rank`, max_count, is_active, price_idr) VALUES ('member', 1, 1, 0), ('silver', 3, 1, 10000), ('gold', 5, 1, 25000), ('diamond', 9, 1, 100000)"
      );
      await seedUser({ telegram_id: REFERRER, username: 'sponsor', rank: 'gold' });
    });

    it('/start <id> lalu daftar -> users.referrer_id terisi, tidak ada reward saat daftar', async () => {
      const bot = buildBot();
      await start(bot, String(REFERRER));
      await fullRegister(bot);
      expect((await userRow()).referrer_id).toBe(REFERRER);
      // Reward baru cair saat pembelian rank pertama: saat daftar tidak ada koin / payout
      expect(await q('SELECT * FROM referral_payouts')).toHaveLength(0);
      expect(await q('SELECT * FROM coin_transactions')).toHaveLength(0);
    });

    it('tanpa kode: referrer_id NULL', async () => {
      const bot = buildBot();
      await start(bot, '');
      await fullRegister(bot);
      expect((await userRow()).referrer_id).toBeNull();
    });

    it('kode = id sendiri diabaikan', async () => {
      const bot = buildBot();
      await start(bot, String(U));
      await fullRegister(bot);
      expect((await userRow()).referrer_id).toBeNull();
    });

    it('kode bukan angka diabaikan', async () => {
      const bot = buildBot();
      await start(bot, 'abc');
      await fullRegister(bot);
      expect((await userRow()).referrer_id).toBeNull();
    });

    it('referrer yang belum terdaftar: kode diabaikan, pendaftaran tetap sukses', async () => {
      const bot = buildBot();
      await start(bot, '999999');
      await fullRegister(bot);
      expect((await userRow()).referrer_id).toBeNull();
    });

    it('pengundang di bawah rank minimum (link dibuat sendiri): kode diabaikan, pendaftaran sukses', async () => {
      await db.query("UPDATE users SET `rank` = 'silver' WHERE telegram_id = ?", [REFERRER]);
      const bot = buildBot();
      await start(bot, String(REFERRER));
      await fullRegister(bot);
      expect((await userRow()).referrer_id).toBeNull();
      expect(texts(bot).at(-1)).toMatch(/Pendaftaran berhasil/);
    });

    it('pengundang di atas rank minimum (diamond) tetap tercatat', async () => {
      await db.query("UPDATE users SET `rank` = 'diamond' WHERE telegram_id = ?", [REFERRER]);
      const bot = buildBot();
      await start(bot, String(REFERRER));
      await fullRegister(bot);
      expect((await userRow()).referrer_id).toBe(REFERRER);
    });

    it('rank minimum "member" (semua boleh): pengundang member tercatat', async () => {
      await configService.set('referral_min_rank', 'member');
      await db.query("UPDATE users SET `rank` = 'member' WHERE telegram_id = ?", [REFERRER]);
      const bot = buildBot();
      await start(bot, String(REFERRER));
      await fullRegister(bot);
      expect((await userRow()).referrer_id).toBe(REFERRER);
    });

    it('kode dipakai sekali: sesi bersih setelah daftar', async () => {
      const bot = buildBot();
      await start(bot, String(REFERRER));
      await fullRegister(bot);
      // /start tanpa kode setelah selesai tidak mengubah referrer yang sudah tersimpan
      await start(bot, '');
      expect((await userRow()).referrer_id).toBe(REFERRER);
    });

    it('user sudah terdaftar membuka link referral: referrer lama tidak berubah', async () => {
      await seedUser({ telegram_id: U, username: 'old' });
      await db.query('UPDATE users SET referrer_id = NULL WHERE telegram_id = ?', [U]);
      const bot = buildBot();
      await start(bot, String(REFERRER));
      await sendUpdate(bot, command('register'));
      expect(texts(bot).at(-1)).toBe('Kamu sudah terdaftar.');
      expect((await userRow()).referrer_id).toBeNull();
    });
  });
});

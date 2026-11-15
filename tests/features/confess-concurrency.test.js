// Menfess di bawah beban/latensi: batas harian tidak boleh tembus saat pengiriman lambat atau bersamaan,
// slot dilepas bila gagal, saldo gratis atomik, dan alur tidak lebih lambat dari 3 panggilan Telegram berurutan.
// Memakai setupBot() asli + MySQL test; Telegram di-stub dengan latensi buatan.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { setupBot } from '../../src/bot.js';
import { configService } from '../../src/services/config.service.js';
import * as ConfessionRepo from '../../src/repositories/confession.repo.js';
import * as UserRepo from '../../src/repositories/user.repo.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { command, textMessage, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const U = 111111;
const CHANNEL = process.env.TARGET_CHANNEL_ID;
const TABLES = [
  'users', 'confessions', 'action_rate_limits', 'user_bans', 'rank_confession_limits', 'bot_config',
  'leaderboards', 'achievements', 'user_achievements', 'user_badges', 'dagetan', 'daget_winners', 'bot_sessions', 'anonymous_chats',
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const same = (a, b) => String(a) === String(b);
const q = async (sql, p = []) => (await db.query(sql, p))[0];

function buildBot({ latency = 0, failChannel = false } = {}) {
  const msg = (p, id) => ({ message_id: id, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text });
  let seq = 9000;
  const slow = (fn) => async (p, m) => { if (latency) await sleep(latency); return fn(p, m); };
  const bot = createTestBot({
    session: false,
    responses: {
      sendMessage: slow((p) => {
        if (failChannel && same(p.chat_id, CHANNEL)) throw new Error('Bad Request: chat not found');
        return msg(p, ++seq);
      }),
      editMessageReplyMarkup: slow((p) => msg(p, 1)),
      answerCallbackQuery: slow(() => true),
      getChatMember: slow(() => ({ status: 'member', user: { id: 1 } })),
    },
  });
  bot.app = setupBot(bot);
  return bot;
}
const press = (bot, userId = U) => sendUpdate(bot, callbackQuery('btn_confess', { userId }));
const submit = (bot, text, userId = U) => sendUpdate(bot, textMessage(text, { userId }));
const channelMsgs = (bot) => bot.callsTo('sendMessage').filter((c) => same(c.payload.chat_id, CHANNEL));
const userMsgs = (bot) => bot.callsTo('sendMessage').filter((c) => same(c.payload.chat_id, U)).map((c) => c.payload.text);
const rateRows = () => q('SELECT * FROM action_rate_limits');
const setupUser = async (over = {}) => {
  await db.query("INSERT INTO rank_confession_limits (`rank`, max_count, is_active, hitme_max_count, showme_max_count) VALUES ('member', 1, 1, 1, 1)");
  await seedUser({ telegram_id: U, username: 'alice', gender: 'perempuan', origin: 'Bandung', rank: 'member', ...over });
};

describe('menfess: batas harian, keberhasilan, dan kecepatan', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 0);
    await resetDb(TABLES);
    await configService.init();
    await setupUser();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  describe('batas tidak boleh tembus', () => {
    it('pengiriman pertama masih berjalan (Telegram lambat), user menekan tombol lagi + mengetik + /start: hanya SATU menfess terbit', async () => {
      const bot = buildBot({ latency: 220 });
      await press(bot);
      const first = submit(bot, 'menfess pertama');
      await sleep(100);
      const second = (async () => {
        await press(bot);
        await submit(bot, 'menfess kedua');
      })();
      const third = (async () => { await sleep(500); await sendUpdate(bot, command('start', '', { userId: U })); })();
      await Promise.all([first, second, third]);

      expect(channelMsgs(bot)).toHaveLength(1);
      expect(await q("SELECT id FROM confessions WHERE status = 'published'")).toHaveLength(1);
      expect(await rateRows()).toHaveLength(1);
    });

    it('dua teks menfess bersamaan dari satu user: hanya satu yang terbit', async () => {
      const bot = buildBot({ latency: 60 });
      await press(bot);
      await Promise.all([submit(bot, 'teks A'), submit(bot, 'teks B')]);
      expect(channelMsgs(bot)).toHaveLength(1);
      expect(await rateRows()).toHaveLength(1);
      const replies = userMsgs(bot);
      expect(replies.filter((t) => /berhasil dipublish/.test(t))).toHaveLength(1);
      // Teks kedua mendapati alur sudah ditutup oleh yang pertama: diabaikan (tidak pernah terbit dua kali).
      expect(await q("SELECT id FROM confessions WHERE status = 'published'")).toHaveLength(1);
    });

    it('reserveActionSlot: 10 permintaan paralel dengan batas 3 -> tepat 3 berhasil', async () => {
      const results = await Promise.all(Array.from({ length: 10 }, () => ConfessionRepo.reserveActionSlot(U, 'confess', 3, 3_600_000)));
      expect(results.filter((r) => r.ok)).toHaveLength(3);
      expect(await rateRows()).toHaveLength(3);
      expect(results.filter((r) => !r.ok).every((r) => r.count === 3)).toBe(true);
    });

    it('baris lama di luar jendela tidak menghalangi; baris di dalam jendela dihitung', async () => {
      await db.query("INSERT INTO action_rate_limits (telegram_id, action_type, sent_at) VALUES (?, 'confess', NOW() - INTERVAL 9 HOUR)", [U]);
      expect((await ConfessionRepo.reserveActionSlot(U, 'confess', 1, 8 * 3_600_000)).ok).toBe(true);
      expect((await ConfessionRepo.reserveActionSlot(U, 'confess', 1, 8 * 3_600_000)).ok).toBe(false);
    });
  });

  describe('slot dilepas bila gagal', () => {
    it('gagal kirim ke channel: tidak ada baris rate-limit, menfess ditandai failed, user bisa mencoba lagi', async () => {
      const bad = buildBot({ failChannel: true });
      await press(bad);
      await submit(bad, 'akan gagal');
      expect(await rateRows()).toHaveLength(0);
      expect((await q('SELECT status FROM confessions'))[0].status).toBe('failed');
      expect(userMsgs(bad).some((t) => /Terjadi kesalahan/.test(t))).toBe(true);

      const ok = buildBot();
      await press(ok);
      await submit(ok, 'coba lagi');
      expect(channelMsgs(ok)).toHaveLength(1);
      expect(await rateRows()).toHaveLength(1);
    });

    it('releaseActionSlot menghapus tepat baris itu', async () => {
      const a = await ConfessionRepo.reserveActionSlot(U, 'confess', 5, 3_600_000);
      const b = await ConfessionRepo.reserveActionSlot(U, 'confess', 5, 3_600_000);
      await ConfessionRepo.releaseActionSlot(a.id);
      expect((await rateRows()).map((r) => r.id)).toEqual([b.id]);
    });
  });

  describe('saldo menfess gratis atomik', () => {
    beforeEach(async () => {
      await db.query('UPDATE users SET free_menfess_balance = 1 WHERE telegram_id = ?', [U]);
      await db.query("INSERT INTO action_rate_limits (telegram_id, action_type) VALUES (?, 'confess')", [U]); // jatah reguler sudah habis
    });

    it('saldo 1, dua teks bersamaan: satu terbit gratis, saldo 0 (tidak negatif)', async () => {
      const bot = buildBot({ latency: 60 });
      await press(bot);
      await Promise.all([submit(bot, 'teks A'), submit(bot, 'teks B')]);
      expect(channelMsgs(bot)).toHaveLength(1);
      expect((await q('SELECT free_menfess_balance AS b FROM users WHERE telegram_id = ?', [U]))[0].b).toBe(0);
      expect(userMsgs(bot).filter((t) => /Menfess gratis berhasil terkirim! Sisa saldo: \*0\*/.test(t))).toHaveLength(1);
      expect(await rateRows()).toHaveLength(1); // menfess gratis tidak memakai jatah reguler
    });

    it('gagal kirim: saldo dikembalikan', async () => {
      const bot = buildBot({ failChannel: true });
      await press(bot);
      await submit(bot, 'akan gagal');
      expect((await q('SELECT free_menfess_balance AS b FROM users WHERE telegram_id = ?', [U]))[0].b).toBe(1);
    });

    it('claimFreeMenfess: paralel pada saldo 2 -> tepat 2 berhasil, saldo akhir 0', async () => {
      await db.query('UPDATE users SET free_menfess_balance = 2 WHERE telegram_id = ?', [U]);
      const r = await Promise.all(Array.from({ length: 6 }, () => UserRepo.claimFreeMenfess(U)));
      expect(r.filter((x) => x !== null)).toHaveLength(2);
      expect(r.filter((x) => x !== null).sort()).toEqual([0, 1]);
      expect((await q('SELECT free_menfess_balance AS b FROM users WHERE telegram_id = ?', [U]))[0].b).toBe(0);
    });

    it('saldo gratis dibaca TERBARU (bukan snapshot sesi): saldo yang ditambah setelah tombol ditekan tetap terpakai', async () => {
      await db.query('UPDATE users SET free_menfess_balance = 0 WHERE telegram_id = ?', [U]);
      await db.query('DELETE FROM action_rate_limits');
      const bot = buildBot();
      await press(bot); // snapshot sesi: saldo 0
      await db.query('UPDATE users SET free_menfess_balance = 3 WHERE telegram_id = ?', [U]); // mis. nonton iklan
      await submit(bot, 'pakai saldo baru');
      expect(userMsgs(bot).some((t) => /Menfess gratis berhasil terkirim! Sisa saldo: \*2\*/.test(t))).toBe(true);
      expect(await rateRows()).toHaveLength(0);
    });
  });

  describe('kecepatan', () => {
    it('latensi Telegram 120 ms: menfess selesai dalam < 5 panggilan berurutan (sebelumnya 5 berurutan + DB)', async () => {
      const L = 120;
      const bot = buildBot({ latency: L });
      await press(bot);
      const t0 = performance.now();
      await submit(bot, 'uji kecepatan');
      const dt = performance.now() - t0;
      expect(channelMsgs(bot)).toHaveLength(1);
      expect(dt).toBeLessThan(5 * L); // kini sekitar 3 x L + DB
    });

    it('pesan "mengirim" dan "berhasil" tetap berurutan dan tidak ada yang hilang', async () => {
      const bot = buildBot({ latency: 40 });
      await press(bot);
      await submit(bot, 'urutan pesan');
      const replies = userMsgs(bot);
      const iPending = replies.findIndex((t) => /Mengirim menfess/.test(t));
      const iDone = replies.findIndex((t) => /berhasil dipublish/.test(t));
      expect(iPending).toBeGreaterThanOrEqual(0);
      expect(iDone).toBeGreaterThan(iPending);
    });

    it('menfess tetap terbit utuh: tombol Show Me/Report ditambahkan, leaderboard dan jumlah menfess tercatat', async () => {
      const bot = buildBot();
      await press(bot);
      await submit(bot, 'lengkap #tag');
      expect(bot.callsTo('editMessageReplyMarkup')).toHaveLength(1);
      expect((await q('SELECT confession_count AS c FROM users WHERE telegram_id = ?', [U]))[0].c).toBe(1);
      expect((await q("SELECT COUNT(*) AS n FROM leaderboards WHERE type = 'weekly_confessions'"))[0].n).toBeGreaterThan(0);
      expect((await q("SELECT status, tags FROM confessions"))[0]).toMatchObject({ status: 'published', tags: '#tag' });
    });
  });
});

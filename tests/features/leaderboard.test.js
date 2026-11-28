// Fitur P2: papan peringkat mingguan (/leaderboard, refresh), pencatatan skor (recordAction),
// kunci minggu, dan job reset mingguan (pemenang -> badge + pengumuman).
// Memakai kode asli + MySQL test; hanya Telegram yang di-stub. Hanya `Date` yang dipalsukan (bukan timer).
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import leaderboardCommand from '../../src/commands/leaderboard.js';
import { runWeeklyReset } from '../../src/jobs/weekly-reset.js';
import * as LeaderboardRepo from '../../src/repositories/leaderboard.repo.js';
import { configService } from '../../src/services/config.service.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { command, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const GROUP = process.env.DISCUSSION_GROUP_ID;
const TABLES = ['users', 'leaderboards', 'user_badges', 'bot_config'];
const q = async (sql, params = []) => (await db.query(sql, params))[0];

// Tanggal lokal (server dan test sama-sama memakai zona waktu proses).
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h, 0, 0);
const freezeAt = (date) => vi.useFakeTimers({ toFake: ['Date'], now: date });

const setBoard = async (flagOn) => configService.set('feature_leaderboard_enabled', flagOn ? '1' : '0');
const add = (userId, type, score, week, year) =>
  db.query('INSERT INTO leaderboards (user_id, type, score, week_of_year, year) VALUES (?, ?, ?, ?, ?)', [userId, type, score, week, year]);

function buildBot(opts) {
  const bot = createTestBot(opts);
  leaderboardCommand(bot);
  return bot;
}
const lastSent = (bot) => bot.callsTo('sendMessage').at(-1)?.payload;
const lastEdit = (bot) => bot.callsTo('editMessageText').at(-1)?.payload;

describe('fitur leaderboard', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
    await configService.init();
    await setBoard(true);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    await setBoard(false);
    await closeDb();
  });

  describe('kunci minggu', () => {
    it.each([
      [at(2024, 12, 29), 52, 2024], // Minggu terakhir 2024
      [at(2024, 12, 30), 1, 2025], // Senin -> minggu 1 tahun-minggu 2025
      [at(2024, 12, 31), 1, 2025],
      [at(2025, 1, 1), 1, 2025],
      [at(2025, 1, 5), 1, 2025],
      [at(2025, 1, 6), 2, 2025],
      [at(2022, 12, 27), 1, 2023],
      [at(2025, 6, 15), 24, 2025],
    ])('%s -> minggu %i tahun %i', (date, week, year) => {
      expect(LeaderboardRepo.getWeekKey(date)).toEqual({ week, year });
    });
  });

  describe('recordAction', () => {
    beforeEach(() => seedUser({ telegram_id: 1, username: 'a' }));

    it('menambah skor per user + jenis + minggu', async () => {
      await LeaderboardRepo.recordAction(1, 'weekly_confessions');
      await LeaderboardRepo.recordAction(1, 'weekly_confessions', 2);
      await LeaderboardRepo.recordAction(1, 'weekly_hitme_received');
      const rows = await q('SELECT type, score FROM leaderboards ORDER BY type');
      expect(rows.map((r) => [r.type, r.score])).toEqual([['weekly_confessions', 3], ['weekly_hitme_received', 1]]);
    });

    it('argumen kosong: diabaikan', async () => {
      await LeaderboardRepo.recordAction(null, 'weekly_confessions');
      await LeaderboardRepo.recordAction(1, '');
      expect(await q('SELECT * FROM leaderboards')).toHaveLength(0);
    });

    it('user tidak ada (FK): tidak melempar', async () => {
      await expect(LeaderboardRepo.recordAction(424242, 'weekly_confessions')).resolves.toBeUndefined();
      expect(await q('SELECT * FROM leaderboards')).toHaveLength(0);
    });

    it('pergantian tahun: 30 Des 2024 dan 2 Jan 2025 satu minggu (minggu 1/2025), tidak tercampur dengan minggu 1/2024', async () => {
      await add(1, 'weekly_confessions', 5, 1, 2024); // minggu 1 tahun 2024 yang lalu
      freezeAt(at(2024, 12, 30));
      await LeaderboardRepo.recordAction(1, 'weekly_confessions');
      freezeAt(at(2025, 1, 2));
      await LeaderboardRepo.recordAction(1, 'weekly_confessions');
      const rows = await q('SELECT week_of_year, year, score FROM leaderboards ORDER BY year');
      expect(rows.map((r) => [r.week_of_year, r.year, r.score])).toEqual([[1, 2024, 5], [1, 2025, 2]]);
    });
  });

  describe('/leaderboard', () => {
    beforeEach(async () => {
      freezeAt(at(2025, 3, 12)); // Rabu
      await seedUser({ telegram_id: 1, username: 'andi' });
      await seedUser({ telegram_id: 2, username: 'budi_x' });
      await seedUser({ telegram_id: 3, username: 'cici' });
      await seedUser({ telegram_id: 4, username: null });
    });
    const week = () => LeaderboardRepo.getWeekKey(at(2025, 3, 12));

    it('fitur nonaktif: pesan "tidak aktif"', async () => {
      await setBoard(false);
      const bot = buildBot();
      await sendUpdate(bot, command('leaderboard'));
      expect(lastSent(bot).text).toMatch(/tidak aktif/);
    });

    it('tombol menu "Peringkat" (btn_leaderboard) = /leaderboard; fitur nonaktif: alert, tanpa pesan', async () => {
      const bot = buildBot();
      await sendUpdate(bot, callbackQuery('btn_leaderboard'));
      expect(lastSent(bot).text).toMatch(/Papan Peringkat Mingguan/);
      await setBoard(false);
      bot.resetCalls();
      await sendUpdate(bot, callbackQuery('btn_leaderboard'));
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
      expect(bot.callsTo('answerCallbackQuery')[0].payload.show_alert).toBe(true);
    });

    it('belum ada data: dua bagian "Belum ada data" (tanpa Top Donatur)', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('leaderboard'));
      expect(lastSent(bot).text.match(/Belum ada data/g)).toHaveLength(2);
      expect(lastSent(bot).text).not.toMatch(/Donatur/);
      expect(lastSent(bot).reply_markup.inline_keyboard[0][0].callback_data).toBe('leaderboard_refresh');
    });

    it('urut skor menurun, seri: yang lebih dulu tercatat di atas', async () => {
      const { week: w, year } = week();
      await add(2, 'weekly_confessions', 5, w, year);
      await add(1, 'weekly_confessions', 9, w, year);
      await add(3, 'weekly_confessions', 5, w, year);
      const bot = buildBot();
      await sendUpdate(bot, command('leaderboard'));
      const t = lastSent(bot).text;
      expect(t.indexOf('@andi')).toBeLessThan(t.indexOf('budi'));
      expect(t.indexOf('budi')).toBeLessThan(t.indexOf('@cici'));
      expect(t).toMatch(/1\. @andi - \*9\* poin/);
    });

    it('Top Donatur tidak tampil walau ada data weekly_donations', async () => {
      const { week: w, year } = week();
      await add(1, 'weekly_donations', 50000, w, year);
      const bot = buildBot();
      await sendUpdate(bot, command('leaderboard'));
      expect(lastSent(bot).text).not.toMatch(/Donatur|andi/);
    });

    it('hanya 5 teratas per jenis', async () => {
      const { week: w, year } = week();
      for (let i = 10; i < 17; i++) {
        await seedUser({ telegram_id: i, username: `u${i}` });
        await add(i, 'weekly_hitme_received', i, w, year);
      }
      const bot = buildBot();
      await sendUpdate(bot, command('leaderboard'));
      const t = lastSent(bot).text;
      expect(t).toMatch(/5\. @u12 /);
      expect(t).not.toContain('@u11');
    });

    it('minggu lain / tahun lain tidak ikut', async () => {
      const { week: w, year } = week();
      await add(1, 'weekly_confessions', 50, w - 1, year);
      await add(2, 'weekly_confessions', 50, w, year - 1);
      const bot = buildBot();
      await sendUpdate(bot, command('leaderboard'));
      expect(lastSent(bot).text).not.toContain('@andi');
      expect(lastSent(bot).text).not.toContain('budi');
    });

    it('username berisi "_" di-escape (Markdown tidak rusak)', async () => {
      const { week: w, year } = week();
      await add(2, 'weekly_confessions', 3, w, year);
      const bot = buildBot();
      await sendUpdate(bot, command('leaderboard'));
      expect(lastSent(bot).text).toContain('@budi\\_x');
    });

    it('user yang menyembunyikan username tampil "Anonim"; tanpa username: User (4 digit terakhir)', async () => {
      const { week: w, year } = week();
      await db.query('UPDATE users SET hide_username = 1 WHERE telegram_id = 1');
      await add(1, 'weekly_confessions', 3, w, year);
      await seedUser({ telegram_id: 9990004, username: null });
      await add(9990004, 'weekly_confessions', 2, w, year);
      const bot = buildBot();
      await sendUpdate(bot, command('leaderboard'));
      expect(lastSent(bot).text).toMatch(/1\. Anonim - \*3\*/);
      expect(lastSent(bot).text).toMatch(/2\. User \(0004\) - \*2\*/);
      expect(lastSent(bot).text).not.toContain('andi');
    });

    it('bisa dipakai di grup', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('leaderboard', '', { chatType: 'supergroup' }));
      expect(lastSent(bot).text).toMatch(/Papan Peringkat Mingguan/);
    });

    it('error DB: pesan error, tidak melempar', async () => {
      const spy = vi.spyOn(LeaderboardRepo, 'getTop').mockRejectedValueOnce(new Error('db down'));
      const bot = buildBot();
      await sendUpdate(bot, command('leaderboard'));
      expect(lastSent(bot).text).toMatch(/Terjadi kesalahan/);
      spy.mockRestore();
    });

    describe('refresh', () => {
      it('mengedit pesan, callback dijawab sekali', async () => {
        const { week: w, year } = week();
        await add(1, 'weekly_confessions', 4, w, year);
        const bot = buildBot();
        await sendUpdate(bot, callbackQuery('leaderboard_refresh'));
        expect(lastEdit(bot).text).toContain('@andi');
        expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
      });

      it('fitur nonaktif: alert, tidak mengedit', async () => {
        await setBoard(false);
        const bot = buildBot();
        await sendUpdate(bot, callbackQuery('leaderboard_refresh'));
        expect(bot.callsTo('answerCallbackQuery')[0].payload.show_alert).toBe(true);
        expect(bot.callsTo('editMessageText')).toHaveLength(0);
      });

      it('isi tidak berubah ("message is not modified"): dijawab sekali, tanpa error', async () => {
        const bot = buildBot({
          responses: {
            editMessageText: () => {
              throw Object.assign(new Error('400: Bad Request: message is not modified'), {
                description: 'Bad Request: message is not modified',
              });
            },
          },
        });
        await sendUpdate(bot, callbackQuery('leaderboard_refresh'));
        const ans = bot.callsTo('answerCallbackQuery');
        expect(ans).toHaveLength(1);
        expect(ans[0].payload.text).toMatch(/terbaru/);
      });

      it('error lain saat edit: dijawab sekali dengan pesan gagal', async () => {
        const bot = buildBot({ responses: { editMessageText: () => { throw new Error('boom'); } } });
        await sendUpdate(bot, callbackQuery('leaderboard_refresh'));
        const ans = bot.callsTo('answerCallbackQuery');
        expect(ans).toHaveLength(1);
        expect(ans[0].payload.text).toMatch(/Gagal/);
      });
    });
  });

  describe('reset mingguan', () => {
    // Senin 6 Jan 2025 00:01 -> memproses minggu lalu = minggu 1 tahun 2025 (30 Des - 5 Jan)
    const MONDAY = at(2025, 1, 6, 0);
    const LAST = { week: 1, year: 2025 };
    const badges = () => q('SELECT user_id, badge_title, badge_icon FROM user_badges ORDER BY user_id');
    const run = async (bot) => {
      freezeAt(MONDAY);
      await runWeeklyReset(bot, GROUP);
      vi.useRealTimers();
    };

    beforeEach(async () => {
      for (const [id, name] of [[1, 'andi'], [2, 'budi_x'], [3, 'cici'], [4, 'dodi'], [5, 'eka']]) {
        await seedUser({ telegram_id: id, username: name });
      }
    });

    it('pemenang tiap kategori mendapat badge dan diumumkan ke grup', async () => {
      await add(1, 'weekly_confessions', 9, LAST.week, LAST.year);
      await add(2, 'weekly_confessions', 7, LAST.week, LAST.year);
      await add(3, 'weekly_hitme_received', 4, LAST.week, LAST.year);
      await add(4, 'weekly_donations', 25000, LAST.week, LAST.year);
      const bot = createTestBot();
      await run(bot);
      const msg = bot.callsTo('sendMessage');
      expect(msg).toHaveLength(1);
      expect(String(msg[0].payload.chat_id)).toBe(String(GROUP));
      const t = msg[0].payload.text;
      expect(t).toMatch(/Minggu ke-1, 2025/);
      expect(t).toMatch(/1\. @andi - \*9\* menfess/);
      expect(t).toMatch(/2\. @budi\\_x - \*7\* menfess/);
      expect(t).toMatch(/1\. @cici - \*4\* kali di-hit/);
      expect(t).toMatch(/Rp 25\.000/);
      const b = await badges();
      expect(b.map((x) => [x.user_id, x.badge_title])).toEqual([
        [1, 'Top Menfess #1'], [2, 'Top Menfess #2'], [3, 'Top Populer #1'], [4, 'Top Donatur #1'],
      ]);
    });

    it('hanya 3 teratas yang dapat badge', async () => {
      for (const [id, sc] of [[1, 10], [2, 8], [3, 6], [4, 4], [5, 2]]) await add(id, 'weekly_confessions', sc, LAST.week, LAST.year);
      const bot = createTestBot();
      await run(bot);
      expect((await badges()).map((b) => b.user_id)).toEqual([1, 2, 3]);
    });

    it('skor minggu berjalan / minggu lain tidak dihitung', async () => {
      await add(1, 'weekly_confessions', 9, 2, 2025);
      await add(2, 'weekly_confessions', 9, 1, 2024);
      const bot = createTestBot();
      await run(bot);
      expect(await badges()).toHaveLength(0);
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('integrasi pergantian tahun: skor yang dicatat 30 Des 2024 dihitung di reset 6 Jan 2025', async () => {
      await LeaderboardRepo.recordAction(1, 'weekly_confessions'); // sekarang (real) - bukan minggu itu
      await db.query('DELETE FROM leaderboards');
      freezeAt(at(2024, 12, 30));
      await LeaderboardRepo.recordAction(2, 'weekly_confessions');
      vi.useRealTimers();
      const bot = createTestBot();
      await run(bot);
      expect((await badges()).map((b) => b.user_id)).toEqual([2]);
    });

    it('user menyembunyikan username: diumumkan "Anonim"', async () => {
      await db.query('UPDATE users SET hide_username = 1 WHERE telegram_id = 1');
      await add(1, 'weekly_confessions', 9, LAST.week, LAST.year);
      const bot = createTestBot();
      await run(bot);
      expect(bot.callsTo('sendMessage')[0].payload.text).toMatch(/1\. Anonim - \*9\* menfess/);
      expect(bot.callsTo('sendMessage')[0].payload.text).not.toContain('andi');
      expect(await badges()).toHaveLength(1); // badge tetap diberikan
    });

    it('menang di dua kategori: satu badge per user (yang terakhir menimpa)', async () => {
      await add(1, 'weekly_confessions', 9, LAST.week, LAST.year);
      await add(1, 'weekly_hitme_received', 9, LAST.week, LAST.year);
      const bot = createTestBot();
      await run(bot);
      const b = await badges();
      expect(b).toHaveLength(1);
      expect(b[0].badge_title).toBe('Top Populer #1');
    });

    it('badge kedaluwarsa dihapus; badge aktif milik non-pemenang tetap', async () => {
      await db.query("INSERT INTO user_badges (user_id, badge_title, badge_icon, expires_at) VALUES (4, 'Lama', 'x', NOW() - INTERVAL 1 DAY), (5, 'Aktif', 'y', NOW() + INTERVAL 3 DAY)");
      await add(1, 'weekly_confessions', 9, LAST.week, LAST.year);
      const bot = createTestBot();
      await run(bot);
      const ids = (await badges()).map((b) => [b.user_id, b.badge_title]);
      expect(ids).toEqual([[1, 'Top Menfess #1'], [5, 'Aktif']]);
    });

    it('badge lama pemenang diperbarui (bukan duplikat)', async () => {
      await db.query("INSERT INTO user_badges (user_id, badge_title, badge_icon, expires_at) VALUES (1, 'Top Menfess #3', 'x', NOW() + INTERVAL 2 DAY)");
      await add(1, 'weekly_confessions', 9, LAST.week, LAST.year);
      const bot = createTestBot();
      await run(bot);
      const b = await badges();
      expect(b).toHaveLength(1);
      expect(b[0].badge_title).toBe('Top Menfess #1');
    });

    it('gagal kirim pengumuman: tidak melempar, badge tetap terpasang', async () => {
      await add(1, 'weekly_confessions', 9, LAST.week, LAST.year);
      const bot = createTestBot({ responses: { sendMessage: () => { throw new Error('bot kicked'); } } });
      await expect(run(bot)).resolves.toBeUndefined();
      expect(await badges()).toHaveLength(1);
    });
  });
});

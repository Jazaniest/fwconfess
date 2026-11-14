// Fitur P2: Panel admin - statistik (ringkasan, rinci) di bot + halaman web /admin/statistics dan /admin/chat.
// Memakai startCommand (yang memasang panel admin) asli + MySQL test; hanya Telegram yang di-stub.
import path from 'node:path';
import express from 'express';
import session from 'express-session';
import expressLayouts from 'express-ejs-layouts';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import startCommand from '../../src/commands/start.js';
import adminRouter from '../../src/routes/admin.js';
import * as UserRepo from '../../src/repositories/user.repo.js';
import { Database } from '../../src/commands/database.js';
import * as StatsRepo from '../../src/repositories/stats.repo.js';
import * as BanRepo from '../../src/repositories/ban.repo.js';
import * as ChatRepo from '../../src/repositories/chat.repo.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const ADMIN = Number(process.env.ADMIN_ID);
const TABLES = ['users', 'confessions', 'reports', 'donations', 'action_rate_limits', 'user_bans', 'anonymous_chats', 'hitme_requests', 'dagetan', 'bot_config'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];

function buildBot(opts) {
  const bot = createTestBot(opts);
  startCommand(bot);
  return bot;
}
const click = (bot, data, userId = ADMIN) => sendUpdate(bot, callbackQuery(data, { userId }));
const lastEdit = (bot) => bot.callsTo('editMessageText').at(-1)?.payload;
const datas = (p) => (p?.reply_markup?.inline_keyboard ?? []).flat().map((b) => b.callback_data);

const addAction = (userId, type = 'confess', hoursAgo = 0) =>
  db.query('INSERT INTO action_rate_limits (telegram_id, action_type, sent_at) VALUES (?, ?, NOW() - INTERVAL ? HOUR)', [userId, type, hoursAgo]);
const addConfession = (status = 'published', daysAgo = 0, userId = 101) =>
  db.query('INSERT INTO confessions (telegram_id, message_text, status, channel_message_id, created_at) VALUES (?, ?, ?, ?, NOW() - INTERVAL ? DAY)', [userId, 'm', status, 1000 + Math.floor(Math.random() * 1e6), daysAgo]);
const setRegistered = (userId, daysAgo) => db.query('UPDATE users SET registered_at = NOW() - INTERVAL ? DAY WHERE telegram_id = ?', [daysAgo, userId]);

describe('panel admin: statistik', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
    await seedUser({ telegram_id: ADMIN, username: 'admin' });
    await seedUser({ telegram_id: 101, username: 'user_satu' });
    await seedUser({ telegram_id: 102, username: 'dua' });
    await seedUser({ telegram_id: 103, username: null });
    // semua user dianggap mendaftar lama (bukan "baru"), kecuali diatur di test
    await db.query('UPDATE users SET registered_at = NOW() - INTERVAL 90 DAY');
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  describe('ringkasan (admin_stats)', () => {
    it('menampilkan hitungan benar; tanpa baris "Total Comments" yang selalu 0', async () => {
      await addConfession('published');
      await addConfession('published', 3);
      await addConfession('pending');
      await addConfession('failed');
      await addConfession('deleted');
      await db.query("INSERT INTO reports (reporter_id, target_message_id, reason) VALUES (102, 1, 'spam'), (103, 1, 'sara')");
      const bot = buildBot();
      await click(bot, 'admin_stats');
      const t = lastEdit(bot).text;
      expect(t).toMatch(/Total Users: \*4\*/);
      expect(t).toMatch(/Total Menfess: \*2\*/); // hanya yang terbit
      expect(t).toMatch(/Total Laporan: \*2\*/);
      expect(t).not.toMatch(/Comments/);
      expect(t).toMatch(/WIB/);
      expect(datas(lastEdit(bot))).toEqual(['admin_stats', 'admin_detailed_stats', 'back_to_admin']);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
    });

    it('"Aktif" = user berbeda yang beraksi dalam 24 jam, BUKAN user yang baru mendaftar', async () => {
      await setRegistered(103, 0); // mendaftar hari ini tanpa aksi
      await addAction(101, 'confess', 1);
      await addAction(101, 'hitme', 2); // user sama -> dihitung sekali
      await addAction(102, 'showme', 5);
      await addAction(ADMIN, 'confess', 30); // kemarin -> tidak dihitung
      const bot = buildBot();
      await click(bot, 'admin_stats');
      expect(lastEdit(bot).text).toMatch(/Aktif 24 Jam Terakhir: \*2\*/);
    });

    it('"Di-ban" = ban aktif di user_bans: permanen dan sementara yang belum lewat; kedaluwarsa/dicabut tidak dihitung', async () => {
      await BanRepo.createBan(101, 'permanent', 'spam', null, ADMIN);
      await BanRepo.createBan(102, 'temporary', 'x', new Date(Date.now() + 3600_000), ADMIN);
      await BanRepo.createBan(103, 'temporary', 'x', new Date(Date.now() - 3600_000), ADMIN); // sudah lewat
      await BanRepo.createBan(ADMIN, 'permanent', 'x', null, ADMIN);
      await BanRepo.removeBan(ADMIN, ADMIN); // dicabut
      const bot = buildBot();
      await click(bot, 'admin_stats');
      expect(lastEdit(bot).text).toMatch(/Sedang Di-ban: \*2\*/);
    });

    it('user dengan is_active=0 tanpa baris ban tidak dihitung banned; user dengan dua ban aktif dihitung sekali', async () => {
      await db.query('UPDATE users SET is_active = 0 WHERE telegram_id = 101');
      expect(await UserRepo.getBannedUsersCount()).toBe(0);
      await db.query("INSERT INTO user_bans (telegram_id, ban_type, reason, is_active) VALUES (102, 'permanent', 'a', 1), (102, 'permanent', 'b', 1)");
      expect(await UserRepo.getBannedUsersCount()).toBe(1);
    });

    it('menghitung banned tidak mengubah data (read-only)', async () => {
      await BanRepo.createBan(103, 'temporary', 'x', new Date(Date.now() - 3600_000), ADMIN);
      const before = await q('SELECT is_active FROM user_bans');
      await UserRepo.getBannedUsersCount();
      expect(await q('SELECT is_active FROM user_bans')).toEqual(before);
    });

    it('Refresh dua kali dalam menit yang sama ("message is not modified"): tanpa error', async () => {
      const bot = buildBot({ responses: { editMessageText: () => { throw Object.assign(new Error('400: message is not modified'), { description: 'Bad Request: message is not modified' }); } } });
      await click(bot, 'admin_stats');
      expect(bot.errors).toHaveLength(0);
      expect(console.error).not.toHaveBeenCalled();
    });

    it('bukan admin: ditolak', async () => {
      const bot = buildBot();
      await click(bot, 'admin_stats', 101);
      await click(bot, 'admin_detailed_stats', 101);
      expect(bot.callsTo('editMessageText')).toHaveLength(0);
    });

    it('error DB: pesan error dengan tombol coba lagi', async () => {
      const spy = vi.spyOn(Database, 'getTotalUsers').mockRejectedValueOnce(new Error('db down'));
      const bot = buildBot();
      await click(bot, 'admin_stats');
      spy.mockRestore();
      expect(lastEdit(bot).text).toMatch(/Error memuat statistik/);
      expect(datas(lastEdit(bot))).toContain('admin_stats');
      expect(bot.errors).toHaveLength(0);
    });
  });

  describe('statistik rinci (admin_detailed_stats)', () => {
    it('tombol terdaftar & menampilkan pertumbuhan user, menfess, chat anonim, antrean Hit Me, laporan, donasi', async () => {
      await setRegistered(101, 0);
      await setRegistered(102, 3);
      await setRegistered(103, 20); // ADMIN tetap 90 hari lalu
      await addConfession('published', 0);
      await addConfession('published', 3);
      await addConfession('published', 20);
      await addConfession('failed', 0);
      await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status, revealed_at) VALUES (1, 101, 102, 'active', NULL), (2, 101, 103, 'ended', NOW()), (3, 102, 103, 'expired', NULL)");
      await db.query("INSERT INTO hitme_requests (confession_author_id, hitter_id, confession_id, status) VALUES (101, 102, 1, 'pending'), (101, 103, 1, 'pending'), (102, 103, 2, 'approved')");
      await db.query("INSERT INTO reports (reporter_id, target_message_id, reason, status) VALUES (102, 1, 'spam', 'pending'), (103, 1, 'sara', 'handled'), (102, 2, 'other', 'rejected')");
      await db.query("INSERT INTO donations (transaction_id, supporter_name, total_amount) VALUES ('d1', 'A', 15000), ('d2', 'B', 10000)");
      const bot = buildBot();
      await click(bot, 'admin_detailed_stats');
      const t = lastEdit(bot).text;
      expect(t).toMatch(/User baru\*\n• 24 jam: \*1\* \| 7 hari: \*2\* \| 30 hari: \*3\*/);
      expect(t).toMatch(/Menfess terbit\*\n• 24 jam: \*1\* \| 7 hari: \*2\* \| 30 hari: \*3\*/);
      expect(t).toMatch(/Aktif: \*1\* \| Selesai: \*2\* \| Total: \*3\*/);
      expect(t).toMatch(/Identitas terungkap: \*1\*/);
      expect(t).toMatch(/Request Hit Me menunggu: \*2\*/);
      expect(t).toMatch(/Pending: \*1\* \| Ditangani: \*1\* \| Ditolak: \*1\*/);
      expect(t).toMatch(/Total donasi:\* Rp\s?25\.000/);
      expect(datas(lastEdit(bot))).toEqual(['admin_detailed_stats', 'admin_stats', 'back_to_admin']);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
    });

    it('top pengirim menfess: urut jumlah, username di-escape, tanpa username tampil ID', async () => {
      for (let i = 0; i < 3; i++) await addAction(101, 'confess');
      await addAction(103, 'confess');
      await addAction(103, 'confess');
      await addAction(102, 'confess');
      await addAction(102, 'hitme'); // bukan aksi confess
      const bot = buildBot();
      await click(bot, 'admin_detailed_stats');
      const t = lastEdit(bot).text;
      expect(t).toMatch(/1\. @user\\_satu — \*3\*/);
      expect(t).toMatch(/2\. ID 103 — \*2\*/);
      expect(t).toMatch(/3\. @dua — \*1\*/);
    });

    it('kosong: semua angka 0 dan "Belum ada data"', async () => {
      await db.query('UPDATE users SET registered_at = NOW() - INTERVAL 90 DAY');
      const bot = buildBot();
      await click(bot, 'admin_detailed_stats');
      const t = lastEdit(bot).text;
      expect(t).toMatch(/Belum ada data/);
      expect(t).toMatch(/Request Hit Me menunggu: \*0\*/);
      expect(t).toMatch(/Rp\s?0/);
    });

    it('error: pesan error dengan tombol coba lagi', async () => {
      const spy = vi.spyOn(StatsRepo, 'getConfessionCounts').mockRejectedValueOnce(new Error('db down'));
      const bot = buildBot();
      await click(bot, 'admin_detailed_stats');
      spy.mockRestore();
      expect(lastEdit(bot).text).toMatch(/Error memuat statistik rinci/);
      expect(datas(lastEdit(bot))).toContain('admin_detailed_stats');
    });
  });

  describe('repositori', () => {
    it('getSessionStats membaca anonymous_chats (bukan tabel lama chat_sessions)', async () => {
      // tabel lama (tidak ada di spesifikasi skema produksi): buat sementara hanya untuk membuktikan tidak dibaca
      await db.query('CREATE TABLE IF NOT EXISTS chat_sessions (id INT AUTO_INCREMENT PRIMARY KEY, confession_id INT NOT NULL, confessor_id BIGINT NOT NULL, hitter_id BIGINT NOT NULL, is_active TINYINT(1) DEFAULT 1)');
      await db.query("INSERT INTO chat_sessions (confession_id, confessor_id, hitter_id, is_active) VALUES (1, 101, 102, 1)");
      await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status) VALUES (1, 101, 102, 'active'), (2, 101, 103, 'ended')");
      const s = await ChatRepo.getSessionStats();
      expect(s).toMatchObject({ total: 2, active: 1, completed: 1, messages: 0, reveals: 0 });
      await db.query('DELETE FROM chat_sessions');
    });
  });

  describe('halaman web', () => {
    function app() {
      const a = express();
      a.use(expressLayouts);
      a.set('layout', 'layout');
      a.set('view engine', 'ejs');
      a.set('views', path.resolve('./views'));
      a.use(session({ secret: 't', resave: false, saveUninitialized: true }));
      a.use((req, res, next) => { req.session.adminAuthed = true; req.session.adminUsername = 'admin'; res.locals.csrfToken = 't'; next(); });
      a.use('/admin', adminRouter);
      return a;
    }

    it('/admin/statistics: chat aktif dari anonymous_chats, banned = ban aktif, tanpa kartu "Pesan Anonymous"', async () => {
      await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status) VALUES (1, 101, 102, 'active'), (2, 101, 103, 'active'), (3, 102, 103, 'ended')");
      await BanRepo.createBan(101, 'permanent', 'x', null, ADMIN);
      await db.query('UPDATE users SET is_active = 0 WHERE telegram_id = 102'); // bukan ban
      const res = await request(app()).get('/admin/statistics');
      expect(res.status).toBe(200);
      const text = res.text.replace(/\s+/g, ' ');
      expect(text).toMatch(/Chat Session Aktif<\/p> <p[^>]*>2</);
      expect(text).toMatch(/User Banned<\/p> <p[^>]*>1</);
      expect(text).not.toContain('Pesan Anonymous');
    });

    it('/admin/chat: daftar chat anonim dengan status Aktif/Selesai', async () => {
      await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status, ended_at) VALUES (11, 101, 102, 'active', NULL), (12, 101, 103, 'ended', NOW())");
      const res = await request(app()).get('/admin/chat');
      expect(res.status).toBe(200);
      expect(res.text).toContain('#11');
      expect(res.text).toContain('#12');
      expect(res.text).toMatch(/Aktif/);
      expect(res.text).toMatch(/Selesai/);
    });

    it('/admin/chat kosong dan halaman di luar jangkauan: tidak error', async () => {
      expect((await request(app()).get('/admin/chat')).text).toContain('Belum ada chat session');
      expect((await request(app()).get('/admin/chat?page=50')).status).toBe(200);
    });
  });
});

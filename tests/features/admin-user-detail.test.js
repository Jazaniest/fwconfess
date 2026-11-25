// Fitur P2: Panel admin - Kelola User (daftar, cari, detail, ban/unban, user banned, user baru, user stats).
// Memakai startCommand (yang memasang panel admin) asli + MySQL test; hanya Telegram yang di-stub.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import startCommand from '../../src/commands/start.js';
import * as UserRepo from '../../src/repositories/user.repo.js';
import * as BanRepo from '../../src/repositories/ban.repo.js';
import * as EconomyRepo from '../../src/repositories/economy.repo.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { renderLegacyMarkdown } from '../helpers/telegram-markdown.js';
import { textMessage, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const ADMIN = Number(process.env.ADMIN_ID);
const T = 5001; // user target utama
const TABLES = ['users', 'confessions', 'reports', 'user_bans', 'user_wallets', 'coin_transactions', 'action_rate_limits', 'bot_config'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];

function buildBot(opts) {
  const bot = createTestBot(opts);
  startCommand(bot);
  return bot;
}
const click = (bot, data, userId = ADMIN) => sendUpdate(bot, callbackQuery(data, { userId }));
const say = (bot, text, userId = ADMIN) => sendUpdate(bot, textMessage(text, { userId }));
const lastEdit = (bot) => bot.callsTo('editMessageText').at(-1)?.payload;
const lastSent = (bot) => bot.callsTo('sendMessage').at(-1)?.payload;
const datas = (p) => (p?.reply_markup?.inline_keyboard ?? []).flat().map((b) => b.callback_data);
const activeBans = (id = T) => q('SELECT * FROM user_bans WHERE telegram_id = ? AND is_active = 1', [id]);

describe('panel admin: kelola user', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
    await seedUser({ telegram_id: ADMIN, username: 'admin' });
    await seedUser({ telegram_id: T, username: 'target_user', gender: 'female', origin: 'Bandung', rank: 'vip' });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  describe('menu & daftar', () => {
    it('menu Kelola User: 5 tombol + kembali; callback dijawab sekali', async () => {
      const bot = buildBot();
      await click(bot, 'admin_users');
      expect(datas(lastEdit(bot))).toEqual(['admin_list_users_0', 'admin_search_user', 'admin_user_stats', 'admin_banned_users_0', 'admin_new_users', 'back_to_admin']);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
    });

    it('bukan admin: semua aksi ditolak', async () => {
      const bot = buildBot();
      for (const d of ['admin_users', 'admin_list_users_0', `admin_user_detail_${T}_list_0`, `admin_do_ban_${T}_list_0`, 'admin_banned_users_0', 'admin_new_users', 'admin_user_stats']) await click(bot, d, T);
      expect(bot.callsTo('editMessageText')).toHaveLength(0);
      expect(await activeBans()).toHaveLength(0);
    });

    it('daftar: 11 user -> halaman 1 berisi 10 + Selanjutnya; halaman 2 berisi 1 + Sebelumnya', async () => {
      for (let i = 0; i < 9; i++) await seedUser({ telegram_id: 6000 + i, username: `u${i}` });
      // total sekarang 11 (admin + target + 9)
      const bot = buildBot();
      await click(bot, 'admin_list_users_0');
      let d = datas(lastEdit(bot));
      expect(lastEdit(bot).text).toMatch(/hal\. 1\/2, total: 11/);
      expect(d.filter((x) => x.startsWith('admin_user_detail_'))).toHaveLength(10);
      expect(d).toContain('admin_list_users_10');
      await click(bot, 'admin_list_users_10');
      d = datas(lastEdit(bot));
      expect(d.filter((x) => x.startsWith('admin_user_detail_'))).toHaveLength(1);
      expect(d).toContain('admin_list_users_0');
    });

    it('username berisi underscore di-escape; status ✅/🚫', async () => {
      await db.query('UPDATE users SET is_active = 0 WHERE telegram_id = ?', [T]);
      const bot = buildBot();
      await click(bot, 'admin_list_users_0');
      const t = lastEdit(bot).text;
      expect(t).toContain('@target\\_user');
      expect(t).toMatch(/🚫 `5001`/);
    });
  });

  describe('detail user', () => {
    it('menampilkan data lengkap: saldo koin, menfess gratis, referral, co-founder, laporan, status aktif', async () => {
      await EconomyRepo.addCoins(T, 42, 'test', 'seed');
      await db.query('UPDATE users SET confession_count = 7, free_menfess_balance = 3, referrer_id = ?, is_cofounder = 1 WHERE telegram_id = ?', [ADMIN, T]);
      await seedUser({ telegram_id: 7001, username: 'ajakan1' });
      await seedUser({ telegram_id: 7002, username: 'ajakan2' });
      await db.query('UPDATE users SET referrer_id = ? WHERE telegram_id IN (7001, 7002)', [T]);
      const [c] = await db.query("INSERT INTO confessions (telegram_id, message_text, status) VALUES (?, 'x', 'published')", [T]);
      await db.query("INSERT INTO reports (reporter_id, target_message_id, reason) VALUES (7001, ?, 'spam'), (7002, ?, 'sara')", [c.insertId, c.insertId]);

      const bot = buildBot();
      await click(bot, `admin_user_detail_${T}_list_0`);
      const t = lastEdit(bot).text;
      expect(t).toContain(`\`${T}\``);
      expect(t).toContain('@target\\_user');
      expect(t).toMatch(/Rank: \*vip\* ⭐ co-founder/);
      expect(t).toMatch(/Gender: female/);
      expect(t).toMatch(/Asal: Bandung/);
      expect(t).toMatch(/Total Menfess: \*7\*/);
      expect(t).toMatch(/Saldo Koin: \*42\*/);
      expect(t).toMatch(/Menfess Gratis: \*3\*/);
      expect(t).toContain(`Referrer: \`${ADMIN}\``);
      expect(t).toMatch(/Mengundang: \*2\* user/);
      expect(t).toMatch(/Laporan atas menfess user ini: \*2\*/);
      expect(t).toMatch(/Status: ✅ Aktif/);
      expect(t).toMatch(/WIB/);
      expect(datas(lastEdit(bot))).toEqual([`admin_ban_confirm_${T}_list_0`, 'admin_list_users_0']);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
    });

    it('melihat detail tidak membuat dompet/baris baru untuk user tanpa dompet', async () => {
      const bot = buildBot();
      await click(bot, `admin_user_detail_${T}_list_0`);
      expect(lastEdit(bot).text).toMatch(/Saldo Koin: \*0\*/);
      expect(await q('SELECT * FROM user_wallets WHERE user_id = ?', [T])).toHaveLength(0);
    });

    it('username/asal berisi karakter Markdown di-escape (detail tetap bisa dibuka)', async () => {
      await db.query("UPDATE users SET origin = 'Kota_*[x`', username = 'a_b' WHERE telegram_id = ?", [T]);
      const bot = buildBot();
      await click(bot, `admin_user_detail_${T}_list_0`);
      const t = lastEdit(bot).text;
      expect(t).toContain('Asal: Kota\\_\\*\\[x\\`');
      expect(t).toContain('@a\\_b');
    });

    it('ban permanen: status, alasan, tombol Unban', async () => {
      await BanRepo.createBan(T, 'permanent', 'spam_berat', null, ADMIN);
      const bot = buildBot();
      await click(bot, `admin_user_detail_${T}_list_0`);
      const t = lastEdit(bot).text;
      expect(t).toMatch(/Di-ban \(permanen\)/);
      expect(t).toContain('Alasan: spam\\_berat');
      expect(datas(lastEdit(bot))[0]).toBe(`admin_unban_confirm_${T}_list_0`);
    });

    it('ban sementara aktif: tampil batas waktu; sudah lewat: dianggap aktif lagi (tombol Ban)', async () => {
      await BanRepo.createBan(T, 'temporary', 'x', new Date(Date.now() + 3600_000), ADMIN);
      let bot = buildBot();
      await click(bot, `admin_user_detail_${T}_list_0`);
      expect(lastEdit(bot).text).toMatch(/sementara, sampai .*WIB/);

      await db.query('UPDATE user_bans SET expires_at = NOW() - INTERVAL 1 MINUTE WHERE telegram_id = ?', [T]);
      bot = buildBot();
      await click(bot, `admin_user_detail_${T}_list_0`);
      expect(lastEdit(bot).text).toMatch(/Status: ✅ Aktif/);
      expect(datas(lastEdit(bot))[0]).toBe(`admin_ban_confirm_${T}_list_0`);
    });

    it('status memakai user_bans, bukan cache is_active: is_active=0 tanpa ban tampil Aktif', async () => {
      await db.query('UPDATE users SET is_active = 0 WHERE telegram_id = ?', [T]);
      const bot = buildBot();
      await click(bot, `admin_user_detail_${T}_list_0`);
      expect(lastEdit(bot).text).toMatch(/Status: ✅ Aktif/);
    });

    it.each([['list', 'admin_list_users_0'], ['banned', 'admin_banned_users_0'], ['search', 'admin_search_results_0']])('tombol kembali menurut asal (%s)', async (src, back) => {
      const bot = buildBot();
      await click(bot, `admin_user_detail_${T}_${src}_0`);
      expect(datas(lastEdit(bot)).at(-1)).toBe(back);
    });

    it('user tidak ada: pesan dengan tombol kembali', async () => {
      const bot = buildBot();
      await click(bot, 'admin_user_detail_999999_list_0');
      expect(lastEdit(bot).text).toMatch(/tidak ditemukan/);
      expect(datas(lastEdit(bot))).toEqual(['admin_users']);
    });

    it('repo getAdminUserDetail: null untuk user tidak ada', async () => {
      expect(await UserRepo.getAdminUserDetail(123456789)).toBeNull();
    });
  });

  describe('ban & unban dari detail', () => {
    it('alur ban: konfirmasi lalu ban permanen tercatat (oleh admin) dan user dinonaktifkan', async () => {
      const bot = buildBot();
      await click(bot, `admin_ban_confirm_${T}_list_0`);
      expect(lastEdit(bot).text).toMatch(/Konfirmasi Ban/);
      expect(datas(lastEdit(bot))).toEqual([`admin_do_ban_${T}_list_0`, `admin_user_detail_${T}_list_0`]);
      expect(await activeBans()).toHaveLength(0);

      await click(bot, `admin_do_ban_${T}_list_0`);
      const bans = await activeBans();
      expect(bans).toHaveLength(1);
      expect(bans[0].ban_type).toBe('permanent');
      expect(String(bans[0].banned_by)).toBe(String(ADMIN));
      expect(Number((await q('SELECT is_active FROM users WHERE telegram_id = ?', [T]))[0].is_active)).toBe(0);
      expect(lastEdit(bot).text).toMatch(/berhasil di-ban/);

      await click(bot, `admin_user_detail_${T}_list_0`);
      expect(lastEdit(bot).text).toMatch(/Di-ban \(permanen\)/);
    });

    it('klik ganda Ban: hanya satu ban aktif', async () => {
      const bot = buildBot();
      await Promise.all([click(bot, `admin_do_ban_${T}_list_0`), click(bot, `admin_do_ban_${T}_list_0`)]);
      expect(await activeBans()).toHaveLength(1);
    });

    it('alur unban: ban ditutup dan user aktif lagi', async () => {
      await BanRepo.createBan(T, 'permanent', 'x', null, ADMIN);
      const bot = buildBot();
      await click(bot, `admin_unban_confirm_${T}_list_0`);
      expect(lastEdit(bot).text).toMatch(/Konfirmasi Unban/);
      await click(bot, `admin_do_unban_${T}_list_0`);
      expect(await activeBans()).toHaveLength(0);
      expect(Number((await q('SELECT is_active FROM users WHERE telegram_id = ?', [T]))[0].is_active)).toBe(1);
      const [closed] = await q('SELECT unbanned_by FROM user_bans WHERE telegram_id = ?', [T]);
      expect(String(closed.unbanned_by)).toBe(String(ADMIN));
    });

    it('admin tidak bisa di-ban', async () => {
      const bot = buildBot();
      await click(bot, `admin_do_ban_${ADMIN}_list_0`);
      expect(lastEdit(bot).text).toMatch(/Admin tidak bisa di-ban/);
      expect(await activeBans(ADMIN)).toHaveLength(0);
    });

    it('ban id yang tidak ada: tidak membuat baris ban', async () => {
      const bot = buildBot();
      await click(bot, 'admin_do_ban_999999_list_0');
      expect(lastEdit(bot).text).toMatch(/tidak ditemukan/);
      expect(await q('SELECT * FROM user_bans WHERE telegram_id = 999999')).toHaveLength(0);
    });
  });

  describe('cari user', () => {
    beforeEach(async () => {
      await seedUser({ telegram_id: 8001, username: 'abc' });
      await seedUser({ telegram_id: 8002, username: 'a_c' });
      await seedUser({ telegram_id: 8003, username: 'budi_santoso' });
    });
    const search = async (bot, text) => {
      await click(bot, 'admin_search_user');
      await say(bot, text);
    };

    it('minta kueri, callback dijawab sekali', async () => {
      const bot = buildBot();
      await click(bot, 'admin_search_user');
      expect(lastEdit(bot).text).toMatch(/Cari User/);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
    });

    it('cari username (sebagian), awalan @ diabaikan, hasil di-escape', async () => {
      const bot = buildBot();
      await search(bot, '@budi');
      const t = lastSent(bot).text;
      expect(t).toContain('@budi\\_santoso');
      expect(t).toMatch(/\(1 user\)/);
    });

    it('wildcard LIKE (_ dan %) dicari apa adanya, bukan sebagai pola', async () => {
      const bot = buildBot();
      await search(bot, 'a_c');
      let t = lastSent(bot).text;
      expect(t).toContain('`8002`');
      expect(t).not.toContain('`8001`'); // "abc" tidak boleh ikut karena "_" bukan wildcard
      await search(bot, '%');
      expect(lastSent(bot).text).toMatch(/Tidak ada user ditemukan/);
    });

    it('cari ID numerik', async () => {
      const bot = buildBot();
      await search(bot, '8003');
      expect(lastSent(bot).text).toContain('`8003`');
    });

    it('tidak ditemukan: pesan + tombol cari lagi; kueri tampil persis seperti yang diketik', async () => {
      const bot = buildBot();
      await search(bot, 'x_y*z');
      // kueri ada di dalam *tebal*: di sana backslash tampil apa adanya
      expect(renderLegacyMarkdown(lastSent(bot).text)).toContain('Hasil Pencarian: "x_y*z"');
      expect(datas(lastSent(bot))).toEqual(['admin_search_user', 'admin_users']);
    });

    it('ada hasil: kueri berisi _ di judul tampil persis seperti yang diketik', async () => {
      const bot = buildBot();
      await search(bot, 'a_c');
      expect(renderLegacyMarkdown(lastSent(bot).text)).toContain('Hasil: "a_c" (1 user)');
    });

    it('paginasi hasil: 12 hasil -> halaman 1 (10) lalu halaman 2 (2) lewat tombol', async () => {
      for (let i = 0; i < 12; i++) await seedUser({ telegram_id: 9000 + i, username: `zz${i}` });
      const bot = buildBot();
      await search(bot, 'zz');
      expect(datas(lastSent(bot)).filter((x) => x.startsWith('admin_user_detail_'))).toHaveLength(10);
      expect(datas(lastSent(bot))).toContain('admin_search_results_10');
      await click(bot, 'admin_search_results_10');
      expect(datas(lastEdit(bot)).filter((x) => x.startsWith('admin_user_detail_'))).toHaveLength(2);
      expect(datas(lastEdit(bot))).toContain('admin_search_results_0');
    });

    it('sesi pencarian habis (tombol lama tanpa kueri): pesan, tanpa error', async () => {
      const bot = buildBot();
      await click(bot, 'admin_search_results_0');
      expect(lastEdit(bot).text).toMatch(/Sesi pencarian habis/);
    });

    it('setelah mencari, teks admin berikutnya tidak menimbulkan "Gagal memproses input"', async () => {
      const bot = buildBot();
      await search(bot, 'budi');
      bot.resetCalls();
      await say(bot, 'halo biasa saja');
      expect(bot.errors).toHaveLength(0);
      expect(bot.callsTo('sendMessage').some((c) => /Gagal memproses/.test(c.payload.text))).toBe(false);
    });

    it('kueri terlalu panjang (> 50) ditolak', async () => {
      const bot = buildBot();
      await search(bot, 'x'.repeat(51));
      expect(lastSent(bot).text).toMatch(/terlalu panjang/);
    });
  });

  describe('user banned', () => {
    it('hanya user dengan ban aktif (permanen / sementara belum lewat); konsisten dengan hitungannya', async () => {
      await seedUser({ telegram_id: 8101, username: 'permanen' });
      await seedUser({ telegram_id: 8102, username: 'sementara' });
      await seedUser({ telegram_id: 8103, username: 'kedaluwarsa' });
      await seedUser({ telegram_id: 8104, username: 'hanya_cache' });
      await BanRepo.createBan(8101, 'permanent', 'x', null, ADMIN);
      await BanRepo.createBan(8102, 'temporary', 'x', new Date(Date.now() + 3600_000), ADMIN);
      await BanRepo.createBan(8103, 'temporary', 'x', new Date(Date.now() - 3600_000), ADMIN);
      await db.query('UPDATE users SET is_active = 0 WHERE telegram_id = 8104');
      const bot = buildBot();
      await click(bot, 'admin_banned_users_0');
      const t = lastEdit(bot).text;
      expect(t).toMatch(/total: 2/);
      expect(t).toContain('`8101`');
      expect(t).toContain('`8102`');
      expect(t).not.toContain('`8103`');
      expect(t).not.toContain('`8104`');
      expect(datas(lastEdit(bot)).filter((x) => x.startsWith('admin_user_detail_'))).toEqual([
        expect.stringMatching(/^admin_user_detail_810[12]_banned_0$/), expect.stringMatching(/^admin_user_detail_810[12]_banned_0$/),
      ]);
    });

    it('kosong: "Tidak ada user yang di-ban"', async () => {
      const bot = buildBot();
      await click(bot, 'admin_banned_users_0');
      expect(lastEdit(bot).text).toMatch(/Tidak ada user yang di-ban/);
    });

    it('paginasi: 12 banned -> 10 lalu 2', async () => {
      for (let i = 0; i < 12; i++) {
        await seedUser({ telegram_id: 8200 + i, username: `bn${i}` });
        await BanRepo.createBan(8200 + i, 'permanent', 'x', null, ADMIN);
      }
      const bot = buildBot();
      await click(bot, 'admin_banned_users_0');
      expect(datas(lastEdit(bot)).filter((x) => x.startsWith('admin_user_detail_'))).toHaveLength(10);
      await click(bot, 'admin_banned_users_10');
      expect(datas(lastEdit(bot)).filter((x) => x.startsWith('admin_user_detail_'))).toHaveLength(2);
    });
  });

  describe('user baru & user stats', () => {
    it('user baru: hitungan 24 jam / 7 hari / 30 hari', async () => {
      await db.query('UPDATE users SET registered_at = NOW() - INTERVAL 90 DAY');
      await db.query('UPDATE users SET registered_at = NOW() WHERE telegram_id = ?', [T]);
      await seedUser({ telegram_id: 8301, username: 'a' });
      await db.query('UPDATE users SET registered_at = NOW() - INTERVAL 3 DAY WHERE telegram_id = 8301');
      await seedUser({ telegram_id: 8302, username: 'b' });
      await db.query('UPDATE users SET registered_at = NOW() - INTERVAL 20 DAY WHERE telegram_id = 8302');
      const bot = buildBot();
      await click(bot, 'admin_new_users');
      const t = lastEdit(bot).text;
      expect(t).toMatch(/24 jam terakhir : \*1\*/);
      expect(t).toMatch(/7 hari terakhir : \*2\*/);
      expect(t).toMatch(/30 hari terakhir: \*3\*/);
    });

    it('user stats: top menfess/hit me/show me; username di-escape; kosong = "Belum ada data"', async () => {
      let bot = buildBot();
      await click(bot, 'admin_user_stats');
      expect(lastEdit(bot).text.match(/Belum ada data/g)).toHaveLength(3);

      await db.query("INSERT INTO action_rate_limits (telegram_id, action_type) VALUES (?, 'confess'), (?, 'confess'), (?, 'hitme'), (?, 'showme')", [T, T, ADMIN, T]);
      bot = buildBot();
      await click(bot, 'admin_user_stats');
      const t = lastEdit(bot).text;
      expect(t).toContain('@target\\_user — *2x*');
      expect(t).toMatch(/Top Hit Me:\*\n1\. @admin — \*1x\*/);
    });
  });
});

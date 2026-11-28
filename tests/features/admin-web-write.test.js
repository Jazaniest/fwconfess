// Fitur A5: panel admin web, halaman data (users, confessions, donations) dan aksi tulis
// (POST /admin/settings, suspend/activate). Memakai createApp asli: login bcrypt + CSRF + sesi MySQL,
// DB MySQL test; Telegram tidak dilibatkan.
import bcrypt from 'bcrypt';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { loginLimiter, WEB_FEATURE_KEYS, MAINTENANCE_MESSAGE_MAX } from '../../src/routes/admin.js';
import { configService } from '../../src/services/config.service.js';
import * as BanRepo from '../../src/repositories/ban.repo.js';
import { createTestBot } from '../helpers/bot.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const PASSWORD = 'rahasia-banget';
const HASH = bcrypt.hashSync(PASSWORD, 4);
const realHash = process.env.ADMIN_PASSWORD_HASH;
const TABLES = ['users', 'confessions', 'donations', 'bot_config', 'user_bans', 'bot_sessions', 'reports', 'dagetan', 'rank_confession_limits'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const csrfOf = (html) => /name="_csrf" value="([^"]+)"/.exec(html)?.[1];
const cfg = async (key) => (await q('SELECT `value` FROM bot_config WHERE `key` = ?', [key]))[0]?.value;

/** Agen yang sudah login lewat form asli (token CSRF + bcrypt). */
async function loggedIn() {
  const agent = request.agent(createApp({ bot: createTestBot() }));
  const page = await agent.get('/admin/login');
  const res = await agent.post('/admin/login').type('form')
    .send({ username: process.env.ADMIN_USERNAME, password: PASSWORD, _csrf: csrfOf(page.text) });
  expect(res.status).toBe(302);
  return agent;
}
/** Kirim form POST dengan token CSRF yang diambil dari halaman Settings. */
async function post(agent, path, fields = {}, { csrf = true } = {}) {
  const token = csrfOf((await agent.get('/admin/settings')).text);
  return agent.post(path).type('form').send({ ...fields, ...(csrf ? { _csrf: token } : {}) });
}

describe('panel admin web: data & aksi tulis (A5)', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env.ADMIN_PASSWORD_HASH = HASH;
    loginLimiter.clear();
    configService.cache.clear();
    await resetDb(TABLES);
  });
  afterEach(() => {
    process.env.ADMIN_PASSWORD_HASH = realHash;
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    configService.cache.clear();
    await closeDb();
  });

  describe('POST /admin/settings', () => {
    it('tanpa login: ditolak (redirect/403), config tidak berubah', async () => {
      const app = createApp({ bot: createTestBot() });
      const noToken = await request(app).post('/admin/settings').type('form').send({ maintenance_mode_enabled: 'on' });
      expect(noToken.status).toBe(403);
      const agent = request.agent(app);
      const token = csrfOf((await agent.get('/admin/login')).text);
      const res = await agent.post('/admin/settings').type('form').send({ maintenance_mode_enabled: 'on', _csrf: token });
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/admin/login');
      expect(await cfg('maintenance_mode_enabled')).toBeUndefined();
    });

    it('login tapi tanpa token CSRF: 403, config tidak berubah', async () => {
      const agent = await loggedIn();
      const res = await post(agent, '/admin/settings', { maintenance_mode_enabled: 'on' }, { csrf: false });
      expect(res.status).toBe(403);
      expect(await cfg('maintenance_mode_enabled')).toBeUndefined();
    });

    it('menyimpan mode pemeliharaan + pesan + saklar: DB dan cache bot ikut berubah, redirect ke Settings', async () => {
      const agent = await loggedIn();
      const res = await post(agent, '/admin/settings', {
        maintenance_mode_enabled: 'on',
        maintenance_mode_message: '  Sedang upgrade, balik jam 10  ',
        'all_features[]': ['feature_leaderboard_enabled', 'feature_tagging_enabled'],
        feature_leaderboard_enabled: 'on',
      });
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/admin/settings');
      expect(await cfg('maintenance_mode_enabled')).toBe('1');
      expect(await cfg('maintenance_mode_message')).toBe('Sedang upgrade, balik jam 10');
      expect(await cfg('feature_leaderboard_enabled')).toBe('1');
      expect(await cfg('feature_tagging_enabled')).toBe('0'); // ada di form, tidak dicentang
      expect(configService.isMaintenanceMode()).toBe(true);
      expect(configService.isFeatureEnabled('leaderboard')).toBe(true);
      expect(configService.isFeatureEnabled('tagging')).toBe(false);
    });

    it('halaman Settings menampilkan nilai tersimpan (centang + pesan) setelah disimpan', async () => {
      const agent = await loggedIn();
      await post(agent, '/admin/settings', {
        maintenance_mode_enabled: 'on', maintenance_mode_message: 'Perbaikan <b>sebentar</b>',
        'all_features[]': ['feature_superhit_enabled'], feature_superhit_enabled: 'on',
      });
      const html = (await agent.get('/admin/settings')).text;
      expect(html).toMatch(/name="maintenance_mode_enabled"[^>]*checked/);
      expect(html).toMatch(/name="feature_superhit_enabled"[^>]*checked/);
      expect(html).not.toMatch(/name="feature_tagging_enabled"[^>]*checked/);
      expect(html).toContain('Perbaikan &lt;b&gt;sebentar&lt;/b&gt;'); // di-escape
    });

    it('mematikan: maintenance tanpa centang menjadi 0, saklar yang dicentang lalu dilepas menjadi 0', async () => {
      const agent = await loggedIn();
      await post(agent, '/admin/settings', {
        maintenance_mode_enabled: 'on', 'all_features[]': ['feature_referral_enabled'], feature_referral_enabled: 'on',
      });
      expect(await cfg('feature_referral_enabled')).toBe('1');
      await post(agent, '/admin/settings', { 'all_features[]': ['feature_referral_enabled'] });
      expect(await cfg('maintenance_mode_enabled')).toBe('0');
      expect(await cfg('feature_referral_enabled')).toBe('0');
      expect(configService.isMaintenanceMode()).toBe(false);
    });

    it('satu saklar saja di all_features (bukan array) tetap diproses', async () => {
      const agent = await loggedIn();
      await post(agent, '/admin/settings', { all_features: 'feature_watch_ad_enabled', feature_watch_ad_enabled: 'on' });
      expect(await cfg('feature_watch_ad_enabled')).toBe('1');
    });

    it('saklar yang TIDAK ada di form tidak disentuh (nilai lama bertahan)', async () => {
      await db.query("INSERT INTO bot_config (`key`, `value`) VALUES ('feature_tagging_enabled', '1')");
      const agent = await loggedIn();
      await post(agent, '/admin/settings', { 'all_features[]': ['feature_leaderboard_enabled'] });
      expect(await cfg('feature_tagging_enabled')).toBe('1');
    });

    it('field pesan hilang: bukan 500, pesan lama bertahan, saklar tetap tersimpan', async () => {
      await db.query("INSERT INTO bot_config (`key`, `value`) VALUES ('maintenance_mode_message', 'pesan lama')");
      const agent = await loggedIn();
      const res = await post(agent, '/admin/settings', { maintenance_mode_enabled: 'on' });
      expect(res.status).toBe(302);
      expect(await cfg('maintenance_mode_message')).toBe('pesan lama');
      expect(await cfg('maintenance_mode_enabled')).toBe('1');
    });

    it('pesan bukan teks (array/objek) diabaikan; pesan terlalu panjang dipotong', async () => {
      await db.query("INSERT INTO bot_config (`key`, `value`) VALUES ('maintenance_mode_message', 'pesan lama')");
      const agent = await loggedIn();
      expect((await post(agent, '/admin/settings', { 'maintenance_mode_message[]': ['a', 'b'] })).status).toBe(302);
      expect((await post(agent, '/admin/settings', { 'maintenance_mode_message[x]': 'y' })).status).toBe(302);
      expect(await cfg('maintenance_mode_message')).toBe('pesan lama');
      await post(agent, '/admin/settings', { maintenance_mode_message: 'x'.repeat(MAINTENANCE_MESSAGE_MAX + 300) });
      expect((await cfg('maintenance_mode_message')).length).toBe(MAINTENANCE_MESSAGE_MAX);
    });

    it('key di luar daftar saklar tidak bisa ditulis lewat all_features (mis. key lain di bot_config)', async () => {
      await db.query("INSERT INTO bot_config (`key`, `value`) VALUES ('rahasia_lain', 'aman')");
      const agent = await loggedIn();
      const res = await post(agent, '/admin/settings', {
        'all_features[]': ['rahasia_lain', 'maintenance_mode_message', '__proto__', 'feature_palsu_enabled', 'feature_leaderboard_enabled'],
        rahasia_lain: 'on', feature_palsu_enabled: 'on', feature_leaderboard_enabled: 'on',
      });
      expect(res.status).toBe(302);
      expect(await cfg('rahasia_lain')).toBe('aman');
      expect(await cfg('feature_palsu_enabled')).toBeUndefined();
      expect(await cfg('__proto__')).toBeUndefined();
      expect(await cfg('feature_leaderboard_enabled')).toBe('1');
    });

    describe('rank minimum referral', () => {
      beforeEach(async () => {
        await db.query(
          "INSERT INTO rank_confession_limits (`rank`, max_count, is_active, price_idr) VALUES ('member', 1, 1, 0), ('gold', 5, 1, 25000), ('silver', 3, 1, 10000)"
        );
      });

      it('halaman Settings: pilihan rank urut harga, bawaan gold terpilih; saklar lama pembatasan rank hilang', async () => {
        const html = (await (await loggedIn()).get('/admin/settings')).text;
        const opts = [...html.matchAll(/<option value="([^"]+)"( selected)?/g)].map((m) => m[1] + (m[2] ? '*' : ''));
        expect(opts).toEqual(['member', 'silver', 'gold*']);
        expect(html).not.toContain('feature_referral_rank_restriction_enabled');
      });

      it('simpan rank minimum: DB + cache; rank tidak dikenal diabaikan', async () => {
        const agent = await loggedIn();
        expect((await post(agent, '/admin/settings', { referral_min_rank: 'silver' })).status).toBe(302);
        expect(await cfg('referral_min_rank')).toBe('silver');
        expect(configService.get('referral_min_rank')).toBe('silver');
        await post(agent, '/admin/settings', { referral_min_rank: 'palsu' });
        expect(await cfg('referral_min_rank')).toBe('silver');
        // field tidak dikirim (form lama) = tidak diubah
        await post(agent, '/admin/settings', {});
        expect(await cfg('referral_min_rank')).toBe('silver');
      });
    });

    it('halaman Settings menampilkan semua saklar walau belum ada barisnya di bot_config', async () => {
      const html = (await (await loggedIn()).get('/admin/settings')).text;
      for (const key of WEB_FEATURE_KEYS) expect(html, key).toContain(`name="${key}"`);
    });

    it('kegagalan DB saat menyimpan: 500 bersih, tidak mengubah cache', async () => {
      const agent = await loggedIn();
      const token = csrfOf((await agent.get('/admin/settings')).text);
      const spy = vi.spyOn(configService, 'set').mockRejectedValueOnce(new Error('db down'));
      const res = await agent.post('/admin/settings').type('form').send({ maintenance_mode_enabled: 'on', _csrf: token });
      spy.mockRestore();
      expect(res.status).toBe(500);
      expect(res.text).toMatch(/Gagal menyimpan/);
      expect(configService.isMaintenanceMode()).toBe(false);
    });
  });

  describe('suspend / activate user', () => {
    beforeEach(async () => {
      await seedUser({ telegram_id: 111111, username: 'alice' });
    });
    const activeBans = (id = 111111) => q('SELECT * FROM user_bans WHERE telegram_id = ? AND is_active = 1', [id]);
    const isActive = async (id = 111111) => (await q('SELECT is_active FROM users WHERE telegram_id = ?', [id]))[0].is_active;

    it('suspend: ban permanen tercatat (banned_by NULL), users.is_active 0, redirect ke daftar user', async () => {
      const agent = await loggedIn();
      const res = await post(agent, '/admin/users/111111/suspend');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/admin/users');
      const bans = await activeBans();
      expect(bans).toHaveLength(1);
      expect(bans[0]).toMatchObject({ ban_type: 'permanent', reason: 'admin suspend', banned_by: null });
      expect(await isActive()).toBe(0);
      expect(await BanRepo.getActiveBan(111111)).not.toBeNull(); // dibaca middleware ban bot
    });

    it('suspend dua kali (klik ganda): tetap satu ban aktif', async () => {
      const agent = await loggedIn();
      await post(agent, '/admin/users/111111/suspend');
      await post(agent, '/admin/users/111111/suspend');
      expect(await activeBans()).toHaveLength(1);
    });

    it('activate: ban ditutup (unbanned_at terisi), users.is_active 1, getActiveBan null', async () => {
      const agent = await loggedIn();
      await post(agent, '/admin/users/111111/suspend');
      const res = await post(agent, '/admin/users/111111/activate');
      expect(res.status).toBe(302);
      expect(await activeBans()).toHaveLength(0);
      const [ban] = await q('SELECT unbanned_at FROM user_bans WHERE telegram_id = 111111');
      expect(ban.unbanned_at).not.toBeNull();
      expect(await isActive()).toBe(1);
      expect(await BanRepo.getActiveBan(111111)).toBeNull();
    });

    it('halaman Users mencerminkan status: Banned setelah suspend, Aktif setelah activate', async () => {
      const agent = await loggedIn();
      await post(agent, '/admin/users/111111/suspend');
      expect((await agent.get('/admin/users')).text).toMatch(/Banned/);
      await post(agent, '/admin/users/111111/activate');
      const html = (await agent.get('/admin/users')).text;
      expect(html).toMatch(/Aktif/);
      expect(html).not.toMatch(/Banned/);
    });

    it('user tidak dikenal: 404 dan TIDAK ada baris ban yatim', async () => {
      const agent = await loggedIn();
      expect((await post(agent, '/admin/users/999999/suspend')).status).toBe(404);
      expect((await post(agent, '/admin/users/999999/activate')).status).toBe(404);
      expect(await q('SELECT id FROM user_bans')).toHaveLength(0);
    });

    it('telegram_id bukan angka: 400, tidak ada perubahan', async () => {
      const agent = await loggedIn();
      expect((await post(agent, '/admin/users/abc/suspend')).status).toBe(400);
      expect((await post(agent, '/admin/users/1%27%20OR%201=1/activate')).status).toBe(400);
      expect(await q('SELECT id FROM user_bans')).toHaveLength(0);
    });

    it('tanpa login atau tanpa CSRF: ditolak, user tidak ter-ban', async () => {
      const app = createApp({ bot: createTestBot() });
      expect((await request(app).post('/admin/users/111111/suspend')).status).toBe(403);
      const agent = request.agent(app);
      const token = csrfOf((await agent.get('/admin/login')).text);
      const res = await agent.post('/admin/users/111111/suspend').type('form').send({ _csrf: token });
      expect(res.headers.location).toBe('/admin/login');
      const authed = await loggedIn();
      expect((await post(authed, '/admin/users/111111/suspend', {}, { csrf: false })).status).toBe(403);
      expect(await isActive()).toBe(1);
      expect(await q('SELECT id FROM user_bans')).toHaveLength(0);
    });
  });

  describe('halaman data', () => {
    it('Users: tabel, status, paginasi 20 per halaman, ?page tidak valid jatuh ke halaman pertama', async () => {
      for (let i = 1; i <= 23; i++) await seedUser({ telegram_id: 500000 + i, username: `u${i}`, registered_at: new Date(2026, 0, i) });
      const agent = await loggedIn();
      const p1 = (await agent.get('/admin/users')).text;
      expect(p1).toContain('@u23');
      expect(p1).not.toContain('@u1<');
      expect(p1).toMatch(/Hal 1 dari 2/);
      const p2 = (await agent.get('/admin/users?page=1')).text;
      expect(p2).toContain('@u1<');
      expect(p2).not.toContain('@u23');
      for (const bad of ['abc', '-5', '']) {
        const res = await agent.get(`/admin/users?page=${bad}`);
        expect(res.status, bad).toBe(200);
        expect(res.text, bad).toMatch(/Hal 1 dari 2/);
      }
      expect((await agent.get('/admin/users?page=99')).status).toBe(200); // lewat batas: kosong, bukan error
    });

    it('Users: username berisi HTML di-escape (tanpa XSS)', async () => {
      await seedUser({ telegram_id: 600001, username: '<script>alert(1)</script>' });
      const html = (await (await loggedIn()).get('/admin/users')).text;
      expect(html).not.toContain('<script>alert(1)</script>');
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    });

    it('Confessions: daftar terbaru dulu, teks dipotong 80 karakter dan di-escape, paginasi', async () => {
      await seedUser({ telegram_id: 111111 });
      for (let i = 1; i <= 22; i++) {
        await db.query('INSERT INTO confessions (telegram_id, message_text, created_at) VALUES (?, ?, ?)',
          [111111, i === 22 ? `<img src=x onerror=alert(1)>${'z'.repeat(100)}` : `pesan-ke-${i}-`, new Date(2026, 0, i)]);
      }
      const agent = await loggedIn();
      const p1 = (await agent.get('/admin/confessions')).text;
      expect(p1).toContain('&lt;img src=x onerror=alert(1)&gt;');
      expect(p1).not.toContain('<img src=x');
      expect(p1).not.toContain('z'.repeat(81));
      expect(p1).toMatch(/Hal 1 dari 2/);
      const p2 = (await agent.get('/admin/confessions?page=1')).text;
      expect(p2).toContain('pesan-ke-1-');
      expect(p2).toContain('pesan-ke-2-');
      expect(p2).not.toContain('pesan-ke-3-');
    });

    it('Donations: baris donasi tampil (nama, pesan, total, escape) dan kosong tampil pesan kosong', async () => {
      const agent = await loggedIn();
      expect((await agent.get('/admin/donations')).text).toMatch(/Belum ada donasi masuk/);
      await db.query(
        "INSERT INTO donations (transaction_id, supporter_name, supporter_message, unit, quantity, price, total_amount, user_id) VALUES ('t1', 'Budi <b>', 'semangat', 'Kopi', 3, 5000, 15000, 111111)");
      const html = (await agent.get('/admin/donations')).text;
      expect(html).toContain('Budi &lt;b&gt;');
      expect(html).toContain('semangat');
      expect(html).toMatch(/Rp15\.000/);
      expect(html).toMatch(/<strong>1<\/strong> donasi/);
    });

    it('Dashboard dan Statistics menampilkan hitungan dari data nyata', async () => {
      await seedUser({ telegram_id: 111111 });
      await seedUser({ telegram_id: 111112, username: 'bob' });
      await db.query("INSERT INTO confessions (telegram_id, message_text) VALUES (111111, 'halo')");
      const agent = await loggedIn();
      const dash = await agent.get('/admin');
      expect(dash.status).toBe(200);
      expect(dash.text).toContain('halo');
      const stats = await agent.get('/admin/statistics');
      expect(stats.status).toBe(200);
    });
  });
});

// Fitur P1: Bootstrap - rakitan Express (createApp), keamanan sesi/CSRF/login admin, CORS, startBot,
// penutupan bertahap, dan pembatas percobaan gagal. Memakai kode asli + MySQL test; Telegram di-stub.
import bcrypt from 'bcrypt';
import request from 'supertest';
import schedule from 'node-schedule';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { createApp, isAllowedOrigin } from '../../src/app.js';
import { loginLimiter } from '../../src/routes/admin.js';
import { startBot, BOT_COMMANDS, COMMAND_SYNC_DELAY_MS, WEEKLY_RESET_CRON, SESSION_CLEANUP_CRON, RATE_LIMIT_CLEANUP_CRON, LOG_CLEANUP_CRON } from '../../src/bot.js';
import { FailureLimiter } from '../../src/utils/rate-limiter.js';
import { createGracefulShutdown } from '../../src/utils/shutdown.js';
import { createTestBot } from '../helpers/bot.js';
import { configService } from '../../src/services/config.service.js';
import { resetDb, closeDb, db } from '../helpers/db.js';

const SECRET = process.env.TRAKTEER_WEBHOOK_SECRET;
const PASSWORD = 'rahasia-banget';
const HASH = bcrypt.hashSync(PASSWORD, 4);
const realEnv = { hash: process.env.ADMIN_PASSWORD_HASH };

// Pool DB dipakai bersama semua blok di file ini: ditutup sekali di akhir.
afterAll(async () => {
  schedule.gracefulShutdown?.();
  await closeDb();
});

const csrfOf = (html) => /name="_csrf" value="([^"]+)"/.exec(html)?.[1];
const cookiesOf = (res) => res.headers['set-cookie'] ?? [];

/** Ambil halaman login (cookie _csrf + token) lalu kirim form login dengan agen yang sama. */
async function login(agent, creds, { csrf = true } = {}) {
  const page = await agent.get('/admin/login');
  const token = csrfOf(page.text);
  return agent.post('/admin/login').type('form').send({ ...creds, ...(csrf ? { _csrf: token } : {}) });
}

describe('bootstrap: createApp', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env.ADMIN_PASSWORD_HASH = HASH;
    loginLimiter.clear();
    await resetDb(['donations', 'processed_payments', 'users', 'bot_config']);
  });
  afterEach(() => {
    process.env.ADMIN_PASSWORD_HASH = realEnv.hash;
  });
  afterAll(() => {
    vi.restoreAllMocks();
  });

  const makeApp = (opts = {}) => createApp({ bot: createTestBot(), ...opts });

  describe('dasar', () => {
    it('GET / (keep-alive) menjawab dan TIDAK membuat sesi/cookie, berapa kali pun di-ping', async () => {
      const app = makeApp();
      for (let i = 0; i < 3; i++) {
        const res = await request(app).get('/');
        expect(res.status).toBe(200);
        expect(res.text).toMatch(/alive/);
        expect(cookiesOf(res)).toHaveLength(0);
      }
    });

    it('header X-Powered-By dimatikan', async () => {
      const res = await request(makeApp()).get('/');
      expect(res.headers['x-powered-by']).toBeUndefined();
    });

    it('route tak dikenal: 404', async () => {
      expect((await request(makeApp()).get('/tidak-ada')).status).toBe(404);
    });
  });

  describe('route mesin (tanpa session & CSRF)', () => {
    it('/payment/webhook: tanpa token 401; token benar memproses donasi', async () => {
      const app = makeApp();
      expect((await request(app).post('/payment/webhook').send({})).status).toBe(401);
      const res = await request(app).post('/payment/webhook').set('X-Webhook-Token', SECRET)
        .send({ transaction_id: 'srv-1', supporter_name: 'Budi', unit: 'Kopi', quantity: 1, price: 5000 });
      expect(res.status).toBe(200);
      expect(cookiesOf(res)).toHaveLength(0);
      const [rows] = await db.query('SELECT * FROM donations');
      expect(rows).toHaveLength(1);
    });

    it('/payment/webhook: JSON rusak dijawab 400 oleh router (bukan 500 dari parser global)', async () => {
      const res = await request(makeApp()).post('/payment/webhook').set('X-Webhook-Token', SECRET)
        .set('Content-Type', 'application/json').send('{rusak');
      expect(res.status).toBe(400);
    });

    it('/webhook/iklan-selesai: dapat dijangkau tanpa CSRF; secret salah 401', async () => {
      const res = await request(makeApp()).post('/webhook/iklan-selesai').send({ token: 'abc', secret: 'salah' });
      expect(res.status).toBe(401);
    });

    it('webhook Telegram dipasang pada path-nya dan tidak butuh CSRF', async () => {
      // Seperti Telegraf asli: middleware mencocokkan path PENUH dengan req.url sendiri, selain itu next().
      const handled = vi.fn();
      const hook = (req, res, next) => {
        if (req.method !== 'POST' || req.url !== '/telegraf/rahasia123') return next();
        handled();
        return res.status(200).send('ok-tg');
      };
      const app = makeApp({ telegramWebhook: hook });
      const res = await request(app).post('/telegraf/rahasia123').send({ update_id: 1 });
      expect(res.status).toBe(200);
      expect(res.text).toBe('ok-tg');
      expect(handled).toHaveBeenCalledTimes(1);
      expect((await request(app).post('/telegraf/salah').send({})).status).toBe(404);
    });
  });

  describe('panel admin web: session, CSRF, login', () => {
    it('/admin tanpa login: redirect ke /admin/login', async () => {
      const res = await request(makeApp()).get('/admin');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/admin/login');
    });

    it('halaman login: berisi token CSRF + cookie _csrf, TANPA cookie sesi', async () => {
      const res = await request(makeApp()).get('/admin/login');
      expect(res.status).toBe(200);
      expect(csrfOf(res.text)).toBeTruthy();
      const cookies = cookiesOf(res).join(';');
      expect(cookies).toMatch(/_csrf=/);
      expect(cookies).not.toMatch(/connect\.sid/);
    });

    it('POST login tanpa token CSRF: 403 "Form tampered with"', async () => {
      const agent = request.agent(makeApp());
      const res = await login(agent, { username: process.env.ADMIN_USERNAME, password: PASSWORD }, { csrf: false });
      expect(res.status).toBe(403);
      expect(res.text).toBe('Form tampered with');
    });

    it('login benar: redirect, cookie sesi HttpOnly + SameSite=Lax, /admin bisa dibuka; logout menutup', async () => {
      const agent = request.agent(makeApp());
      const res = await login(agent, { username: process.env.ADMIN_USERNAME, password: PASSWORD });
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/admin');
      const sid = cookiesOf(res).find((c) => c.startsWith('connect.sid='));
      expect(sid).toMatch(/HttpOnly/i);
      expect(sid).toMatch(/SameSite=Lax/i);
      expect((await agent.get('/admin')).status).toBe(200);

      const out = await agent.get('/admin/logout');
      expect(out.status).toBe(302);
      expect(out.headers.location).toBe('/admin/login');
      const after = await agent.get('/admin');
      expect(after.status).toBe(302);
      expect(after.headers.location).toBe('/admin/login');
    });

    it('login membuat sesi BARU (cookie sesi palsu dari penyerang tidak dipakai ulang)', async () => {
      const agent = request.agent(makeApp());
      const forged = 's%3Aforged-session-id.signature';
      const page = await agent.get('/admin/login').set('Cookie', `connect.sid=${forged}`);
      const token = csrfOf(page.text);
      const res = await agent.post('/admin/login').set('Cookie', `connect.sid=${forged}`).type('form')
        .send({ username: process.env.ADMIN_USERNAME, password: PASSWORD, _csrf: token });
      expect(res.status).toBe(302);
      const sid = cookiesOf(res).find((c) => c.startsWith('connect.sid='));
      expect(sid).toBeDefined();
      expect(sid).not.toContain('forged-session-id');
    });

    it.each([
      ['password salah', { username: 'test_admin', password: 'salah' }],
      ['username salah', { username: 'orang_lain', password: PASSWORD }],
      ['tanpa password', { username: 'test_admin' }],
      ['password kosong', { username: 'test_admin', password: '' }],
      ['tanpa field sama sekali', {}],
    ])('%s: 401 (bukan 500), tanpa sesi admin', async (_n, creds) => {
      const agent = request.agent(makeApp());
      const res = await login(agent, creds);
      expect(res.status).toBe(401);
      expect(res.text).toMatch(/Invalid username or password/);
      expect(cookiesOf(res).join(';')).not.toMatch(/connect\.sid/);
      expect((await agent.get('/admin')).status).toBe(302);
    });

    it('password berupa objek (JSON): 401, bukan 500', async () => {
      const agent = request.agent(makeApp());
      const page = await agent.get('/admin/login');
      const res = await agent.post('/admin/login').set('Content-Type', 'application/json')
        .send({ username: 'test_admin', password: { $ne: 1 }, _csrf: csrfOf(page.text) });
      expect(res.status).toBe(401);
    });

    it('ADMIN_PASSWORD_HASH tidak diset: 500 "Server configuration error", tidak ada akses', async () => {
      delete process.env.ADMIN_PASSWORD_HASH;
      const agent = request.agent(makeApp());
      const res = await login(agent, { username: 'test_admin', password: PASSWORD });
      expect(res.status).toBe(500);
      expect(res.text).toMatch(/configuration error/i);
    });

    describe('pembatas brute force', () => {
      const bad = { username: 'test_admin', password: 'salah' };
      const good = { username: 'test_admin', password: PASSWORD };

      it('5 kegagalan -> percobaan ke-6 (bahkan dengan password benar) 429 + Retry-After', async () => {
        const agent = request.agent(makeApp());
        for (let i = 0; i < 5; i++) expect((await login(agent, bad)).status).toBe(401);
        const res = await login(agent, good);
        expect(res.status).toBe(429);
        expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
        expect(res.text).toMatch(/Terlalu banyak percobaan/);
        expect((await agent.get('/admin')).status).toBe(302);
      });

      it('login berhasil sebelum batas mereset hitungan', async () => {
        const agent = request.agent(makeApp());
        for (let i = 0; i < 4; i++) await login(agent, bad);
        expect((await login(agent, good)).status).toBe(302);
        await agent.get('/admin/logout');
        for (let i = 0; i < 4; i++) expect((await login(agent, bad)).status).toBe(401);
      });

      it('TRUST_PROXY: pembatas per IP asli (X-Forwarded-For); tanpa TRUST_PROXY header itu diabaikan', async () => {
        const proxied = request.agent(makeApp({ env: { ...process.env, TRUST_PROXY: '1' } }));
        const from = (ip) => async (creds) => {
          const page = await proxied.get('/admin/login').set('X-Forwarded-For', ip);
          return proxied.post('/admin/login').set('X-Forwarded-For', ip).type('form').send({ ...creds, _csrf: csrfOf(page.text) });
        };
        for (let i = 0; i < 5; i++) await from('1.1.1.1')(bad);
        expect((await from('1.1.1.1')(good)).status).toBe(429);
        expect((await from('2.2.2.2')(good)).status).toBe(302); // IP lain tidak ikut terkunci

        loginLimiter.clear();
        const direct = request.agent(makeApp()); // tanpa TRUST_PROXY
        const viaHeader = (ip) => async (creds) => {
          const page = await direct.get('/admin/login').set('X-Forwarded-For', ip);
          return direct.post('/admin/login').set('X-Forwarded-For', ip).type('form').send({ ...creds, _csrf: csrfOf(page.text) });
        };
        for (let i = 0; i < 5; i++) await viaHeader('3.3.3.3')(bad);
        expect((await viaHeader('4.4.4.4')(good)).status).toBe(429); // header dipalsukan tidak menghindari batas
      });
    });
  });

  describe('CORS', () => {
    it.each([
      ['tanpa Origin (Trakteer, curl)', undefined, 200],
      ['origin yang diizinkan', 'https://jzx.albagani.com', 200],
      ['origin ngrok', 'https://abc123.ngrok-free.app', 200],
    ])('%s: diterima', async (_n, origin, status) => {
      const req = request(makeApp()).get('/');
      const res = await (origin ? req.set('Origin', origin) : req);
      expect(res.status).toBe(status);
    });

    it('origin asing: 403 bersih (bukan 500 dengan stack)', async () => {
      const res = await request(makeApp()).get('/').set('Origin', 'https://jahat.example');
      expect(res.status).toBe(403);
      expect(res.text).not.toMatch(/at .*\.js/);
    });

    it('isAllowedOrigin: APP_URL dari env diizinkan; undefined di env tidak meloloskan "undefined"', () => {
      expect(isAllowedOrigin('https://app.contoh.id', { APP_URL: 'https://app.contoh.id' })).toBe(true);
      expect(isAllowedOrigin('https://app.contoh.id', {})).toBe(false);
      expect(isAllowedOrigin('undefined', {})).toBe(false);
      expect(isAllowedOrigin(undefined, {})).toBe(true);
    });
  });

  describe('SESSION_SECRET', () => {
    it('tidak diset: peringatan + tetap berjalan dengan secret acak (bukan string tetap di kode)', async () => {
      const env = { ...process.env };
      delete env.SESSION_SECRET;
      const app = createApp({ bot: createTestBot(), env });
      expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/SESSION_SECRET tidak diset/));
      expect((await request(app).get('/admin/login')).status).toBe(200);
    });
  });
});

describe('bootstrap: startBot', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 0); // job cleanup hit me
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('mendaftarkan perintah fitur aktif, tombol menu, dan menjadwalkan reset mingguan Senin 00:01 + pembersihan sesi', async () => {
    const jobs = [];
    vi.spyOn(schedule, 'scheduleJob').mockImplementation((rule, fn) => { jobs.push({ rule, fn }); return {}; });
    await resetDb(['bot_config']);
    configService.cache.clear();
    const bot = createTestBot({ session: false });
    const result = await startBot({ bot });
    expect(result).toBe(bot);

    // Semua saklar mati: perintah fitur opsional (rank, leaderboard, ajakteman, tontoniklan) tidak didaftarkan.
    const cmds = bot.callsTo('setMyCommands')[0].payload.commands;
    expect(cmds.map((c) => c.command)).toEqual(['start', 'menfess', 'profile', 'saldo', 'daget', 'donasi']);
    for (const c of cmds) expect(BOT_COMMANDS).toContainEqual(c);
    expect(bot.callsTo('setChatMenuButton')[0].payload.menu_button).toEqual({ type: 'commands' });
    // reset mingguan + sesi kedaluwarsa + pangkas rate limit + retensi log aktivitas
    expect(jobs.map((j) => j.rule)).toEqual([WEEKLY_RESET_CRON, SESSION_CLEANUP_CRON, RATE_LIMIT_CLEANUP_CRON, LOG_CLEANUP_CRON]);
    expect(RATE_LIMIT_CLEANUP_CRON).toBe('30 3 * * *');
    expect(LOG_CLEANUP_CRON).toBe('45 3 * * *');
    expect(WEEKLY_RESET_CRON).toBe('1 0 * * 1');
  });

  it('job mingguan dapat dijalankan tanpa melempar (tanpa data peringkat: tanpa pengumuman)', async () => {
    let job;
    vi.spyOn(schedule, 'scheduleJob').mockImplementation((rule, fn) => { job = fn; return {}; });
    await resetDb(['leaderboards', 'user_badges']);
    const bot = createTestBot({ session: false });
    await startBot({ bot });
    bot.resetCalls();
    expect(() => job()).not.toThrow();
    await new Promise((r) => setTimeout(r, 200));
    expect(bot.callsTo('sendMessage')).toHaveLength(0);
  });

  it('Telegram gagal saat setMyCommands/menu: startup tetap berhasil (hanya peringatan)', async () => {
    vi.spyOn(schedule, 'scheduleJob').mockImplementation(() => ({}));
    const bot = createTestBot({ session: false, responses: { setMyCommands: () => { throw new Error('Too Many Requests'); } } });
    await expect(startBot({ bot })).resolves.toBe(bot);
    expect(bot.callsTo('setChatMenuButton')).toHaveLength(1); // langkah berikutnya tetap jalan
  });

  it('saklar fitur diubah dari panel admin: daftar perintah Telegram ikut diperbarui tanpa restart', async () => {
    vi.spyOn(schedule, 'scheduleJob').mockImplementation(() => ({}));
    await resetDb(['bot_config']);
    configService.cache.clear();
    const bot = createTestBot({ session: false });
    await startBot({ bot });
    bot.resetCalls();
    // Form web mengubah beberapa saklar sekaligus: cukup satu sinkronisasi.
    await configService.set('feature_leaderboard_enabled', '1');
    await configService.set('feature_referral_enabled', '1');
    await configService.set('maintenance_mode_enabled', '0');
    await new Promise((r) => setTimeout(r, COMMAND_SYNC_DELAY_MS + 300));
    const calls = bot.callsTo('setMyCommands');
    expect(calls).toHaveLength(1);
    const names = calls[0].payload.commands.map((c) => c.command);
    expect(names).toContain('leaderboard');
    expect(names).toContain('ajakteman');
    expect(names).not.toContain('tontoniklan');
  });

  it('tanpa BOT_TOKEN dan tanpa bot injeksi: melempar Error (tidak memanggil process.exit)', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => { throw new Error('exit dipanggil'); });
    const token = process.env.BOT_TOKEN;
    process.env.BOT_TOKEN = '';
    try {
      await expect(startBot()).rejects.toThrow(/BOT_TOKEN tidak ditemukan/);
      expect(exit).not.toHaveBeenCalled();
    } finally {
      process.env.BOT_TOKEN = token;
    }
  });

  it('tidak lagi memasang handler SIGINT/SIGTERM sendiri (penutupan ditangani server.js)', async () => {
    vi.spyOn(schedule, 'scheduleJob').mockImplementation(() => ({}));
    const before = [process.listenerCount('SIGINT'), process.listenerCount('SIGTERM')];
    await startBot({ bot: createTestBot({ session: false }) });
    expect([process.listenerCount('SIGINT'), process.listenerCount('SIGTERM')]).toEqual(before);
  });
});

describe('bootstrap: penutupan bertahap', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const fakeServer = (err) => {
    const s = { close: vi.fn((cb) => cb(err)), closeAllConnections: vi.fn() };
    return s;
  };

  it('urutan: bot.stop -> server.close (+ tutup koneksi keep-alive) -> closeDb -> exit(0)', async () => {
    const order = [];
    const server = { close: vi.fn((cb) => { order.push('server'); cb(); }), closeAllConnections: vi.fn() };
    const exit = vi.fn();
    const shutdown = createGracefulShutdown({
      getBot: () => ({ stop: () => order.push('bot') }),
      getServer: () => server,
      closeDb: async () => { order.push('db'); },
      exit,
    });
    await shutdown('SIGTERM');
    expect(order).toEqual(['bot', 'server', 'db']);
    expect(server.closeAllConnections).toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('update yang sedang berjalan ditunggu SEBELUM server dan DB ditutup (antrean update per user)', async () => {
    const order = [];
    const server = { close: vi.fn((cb) => { order.push('server'); cb(); }), closeAllConnections: vi.fn() };
    const shutdown = createGracefulShutdown({
      getBot: () => ({
        stop: () => order.push('bot'),
        drainUpdates: async (ms) => { order.push(`drain:${ms}`); return true; },
      }),
      getServer: () => server,
      closeDb: async () => { order.push('db'); },
      exit: vi.fn(),
    });
    await shutdown('SIGTERM');
    expect(order).toEqual(['bot', 'drain:5000', 'server', 'db']);
  });

  it('update tidak selesai dalam batas waktu: tetap lanjut menutup (peringatan, bukan gagal)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const exit = vi.fn();
    const shutdown = createGracefulShutdown({
      getBot: () => ({ stop: () => {}, drainUpdates: async () => false }),
      getServer: () => fakeServer(),
      closeDb: async () => {},
      exit,
    });
    await shutdown('SIGTERM');
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('bot tidak sedang berjalan (mode webhook, stop melempar "not running"): bukan kegagalan', async () => {
    const exit = vi.fn();
    const shutdown = createGracefulShutdown({
      getBot: () => ({ stop: () => { throw new Error('Bot is not running!'); } }),
      getServer: () => fakeServer(),
      closeDb: async () => {},
      exit,
    });
    await shutdown('SIGINT');
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('satu langkah gagal tidak membatalkan sisanya; kode keluar 1', async () => {
    const closeDb = vi.fn(async () => {});
    const server = fakeServer();
    const exit = vi.fn();
    const shutdown = createGracefulShutdown({
      getBot: () => ({ stop: () => { throw new Error('boom'); } }),
      getServer: () => server,
      closeDb,
      exit,
    });
    await shutdown('SIGTERM');
    expect(server.close).toHaveBeenCalled();
    expect(closeDb).toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('server.close gagal -> lanjut menutup DB, kode 1', async () => {
    const closeDb = vi.fn(async () => {});
    const exit = vi.fn();
    const shutdown = createGracefulShutdown({ getBot: () => undefined, getServer: () => fakeServer(new Error('x')), closeDb, exit });
    await shutdown('SIGTERM');
    expect(closeDb).toHaveBeenCalled();
    expect(exit).toHaveBeenCalledWith(1);
  });

  it('belum ada server/bot (gagal saat start): tetap keluar bersih', async () => {
    const exit = vi.fn();
    await createGracefulShutdown({ getBot: () => undefined, getServer: () => undefined, exit })('SIGINT');
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('sinyal kedua diabaikan (tidak menjalankan penutupan dua kali)', async () => {
    const exit = vi.fn();
    const server = fakeServer();
    const shutdown = createGracefulShutdown({ getBot: () => undefined, getServer: () => server, exit });
    await Promise.all([shutdown('SIGINT'), shutdown('SIGINT')]);
    expect(server.close).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledTimes(1);
  });

  it('melewati batas waktu (server tak kunjung menutup): keluar paksa dengan kode 1', async () => {
    vi.useFakeTimers();
    const exit = vi.fn();
    const hanging = { close: vi.fn(), closeAllConnections: vi.fn() }; // callback tidak pernah dipanggil
    const shutdown = createGracefulShutdown({ getBot: () => undefined, getServer: () => hanging, exit, timeoutMs: 5000 });
    void shutdown('SIGTERM');
    await vi.advanceTimersByTimeAsync(5001);
    expect(exit).toHaveBeenCalledWith(1);
  });
});

describe('bootstrap: FailureLimiter', () => {
  it('memblokir setelah max kegagalan dan melepas setelah jendela berlalu', () => {
    let t = 1_000_000;
    const lim = new FailureLimiter({ max: 3, windowMs: 60_000, now: () => t });
    for (let i = 0; i < 2; i++) lim.recordFailure('ip');
    expect(lim.isBlocked('ip')).toBe(false);
    lim.recordFailure('ip');
    expect(lim.isBlocked('ip')).toBe(true);
    expect(lim.retryAfterMs('ip')).toBe(60_000);
    t += 30_000;
    expect(lim.retryAfterMs('ip')).toBe(30_000);
    t += 30_001;
    expect(lim.isBlocked('ip')).toBe(false);
  });

  it('kunci terpisah, reset, clear; kegagalan lama keluar dari jendela', () => {
    let t = 0;
    const lim = new FailureLimiter({ max: 2, windowMs: 1000, now: () => t });
    lim.recordFailure('a');
    lim.recordFailure('a');
    expect(lim.isBlocked('a')).toBe(true);
    expect(lim.isBlocked('b')).toBe(false);
    lim.reset('a');
    expect(lim.isBlocked('a')).toBe(false);
    lim.recordFailure('a');
    t = 2000;
    lim.recordFailure('a');
    expect(lim.isBlocked('a')).toBe(false); // yang pertama sudah kedaluwarsa
    lim.clear();
    expect(lim.failures.size).toBe(0);
  });
});

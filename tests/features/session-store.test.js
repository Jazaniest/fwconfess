// Fitur P1: Sesi tersimpan di MySQL (src/services/session-store.js + repositories/session.repo.js):
// sesi bot Telegram (alur teks setengah jalan) dan sesi login panel admin web bertahan saat restart.
// Memakai MySQL test asli; "restart" disimulasikan dengan membuat instance bot/app/store baru.
import bcrypt from 'bcrypt';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import * as repo from '../../src/repositories/session.repo.js';
import {
  MysqlSessionStore, ExpressMysqlStore, createTelegrafSessionStore, createWebSessionStore,
  cleanupExpiredSessions, isPrivateSessionKey, TG_SESSION_TTL_MS, SESSION_REFRESH_MS,
} from '../../src/services/session-store.js';
import { setupBot } from '../../src/bot.js';
import { createApp } from '../../src/app.js';
import { loginLimiter } from '../../src/routes/admin.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { textMessage, callbackQuery, command } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const rows = (scope = 'tg') => q('SELECT * FROM bot_sessions WHERE scope = ? ORDER BY session_key', [scope]);
const silent = () => ({ log: vi.fn(), warn: vi.fn() });
/** Salinan repo dengan pembungkus vi.fn: tetap memakai MySQL asli, tetapi pemanggilannya bisa dihitung. */
const spied = () => Object.fromEntries(Object.entries(repo).map(([k, fn]) => [k, vi.fn(fn)]));

afterAll(async () => {
  await closeDb();
});

describe('MysqlSessionStore (unit, MySQL asli)', () => {
  let clock;
  let log;
  const makeStore = (over = {}) => new MysqlSessionStore({ scope: 'tg', ttlMs: 60_000, now: () => clock, log, ...over });

  beforeEach(async () => {
    clock = 1_700_000_000_000;
    log = silent();
    await resetDb(['bot_sessions']);
  });

  it('isPrivateSessionKey: hanya kunci "id:id" (chat privat)', () => {
    expect(isPrivateSessionKey('123:123')).toBe(true);
    expect(isPrivateSessionKey('123:-1001')).toBe(false);
    expect(isPrivateSessionKey('abc')).toBe(false);
    expect(isPrivateSessionKey(':')).toBe(false);
  });

  it('set lalu get dari instance BARU (simulasi restart) mengembalikan data yang sama', async () => {
    const a = makeStore();
    await a.set('7:7', { textFlow: { name: 'confess', at: 5 }, registration: { gender: 'male' } });
    const b = makeStore();
    expect(await b.get('7:7')).toEqual({ textFlow: { name: 'confess', at: 5 }, registration: { gender: 'male' } });
  });

  it('sesi kosong tidak disimpan; mengosongkan sesi menghapus barisnya', async () => {
    const s = makeStore();
    expect(await s.get('7:7')).toBeUndefined();
    await s.set('7:7', {});
    expect(await rows()).toHaveLength(0);

    await s.set('7:7', { a: 1 });
    expect(await rows()).toHaveLength(1);
    await s.set('7:7', {});
    expect(await rows()).toHaveLength(0);
    expect(await makeStore().get('7:7')).toBeUndefined();
  });

  it('delete menghapus baris', async () => {
    const s = makeStore();
    await s.set('7:7', { a: 1 });
    await s.delete('7:7');
    expect(await rows()).toHaveLength(0);
  });

  it('tulis tanpa perubahan dilewati (tidak ada query tulis)', async () => {
    const r = spied();
    const s = makeStore({ repo: r });
    expect(await s.get('7:7')).toBeUndefined();
    await s.set('7:7', {}); // memang belum ada: tidak perlu DELETE
    expect(r.deleteSession).not.toHaveBeenCalled();

    await s.set('7:7', { n: 1 });
    expect(r.saveSession).toHaveBeenCalledTimes(1);
    const loaded = await s.get('7:7');
    await s.set('7:7', loaded); // tidak berubah
    await s.set('7:7', { n: 1 });
    expect(r.saveSession).toHaveBeenCalledTimes(1);
    expect(r.touchSession).not.toHaveBeenCalled();

    await s.set('7:7', { n: 2 }); // berubah
    expect(r.saveSession).toHaveBeenCalledTimes(2);
  });

  it('data tidak berubah tetapi hampir kedaluwarsa: hanya perpanjang masa berlaku, tanpa menulis ulang data', async () => {
    const r = spied();
    const s = makeStore({ repo: r, ttlMs: 3_600_000 });
    await s.set('7:7', { n: 1 });
    expect(Number((await rows())[0].expires_at)).toBe(clock + 3_600_000);

    clock += 60_000; // masih dalam batas penyegaran: tidak ada query
    await s.set('7:7', { n: 1 });
    expect(r.touchSession).not.toHaveBeenCalled();

    clock += SESSION_REFRESH_MS; // lewat batas penyegaran
    await s.set('7:7', { n: 1 });
    expect(r.saveSession).toHaveBeenCalledTimes(1);
    expect(r.touchSession).toHaveBeenCalledTimes(1);
    expect(Number((await rows())[0].expires_at)).toBe(clock + 3_600_000);
  });

  it('sesi kedaluwarsa tidak dibaca; cleanupExpiredSessions menghapus barisnya', async () => {
    const s = makeStore();
    await s.set('1:1', { a: 1 });
    await s.set('2:2', { b: 2 });
    clock += 60_001;
    await makeStore().set('3:3', { c: 3 }); // masih segar
    expect(await makeStore().get('1:1')).toBeUndefined();

    const n = await cleanupExpiredSessions({ now: () => clock, log });
    expect(n).toBe(2);
    expect((await rows()).map((r) => r.session_key)).toEqual(['3:3']);
  });

  it('sesi grup/non-privat hanya di memori (tidak menyentuh DB)', async () => {
    const r = spied();
    const s = createTelegrafSessionStore({ repo: r, now: () => clock, log });
    expect(await s.get('7:-1001000000002')).toBeUndefined();
    await s.set('7:-1001000000002', { x: 1 });
    expect(await s.get('7:-1001000000002')).toEqual({ x: 1 });
    expect(r.saveSession).not.toHaveBeenCalled();
    expect(r.getSession).not.toHaveBeenCalled();
    expect(await rows()).toHaveLength(0);
  });

  it('TTL bawaan sesi Telegram = 7 hari', async () => {
    const s = createTelegrafSessionStore({ now: () => clock, log });
    await s.set('9:9', { a: 1 });
    expect(Number((await rows())[0].expires_at)).toBe(clock + TG_SESSION_TTL_MS);
  });

  it('data rusak (bukan JSON) diabaikan, bot tidak crash', async () => {
    await db.query("INSERT INTO bot_sessions (scope, session_key, data, expires_at) VALUES ('tg', '7:7', '{rusak', ?)", [clock + 60_000]);
    const s = makeStore();
    expect(await s.get('7:7')).toBeUndefined();
    expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/rusak/));
  });

  it('tiap scope terpisah: kunci sama di tg dan web tidak bentrok', async () => {
    await makeStore({ scope: 'tg' }).set('k', { dari: 'tg' });
    await makeStore({ scope: 'web' }).set('k', { dari: 'web' });
    expect(await makeStore({ scope: 'tg' }).get('k')).toEqual({ dari: 'tg' });
    expect(await makeStore({ scope: 'web' }).get('k')).toEqual({ dari: 'web' });
  });

  it('kunci peka huruf besar/kecil (id sesi express)', async () => {
    const s = makeStore({ scope: 'web' });
    await s.set('AbC', { n: 1 });
    await s.set('abc', { n: 2 });
    expect(await rows('web')).toHaveLength(2);
    expect(await makeStore({ scope: 'web' }).get('AbC')).toEqual({ n: 1 });
  });

  describe('DB bermasalah: jatuh ke memori + peringatan terbatas', () => {
    const broken = () => ({
      getSession: vi.fn().mockRejectedValue(new Error("Table 'bot_sessions' doesn't exist")),
      saveSession: vi.fn().mockRejectedValue(new Error('down')),
      deleteSession: vi.fn().mockRejectedValue(new Error('down')),
      touchSession: vi.fn().mockRejectedValue(new Error('down')),
    });

    it('get/set tidak melempar; data tetap bisa dibaca kembali dari memori', async () => {
      const s = makeStore({ repo: broken() });
      expect(await s.get('7:7')).toBeUndefined();
      await expect(s.set('7:7', { n: 1 })).resolves.toBeUndefined();
      expect(await s.get('7:7')).toEqual({ n: 1 });
      await expect(s.delete('7:7')).resolves.toBeUndefined();
      await expect(s.touch('7:7')).resolves.toBeUndefined();
    });

    it('peringatan dicetak paling sering sekali per menit dan menyebut db:sync', async () => {
      const s = makeStore({ repo: broken() });
      await s.get('1:1');
      await s.get('2:2');
      await s.set('3:3', { a: 1 });
      expect(log.warn).toHaveBeenCalledTimes(1);
      expect(log.warn.mock.calls[0][0]).toMatch(/db:sync/);
      clock += 60_001;
      await s.get('4:4');
      expect(log.warn).toHaveBeenCalledTimes(2);
    });

    it('setelah DB pulih, data yang tertahan di memori ditulis ke DB pada set berikutnya', async () => {
      const bad = broken();
      const s = makeStore({ repo: bad });
      await s.set('7:7', { n: 1 });
      expect(await rows()).toHaveLength(0);
      bad.saveSession = repo.saveSession; // DB pulih
      await s.set('7:7', { n: 2 });
      expect((await rows()).map((r) => JSON.parse(r.data))).toEqual([{ n: 2 }]);
    });
  });

  it('cache dibatasi: tidak tumbuh tanpa batas', async () => {
    const s = makeStore({ maxEntries: 3 });
    for (let i = 1; i <= 10; i++) await s.get(`${i}:${i}`);
    expect(s.known.size).toBe(3);
    const g = makeStore({ maxEntries: 3, persistKey: isPrivateSessionKey });
    for (let i = 1; i <= 10; i++) await g.set(`${i}:-100`, { i });
    expect(g.memory.size).toBe(3);
  });

  it('cleanupExpiredSessions tidak melempar saat DB bermasalah', async () => {
    const n = await cleanupExpiredSessions({ repo: { deleteExpiredSessions: vi.fn().mockRejectedValue(new Error('down')) }, log });
    expect(n).toBe(0);
    expect(log.warn).toHaveBeenCalled();
  });
});

describe('ExpressMysqlStore (adaptor express-session)', () => {
  let clock;
  beforeEach(async () => {
    clock = 1_700_000_000_000;
    await resetDb(['bot_sessions']);
  });
  const call = (fn) => new Promise((resolve, reject) => fn((err, v) => (err ? reject(err) : resolve(v))));
  const mk = () => new ExpressMysqlStore(new MysqlSessionStore({ scope: 'web', ttlMs: 3_600_000, now: () => clock, log: silent() }));

  it('set/get/touch/destroy lewat callback; TTL diambil dari cookie sesi', async () => {
    const store = mk();
    const sess = { adminAuthed: true, cookie: { expires: new Date(clock + 120_000).toISOString(), originalMaxAge: 120_000 } };
    await call((cb) => store.set('sid-1', sess, cb));
    expect(Number((await rows('web'))[0].expires_at)).toBe(clock + 120_000);

    const loaded = await call((cb) => store.get('sid-1', cb));
    expect(loaded.adminAuthed).toBe(true);
    expect(await call((cb) => store.get('tidak-ada', cb))).toBeNull();

    clock += 600_000;
    const touched = { ...sess, cookie: { expires: new Date(clock + 120_000).toISOString() } };
    await call((cb) => store.touch('sid-1', touched, cb));
    expect(Number((await rows('web'))[0].expires_at)).toBe(clock + 120_000);

    await call((cb) => store.destroy('sid-1', cb));
    expect(await rows('web')).toHaveLength(0);
  });
});

describe('restart bot: alur teks bertahan', () => {
  const USER = 111111;
  const ADMIN = Number(process.env.ADMIN_ID);
  const CHANNEL = process.env.TARGET_CHANNEL_ID;
  const TABLES = [
    'users', 'confessions', 'anonymous_chats', 'hitme_requests', 'action_rate_limits', 'user_bans',
    'rank_confession_limits', 'bot_config', 'leaderboards', 'achievements', 'user_achievements', 'dagetan', 'daget_winners',
    'bot_sessions',
  ];
  const same = (a, b) => String(a) === String(b);
  const realSetTimeout = globalThis.setTimeout;

  /** Bot baru dengan store baru = proses baru setelah restart (hanya MySQL yang diwariskan). */
  const boot = () => {
    const bot = createTestBot({ session: false });
    bot.app = setupBot(bot);
    return bot;
  };
  const say = (bot, text, userId = USER) => sendUpdate(bot, textMessage(text, { userId }));
  const click = (bot, data, userId = USER) => sendUpdate(bot, callbackQuery(data, { userId }));
  const toChannel = (bot) => bot.callsTo('sendMessage').filter((c) => same(c.payload.chat_id, CHANNEL));

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 0);
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn, ms, ...args) => (ms > 600_000 ? 0 : realSetTimeout(fn, ms, ...args)));
    await resetDb(TABLES);
    await db.query("INSERT INTO rank_confession_limits (`rank`, max_count, is_active, hitme_max_count, showme_max_count) VALUES ('member', 5, 1, 1, 1), ('vip', 9, 1, 3, 3)");
    await seedUser({ telegram_id: USER, username: 'alice', gender: 'perempuan', origin: 'Bandung', rank: 'member' });
    await seedUser({ telegram_id: ADMIN, username: 'admin', rank: 'member' });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('menfess yang sedang ditulis: setelah restart, teks berikutnya tetap terbit sebagai menfess', async () => {
    const before = boot();
    await click(before, 'btn_confess');
    expect(await rows()).toHaveLength(1);

    const after = boot(); // restart
    await say(after, 'ini menfess setelah bot restart');
    const [c] = await q('SELECT message_text FROM confessions WHERE telegram_id = ?', [USER]);
    expect(c.message_text).toBe('ini menfess setelah bot restart');
    expect(toChannel(after)).toHaveLength(1);
    expect(await rows()).toHaveLength(0); // alur selesai: sesi kosong tidak menyisakan baris
  });

  it('edit origin: setelah restart teks menjadi origin baru', async () => {
    await click(boot(), 'edit_origin');
    await say(boot(), 'Surabaya');
    expect((await q('SELECT origin FROM users WHERE telegram_id = ?', [USER]))[0].origin).toBe('Surabaya');
  });

  it('tanpa restart pun satu bot memakai sesi dari DB: /cancel membersihkan baris sesi', async () => {
    const bot = boot();
    await click(bot, 'btn_confess');
    expect(await rows()).toHaveLength(1);
    await sendUpdate(bot, command('cancel', '', { userId: USER }));
    expect(await rows()).toHaveLength(0);
  });

  it('wizard daget: waktu undian (Date) selamat dari restart dan tersimpan benar di dagetan', async () => {
    const wib = (date) => {
      const d = new Date(date.getTime() + 7 * 3600 * 1000);
      const p = (n) => String(n).padStart(2, '0');
      return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
    };
    const when = new Date(Math.floor((Date.now() + 2 * 3600_000) / 60000) * 60000);
    const a = boot();
    await click(a, 'daget_create', ADMIN);
    await say(a, 'Giveaway Restart', ADMIN);
    await say(a, 'Pulsa 50rb', ADMIN);
    await click(a, 'daget_rank_vip', ADMIN);
    await click(a, 'daget_rank_confirm', ADMIN);
    await say(a, '2', ADMIN);
    await say(a, wib(when), ADMIN);

    const b = boot(); // restart tepat di layar konfirmasi
    await click(b, 'daget_confirm_yes', ADMIN);
    const [row] = await q('SELECT * FROM dagetan');
    expect(row.title).toBe('Giveaway Restart');
    expect(new Date(row.draw_at).getTime()).toBe(when.getTime());
    expect(toChannel(b)[0].payload.text).toMatch(/Daget Baru Telah Dibuat/);
    expect(await rows()).toHaveLength(0);
  });

  it('pesan di grup tidak membuat baris sesi', async () => {
    const bot = boot();
    await sendUpdate(bot, textMessage('halo grup', { userId: USER, chatType: 'supergroup' }));
    expect(await rows()).toHaveLength(0);
  });
});

describe('restart server: login admin web bertahan', () => {
  const PASSWORD = 'rahasia-banget';
  const realHash = process.env.ADMIN_PASSWORD_HASH;
  const csrfOf = (html) => /name="_csrf" value="([^"]+)"/.exec(html)?.[1];

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env.ADMIN_PASSWORD_HASH = bcrypt.hashSync(PASSWORD, 4);
    loginLimiter.clear();
    await resetDb(['bot_sessions', 'users', 'confessions', 'donations', 'processed_payments']);
  });
  afterEach(() => {
    process.env.ADMIN_PASSWORD_HASH = realHash;
    vi.restoreAllMocks();
  });

  it('cookie sesi dari app lama tetap sah di app baru (store baru, secret sama); logout menghapusnya', async () => {
    const app1 = createApp({ bot: createTestBot(), sessionStore: createWebSessionStore() });
    const agent1 = request.agent(app1);
    const page = await agent1.get('/admin/login');
    const login = await agent1.post('/admin/login').type('form')
      .send({ username: process.env.ADMIN_USERNAME, password: PASSWORD, _csrf: csrfOf(page.text) });
    expect(login.status).toBe(302);
    expect(await rows('web')).toHaveLength(1);
    const cookie = login.headers['set-cookie'].map((c) => c.split(';')[0]).join('; ');

    // restart: app + store baru
    const app2 = createApp({ bot: createTestBot(), sessionStore: createWebSessionStore() });
    const dash = await request(app2).get('/admin').set('Cookie', cookie);
    expect(dash.status).toBe(200);

    const out = await request(app2).get('/admin/logout').set('Cookie', cookie);
    expect(out.status).toBe(302);
    expect(await rows('web')).toHaveLength(0);
    expect((await request(createApp({ bot: createTestBot() })).get('/admin').set('Cookie', cookie)).status).toBe(302); // kembali ke login
  });

  it('tanpa login tidak ada baris sesi (saveUninitialized=false)', async () => {
    const app = createApp({ bot: createTestBot() });
    await request(app).get('/');
    await request(app).get('/admin/login');
    expect(await rows('web')).toHaveLength(0);
  });
});

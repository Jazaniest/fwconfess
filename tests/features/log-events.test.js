// Log aktivitas: kejadian `info` eksplisit (menfess terbit, aksi admin web, job) dan `debug` per update.
import bcrypt from 'bcrypt';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { configureLogger, resetLogger } from '../../src/services/logger.js';
import confessCommand from '../../src/commands/confess.js';
import createBanMiddleware from '../../src/middleware/ban.js';
import { setupBot } from '../../src/bot.js';
import { createApp } from '../../src/app.js';
import { loginLimiter } from '../../src/routes/admin.js';
import { cleanupExpiredSessions } from '../../src/services/session-store.js';
import { configService } from '../../src/services/config.service.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { callbackQuery, textMessage } from '../helpers/updates.js';
import { resetDb, closeDb, seedUser } from '../helpers/db.js';

const CHANNEL = process.env.TARGET_CHANNEL_ID;
const U = 111111;
const PASSWORD = 'rahasia-banget';
const HASH = bcrypt.hashSync(PASSWORD, 4);
const realHash = process.env.ADMIN_PASSWORD_HASH;
const csrfOf = (html) => /name="_csrf" value="([^"]+)"/.exec(html)?.[1];

const fakeOut = () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() });
let entries;

describe('kejadian log', () => {
  beforeEach(async () => {
    entries = [];
    configureLogger({ level: 'info', sink: { push: (e) => entries.push(e) }, out: fakeOut() });
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env.ADMIN_PASSWORD_HASH = HASH;
    loginLimiter.clear();
    configService.cache.clear();
    await resetDb(['users', 'confessions', 'action_rate_limits', 'user_bans', 'leaderboards', 'rank_confession_limits',
      'achievements', 'user_achievements', 'bot_sessions', 'bot_config', 'dagetan', 'daget_winners']);
  });
  afterEach(() => {
    resetLogger();
    vi.restoreAllMocks();
    process.env.ADMIN_PASSWORD_HASH = realHash;
  });
  afterAll(closeDb);

  it('menfess terbit: info dengan confessionId, tanpa id pengirim', async () => {
    await seedUser({ telegram_id: U, username: 'alice' });
    let seq = 9000;
    const bot = createTestBot({
      responses: {
        sendMessage: (p) => ({ message_id: String(p.chat_id) === CHANNEL ? 7001 : ++seq, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text }),
      },
    });
    bot.use(createBanMiddleware());
    const confess = confessCommand(bot, CHANNEL, {});
    bot.on('text', (ctx, next) => (confess.isUserPending(ctx) ? confess.handleConfessText(ctx, next) : next()));

    await sendUpdate(bot, callbackQuery('btn_confess', { userId: U }));
    await sendUpdate(bot, textMessage('isi menfess rahasia sekali', { userId: U }));

    const published = entries.filter((e) => e.message === 'Menfess terbit');
    expect(published).toHaveLength(1);
    expect(published[0]).toMatchObject({ level: 'info', source: 'bot' });
    const ctx = JSON.parse(published[0].context);
    expect(ctx).toEqual({ confessionId: expect.any(Number), channelMessageId: 7001 });
    const all = JSON.stringify(entries);
    expect(all).not.toContain(String(U));
    expect(all).not.toContain('isi menfess rahasia');
  });

  it('menfess gagal terkirim: satu log error (bukan tiga console.error), userId hanya di context', async () => {
    await seedUser({ telegram_id: U, username: 'alice' });
    let seq = 9000;
    const bot = createTestBot({
      responses: {
        sendMessage: (p) => {
          if (String(p.chat_id) === CHANNEL) throw new Error('Bad Request: chat not found');
          return { message_id: ++seq, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text };
        },
      },
    });
    bot.use(createBanMiddleware());
    const confess = confessCommand(bot, CHANNEL, {});
    bot.on('text', (ctx, next) => (confess.isUserPending(ctx) ? confess.handleConfessText(ctx, next) : next()));

    await sendUpdate(bot, callbackQuery('btn_confess', { userId: U }));
    await sendUpdate(bot, textMessage('isi menfess rahasia', { userId: U }));

    const errors = entries.filter((e) => e.level === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ source: 'bot', message: 'Gagal memproses menfess: Bad Request: chat not found' });
    expect(JSON.parse(errors[0].context)).toEqual({ userId: U });
    expect(console.error.mock.calls.flat().join(' ')).not.toContain('👤 User');
  });

  describe('admin web', () => {
    it('login gagal: warn source admin dengan IP; berhasil: info', async () => {
      const agent = request.agent(createApp({ bot: createTestBot() }));
      const page = await agent.get('/admin/login');
      await agent.post('/admin/login').type('form').send({ username: 'x', password: 'salah', _csrf: csrfOf(page.text) });
      const page2 = await agent.get('/admin/login');
      await agent.post('/admin/login').type('form').send({ username: process.env.ADMIN_USERNAME, password: PASSWORD, _csrf: csrfOf(page2.text) });
      const admin = entries.filter((e) => e.source === 'admin');
      expect(admin.map((e) => [e.level, e.message])).toEqual([
        ['warn', 'Login admin web gagal'],
        ['info', 'Login admin web berhasil'],
      ]);
      expect(JSON.parse(admin[0].context)).toHaveProperty('ip');
      expect(admin[0].context).not.toContain('salah');
    });

    it('suspend user dan simpan settings: info dengan target', async () => {
      await seedUser({ telegram_id: 222333 });
      const agent = request.agent(createApp({ bot: createTestBot() }));
      const page = await agent.get('/admin/login');
      await agent.post('/admin/login').type('form').send({ username: process.env.ADMIN_USERNAME, password: PASSWORD, _csrf: csrfOf(page.text) });
      const token = csrfOf((await agent.get('/admin/settings')).text);
      await agent.post('/admin/users/222333/suspend').type('form').send({ _csrf: token });
      await agent.post('/admin/settings').type('form').send({ _csrf: token, maintenance_mode_enabled: 'on' });
      const msgs = entries.filter((e) => e.source === 'admin' && e.message !== 'Login admin web berhasil');
      expect(msgs.map((e) => e.message)).toEqual(['User di-suspend dari panel web', 'Pengaturan bot disimpan dari panel web']);
      expect(JSON.parse(msgs[0].context)).toEqual({ telegramId: '222333' });
      expect(JSON.parse(msgs[1].context).maintenance).toBe(true);
    });
  });

  it('job pembersihan sesi: info hanya bila ada yang dihapus', async () => {
    await cleanupExpiredSessions({ repo: { deleteExpiredSessions: async () => 0 } });
    await cleanupExpiredSessions({ repo: { deleteExpiredSessions: async () => 3 } });
    const jobs = entries.filter((e) => e.source === 'job');
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ level: 'info' });
    expect(jobs[0].message).toContain('3 sesi kedaluwarsa');
  });

  it('debug per update hanya saat LOG_LEVEL=debug, tanpa teks pesan', async () => {
    const run = async (level) => {
      configureLogger({ level });
      const bot = createTestBot({ session: false });
      setupBot(bot);
      await sendUpdate(bot, textMessage('teks rahasia', { userId: U }));
      return entries.filter((e) => e.level === 'debug');
    };
    expect(await run('info')).toHaveLength(0);
    entries = [];
    const debug = await run('debug');
    expect(debug).toHaveLength(1);
    expect(debug[0].message).toBe('Update');
    expect(JSON.parse(debug[0].context)).toMatchObject({ updateType: 'message(text)', userId: U, ms: expect.any(Number) });
    expect(debug[0].context).not.toContain('teks rahasia');
  });
});

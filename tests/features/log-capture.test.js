// Log aktivitas: penangkapan otomatis (bot.catch, antrean per user, Express, error proses, console.error/warn)
// dan pemasangan (src/services/logging-setup.js).
import { EventEmitter } from 'node:events';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { logger, configureLogger, resetLogger, flushLogs } from '../../src/services/logger.js';
import { createLogWriter } from '../../src/services/log-writer.js';
import { installConsoleCapture, installProcessHandlers, installLogging } from '../../src/services/logging-setup.js';
import { describeUpdateForLog } from '../../src/utils/describe-update.js';
import { handleBotError, UPDATE_QUEUE_LOG } from '../../src/bot.js';
import { httpErrorHandler } from '../../src/app.js';
import { createGracefulShutdown } from '../../src/utils/shutdown.js';
import { validateEnv } from '../../src/config/env.js';
import { createTestBot } from '../helpers/bot.js';
import { textMessage, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db } from '../helpers/db.js';

const fakeOut = () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() });
const fakeSink = () => ({ entries: [], push(e) { this.entries.push(e); } });

describe('penangkapan log otomatis', () => {
  let sink;
  beforeEach(() => {
    sink = fakeSink();
    configureLogger({ level: 'info', sink, out: fakeOut() });
  });
  afterEach(() => resetLogger());
  afterAll(closeDb);

  describe('describeUpdateForLog', () => {
    it('tidak memuat teks pesan', () => {
      const update = textMessage('rahasia menfess aku suka kamu', { from: { id: 4242 } });
      const d = describeUpdateForLog(update);
      expect(d).toMatchObject({ updateType: 'message(text)', userId: 4242, chatType: 'private' });
      expect(typeof d.updateId).toBe('number');
      expect(JSON.stringify(d)).not.toContain('rahasia');
    });

    it('callback_query: data dipotong 30 karakter', () => {
      const d = describeUpdateForLog(callbackQuery('x'.repeat(50), { from: { id: 7 } }));
      expect(d.updateType).toBe(`callback_query(${'x'.repeat(30)})`);
      expect(d.userId).toBe(7);
    });

    it('update kosong/aneh tidak melempar', () => {
      expect(describeUpdateForLog(undefined)).toEqual({ updateId: undefined, updateType: 'unknown', chatType: undefined, userId: undefined });
      expect(describeUpdateForLog({ update_id: 3, poll: {} }).updateType).toBe('poll');
    });
  });

  it('handleBotError mencatat error source bot dengan konteks update', () => {
    handleBotError(new TypeError('boom'), { update: textMessage('isi menfess', { from: { id: 55 } }) });
    const [e] = sink.entries;
    expect(e).toMatchObject({ level: 'error', source: 'bot', message: 'Bot handler error: boom' });
    expect(JSON.parse(e.context)).toMatchObject({ updateType: 'message(text)', userId: 55 });
    expect(e.context).not.toContain('isi menfess');
  });

  it('antrean per user: galat yang lolos = error, update dibuang = warn', () => {
    const update = textMessage('isi rahasia', { from: { id: 77 } });
    UPDATE_QUEUE_LOG.onError(new Error('handler rusak'), update);
    UPDATE_QUEUE_LOG.onDrop(update, '77');
    expect(sink.entries.map((e) => [e.level, e.source, e.message])).toEqual([
      ['error', 'bot', 'Update gagal diproses: handler rusak'],
      ['warn', 'bot', 'Antrean user penuh, update dibuang'],
    ]);
    expect(JSON.parse(sink.entries[1].context)).toMatchObject({ userKey: '77', userId: 77 });
    expect(sink.entries.map((e) => e.context).join('')).not.toContain('isi rahasia');
  });

  describe('Express', () => {
    const res = () => {
      const r = { statusCode: 200, body: null };
      r.status = (c) => { r.statusCode = c; return r; };
      r.send = (b) => { r.body = b; return r; };
      return r;
    };

    it('error tak tertangani: 500 + log error source http, path tanpa query', () => {
      const r = res();
      httpErrorHandler(new Error('db mati'), { method: 'GET', originalUrl: '/admin/users?page=2&token=abc', path: '/users' }, r, () => {});
      expect(r.statusCode).toBe(500);
      expect(sink.entries).toHaveLength(1);
      expect(sink.entries[0]).toMatchObject({ level: 'error', source: 'http', message: 'Error tak tertangani: db mati' });
      expect(JSON.parse(sink.entries[0].context)).toEqual({ method: 'GET', path: '/admin/users', status: 500 });
    });

    it('error klien 4xx (JSON rusak, body terlalu besar): dijawab status aslinya, dicatat warn', () => {
      const r = res();
      httpErrorHandler(Object.assign(new SyntaxError('Unexpected token'), { status: 400, type: 'entity.parse.failed' }), { method: 'POST', originalUrl: '/admin/x?y=1' }, r, () => {});
      expect(r.statusCode).toBe(400);
      const r2 = res();
      httpErrorHandler(Object.assign(new Error('request entity too large'), { status: 413 }), { method: 'POST', originalUrl: '/admin/x' }, r2, () => {});
      expect(r2.statusCode).toBe(413);
      expect(sink.entries.map((e) => [e.level, e.source])).toEqual([['warn', 'http'], ['warn', 'http']]);
      expect(JSON.parse(sink.entries[0].context)).toEqual({ method: 'POST', path: '/admin/x', status: 400 });
    });

    it('CSRF dan 403 tidak dicatat', () => {
      httpErrorHandler(Object.assign(new Error('bad csrf'), { code: 'EBADCSRFTOKEN' }), { method: 'POST', originalUrl: '/admin/x' }, res(), () => {});
      httpErrorHandler(Object.assign(new Error('Not allowed by CORS'), { status: 403 }), { method: 'GET', originalUrl: '/' }, res(), () => {});
      expect(sink.entries).toHaveLength(0);
    });
  });

  describe('error proses', () => {
    it('unhandledRejection: error, proses tetap jalan', () => {
      const proc = new EventEmitter();
      const exit = vi.fn();
      installProcessHandlers({ proc, exit });
      proc.emit('unhandledRejection', new Error('janji ingkar'), Promise.resolve());
      expect(exit).not.toHaveBeenCalled();
      expect(sink.entries[0]).toMatchObject({ level: 'error', source: 'process', message: 'unhandledRejection: janji ingkar' });
    });

    it('uncaughtException: fatal, flush, exit(1)', async () => {
      const proc = new EventEmitter();
      const exit = vi.fn();
      const flush = vi.fn(async () => {});
      configureLogger({ sink: { push: (e) => sink.push(e), flush } });
      installProcessHandlers({ proc, exit });
      proc.emit('uncaughtException', new Error('rusak total'));
      await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
      expect(flush).toHaveBeenCalled();
      expect(sink.entries[0]).toMatchObject({ level: 'fatal', source: 'process', message: 'uncaughtException: rusak total' });
    });

    it('handler terpasang sekali per proc', () => {
      const proc = new EventEmitter();
      installProcessHandlers({ proc, exit: vi.fn() });
      installProcessHandlers({ proc, exit: vi.fn() });
      expect(proc.listenerCount('unhandledRejection')).toBe(1);
    });
  });

  describe('pembungkus console', () => {
    let uninstall;
    afterEach(() => { uninstall?.(); uninstall = null; });

    it('console.error/warn tetap tercetak dan tercatat (source console), tidak dobel', () => {
      const rawError = vi.spyOn(console, 'error').mockImplementation(() => {});
      const rawWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        uninstall = installConsoleCapture();
        console.error('Gagal kirim DM ke', 123, new Error('blocked'));
        console.warn('⚠️ hati-hati');
        expect(rawError).toHaveBeenCalledTimes(1);
        expect(rawWarn).toHaveBeenCalledTimes(1);
        expect(sink.entries.map((e) => [e.level, e.source, e.message])).toEqual([
          ['error', 'console', 'Gagal kirim DM ke 123 blocked'],
          ['warn', 'console', '⚠️ hati-hati'],
        ]);
        // logger.* tidak tercatat dua kali lewat pembungkus
        logger.error('langsung');
        expect(sink.entries).toHaveLength(3);
      } finally {
        uninstall?.();
        uninstall = null;
        rawError.mockRestore();
        rawWarn.mockRestore();
      }
    });

    it('console.error lama: cetakan ke konsol ikut disamarkan', () => {
      const rawError = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        uninstall = installConsoleCapture();
        const token = process.env.BOT_TOKEN;
        console.error('💥 Error:', new Error(`fetch https://api.telegram.org/bot${token}/sendMessage gagal`), { url: `bot${token}` });
        const printed = rawError.mock.calls.flat().map(String).join(' ');
        expect(printed).toContain('[REDACTED:BOT_TOKEN]');
        expect(printed).not.toContain(token);
      } finally {
        uninstall?.();
        uninstall = null;
        rawError.mockRestore();
      }
    });

    it('uninstall mengembalikan console asli', () => {
      const before = console.error;
      const off = installConsoleCapture();
      expect(console.error).not.toBe(before);
      off();
      expect(console.error).toBe(before);
    });

    it('console.error dengan token tersamarkan di DB', async () => {
      await resetDb(['app_logs', 'app_log_issues']);
      const writer = createLogWriter({ out: fakeOut() });
      configureLogger({ sink: writer });
      const rawError = vi.spyOn(console, 'error').mockImplementation(() => {});
      try {
        uninstall = installConsoleCapture();
        console.error(`❌ gagal https://api.telegram.org/bot${process.env.BOT_TOKEN}/sendMessage`);
      } finally {
        uninstall?.();
        uninstall = null;
        rawError.mockRestore();
      }
      await flushLogs(5000);
      await writer.stop();
      const [rows] = await db.query('SELECT level, source, message, fingerprint FROM app_logs');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ level: 'error', source: 'console' });
      expect(rows[0].message).toContain('[REDACTED:BOT_TOKEN]');
      expect(rows[0].message).not.toContain(process.env.BOT_TOKEN);
      const [issues] = await db.query('SELECT count FROM app_log_issues WHERE fingerprint = ?', [rows[0].fingerprint]);
      expect(issues[0].count).toBe(1);
    });
  });

  describe('installLogging', () => {
    it('memasang writer DB + alerter; attachBot mengaktifkan peringatan ke ADMIN_ID', async () => {
      await resetDb(['app_logs', 'app_log_issues']);
      const proc = new EventEmitter();
      const bot = createTestBot();
      const logging = await installLogging({ env: { ...process.env, LOG_LEVEL: 'info', LOG_ALERTS: '1' }, proc, exit: vi.fn(), out: fakeOut() });
      try {
        logging.attachBot(bot);
        logger.error('uji pasang', { source: 'bot' });
        await flushLogs(5000);
        expect(bot.callsTo('sendMessage')).toHaveLength(1);
        expect(bot.callsTo('sendMessage')[0].payload.chat_id).toBe(process.env.ADMIN_ID);
        const [rows] = await db.query('SELECT message FROM app_logs');
        expect(rows.map((r) => r.message)).toEqual(['uji pasang']);
        const [[issue]] = await db.query('SELECT last_alert_at FROM app_log_issues');
        expect(Number(issue.last_alert_at)).toBeGreaterThan(0);
      } finally {
        await logging.uninstall();
      }
    });

    it('fatal sebelum bot dibuat tetap diperingatkan, dan flushLogs menunggu kirimannya', async () => {
      let release;
      const telegram = { sendMessage: vi.fn(() => new Promise((r) => { release = r; })) };
      const logging = await installLogging({ env: { ...process.env, LOG_ALERTS: '1' }, telegram, proc: new EventEmitter(), exit: vi.fn(), out: fakeOut() });
      try {
        logger.fatal('Gagal memulai server', { source: 'process', err: new Error('DB mati') });
        expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
        expect(telegram.sendMessage.mock.calls[0][0]).toBe(process.env.ADMIN_ID);
        let flushed = false;
        const p = flushLogs(2000).then(() => { flushed = true; });
        await new Promise((r) => setTimeout(r, 50));
        expect(flushed).toBe(false); // masih menunggu Telegram
        release({});
        await p;
        expect(flushed).toBe(true);
      } finally {
        await logging.uninstall();
      }
    });

    it('LOG_ALERTS=0: tidak ada peringatan', async () => {
      const bot = createTestBot();
      const logging = await installLogging({ env: { ...process.env, LOG_ALERTS: '0' }, proc: new EventEmitter(), exit: vi.fn(), out: fakeOut() });
      try {
        logging.attachBot(bot);
        logger.error('diam');
        expect(bot.callsTo('sendMessage')).toHaveLength(0);
      } finally {
        await logging.uninstall();
      }
    });
  });

  it('shutdown menyimpan log sebelum DB ditutup', async () => {
    const order = [];
    const shutdown = createGracefulShutdown({
      getBot: () => undefined,
      getServer: () => undefined,
      flushLogs: async () => { order.push('logs'); },
      closeDb: async () => { order.push('db'); },
      exit: () => order.push('exit'),
    });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await shutdown('SIGTERM');
    log.mockRestore();
    expect(order).toEqual(['logs', 'db', 'exit']);
  });

  it('env: LOG_LEVEL tak dikenal dan LOG_ALERTS salah = peringatan', () => {
    const base = { ...process.env };
    expect(validateEnv({ ...base, LOG_LEVEL: 'verbose' }).warnings.join('\n')).toMatch(/LOG_LEVEL/);
    expect(validateEnv({ ...base, LOG_ALERTS: 'ya' }).warnings.join('\n')).toMatch(/LOG_ALERTS/);
    const ok = validateEnv({ ...base, LOG_LEVEL: 'debug', LOG_ALERTS: '0' }).warnings.join('\n');
    expect(ok).not.toMatch(/LOG_LEVEL|LOG_ALERTS/);
  });
});

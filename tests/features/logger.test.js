// Log aktivitas: logger terpusat (src/services/logger.js) dan antrean tulis ke DB (src/services/log-writer.js).
// Tanpa DB: sink/repo tiruan.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { logger, configureLogger, resetLogger, getLogLevel, flushLogs, LEVELS } from '../../src/services/logger.js';
import { createLogWriter } from '../../src/services/log-writer.js';

const fakeOut = () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() });
const fakeSink = () => ({ entries: [], push(e) { this.entries.push(e); } });

describe('logger', () => {
  let out;
  let sink;
  beforeEach(() => {
    out = fakeOut();
    sink = fakeSink();
  });
  afterEach(() => resetLogger());

  it('urutan tingkat', () => {
    expect(LEVELS).toEqual(['debug', 'info', 'warn', 'error', 'fatal']);
  });

  it('level di bawah LOG_LEVEL dibuang', () => {
    configureLogger({ level: 'warn', sink, out });
    logger.info('halo');
    logger.debug('detail');
    expect(sink.entries).toEqual([]);
    expect(out.log).not.toHaveBeenCalled();
    logger.warn('awas');
    expect(sink.entries.map((e) => e.level)).toEqual(['warn']);
    expect(out.warn).toHaveBeenCalledTimes(1);
  });

  it('level tak dikenal = info', () => {
    configureLogger({ level: 'verbose', sink, out });
    expect(getLogLevel()).toBe('info');
    logger.debug('x');
    logger.info('y');
    expect(sink.entries.map((e) => e.message)).toEqual(['y']);
  });

  it('error dengan err: stack + pesan gabungan + fingerprint 16 hex', () => {
    configureLogger({ level: 'info', sink, out });
    const err = new TypeError('x is undefined');
    logger.error('Bot handler error', { source: 'bot', err, updateId: 7 });
    const [e] = sink.entries;
    expect(e).toMatchObject({ level: 'error', source: 'bot', message: 'Bot handler error: x is undefined', title: 'Bot handler error: x is undefined' });
    expect(e.stack).toContain('TypeError: x is undefined');
    expect(e.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(JSON.parse(e.context)).toEqual({ updateId: 7 });
    expect(typeof e.ts).toBe('number');
    expect(out.error).toHaveBeenCalledTimes(1);
    expect(out.error.mock.calls[0][0]).toMatch(/ERROR bot: Bot handler error: x is undefined/);
  });

  it('info tanpa fingerprint; source bawaan app; context kosong = null', () => {
    configureLogger({ level: 'info', sink, out });
    logger.info('start');
    expect(sink.entries[0]).toMatchObject({ level: 'info', source: 'app', fingerprint: null, context: null, stack: null });
    expect(out.log).toHaveBeenCalledTimes(1);
  });

  it('err bukan Error (string dilempar) tetap tercatat', () => {
    configureLogger({ level: 'info', sink, out });
    logger.error('gagal', { err: 'aduh' });
    expect(sink.entries[0].message).toBe('gagal: aduh');
  });

  it('context melingkar/BigInt tidak melempar', () => {
    configureLogger({ level: 'info', sink, out });
    const ctx = { n: 10n };
    ctx.self = ctx;
    expect(() => logger.error('aneh', ctx)).not.toThrow();
    // context disalin sekali (tanpa source/err), jadi lingkaran terdeteksi satu tingkat lebih dalam
    expect(JSON.parse(sink.entries[0].context)).toEqual({ n: '10', self: { n: '10', self: '[Circular]' } });
  });

  it('pesan dan context dipotong', () => {
    configureLogger({ level: 'info', sink, out });
    logger.info('x'.repeat(5000), { big: 'y'.repeat(20000) });
    expect(sink.entries[0].message.length).toBe(1000);
    expect(sink.entries[0].context.length).toBe(8192);
  });

  it('rahasia disamarkan di out dan entry', () => {
    configureLogger({ level: 'info', sink, out });
    const token = process.env.BOT_TOKEN; // dari tests/setup.js
    logger.error(`gagal https://api.telegram.org/bot${token}/sendMessage`, { url: `bot${token}`, password: 'p' });
    const e = sink.entries[0];
    expect(e.message).not.toContain(token);
    expect(e.context).not.toContain(token);
    expect(JSON.parse(e.context).password).toBe('[REDACTED]');
    expect(out.error.mock.calls.flat().join(' ')).not.toContain(token);
  });

  it('alerter dipanggil sebelum sink dan boleh menandai entry', () => {
    const order = [];
    const alerter = { notify: vi.fn((e) => { order.push('alert'); e.alerted = true; }) };
    const s = { push: (e) => { order.push(`sink:${e.alerted}`); } };
    configureLogger({ level: 'info', sink: s, alerter, out });
    logger.error('boom');
    expect(order).toEqual(['alert', 'sink:true']);
  });

  it('sink/alerter/out yang melempar tidak membuat logger melempar', () => {
    const bad = () => { throw new Error('rusak'); };
    configureLogger({ level: 'info', sink: { push: bad }, alerter: { notify: bad }, out: { log: bad, warn: bad, error: bad } });
    expect(() => logger.error('x')).not.toThrow();
    expect(() => logger.info('y')).not.toThrow();
  });

  it('tanpa konfigurasi: hanya konsol, tidak melempar', async () => {
    resetLogger();
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(() => logger.error('tanpa sink')).not.toThrow();
      expect(spy).toHaveBeenCalledTimes(1);
      await expect(flushLogs(10)).resolves.toBeUndefined();
    } finally {
      spy.mockRestore();
    }
  });

  it('capture: pesan dari argumen console, Error pertama jadi stack, tidak mencetak ulang', () => {
    configureLogger({ level: 'info', sink, out });
    const err = new Error('db down');
    logger.capture('error', ['Gagal simpan %s:', 'x', err], { source: 'console', callSite: 'src/a.js:f' });
    const e = sink.entries[0];
    expect(e).toMatchObject({ level: 'error', source: 'console', message: 'Gagal simpan x: db down' });
    expect(e.stack).toContain('Error: db down');
    expect(out.error).not.toHaveBeenCalled();
  });

  it('capture: tempat panggilan berbeda = fingerprint berbeda', () => {
    configureLogger({ level: 'info', sink, out });
    logger.capture('warn', ['sama'], { source: 'console', callSite: 'src/a.js:f' });
    logger.capture('warn', ['sama'], { source: 'console', callSite: 'src/b.js:g' });
    logger.capture('warn', ['sama'], { source: 'console', callSite: 'src/a.js:f' });
    const [a, b, c] = sink.entries.map((e) => e.fingerprint);
    expect(a).not.toBe(b);
    expect(a).toBe(c);
  });

  it('flushLogs memanggil flush sink dengan batas waktu', async () => {
    const s = { push() {}, flush: vi.fn(() => new Promise(() => {})) };
    configureLogger({ level: 'info', sink: s, out });
    await expect(flushLogs(20)).resolves.toBeUndefined();
    expect(s.flush).toHaveBeenCalled();
  });
});

describe('log writer', () => {
  const entry = (over = {}) => ({ ts: 1000, level: 'error', source: 'bot', message: 'boom', title: 'boom', context: null, stack: 'S', fingerprint: 'aaaaaaaaaaaaaaaa', ...over });
  const fakeRepo = () => ({ insertLogs: vi.fn(async () => {}), upsertIssues: vi.fn(async () => {}) });
  let writer;
  afterEach(async () => {
    vi.useRealTimers();
    await writer?.stop();
    writer = null;
  });

  it('flush per 50 baris', () => {
    const repo = fakeRepo();
    writer = createLogWriter({ repo, out: fakeOut() });
    for (let i = 0; i < 51; i++) writer.push(entry({ level: 'info', fingerprint: null }));
    expect(repo.insertLogs).toHaveBeenCalledTimes(1);
    expect(repo.insertLogs.mock.calls[0][0]).toHaveLength(50);
  });

  it('flush tiap interval', async () => {
    vi.useFakeTimers();
    const repo = fakeRepo();
    writer = createLogWriter({ repo, out: fakeOut() });
    writer.push(entry());
    expect(repo.insertLogs).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(repo.insertLogs).toHaveBeenCalledTimes(1);
  });

  it('antrean dibatasi', () => {
    const repo = { insertLogs: vi.fn(() => new Promise(() => {})), upsertIssues: vi.fn() };
    writer = createLogWriter({ repo, out: fakeOut() });
    for (let i = 0; i < 1500; i++) writer.push(entry({ message: `m${i}` }));
    // 50 baris pertama sedang dikirim (tertahan); sisanya 1450 dibatasi 1000, 450 terlama dibuang
    expect(writer.stats.queued).toBe(1000);
    expect(writer.stats.dropped).toBe(450);
    writer = null; // repo tertahan selamanya: jangan tunggu stop()
  });

  it('flush gagal tidak melempar dan tidak memanggil logger', async () => {
    let t = 0;
    const out = fakeOut();
    const repo = { insertLogs: vi.fn(async () => { throw new Error('ER_NO_SUCH_TABLE'); }), upsertIssues: vi.fn() };
    writer = createLogWriter({ repo, out, now: () => t });
    const loggerSpy = vi.spyOn(logger, 'error');
    for (let i = 0; i < 3; i++) {
      writer.push(entry());
      await expect(writer.flush()).resolves.toBeUndefined();
      t += 10_000;
    }
    expect(out.warn).toHaveBeenCalledTimes(1);
    expect(out.warn.mock.calls[0][0]).toMatch(/ER_NO_SUCH_TABLE/);
    expect(loggerSpy).not.toHaveBeenCalled();
    t += 60_000;
    writer.push(entry());
    await writer.flush();
    expect(out.warn).toHaveBeenCalledTimes(2);
    loggerSpy.mockRestore();
  });

  it('upsert dikelompokkan per fingerprint', async () => {
    const repo = fakeRepo();
    writer = createLogWriter({ repo, out: fakeOut() });
    writer.push(entry({ ts: 10, level: 'error', stack: 'S1' }));
    writer.push(entry({ ts: 30, level: 'fatal', stack: 'S3', alerted: true }));
    writer.push(entry({ ts: 20, level: 'error', stack: null }));
    writer.push(entry({ ts: 40, level: 'warn', fingerprint: 'bbbbbbbbbbbbbbbb', title: 'w' }));
    writer.push(entry({ ts: 50, level: 'info', fingerprint: null }));
    await writer.flush();
    expect(repo.insertLogs.mock.calls[0][0]).toHaveLength(5);
    const groups = repo.upsertIssues.mock.calls[0][0];
    expect(groups).toHaveLength(2);
    expect(groups.find((g) => g.fingerprint === 'aaaaaaaaaaaaaaaa')).toEqual({
      fingerprint: 'aaaaaaaaaaaaaaaa', level: 'fatal', source: 'bot', title: 'boom', count: 3,
      firstSeen: 10, lastSeen: 30, lastStack: 'S3', lastAlertAt: 30,
    });
    expect(groups.find((g) => g.fingerprint === 'bbbbbbbbbbbbbbbb')).toMatchObject({ level: 'warn', count: 1, lastAlertAt: null });
  });

  it('baris yang dikirim ke insertLogs hanya kolom tabel', async () => {
    const repo = fakeRepo();
    writer = createLogWriter({ repo, out: fakeOut() });
    writer.push(entry({ alerted: true }));
    await writer.flush();
    expect(Object.keys(repo.insertLogs.mock.calls[0][0][0]).sort()).toEqual(['context', 'fingerprint', 'level', 'message', 'source', 'stack', 'ts']);
  });

  it('flush menunggu flush yang sedang berjalan', async () => {
    let release;
    const repo = { insertLogs: vi.fn(() => new Promise((r) => { release = r; })), upsertIssues: vi.fn(async () => {}) };
    writer = createLogWriter({ repo, out: fakeOut() });
    writer.push(entry());
    const first = writer.flush();
    writer.push(entry());
    let done = false;
    const second = writer.flush().then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    release();
    // baris kedua dikirim di putaran berikutnya dari flush yang sama
    await vi.waitFor(() => expect(repo.insertLogs).toHaveBeenCalledTimes(2));
    expect(done).toBe(false);
    release();
    await Promise.all([first, second]);
    expect(done).toBe(true);
  });
});

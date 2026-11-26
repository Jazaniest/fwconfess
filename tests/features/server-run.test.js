// Bootstrap untuk hosting Node.js runner (Passenger / CloudLinux "Setup Node.js App"): server.js mengekspor run()
// dan app.cjs (CommonJS) memanggilnya, karena di bawah Passenger server.js tidak dijalankan langsung.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { run } from '../../server.js';
import { configureLogger, resetLogger } from '../../src/services/logger.js';

const fakeOut = () => ({ log: vi.fn(), warn: vi.fn(), error: vi.fn() });

function deps(over = {}) {
  const order = [];
  const logging = { attachBot: vi.fn((bot) => order.push(`attach:${bot.name}`)) };
  return {
    order,
    logging,
    proc: new EventEmitter(),
    exit: vi.fn(),
    shutdown: vi.fn(),
    install: vi.fn(async () => { order.push('install'); return logging; }),
    start: vi.fn(async () => { order.push('start'); return { bot: { name: 'bot' } }; }),
    ...over,
  };
}

describe('server.js run()', () => {
  let entries;
  afterEach(() => resetLogger());
  const capture = () => {
    entries = [];
    configureLogger({ level: 'info', sink: { push: (e) => entries.push(e) }, out: fakeOut() });
  };

  it('pasang log dulu, lalu main(), lalu peringatan Telegram memakai bot yang dibuat', async () => {
    const d = deps();
    await run(d);
    expect(d.order).toEqual(['install', 'start', 'attach:bot']);
    expect(d.install).toHaveBeenCalledWith({ proc: d.proc, exit: d.exit });
    expect(d.exit).not.toHaveBeenCalled();
  });

  it('main() gagal: fatal tercatat, exit(1), attachBot tidak dipanggil', async () => {
    capture();
    const d = deps({ start: vi.fn(async () => { throw new Error('DB mati'); }) });
    await run(d);
    expect(d.exit).toHaveBeenCalledWith(1);
    expect(d.logging.attachBot).not.toHaveBeenCalled();
    expect(entries.map((e) => [e.level, e.message])).toEqual([['fatal', 'Gagal memulai server: DB mati']]);
  });

  it('SIGINT/SIGTERM menjalankan penutupan bertahap', async () => {
    capture();
    const d = deps();
    await run(d);
    d.proc.emit('SIGTERM');
    expect(d.shutdown).toHaveBeenCalledWith('SIGTERM');
    d.proc.emit('SIGINT');
    expect(d.shutdown).toHaveBeenCalledWith('SIGINT');
    expect(entries.filter((e) => /SIG(TERM|INT) diterima/.test(e.message))).toHaveLength(2);
  });
});

describe('app.cjs (startup file Passenger)', () => {
  const file = path.resolve('app.cjs');

  it('ada, berupa CommonJS yang valid, dan memanggil run() dari server.js', () => {
    expect(fs.existsSync(file)).toBe(true);
    execFileSync(process.execPath, ['--check', file]); // melempar bila sintaks salah
    const src = fs.readFileSync(file, 'utf8');
    expect(src).toMatch(/import\(['"]\.\/server\.js['"]\)/);
    expect(src).toMatch(/\.run\(\)/);
  });
});

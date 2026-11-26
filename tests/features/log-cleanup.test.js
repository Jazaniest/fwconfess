// Log aktivitas: retensi (src/jobs/log-cleanup.js). debug/info/warn 14 hari, error/fatal & masalah 90 hari.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { runLogCleanup, LOG_RETENTION_DAYS, ERROR_LOG_RETENTION_DAYS } from '../../src/jobs/log-cleanup.js';
import * as LogRepo from '../../src/repositories/log.repo.js';
import { configureLogger, resetLogger } from '../../src/services/logger.js';
import { resetDb, closeDb, db } from '../helpers/db.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;
const entry = (level, ageDays, message) => ({ ts: NOW - ageDays * DAY, level, source: 'app', message, context: null, stack: null, fingerprint: null });

describe('retensi log', () => {
  let entries;
  beforeEach(async () => {
    entries = [];
    configureLogger({ level: 'info', sink: { push: (e) => entries.push(e) }, out: { log: vi.fn(), warn: vi.fn(), error: vi.fn() } });
    await resetDb(['app_logs', 'app_log_issues']);
  });
  afterEach(() => resetLogger());
  afterAll(closeDb);

  it('masa simpan', () => {
    expect(LOG_RETENTION_DAYS).toBe(14);
    expect(ERROR_LOG_RETENTION_DAYS).toBe(90);
  });

  it('menghapus sesuai tingkat dan umur', async () => {
    await LogRepo.insertLogs([
      entry('info', 15, 'info-15'), entry('info', 13, 'info-13'), entry('warn', 15, 'warn-15'), entry('debug', 20, 'debug-20'),
      entry('error', 89, 'error-89'), entry('error', 91, 'error-91'), entry('fatal', 91, 'fatal-91'),
    ]);
    const base = { level: 'error', source: 'bot', title: 't', count: 1, firstSeen: NOW - 200 * DAY, lastStack: null, lastAlertAt: null };
    await LogRepo.upsertIssues([
      { ...base, fingerprint: '1111111111111111', lastSeen: NOW - 91 * DAY },
      { ...base, fingerprint: '2222222222222222', lastSeen: NOW - 10 * DAY },
    ]);

    const result = await runLogCleanup({ now: () => NOW });
    expect(result).toEqual({ logs: 5, issues: 1 });
    const [rows] = await db.query('SELECT message FROM app_logs ORDER BY message');
    expect(rows.map((r) => r.message)).toEqual(['error-89', 'info-13']);
    const [issues] = await db.query('SELECT fingerprint FROM app_log_issues');
    expect(issues.map((r) => r.fingerprint)).toEqual(['2222222222222222']);
    expect(entries.filter((e) => e.source === 'job' && e.level === 'info')).toHaveLength(1);
  });

  it('dihapus berulang per 5000 sampai habis', async () => {
    const calls = [];
    const repo = {
      deleteOldLogs: vi.fn(async ({ limit }) => { calls.push(limit); return calls.length <= 2 ? limit : 7; }),
      deleteOldIssues: vi.fn(async () => 0),
    };
    const result = await runLogCleanup({ repo, now: () => NOW });
    // dua kelompok tingkat: debug/info/warn (5000, 5000, 7) lalu error/fatal (7)
    expect(calls.every((l) => l === 5000)).toBe(true);
    expect(result.logs).toBe(5000 + 5000 + 7 + 7);
  });

  it('tidak ada yang dihapus: tanpa log info', async () => {
    await runLogCleanup({ now: () => NOW });
    expect(entries).toHaveLength(0);
  });

  it('repo melempar: tidak melempar, hasil 0, dicatat error', async () => {
    const repo = { deleteOldLogs: async () => { throw new Error('db mati'); }, deleteOldIssues: async () => 0 };
    await expect(runLogCleanup({ repo, now: () => NOW })).resolves.toEqual({ logs: 0, issues: 0 });
    expect(entries.map((e) => e.level)).toEqual(['error']);
  });
});

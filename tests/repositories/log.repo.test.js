// Log aktivitas: repo app_logs + app_log_issues (DB MySQL test).
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import * as LogRepo from '../../src/repositories/log.repo.js';
import { resetDb, closeDb, db } from '../helpers/db.js';

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

const entry = (over = {}) => ({
  ts: NOW, level: 'info', source: 'app', message: 'halo', context: null, stack: null, fingerprint: null, ...over,
});
const group = (over = {}) => ({
  fingerprint: 'aaaaaaaaaaaaaaaa', level: 'error', source: 'bot', title: 'boom', count: 1,
  firstSeen: NOW, lastSeen: NOW, lastStack: 'Error: boom', lastAlertAt: null, ...over,
});

describe('log.repo', () => {
  beforeEach(() => resetDb(['app_logs', 'app_log_issues']));
  afterAll(closeDb);

  it('insert lalu list: terbaru dulu, kolom terisi', async () => {
    await LogRepo.insertLogs([
      entry({ ts: NOW - 1000, message: 'lama' }),
      entry({ ts: NOW, level: 'error', message: 'baru', context: '{"a":1}', stack: 'Error: x', fingerprint: 'bbbbbbbbbbbbbbbb' }),
    ]);
    const rows = await LogRepo.listLogs({}, 10, 0);
    expect(rows.map((r) => r.message)).toEqual(['baru', 'lama']);
    expect(rows[0]).toMatchObject({ level: 'error', context: '{"a":1}', stack: 'Error: x', fingerprint: 'bbbbbbbbbbbbbbbb' });
    expect(Number(rows[0].ts)).toBe(NOW);
    expect(await LogRepo.countLogs({})).toBe(2);
  });

  it('insert kosong tidak menyentuh DB', async () => {
    await expect(LogRepo.insertLogs([])).resolves.toBeUndefined();
  });

  it('filter minLevel warn hanya warn/error/fatal', async () => {
    await LogRepo.insertLogs(['debug', 'info', 'warn', 'error', 'fatal'].map((level) => entry({ level, message: level })));
    const rows = await LogRepo.listLogs({ minLevel: 'warn' }, 10, 0);
    expect(rows.map((r) => r.level).sort()).toEqual(['error', 'fatal', 'warn']);
    expect(await LogRepo.countLogs({ minLevel: 'warn' })).toBe(3);
  });

  it("filter q '50%_' tidak mencocokkan '50abc'", async () => {
    await LogRepo.insertLogs([entry({ message: 'diskon 50%_ hari ini' }), entry({ message: 'diskon 50abc' })]);
    const rows = await LogRepo.listLogs({ q: '50%_' }, 10, 0);
    expect(rows.map((r) => r.message)).toEqual(['diskon 50%_ hari ini']);
  });

  it('filter from/to, source, fingerprint', async () => {
    await LogRepo.insertLogs([
      entry({ ts: NOW - 3 * DAY, message: 'a', source: 'bot' }),
      entry({ ts: NOW - DAY, message: 'b', source: 'http', fingerprint: 'cccccccccccccccc' }),
      entry({ ts: NOW, message: 'c', source: 'bot' }),
    ]);
    expect((await LogRepo.listLogs({ from: NOW - 2 * DAY, to: NOW - 1 }, 10, 0)).map((r) => r.message)).toEqual(['b']);
    expect((await LogRepo.listLogs({ source: 'bot' }, 10, 0)).map((r) => r.message)).toEqual(['c', 'a']);
    expect((await LogRepo.listLogs({ fingerprint: 'cccccccccccccccc' }, 10, 0)).map((r) => r.message)).toEqual(['b']);
  });

  it('upsert: count bertambah, level naik ke fatal, resolved dibuka lagi', async () => {
    await LogRepo.upsertIssues([group({ count: 2 })]);
    await LogRepo.setIssueStatus('aaaaaaaaaaaaaaaa', 'resolved', NOW + 1);
    await LogRepo.upsertIssues([group({ level: 'fatal', count: 3, firstSeen: NOW + 5, lastSeen: NOW + 10, lastStack: null, lastAlertAt: NOW + 10 })]);
    const issue = await LogRepo.getIssue('aaaaaaaaaaaaaaaa');
    expect(issue).toMatchObject({ level: 'fatal', count: 5, status: 'open', resolved_at: null, last_stack: 'Error: boom', title: 'boom' });
    expect(Number(issue.first_seen)).toBe(NOW);
    expect(Number(issue.last_seen)).toBe(NOW + 10);
    expect(Number(issue.last_alert_at)).toBe(NOW + 10);
  });

  it('upsert: level tidak turun, last_alert_at tidak mundur', async () => {
    await LogRepo.upsertIssues([group({ level: 'fatal', lastAlertAt: NOW })]);
    await LogRepo.upsertIssues([group({ level: 'error', lastAlertAt: null, lastSeen: NOW - 5 })]);
    const issue = await LogRepo.getIssue('aaaaaaaaaaaaaaaa');
    expect(issue.level).toBe('fatal');
    expect(Number(issue.last_alert_at)).toBe(NOW);
    expect(Number(issue.last_seen)).toBe(NOW);
  });

  it('listIssues/countIssues: filter status dan level, urut last_seen terbaru', async () => {
    await LogRepo.upsertIssues([
      group({ fingerprint: '1111111111111111', lastSeen: NOW - 10 }),
      group({ fingerprint: '2222222222222222', level: 'warn', lastSeen: NOW }),
      group({ fingerprint: '3333333333333333', lastSeen: NOW - 5 }),
    ]);
    await LogRepo.setIssueStatus('3333333333333333', 'resolved', NOW);
    expect((await LogRepo.listIssues({ status: 'open' }, 10, 0)).map((r) => r.fingerprint)).toEqual(['2222222222222222', '1111111111111111']);
    expect((await LogRepo.listIssues({ status: 'all' }, 10, 0)).length).toBe(3);
    expect((await LogRepo.listIssues({ status: 'resolved' }, 10, 0)).map((r) => r.fingerprint)).toEqual(['3333333333333333']);
    expect(await LogRepo.countIssues({ status: 'open', level: 'warn' })).toBe(1);
  });

  it('setIssueStatus resolved mengisi resolved_at; fingerprint tak dikenal -> false', async () => {
    await LogRepo.upsertIssues([group()]);
    expect(await LogRepo.setIssueStatus('aaaaaaaaaaaaaaaa', 'resolved', NOW + 7)).toBe(true);
    expect(Number((await LogRepo.getIssue('aaaaaaaaaaaaaaaa')).resolved_at)).toBe(NOW + 7);
    expect(await LogRepo.setIssueStatus('aaaaaaaaaaaaaaaa', 'open', NOW + 8)).toBe(true);
    expect((await LogRepo.getIssue('aaaaaaaaaaaaaaaa')).resolved_at).toBe(null);
    expect(await LogRepo.setIssueStatus('ffffffffffffffff', 'resolved', NOW)).toBe(false);
    expect(await LogRepo.getIssue('ffffffffffffffff')).toBe(null);
  });

  it('getAlertSeeds hanya open dan sejak waktu tertentu', async () => {
    await LogRepo.upsertIssues([
      group({ fingerprint: '1111111111111111', lastAlertAt: NOW }),
      group({ fingerprint: '2222222222222222', lastAlertAt: NOW - DAY }),
      group({ fingerprint: '3333333333333333', lastAlertAt: NOW }),
      group({ fingerprint: '4444444444444444', lastAlertAt: null }),
    ]);
    await LogRepo.setIssueStatus('3333333333333333', 'resolved', NOW);
    const seeds = await LogRepo.getAlertSeeds(NOW - 60_000);
    expect(seeds.map((s) => s.fingerprint)).toEqual(['1111111111111111']);
    expect(Number(seeds[0].last_alert_at)).toBe(NOW);
  });

  it('deleteOldLogs hanya level & umur yang diminta, menghormati limit', async () => {
    await LogRepo.insertLogs([
      entry({ ts: NOW - 20 * DAY, level: 'info' }),
      entry({ ts: NOW - 20 * DAY, level: 'info' }),
      entry({ ts: NOW - 20 * DAY, level: 'error' }),
      entry({ ts: NOW, level: 'info' }),
    ]);
    expect(await LogRepo.deleteOldLogs({ levels: ['debug', 'info', 'warn'], before: NOW - 14 * DAY, limit: 1 })).toBe(1);
    expect(await LogRepo.deleteOldLogs({ levels: ['debug', 'info', 'warn'], before: NOW - 14 * DAY, limit: 100 })).toBe(1);
    const left = await LogRepo.listLogs({}, 10, 0);
    expect(left.map((r) => r.level).sort()).toEqual(['error', 'info']);
  });

  it('deleteOldIssues berdasarkan last_seen', async () => {
    await LogRepo.upsertIssues([group({ fingerprint: '1111111111111111', lastSeen: NOW - 100 * DAY }), group({ fingerprint: '2222222222222222' })]);
    expect(await LogRepo.deleteOldIssues({ before: NOW - 90 * DAY, limit: 100 })).toBe(1);
    const [rows] = await db.query('SELECT fingerprint FROM app_log_issues');
    expect(rows.map((r) => r.fingerprint)).toEqual(['2222222222222222']);
  });
});

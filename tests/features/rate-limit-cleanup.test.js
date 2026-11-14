// Job pangkas action_rate_limits: masa simpan aman terhadap jendela rate limit dan statistik 24 jam / top.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { runRateLimitCleanup, rateLimitRetentionMs, RATE_LIMIT_RETENTION_DAYS } from '../../src/jobs/rate-limit-cleanup.js';
import { configService } from '../../src/services/config.service.js';
import * as ConfessionRepo from '../../src/repositories/confession.repo.js';
import * as UserRepo from '../../src/repositories/user.repo.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const USER = 1001;
const OTHER = 1002;
const DAY_MS = 86_400_000;
const q = async (sql, params = []) => (await db.query(sql, params))[0];
const insertAction = (userId, type, daysAgo) =>
  db.query(
    'INSERT INTO action_rate_limits (telegram_id, action_type, sent_at) VALUES (?, ?, NOW() - INTERVAL ? HOUR)',
    [userId, type, Math.round(daysAgo * 24)]
  );
const count = async () => (await q('SELECT COUNT(*) AS n FROM action_rate_limits'))[0].n;

describe('rateLimitRetentionMs', () => {
  it('minimal 30 hari untuk jendela normal', () => {
    expect(rateLimitRetentionMs(8)).toBe(RATE_LIMIT_RETENTION_DAYS * DAY_MS);
    expect(rateLimitRetentionMs('24')).toBe(30 * DAY_MS);
    expect(rateLimitRetentionMs(0.5)).toBe(30 * DAY_MS);
  });
  it('jendela sangat besar: 2x jendela (jendela tidak boleh terpotong)', () => {
    expect(rateLimitRetentionMs(1000)).toBe(2 * 1000 * 3_600_000);
    expect(rateLimitRetentionMs('720')).toBe(60 * DAY_MS);
  });
  it.each([[undefined], [null], ['abc'], [-5], [0], [NaN]])('jendela rusak %j: dianggap 8 jam (tetap 30 hari)', (w) => {
    expect(rateLimitRetentionMs(w)).toBe(30 * DAY_MS);
  });
});

describe('runRateLimitCleanup', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(['users', 'action_rate_limits', 'bot_config']);
    await seedUser({ telegram_id: USER, username: 'a' });
    await seedUser({ telegram_id: OTHER, username: 'b' });
    configService.cache.delete('confession_window_hours');
  });
  afterEach(() => {
    vi.restoreAllMocks();
    configService.cache.delete('confession_window_hours');
  });
  afterAll(closeDb);

  it('menghapus baris lebih tua dari 30 hari, mempertahankan yang lebih baru; mengembalikan jumlah terhapus', async () => {
    await insertAction(USER, 'confess', 31);
    await insertAction(OTHER, 'hitme', 45);
    await insertAction(USER, 'confess', 29);
    await insertAction(USER, 'showme', 0);
    expect(await runRateLimitCleanup()).toBe(2);
    expect(await count()).toBe(2);
  });

  it('TIDAK menyentuh data yang masih dipakai: jendela 8 jam, user aktif 24 jam, top pengirim 30 hari', async () => {
    await insertAction(USER, 'confess', 0); // baru saja
    await insertAction(USER, 'confess', 10); // 10 hari lalu: tetap untuk "top"
    await runRateLimitCleanup();
    expect(await ConfessionRepo.countRecentActions(USER, 'confess')).toBe(1); // jendela 8 jam
    expect(await UserRepo.getActiveUsersToday()).toBe(1);
    expect((await UserRepo.getTopUsersByAction('confess', 5))[0].total).toBe(2);
  });

  it('jendela rate limit besar yang dikonfigurasi admin tidak terpotong', async () => {
    configService.cache.set('confession_window_hours', '1000'); // ~41 hari -> masa simpan 2x = ~83 hari
    await insertAction(USER, 'confess', 40); // di dalam jendela 1000 jam: WAJIB tetap ada
    await insertAction(USER, 'confess', 90); // di luar masa simpan
    expect(await runRateLimitCleanup()).toBe(1);
    expect(await ConfessionRepo.countRecentActions(USER, 'confess', 1000 * 3_600_000)).toBe(1);
  });

  it('tabel kosong: 0, tanpa error', async () => {
    expect(await runRateLimitCleanup()).toBe(0);
  });

  it('DB gagal: tidak melempar (cron tidak boleh menjadi unhandled rejection), mengembalikan 0', async () => {
    const spy = vi.spyOn(db, 'query').mockRejectedValueOnce(new Error('db down'));
    await expect(runRateLimitCleanup()).resolves.toBe(0);
    spy.mockRestore();
    expect(console.error).toHaveBeenCalled();
  });
});

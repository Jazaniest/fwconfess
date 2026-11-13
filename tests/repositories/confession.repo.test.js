// Ditulis ulang dari kode di src/repositories/confession.repo.js (test lama sudah tidak sinkron).
// Rate limit memakai tabel action_rate_limits dengan kolom `sent_at` (bukan created_at).
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import * as ConfessionRepo from '../../src/repositories/confession.repo.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js'; // schema diterapkan oleh tests/global-setup.js

const USER = 1001;
const OTHER = 1002;
const TABLES = ['users', 'confessions', 'action_rate_limits'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const insertAction = (userId, type, hoursAgo) =>
  db.query(
    'INSERT INTO action_rate_limits (telegram_id, action_type, sent_at) VALUES (?, ?, NOW() - INTERVAL ? HOUR)',
    [userId, type, hoursAgo]
  );

describe('Confession Repository', () => {
  beforeEach(async () => {
    await resetDb(TABLES);
    await seedUser({ telegram_id: USER, username: 'user_a' });
    await seedUser({ telegram_id: OTHER, username: 'user_b' });
  });
  afterAll(closeDb);

  describe('createPendingConfession()', () => {
    it('menyimpan baris berstatus pending dan menaikkan confession_count', async () => {
      const id = await ConfessionRepo.createPendingConfession(USER, 'halo', '#a,#b');

      expect(id).toBeTypeOf('number');
      const [row] = await q('SELECT * FROM confessions WHERE id = ?', [id]);
      expect(row).toMatchObject({
        telegram_id: USER,
        message_text: 'halo',
        tags: '#a,#b',
        status: 'pending',
        channel_message_id: null,
      });
      const [u] = await q('SELECT confession_count FROM users WHERE telegram_id = ?', [USER]);
      expect(u.confession_count).toBe(1);
    });

    it('tags boleh kosong (default null)', async () => {
      const id = await ConfessionRepo.createPendingConfession(USER, 'tanpa tag');
      const [row] = await q('SELECT tags FROM confessions WHERE id = ?', [id]);
      expect(row.tags).toBeNull();
    });

    it('rollback: jika INSERT gagal, confession_count tidak berubah', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      await expect(ConfessionRepo.createPendingConfession(USER, null)).rejects.toThrow(/message_text/);

      expect(await q('SELECT id FROM confessions')).toHaveLength(0);
      const [u] = await q('SELECT confession_count FROM users WHERE telegram_id = ?', [USER]);
      expect(u.confession_count).toBe(0);
    });
  });

  describe('finalizeConfession() / failConfession()', () => {
    it('finalize: status published + channel_message_id terisi', async () => {
      const id = await ConfessionRepo.createPendingConfession(USER, 'x');
      await ConfessionRepo.finalizeConfession(id, 4242);
      const [row] = await q('SELECT status, channel_message_id FROM confessions WHERE id = ?', [id]);
      expect(row).toEqual({ status: 'published', channel_message_id: 4242 });
    });

    it('fail: status failed, confession_count TIDAK dikurangi', async () => {
      const id = await ConfessionRepo.createPendingConfession(USER, 'x');
      await ConfessionRepo.failConfession(id);
      const [row] = await q('SELECT status FROM confessions WHERE id = ?', [id]);
      expect(row.status).toBe('failed');
      const [u] = await q('SELECT confession_count FROM users WHERE telegram_id = ?', [USER]);
      expect(u.confession_count).toBe(1);
    });
  });

  describe('query baca', () => {
    async function publish(userId, text, channelId, hoursAgo) {
      const id = await ConfessionRepo.createPendingConfession(userId, text);
      await ConfessionRepo.finalizeConfession(id, channelId);
      await db.query('UPDATE confessions SET created_at = NOW() - INTERVAL ? HOUR WHERE id = ?', [hoursAgo, id]);
      return id;
    }

    it('getConfessionsByUserId: hanya published, terbaru dulu, hormati limit', async () => {
      await publish(USER, 'lama', 1, 5);
      await publish(USER, 'baru', 2, 1);
      await publish(USER, 'tengah', 3, 3);
      const failedId = await ConfessionRepo.createPendingConfession(USER, 'gagal');
      await ConfessionRepo.failConfession(failedId);
      await publish(OTHER, 'milik lain', 4, 0);

      const all = await ConfessionRepo.getConfessionsByUserId(USER);
      expect(all.map((r) => r.message_text)).toEqual(['baru', 'tengah', 'lama']);
      const limited = await ConfessionRepo.getConfessionsByUserId(USER, 2);
      expect(limited.map((r) => r.message_text)).toEqual(['baru', 'tengah']);
      expect(await ConfessionRepo.getConfessionsByUserId(999)).toEqual([]);
    });

    it('getLatestConfessionByUserId: yang published terbaru, atau null', async () => {
      await publish(USER, 'lama', 1, 5);
      await publish(USER, 'baru', 2, 1);
      expect((await ConfessionRepo.getLatestConfessionByUserId(USER)).message_text).toBe('baru');
      expect(await ConfessionRepo.getLatestConfessionByUserId(999)).toBeNull();
    });

    it('getConfessionByChannelMessageId: ketemu atau null', async () => {
      await publish(USER, 'cari aku', 555, 0);
      expect((await ConfessionRepo.getConfessionByChannelMessageId(555)).message_text).toBe('cari aku');
      expect(await ConfessionRepo.getConfessionByChannelMessageId(556)).toBeNull();
    });

    it('getTotalConfessions: hanya menghitung published', async () => {
      await publish(USER, 'a', 1, 0);
      await publish(OTHER, 'b', 2, 0);
      const pendingId = await ConfessionRepo.createPendingConfession(USER, 'pending');
      expect(pendingId).toBeTruthy();
      expect(await ConfessionRepo.getTotalConfessions()).toBe(2);
    });
  });

  describe('rate limit (action_rate_limits.sent_at)', () => {
    it('recordActionSent: mengisi sent_at otomatis (default CURRENT_TIMESTAMP)', async () => {
      await ConfessionRepo.recordActionSent(USER, 'confess');
      const [row] = await q(
        'SELECT action_type, sent_at, TIMESTAMPDIFF(SECOND, sent_at, NOW()) AS age FROM action_rate_limits WHERE telegram_id = ?',
        [USER]
      );
      expect(row.action_type).toBe('confess');
      expect(row.sent_at).toBeInstanceOf(Date);
      expect(row.age).toBeGreaterThanOrEqual(0);
      expect(row.age).toBeLessThan(5);
    });

    it('countRecentActions: hanya dalam jendela waktu, per user dan per action_type', async () => {
      await insertAction(USER, 'confess', 1);
      await insertAction(USER, 'confess', 7);
      await insertAction(USER, 'confess', 9); // di luar 8 jam
      await insertAction(USER, 'hitme', 1); // action_type lain
      await insertAction(OTHER, 'confess', 1); // user lain

      const hours = 60 * 60 * 1000;
      expect(await ConfessionRepo.countRecentActions(USER, 'confess')).toBe(2); // default 8 jam
      expect(await ConfessionRepo.countRecentActions(USER, 'confess', 2 * hours)).toBe(1);
      expect(await ConfessionRepo.countRecentActions(USER, 'confess', 10 * hours)).toBe(3);
      expect(await ConfessionRepo.countRecentActions(USER, 'hitme')).toBe(1);
      expect(await ConfessionRepo.countRecentActions(999, 'confess')).toBe(0);
    });

    it('getOldestActionTime: waktu terlama dalam jendela; tanpa data = sekarang', async () => {
      await insertAction(USER, 'confess', 1);
      await insertAction(USER, 'confess', 6);
      await insertAction(USER, 'confess', 12); // di luar jendela, diabaikan

      const oldest = await ConfessionRepo.getOldestActionTime(USER, 'confess');
      const ageHours = (Date.now() - oldest.getTime()) / 3600000;
      expect(ageHours).toBeGreaterThan(5.9);
      expect(ageHours).toBeLessThan(6.1);

      const none = await ConfessionRepo.getOldestActionTime(999, 'confess');
      expect(Math.abs(Date.now() - none.getTime())).toBeLessThan(5000);
    });

    it('cleanupOldRateLimits: hapus yang lewat jendela dan kembalikan jumlahnya', async () => {
      await insertAction(USER, 'confess', 1);
      await insertAction(USER, 'confess', 9);
      await insertAction(OTHER, 'hitme', 20);

      expect(await ConfessionRepo.cleanupOldRateLimits()).toBe(2);
      expect(await q('SELECT id FROM action_rate_limits')).toHaveLength(1);
    });

    it('alias lama (countRecentConfessions, recordConfessionSent, getLastConfessionTime) memakai action_type confess', async () => {
      await ConfessionRepo.recordConfessionSent(USER);
      await insertAction(USER, 'hitme', 0);
      expect(await ConfessionRepo.countRecentConfessions(USER, 8 * 3600000)).toBe(1);
      const t = await ConfessionRepo.getLastConfessionTime(USER, 8 * 3600000);
      expect(Math.abs(Date.now() - t.getTime())).toBeLessThan(5000);
    });
  });
});

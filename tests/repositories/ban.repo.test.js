// getActiveBan() dipanggil middleware ban pada SETIAP update privat/grup diskusi: jalur umum (user tidak
// di-ban) harus murah, tanpa mengubah hasil untuk user yang di-ban / ban yang sudah lewat waktunya.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import * as BanRepo from '../../src/repositories/ban.repo.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const USER = 1001;
const ADMIN = 999;
const TABLES = ['users', 'user_bans'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const userActive = async (id = USER) => (await q('SELECT is_active FROM users WHERE telegram_id = ?', [id]))[0].is_active;
const bans = (id = USER) => q('SELECT * FROM user_bans WHERE telegram_id = ? ORDER BY id', [id]);

/** Jalankan fn sambil menghitung query yang dikirim lewat pool. */
async function countQueries(fn) {
  const spy = vi.spyOn(db, 'query');
  try {
    const result = await fn();
    return { result, queries: spy.mock.calls.length };
  } finally {
    spy.mockRestore();
  }
}

describe('Ban Repository: getActiveBan()', () => {
  beforeEach(async () => {
    await resetDb(TABLES);
    await seedUser({ telegram_id: USER, username: 'user_a' });
  });
  afterEach(() => vi.restoreAllMocks());
  afterAll(closeDb);

  describe('jalur umum (tidak di-ban): satu query, tanpa UPDATE', () => {
    it('user terdaftar tanpa ban: null dengan 1 query', async () => {
      const { result, queries } = await countQueries(() => BanRepo.getActiveBan(USER));
      expect(result).toBeNull();
      expect(queries).toBe(1);
    });

    it('user tidak terdaftar: null dengan 1 query', async () => {
      const { result, queries } = await countQueries(() => BanRepo.getActiveBan(424242));
      expect(result).toBeNull();
      expect(queries).toBe(1);
    });

    it('riwayat ban lama yang sudah tidak aktif tidak dihitung', async () => {
      await BanRepo.createBan(USER, 'permanent', 'spam', null, ADMIN);
      await BanRepo.removeBan(USER, ADMIN);
      const { result, queries } = await countQueries(() => BanRepo.getActiveBan(USER));
      expect(result).toBeNull();
      expect(queries).toBe(1);
    });
  });

  describe('hasil tidak berubah untuk kasus lain', () => {
    it('ban permanen aktif: mengembalikan baris ban', async () => {
      await BanRepo.createBan(USER, 'permanent', 'spam', null, ADMIN);
      const ban = await BanRepo.getActiveBan(USER);
      expect(ban).toMatchObject({ ban_type: 'permanent', reason: 'spam', is_active: 1 });
      expect(await userActive()).toBe(0);
    });

    it('ban sementara yang masih berlaku: mengembalikan baris ban beserta expires_at', async () => {
      await BanRepo.createBan(USER, 'temporary', 'toxic', new Date(Date.now() + 3600_000), ADMIN);
      const ban = await BanRepo.getActiveBan(USER);
      expect(ban).toMatchObject({ ban_type: 'temporary', reason: 'toxic' });
      expect(new Date(ban.expires_at).getTime()).toBeGreaterThan(Date.now());
    });

    it('ban sementara yang sudah lewat waktunya: null, ban ditutup, users.is_active kembali 1', async () => {
      await BanRepo.createBan(USER, 'temporary', 'toxic', new Date(Date.now() + 3600_000), ADMIN);
      await db.query('UPDATE user_bans SET expires_at = NOW() - INTERVAL 1 MINUTE WHERE telegram_id = ?', [USER]);
      expect(await BanRepo.getActiveBan(USER)).toBeNull();
      const [row] = await bans();
      expect(row.is_active).toBe(0);
      expect(row.unbanned_at).not.toBeNull();
      expect(await userActive()).toBe(1);
      // sesudah dirapikan, pengecekan berikutnya kembali ke jalur 1 query
      expect((await countQueries(() => BanRepo.getActiveBan(USER))).queries).toBe(1);
    });

    it('users.is_active = 0 tanpa ban aktif (cache basi): dirapikan jadi 1', async () => {
      await db.query('UPDATE users SET is_active = 0 WHERE telegram_id = ?', [USER]);
      expect(await BanRepo.getActiveBan(USER)).toBeNull();
      expect(await userActive()).toBe(1);
    });

    it('ban baru langsung terlihat pada pengecekan berikutnya (tidak ada cache)', async () => {
      expect(await BanRepo.getActiveBan(USER)).toBeNull();
      await BanRepo.createBan(USER, 'permanent', 'spam', null, ADMIN);
      expect(await BanRepo.getActiveBan(USER)).not.toBeNull();
      await BanRepo.removeBan(USER, ADMIN);
      expect(await BanRepo.getActiveBan(USER)).toBeNull();
    });
  });
});

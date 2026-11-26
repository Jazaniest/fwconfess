// Economy: tipe transaksi nyata = referral_bonus, cofounder_bonus (+), spend_super_hit,
// spend_rank_purchase (disimpan negatif). Saldo DECIMAL(18,4), repo mengembalikan number.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import * as EconomyRepo from '../../src/repositories/economy.repo.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { callbackQuery } from '../helpers/updates.js';
import hitMeCommand from '../../src/commands/hitme.js';

// Suntikkan kegagalan assignRank tanpa mengubah perilaku normal.
const injected = vi.hoisted(() => ({ failAssignRank: false }));
vi.mock('../../src/repositories/user.repo.js', async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    assignRank: (args, connection) => {
      if (injected.failAssignRank) throw new Error('assignRank gagal (disuntik test)');
      return actual.assignRank(args, connection);
    },
  };
});

// Tabel sesi chat (anonymous_chats) belum ada di schema test (lihat STATUS.md); stub ChatManager
// supaya yang diuji hanya alur koin Super Hit.
vi.mock('../../src/handlers/chat/chat-manager.js', () => ({
  ChatManager: class {
    isUserInChat() { return false; }
    async syncSessionsWithDatabase() {}
  },
}));

const U = 111111;
const TABLES = ['users', 'user_wallets', 'coin_transactions'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const balanceOf = async (id = U) => {
  const rows = await q('SELECT balance FROM user_wallets WHERE user_id = ?', [id]);
  return rows.length ? Number(rows[0].balance) : null;
};
const txs = (type) => q('SELECT * FROM coin_transactions WHERE type = ? ORDER BY created_at', [type]);
const rankOf = async (id = U) => (await q('SELECT `rank` FROM users WHERE telegram_id = ?', [id]))[0].rank;

beforeEach(async () => {
  injected.failAssignRank = false;
  await resetDb(TABLES);
  await seedUser({ telegram_id: U });
});

afterAll(async () => {
  await closeDb();
});

describe('getWallet', () => {
  it('membuat dompet saldo 0 jika belum ada, balance bertipe number', async () => {
    const w = await EconomyRepo.getWallet(U);
    expect(w.balance).toBe(0);
    expect(await balanceOf()).toBe(0);
  });

  it('balance dari DECIMAL dikembalikan sebagai number, bukan string', async () => {
    await EconomyRepo.addCoins(U, 0.5, 'referral_bonus', 'x');
    const w = await EconomyRepo.getWallet(U);
    expect(typeof w.balance).toBe('number');
    expect(w.balance).toBe(0.5);
  });
});

describe('addCoins', () => {
  it.each(['referral_bonus', 'cofounder_bonus'])('menambah saldo & mencatat transaksi positif (%s)', async (type) => {
    expect(await EconomyRepo.addCoins(U, 3, type, 'bonus')).toBe(true);
    expect(await balanceOf()).toBe(3);
    const rows = await txs(type);
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].amount)).toBe(3);
  });

  it('menolak amount <= 0', async () => {
    expect(await EconomyRepo.addCoins(U, 0, 'referral_bonus', 'x')).toBe(false);
    expect(await EconomyRepo.addCoins(U, -1, 'referral_bonus', 'x')).toBe(false);
    expect(await q('SELECT * FROM coin_transactions')).toHaveLength(0);
  });

  it('user tidak ada (FK) -> false, tanpa data tersisa', async () => {
    expect(await EconomyRepo.addCoins(424242, 1, 'referral_bonus', 'x')).toBe(false);
    expect(await q('SELECT * FROM user_wallets WHERE user_id = 424242')).toHaveLength(0);
    expect(await q('SELECT * FROM coin_transactions')).toHaveLength(0);
  });
});

describe('spendCoins', () => {
  it('saldo tepat di batas: berhasil, saldo jadi 0, transaksi negatif', async () => {
    await EconomyRepo.addCoins(U, 5, 'referral_bonus', 'seed');
    expect(await EconomyRepo.spendCoins(U, 5, 'spend_super_hit', 'Super Hit')).toBe(true);
    expect(await balanceOf()).toBe(0);
    const rows = await txs('spend_super_hit');
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].amount)).toBe(-5);
  });

  it('saldo kurang: ditolak, saldo & transaksi tidak berubah', async () => {
    await EconomyRepo.addCoins(U, 4, 'referral_bonus', 'seed');
    expect(await EconomyRepo.spendCoins(U, 5, 'spend_super_hit', 'Super Hit')).toBe(false);
    expect(await balanceOf()).toBe(4);
    expect(await txs('spend_super_hit')).toHaveLength(0);
    expect(await q('SELECT * FROM coin_transactions')).toHaveLength(1); // hanya seed
  });

  it('dompet belum ada: ditolak, tidak membuat data', async () => {
    expect(await EconomyRepo.spendCoins(U, 1, 'spend_super_hit', 'x')).toBe(false);
    expect(await q('SELECT * FROM coin_transactions')).toHaveLength(0);
  });

  it('menolak amount <= 0', async () => {
    await EconomyRepo.addCoins(U, 5, 'referral_bonus', 'seed');
    expect(await EconomyRepo.spendCoins(U, 0, 'spend_super_hit', 'x')).toBe(false);
    expect(await EconomyRepo.spendCoins(U, -3, 'spend_super_hit', 'x')).toBe(false);
    expect(await balanceOf()).toBe(5);
  });

  it('dua spend bersamaan, saldo hanya cukup satu: hanya satu berhasil, saldo tak negatif', async () => {
    await EconomyRepo.addCoins(U, 1, 'referral_bonus', 'seed');
    const results = await Promise.all([
      EconomyRepo.spendCoins(U, 1, 'spend_super_hit', 'a'),
      EconomyRepo.spendCoins(U, 1, 'spend_super_hit', 'b'),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await balanceOf()).toBe(0);
    expect(await txs('spend_super_hit')).toHaveLength(1);
  });
});

describe('pecahan (DECIMAL) tidak membuat selisih', () => {
  it('0.5 + 0.4 - 0.9 = tepat 0', async () => {
    await EconomyRepo.addCoins(U, 0.5, 'referral_bonus', 'a');
    await EconomyRepo.addCoins(U, 0.4, 'cofounder_bonus', 'b');
    expect(await balanceOf()).toBe(0.9);
    expect((await EconomyRepo.getWallet(U)).balance).toBe(0.9);
    expect(await EconomyRepo.spendCoins(U, 0.9, 'spend_super_hit', 'c')).toBe(true);
    expect(await balanceOf()).toBe(0);
  });

  it('0.1 + 0.2 tepat 0.3 dan bisa dibelanjakan tepat 0.3', async () => {
    await EconomyRepo.addCoins(U, 0.1, 'referral_bonus', 'a');
    await EconomyRepo.addCoins(U, 0.2, 'referral_bonus', 'b');
    expect(await balanceOf()).toBe(0.3);
    expect(await EconomyRepo.spendCoins(U, 0.3, 'spend_super_hit', 'c')).toBe(true);
    expect(await balanceOf()).toBe(0);
  });

  it('pecahan di atas saldo ditolak (0.5 vs 0.4)', async () => {
    await EconomyRepo.addCoins(U, 0.4, 'referral_bonus', 'a');
    expect(await EconomyRepo.spendCoins(U, 0.5, 'spend_super_hit', 'c')).toBe(false);
    expect(await balanceOf()).toBe(0.4);
  });

  it('amount transaksi pecahan tersimpan tepat', async () => {
    await EconomyRepo.addCoins(U, 0.5, 'referral_bonus', 'a');
    const [row] = await txs('referral_bonus');
    expect(Number(row.amount)).toBe(0.5);
  });
});

describe('purchaseRankWithCoins (beli rank atomik)', () => {
  // Rank hanya boleh NAIK (dicek di dalam kunci baris user), jadi batas kedua rank harus ada seperti di produksi.
  beforeEach(async () => {
    await resetDb(['rank_confession_limits']);
    await q("INSERT INTO rank_confession_limits (`rank`, max_count, is_active) VALUES ('member', 1, 1), ('vip', 10, 1), ('gold', 20, 1)");
  });

  it('saldo tepat harga: koin terpotong dan rank berubah', async () => {
    await EconomyRepo.addCoins(U, 10, 'referral_bonus', 'seed');
    expect(await EconomyRepo.purchaseRankWithCoins(U, 'vip', 10)).toBe(true);
    expect(await balanceOf()).toBe(0);
    expect(await rankOf()).toBe('vip');
    const rows = await txs('spend_rank_purchase');
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].amount)).toBe(-10);
  });

  it('saldo kurang: ditolak, saldo/transaksi/rank tidak berubah', async () => {
    await EconomyRepo.addCoins(U, 9, 'referral_bonus', 'seed');
    expect(await EconomyRepo.purchaseRankWithCoins(U, 'vip', 10)).toBe(false);
    expect(await balanceOf()).toBe(9);
    expect(await rankOf()).toBe('member');
    expect(await txs('spend_rank_purchase')).toHaveLength(0);
  });

  it('assignRank gagal: error dilempar, koin kembali, tidak ada transaksi, rank tetap', async () => {
    await EconomyRepo.addCoins(U, 10, 'referral_bonus', 'seed');
    injected.failAssignRank = true;
    await expect(EconomyRepo.purchaseRankWithCoins(U, 'vip', 10)).rejects.toThrow(/assignRank gagal/);
    expect(await balanceOf()).toBe(10);
    expect(await rankOf()).toBe('member');
    expect(await txs('spend_rank_purchase')).toHaveLength(0);
  });

  it('dua pembelian bersamaan, saldo hanya cukup satu: hanya satu berhasil', async () => {
    await EconomyRepo.addCoins(U, 10, 'referral_bonus', 'seed');
    const results = await Promise.all([
      EconomyRepo.purchaseRankWithCoins(U, 'vip', 10),
      EconomyRepo.purchaseRankWithCoins(U, 'vip', 10),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await balanceOf()).toBe(0);
    expect(await txs('spend_rank_purchase')).toHaveLength(1);
    expect(await rankOf()).toBe('vip');
  });

  it('rank yang lebih rendah dari rank sekarang (mis. baru naik lewat webhook): ditolak, koin kembali, rank tetap', async () => {
    await EconomyRepo.addCoins(U, 10, 'referral_bonus', 'seed');
    await q("UPDATE users SET `rank` = 'gold' WHERE telegram_id = ?", [U]);
    await expect(EconomyRepo.purchaseRankWithCoins(U, 'vip', 10)).rejects.toMatchObject({ code: 'RANK_NOT_CHANGED' });
    expect(await balanceOf()).toBe(10);
    expect(await rankOf()).toBe('gold');
    expect(await txs('spend_rank_purchase')).toHaveLength(0);
  });

  it('harga pecahan: 0.5 + 0.4 cukup untuk rank seharga 0.9', async () => {
    await EconomyRepo.addCoins(U, 0.5, 'referral_bonus', 'a');
    await EconomyRepo.addCoins(U, 0.4, 'cofounder_bonus', 'b');
    expect(await EconomyRepo.purchaseRankWithCoins(U, 'vip', 0.9)).toBe(true);
    expect(await balanceOf()).toBe(0);
  });
});

describe('Super Hit gagal -> koin kembali', () => {
  it('permintaan gagal (target tanpa konfesi/user) -> refund, saldo kembali penuh', async () => {
    await EconomyRepo.addCoins(U, 3, 'referral_bonus', 'seed');
    const bot = createTestBot();
    hitMeCommand(bot);

    await sendUpdate(bot, callbackQuery('superhit_999999', { userId: U }));

    expect(await balanceOf()).toBe(3);
    const spent = await txs('spend_super_hit');
    const refunded = await txs('refund_super_hit');
    expect(spent).toHaveLength(1);
    expect(refunded).toHaveLength(1);
    expect(Number(spent[0].amount) + Number(refunded[0].amount)).toBe(0);
  });

  it('saldo 0: tidak ada potongan maupun refund', async () => {
    const bot = createTestBot();
    hitMeCommand(bot);
    await sendUpdate(bot, callbackQuery('superhit_999999', { userId: U }));
    expect(await balanceOf()).toBe(0);
    expect(await q('SELECT * FROM coin_transactions')).toHaveLength(0);
  });
});

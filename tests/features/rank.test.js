// Fitur P2: /rank (menu), beli rank dengan koin (buy_rank_coin_<rank>), tautan beli Rupiah (Trakteer).
// Memakai rankCommand asli + MySQL test; hanya Telegram yang di-stub. Pembelian via webhook ada di payment.test.js.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import rankCommand, { isUpgrade } from '../../src/commands/rank.js';
import { configService } from '../../src/services/config.service.js';
import * as EconomyRepo from '../../src/repositories/economy.repo.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { command, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const U = 111111;
const REF = 222222;
const TABLES = ['users', 'rank_confession_limits', 'user_wallets', 'coin_transactions', 'bot_config', 'referral_rewards', 'referral_payouts'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const balance = async (id = U) => (await EconomyRepo.getWallet(id)).balance;
const rankOf = async (id = U) => (await q('SELECT `rank` FROM users WHERE telegram_id = ?', [id]))[0]?.rank;
const setFlag = (on) => configService.set('feature_rank_purchase_enabled', on ? '1' : '0');
const txs = () => q('SELECT type, amount, description FROM coin_transactions ORDER BY created_at');

function buildBot() {
  const bot = createTestBot();
  rankCommand(bot);
  return bot;
}
const menu = async (bot, o = {}) => sendUpdate(bot, command('rank', '', o));
const lastMenu = (bot) => bot.callsTo('sendMessage').at(-1).payload;
const buttons = (bot) => (lastMenu(bot).reply_markup?.inline_keyboard ?? []).flat();
const buy = (bot, rank, userId = U) => sendUpdate(bot, callbackQuery(`buy_rank_coin_${rank}`, { userId }));
const edited = (bot) => bot.callsTo('editMessageText').at(-1)?.payload.text;
const replies = (bot) => bot.callsTo('sendMessage').map((c) => c.payload.text);

describe('fitur rank', () => {
  const realUrl = process.env.TRAKTEER_URL;
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
    await configService.init();
    await setFlag(true);
    await db.query(
      `INSERT INTO rank_confession_limits (\`rank\`, max_count, is_active, hitme_max_count, showme_max_count, price_coins, price_idr) VALUES
       ('member', 1, 1, 1, 1, 0, 0),
       ('gold', 10, 1, 10, 10, 50, 45000),
       ('vip', 3, 1, 3, 3, 20, 20000),
       ('lama', 5, 0, 5, 5, 10, 10000),
       ('gratis', 2, 1, 2, 2, 0, 0),
       ('rupiahsaja', 4, 1, 4, 4, 0, 30000)`
    );
    await seedUser({ telegram_id: U, username: 'rani', rank: 'member' });
  });
  afterEach(() => {
    process.env.TRAKTEER_URL = realUrl;
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await setFlag(false);
    await closeDb();
  });

  describe('menu /rank', () => {
    it('fitur nonaktif: pesan "tidak aktif", tanpa tombol', async () => {
      await setFlag(false);
      const bot = buildBot();
      await menu(bot);
      expect(lastMenu(bot).text).toMatch(/tidak aktif/);
      expect(buttons(bot)).toHaveLength(0);
    });

    it('menampilkan rank aktif berharga, urut harga Rupiah, tanpa member/nonaktif/gratis', async () => {
      await EconomyRepo.addCoins(U, 12, 'test', 'seed');
      const bot = buildBot();
      await menu(bot);
      const t = lastMenu(bot).text;
      expect(t).toMatch(/Rank kamu saat ini: \*Member\*/);
      expect(t).toMatch(/Saldo Koin: \*12/);
      expect(t.indexOf('Vip')).toBeGreaterThan(-1);
      expect(t.indexOf('Vip')).toBeLessThan(t.indexOf('Gold'));
      expect(t).toMatch(/Harga: 20 🪙 atau Rp 20\.000/);
      expect(t).not.toMatch(/Lama|Gratis/);
      expect(t).not.toMatch(/\*Member\* -/);
    });

    it('tombol koin & tombol URL Trakteer per rank (quantity=harga/1000, UPGRADE;rank;userId, step=2)', async () => {
      const bot = buildBot();
      await menu(bot);
      const cb = buttons(bot).filter((b) => b.callback_data).map((b) => b.callback_data);
      expect(cb).toEqual(['buy_rank_coin_vip', 'buy_rank_coin_gold']);
      const url = new URL(buttons(bot).find((b) => b.url && b.url.includes('UPGRADE%3Bvip')).url);
      expect(url.origin + url.pathname).toBe('https://trakteer.example.test/tip');
      expect(url.searchParams.get('quantity')).toBe('20');
      expect(url.searchParams.get('supporter_message')).toBe(`UPGRADE;vip;${U}`);
      expect(url.searchParams.get('step')).toBe('2');
    });

    it('rank hanya berharga Rupiah: hanya tombol URL; rank hanya koin: hanya tombol koin', async () => {
      await db.query("UPDATE rank_confession_limits SET price_idr = 0 WHERE `rank` = 'vip'");
      const bot = buildBot();
      await menu(bot);
      const rows = lastMenu(bot).reply_markup.inline_keyboard;
      const vipRow = rows.find((r) => r.some((b) => b.callback_data === 'buy_rank_coin_vip'));
      expect(vipRow).toHaveLength(1);
      const rupiahRow = rows.find((r) => r.some((b) => b.url?.includes('rupiahsaja')));
      expect(rupiahRow).toHaveLength(1);
      expect(rupiahRow[0].callback_data).toBeUndefined();
    });

    it('TRAKTEER_URL tidak valid: menu tetap tampil dengan tombol koin, tanpa tombol URL', async () => {
      process.env.TRAKTEER_URL = 'bukan-url';
      const bot = buildBot();
      await menu(bot);
      expect(bot.errors).toHaveLength(0);
      expect(lastMenu(bot).text).toMatch(/Pusat Peningkatan Rank/);
      expect(buttons(bot).some((b) => b.url)).toBe(false);
      expect(buttons(bot).some((b) => b.callback_data === 'buy_rank_coin_vip')).toBe(true);
    });

    it('user belum terdaftar: ajakan /register, tidak ada pesan error', async () => {
      const bot = buildBot();
      await menu(bot, { userId: 999999 });
      expect(lastMenu(bot).text).toMatch(/belum terdaftar/);
      expect(console.error).not.toHaveBeenCalled();
    });

    it('di grup ditolak', async () => {
      const bot = buildBot();
      await menu(bot, { chatType: 'supergroup' });
      expect(lastMenu(bot).text).toMatch(/chat pribadi/);
    });

    it('tombol show_rank_menu sama dengan /rank', async () => {
      const bot = buildBot();
      await sendUpdate(bot, callbackQuery('show_rank_menu'));
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
      expect(lastMenu(bot).text).toMatch(/Pusat Peningkatan Rank/);
    });

    it('rank user saat ini ditampilkan (vip)', async () => {
      await db.query("UPDATE users SET `rank` = 'vip' WHERE telegram_id = ?", [U]);
      const bot = buildBot();
      await menu(bot);
      expect(lastMenu(bot).text).toMatch(/Rank kamu saat ini: \*Vip\*/);
    });
  });

  describe('beli dengan koin', () => {
    it('happy path: koin terpotong, rank berubah, transaksi tercatat, pesan sukses', async () => {
      await EconomyRepo.addCoins(U, 30, 'test', 'seed');
      const bot = buildBot();
      await buy(bot, 'vip');
      expect(await balance()).toBe(10);
      expect(await rankOf()).toBe('vip');
      expect(edited(bot)).toMatch(/Upgrade Berhasil.*vip/s);
      const spend = (await txs()).filter((t) => t.type === 'spend_rank_purchase');
      expect(spend).toHaveLength(1);
      expect(Number(spend[0].amount)).toBe(-20);
    });

    it('saldo pas: berhasil, saldo 0', async () => {
      await EconomyRepo.addCoins(U, 20, 'test', 'seed');
      const bot = buildBot();
      await buy(bot, 'vip');
      expect(await balance()).toBe(0);
      expect(await rankOf()).toBe('vip');
    });

    it('saldo kurang: ditolak, tidak ada perubahan', async () => {
      await EconomyRepo.addCoins(U, 19.5, 'test', 'seed');
      const bot = buildBot();
      await buy(bot, 'vip');
      expect(edited(bot)).toMatch(/Koin kamu tidak cukup/);
      expect(await balance()).toBe(19.5);
      expect(await rankOf()).toBe('member');
    });

    it('user tanpa dompet: ditolak (saldo 0), tanpa error', async () => {
      const bot = buildBot();
      await buy(bot, 'vip');
      expect(bot.errors).toHaveLength(0);
      expect(await rankOf()).toBe('member');
    });

    it.each([['tidakada'], ['lama'], ['member'], ['gratis'], ['rupiahsaja']])(
      'rank "%s" tidak bisa dibeli dengan koin',
      async (name) => {
        await EconomyRepo.addCoins(U, 500, 'test', 'seed');
        const bot = buildBot();
        await buy(bot, name);
        expect(replies(bot).at(-1)).toMatch(/tidak valid atau sudah tidak tersedia/);
        expect(await balance()).toBe(500);
        expect(await rankOf()).toBe('member');
      }
    );

    it('rank yang sama: tidak dipotong', async () => {
      await db.query("UPDATE users SET `rank` = 'vip' WHERE telegram_id = ?", [U]);
      await EconomyRepo.addCoins(U, 100, 'test', 'seed');
      const bot = buildBot();
      await buy(bot, 'vip');
      expect(replies(bot).at(-1)).toMatch(/sudah memiliki rank \*vip\*/);
      expect(await balance()).toBe(100);
    });

    it('fitur nonaktif: tombol lama tidak bisa dipakai membeli', async () => {
      await EconomyRepo.addCoins(U, 100, 'test', 'seed');
      await setFlag(false);
      const bot = buildBot();
      await buy(bot, 'vip');
      expect(replies(bot).at(-1)).toMatch(/tidak aktif/);
      expect(await balance()).toBe(100);
      expect(await rankOf()).toBe('member');
    });

    it('user tidak terdaftar: tidak ada perubahan', async () => {
      await EconomyRepo.addCoins(U, 100, 'test', 'seed');
      const bot = buildBot();
      await buy(bot, 'vip', 999999);
      expect(replies(bot).at(-1)).toMatch(/belum terdaftar/);
      expect(await balance()).toBe(100);
    });

    it('klik ganda cepat dengan saldo cukup untuk dua kali: hanya dipotong sekali', async () => {
      await EconomyRepo.addCoins(U, 100, 'test', 'seed');
      const bot = buildBot();
      await Promise.all([buy(bot, 'vip'), buy(bot, 'vip')]);
      expect(await balance()).toBe(80);
      expect((await txs()).filter((t) => t.type === 'spend_rank_purchase')).toHaveLength(1);
      expect(await rankOf()).toBe('vip');
      expect(bot.errors).toHaveLength(0);
    });

    it('dua rank berbeda berturut-turut: dua kali potong (upgrade vip -> gold)', async () => {
      await EconomyRepo.addCoins(U, 100, 'test', 'seed');
      const bot = buildBot();
      await buy(bot, 'vip');
      await buy(bot, 'gold');
      expect(await balance()).toBe(30);
      expect(await rankOf()).toBe('gold');
    });

    it('gagal di tengah (transaksi) -> koin kembali', async () => {
      await EconomyRepo.addCoins(U, 100, 'test', 'seed');
      await expect(EconomyRepo.purchaseRankWithCoins(999999, 'vip', 20)).resolves.toBe(false); // saldo 0
      // user ada tapi tabel users tidak berubah (rank sama) -> rollback
      await db.query("UPDATE users SET `rank` = 'vip' WHERE telegram_id = ?", [U]);
      await expect(EconomyRepo.purchaseRankWithCoins(U, 'vip', 20)).rejects.toMatchObject({ code: 'RANK_NOT_CHANGED' });
      expect(await balance()).toBe(100);
    });

    it('rank ber-huruf besar/kecil beda tidak dianggap rank valid ("VIP" tidak ada)', async () => {
      await EconomyRepo.addCoins(U, 100, 'test', 'seed');
      const bot = buildBot();
      await buy(bot, "vip' OR '1'='1");
      expect(replies(bot).at(-1)).toMatch(/tidak valid/);
      expect(await balance()).toBe(100);
    });
  });

  describe('reward referral saat beli rank dengan koin', () => {
    const payouts = () => q('SELECT recipient_id, new_user_id, level, reward_amount FROM referral_payouts ORDER BY id');
    beforeEach(async () => {
      await configService.set('feature_referral_enabled', '1');
      await db.query('INSERT INTO referral_rewards (level, reward_amount) VALUES (1, 2)');
      await seedUser({ telegram_id: REF, username: 'ref', rank: 'member' });
      await db.query('UPDATE users SET referrer_id = ? WHERE telegram_id = ?', [REF, U]);
      await EconomyRepo.addCoins(U, 100, 'test', 'seed');
    });
    afterEach(() => configService.set('feature_referral_enabled', '0'));

    it('pembelian rank pertama: referrer dapat koin & payout tercatat', async () => {
      const bot = buildBot();
      await buy(bot, 'vip');
      expect(await balance(REF)).toBe(2);
      expect(await payouts()).toEqual([{ recipient_id: REF, new_user_id: U, level: 1, reward_amount: 2 }]);
    });

    it('pembelian kedua (upgrade): tidak ada reward lagi', async () => {
      const bot = buildBot();
      await buy(bot, 'vip');
      await buy(bot, 'gold');
      expect(await balance(REF)).toBe(2);
      expect(await payouts()).toHaveLength(1);
    });

    it('klik ganda: reward hanya sekali', async () => {
      const bot = buildBot();
      await Promise.all([buy(bot, 'vip'), buy(bot, 'vip')]);
      expect(await balance(REF)).toBe(2);
    });

    it('saldo kurang / ditolak: tidak ada reward', async () => {
      await db.query('UPDATE user_wallets SET balance = 1 WHERE user_id = ?', [U]);
      const bot = buildBot();
      await buy(bot, 'vip');
      expect(await balance(REF)).toBe(0);
    });

    it('tanpa referrer: tidak ada reward, tidak error', async () => {
      await db.query('UPDATE users SET referrer_id = NULL WHERE telegram_id = ?', [U]);
      const bot = buildBot();
      await buy(bot, 'vip');
      expect(await payouts()).toHaveLength(0);
      expect(await rankOf()).toBe('vip');
    });

    it('fitur referral nonaktif: tidak ada reward, rank tetap berubah', async () => {
      await configService.set('feature_referral_enabled', '0');
      const bot = buildBot();
      await buy(bot, 'vip');
      expect(await balance(REF)).toBe(0);
      expect(await rankOf()).toBe('vip');
    });
  });

  describe('hanya peningkatan (tidak boleh turun rank)', () => {
    const setRank = (r) => db.query('UPDATE users SET `rank` = ? WHERE telegram_id = ?', [r, U]);
    beforeEach(() => EconomyRepo.addCoins(U, 500, 'test', 'seed'));

    it('beli rank lebih rendah ditolak: koin & rank tidak berubah', async () => {
      await setRank('gold');
      const bot = buildBot();
      await buy(bot, 'vip');
      expect(replies(bot).at(-1)).toMatch(/tidak lebih tinggi/);
      expect(await balance()).toBe(500);
      expect(await rankOf()).toBe('gold');
    });

    it('menu menyembunyikan rank yang sama / lebih rendah', async () => {
      await setRank('vip');
      const bot = buildBot();
      await menu(bot);
      const cb = buttons(bot).filter((b) => b.callback_data).map((b) => b.callback_data);
      expect(cb).toEqual(['buy_rank_coin_gold']);
      expect(lastMenu(bot).text).not.toMatch(/\*Vip\* -/);
    });

    it('rank tertinggi: pesan "rank tertinggi", tanpa tombol beli', async () => {
      await db.query("UPDATE rank_confession_limits SET max_count = 1, hitme_max_count = 1, showme_max_count = 1 WHERE `rank` = 'rupiahsaja'");
      await setRank('gold');
      const bot = buildBot();
      await menu(bot);
      expect(lastMenu(bot).text).toMatch(/rank tertinggi/);
      expect(buttons(bot)).toHaveLength(0);
    });

    it('lebih tinggi di satu batas saja sudah dianggap peningkatan', async () => {
      await db.query("UPDATE rank_confession_limits SET max_count = 3, hitme_max_count = 99, showme_max_count = 3 WHERE `rank` = 'rupiahsaja'");
      await db.query("UPDATE rank_confession_limits SET price_coins = 5 WHERE `rank` = 'rupiahsaja'");
      await setRank('vip');
      const bot = buildBot();
      await buy(bot, 'rupiahsaja');
      expect(await rankOf()).toBe('rupiahsaja');
    });

    it('batas sama persis (rank berbeda) ditolak', async () => {
      await db.query("UPDATE rank_confession_limits SET max_count = 3, hitme_max_count = 3, showme_max_count = 3, price_coins = 5 WHERE `rank` = 'rupiahsaja'");
      await setRank('vip');
      const bot = buildBot();
      await buy(bot, 'rupiahsaja');
      expect(replies(bot).at(-1)).toMatch(/tidak lebih tinggi/);
      expect(await balance()).toBe(500);
    });

    it('rank sekarang tak punya baris limit (dihapus): boleh membeli', async () => {
      await setRank('hantu');
      const bot = buildBot();
      await buy(bot, 'vip');
      expect(await rankOf()).toBe('vip');
    });

    it('isUpgrade: unit', () => {
      const lo = { max_count: 1, hitme_max_count: 1, showme_max_count: 1 };
      const hi = { max_count: 5, hitme_max_count: 5, showme_max_count: 5 };
      expect(isUpgrade(lo, hi)).toBe(true);
      expect(isUpgrade(hi, lo)).toBe(false);
      expect(isUpgrade(lo, lo)).toBe(false);
      expect(isUpgrade(null, lo)).toBe(true);
      expect(isUpgrade(lo, { max_count: null })).toBe(false);
    });
  });
});

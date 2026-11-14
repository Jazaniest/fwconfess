// Fitur P2: Panel admin - CRUD definisi rank (daftar, tambah lewat wizard, ubah, hapus).
// Memakai startCommand (yang memasang panel admin) asli + MySQL test; hanya Telegram yang di-stub.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import startCommand from '../../src/commands/start.js';
import { normalizeRankName } from '../../src/handlers/admin/admin-rank-management.js';
import * as RankLimitRepo from '../../src/repositories/rank_confession_limits.repo.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { textMessage, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const ADMIN = Number(process.env.ADMIN_ID);
const TABLES = ['users', 'rank_confession_limits', 'bot_config'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];

function buildBot(opts) {
  const bot = createTestBot(opts);
  startCommand(bot);
  return bot;
}
const click = (bot, data, userId = ADMIN) => sendUpdate(bot, callbackQuery(data, { userId }));
const say = (bot, text, userId = ADMIN) => sendUpdate(bot, textMessage(text, { userId }));
const lastEdit = (bot) => bot.callsTo('editMessageText').at(-1)?.payload;
const lastSent = (bot) => bot.callsTo('sendMessage').at(-1)?.payload;
const datas = (p) => (p?.reply_markup?.inline_keyboard ?? []).flat().map((b) => b.callback_data);
const rankRow = async (name) => (await q('SELECT * FROM rank_confession_limits WHERE `rank` = ?', [name]))[0];

/** Jalankan wizard sampai layar konfirmasi. */
async function wizard(bot, { name = 'gold', max = '5', hit = '4', show = '3', coins = '50' } = {}) {
  await click(bot, 'admin_rank_create_new');
  await say(bot, name);
  await say(bot, max);
  await say(bot, hit);
  await say(bot, show);
  await say(bot, coins);
}

describe('panel admin: CRUD rank', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
    await db.query(
      `INSERT INTO rank_confession_limits (\`rank\`, max_count, is_active, hitme_max_count, showme_max_count, price_coins, price_idr) VALUES
       ('member', 1, 1, 1, 1, 0, 0), ('vip', 5, 1, 5, 5, 20, 20000), ('lama', 9, 0, 9, 9, 10, 10000)`
    );
    await seedUser({ telegram_id: ADMIN, username: 'admin', rank: 'member' });
    await seedUser({ telegram_id: 201, username: 'pemegang_vip', rank: 'vip' });
    // Draf wizard disimpan di memori per admin (map per instance panel): selalu mulai dari bot baru.
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  describe('normalizeRankName', () => {
    it.each([['Gold', 'gold'], ['  vip2 ', 'vip2'], ['ab', 'ab'], ['a'.repeat(20), 'a'.repeat(20)]])('%j -> %j', (i, o) => {
      expect(normalizeRankName(i)).toBe(o);
    });
    it.each([[''], ['a'], ['a'.repeat(21)], ['gold rank'], ['gold;x'], ['go_ld'], ['go-ld'], ['emas💛'], [null], [undefined]])('ditolak: %j', (i) => {
      expect(normalizeRankName(i)).toBeNull();
    });
  });

  describe('daftar rank', () => {
    it('menampilkan semua rank (termasuk nonaktif) dengan limit & harga; tanpa "\\n" harfiah', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_management');
      const t = lastEdit(bot).text;
      expect(t).not.toContain('\\n');
      expect(t).toContain('*member* ✅');
      expect(t).toContain('*lama* ⛔ nonaktif');
      expect(t).toMatch(/Confess: 5x/);
      expect(t).toMatch(/Harga: 20 🪙 \/ Rp 20\.000/);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
    });

    it('tombol: Ubah untuk semua; Hapus tidak ada untuk rank member; tambah & kembali', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_management');
      const d = datas(lastEdit(bot));
      expect(d).toContain('admin_rank_edit_member');
      expect(d).toContain('admin_rank_edit_vip');
      expect(d).not.toContain('admin_rank_delete_member');
      expect(d).toContain('admin_rank_delete_vip');
      expect(d).toContain('admin_rank_delete_lama');
      expect(d).toContain('admin_rank_create_new');
      expect(d).toContain('admin_rank_settings');
    });

    it('tabel kosong: "Belum ada rank"', async () => {
      await db.query('DELETE FROM rank_confession_limits');
      const bot = buildBot();
      await click(bot, 'admin_rank_management');
      expect(lastEdit(bot).text).toMatch(/Belum ada rank/);
    });

    it('bukan admin: ditolak untuk semua aksi CRUD', async () => {
      const bot = buildBot();
      for (const d of ['admin_rank_management', 'admin_rank_create_new', 'admin_rank_edit_vip', 'admin_rank_delete_vip', 'admin_rank_delete_confirm_lama', 'admin_rank_create_confirm_yes']) {
        await click(bot, d, 201);
      }
      expect(bot.callsTo('editMessageText')).toHaveLength(0);
      expect(await rankRow('lama')).toBeDefined();
    });
  });

  describe('tambah rank (wizard)', () => {
    it('alur penuh: konfirmasi lalu tersimpan aktif dengan limit & harga (koin x 1000)', async () => {
      const bot = buildBot();
      await wizard(bot);
      const conf = lastSent(bot);
      expect(conf.text).toMatch(/Konfirmasi Rank Baru/);
      expect(conf.text).toMatch(/Nama: gold/);
      expect(conf.text).toMatch(/Rp 50\.000/);
      expect(datas(conf)).toEqual(['admin_rank_create_confirm_yes', 'admin_rank_management']);
      expect(await rankRow('gold')).toBeUndefined(); // belum disimpan

      await click(bot, 'admin_rank_create_confirm_yes');
      const row = await rankRow('gold');
      expect(Number(row.is_active)).toBe(1);
      expect([row.max_count, row.hitme_max_count, row.showme_max_count, row.price_coins, row.price_idr]).toEqual([5, 4, 3, 50, 50000]);
      expect(lastEdit(bot).text).toMatch(/Rank \*gold\* berhasil dibuat dan aktif/);
      expect(datas(lastEdit(bot))).toContain('admin_rank_edit_gold');
      expect(bot.callsTo('answerCallbackQuery').length).toBeGreaterThan(0);
    });

    it('nama huruf besar dinormalkan ke huruf kecil', async () => {
      const bot = buildBot();
      await wizard(bot, { name: 'Platinum' });
      await click(bot, 'admin_rank_create_confirm_yes');
      expect(await rankRow('platinum')).toBeDefined();
    });

    it.each([['a'], ['gold rank'], ['gold;x'], ['go_ld'], ['x'.repeat(21)]])('nama tidak valid %j: ditolak, tetap di langkah nama', async (name) => {
      const bot = buildBot();
      await click(bot, 'admin_rank_create_new');
      await say(bot, name);
      expect(lastSent(bot).text).toMatch(/Nama rank harus 2–20 karakter/);
      await say(bot, 'emas');
      expect(lastSent(bot).text).toMatch(/Langkah 2 dari 5/);
    });

    it('nama sudah ada (juga beda huruf besar/kecil): ditolak', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_create_new');
      await say(bot, 'VIP');
      expect(lastSent(bot).text).toMatch(/sudah ada/);
      await say(bot, 'member');
      expect(lastSent(bot).text).toMatch(/sudah ada/);
    });

    it.each([['12abc'], ['-1'], ['1.5'], ['abc'], ['10001'], ['1e3']])('limit %j ditolak', async (v) => {
      const bot = buildBot();
      await click(bot, 'admin_rank_create_new');
      await say(bot, 'emas');
      await say(bot, v);
      expect(lastSent(bot).text).toMatch(/bilangan bulat 0–10000/);
      await say(bot, '0'); // 0 diizinkan
      expect(lastSent(bot).text).toMatch(/Langkah 3 dari 5/);
    });

    it('harga di luar batas / tidak valid ditolak; 0 diizinkan', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_create_new');
      for (const t of ['emas', '1', '1', '1']) await say(bot, t);
      await say(bot, '100001');
      expect(lastSent(bot).text).toMatch(/bilangan bulat 0–100000/);
      await say(bot, '7x');
      expect(lastSent(bot).text).toMatch(/bilangan bulat/);
      await say(bot, '0');
      expect(lastSent(bot).text).toMatch(/Konfirmasi Rank Baru/);
    });

    it('teks pada layar konfirmasi: petunjuk, tidak menyimpan', async () => {
      const bot = buildBot();
      await wizard(bot);
      await say(bot, 'ya');
      expect(lastSent(bot).text).toMatch(/Gunakan tombol/);
      expect(await rankRow('gold')).toBeUndefined();
    });

    it('/cancel membatalkan wizard; teks berikutnya bukan input wizard', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_create_new');
      await say(bot, '/cancel');
      bot.resetCalls();
      await say(bot, 'emas');
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('tombol Batal (kembali ke daftar) membersihkan state wizard', async () => {
      const bot = buildBot();
      await wizard(bot);
      await click(bot, 'admin_rank_management'); // Batal
      expect(await rankRow('gold')).toBeUndefined();
      bot.resetCalls();
      await say(bot, 'sisa teks');
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
      await click(bot, 'admin_rank_create_confirm_yes');
      expect(bot.callsTo('answerCallbackQuery').at(-1).payload.show_alert).toBe(true);
    });

    it('klik ganda Simpan: hanya satu rank', async () => {
      const bot = buildBot();
      await wizard(bot);
      await Promise.all([click(bot, 'admin_rank_create_confirm_yes'), click(bot, 'admin_rank_create_confirm_yes')]);
      expect(await q("SELECT * FROM rank_confession_limits WHERE `rank` = 'gold'")).toHaveLength(1);
      expect(bot.errors).toHaveLength(0);
    });

    it('Simpan tanpa wizard (tombol lama): alert', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_create_confirm_yes');
      expect(bot.callsTo('answerCallbackQuery').at(-1).payload.show_alert).toBe(true);
    });

    it('nama direbut saat menunggu konfirmasi: pesan jelas, tidak error', async () => {
      const bot = buildBot();
      await wizard(bot);
      await db.query("INSERT INTO rank_confession_limits (`rank`, max_count, is_active) VALUES ('gold', 1, 1)");
      await click(bot, 'admin_rank_create_confirm_yes');
      expect(lastEdit(bot).text).toMatch(/sudah ada/);
      expect(bot.errors).toHaveLength(0);
    });

    it('rank baru langsung bisa dipakai: terbaca aktif oleh query rank yang menjual (menu /rank)', async () => {
      const bot = buildBot();
      await wizard(bot, { name: 'diamond', coins: '99' });
      await click(bot, 'admin_rank_create_confirm_yes');
      const [row] = await q('SELECT * FROM rank_confession_limits WHERE is_active = 1 AND `rank` != ? ORDER BY price_idr ASC', ['member']);
      expect(row.rank).toBe('vip'); // 20 koin dulu
      expect((await q("SELECT `rank` FROM rank_confession_limits WHERE is_active = 1 AND `rank` = 'diamond'")).length).toBe(1);
    });
  });

  describe('ubah rank', () => {
    it('Ubah membuka layar edit: limit, harga, toggle aktif, tombol ubah harga', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_edit_vip');
      const t = lastEdit(bot).text;
      expect(t).toMatch(/Edit Rank: vip/);
      expect(t).toMatch(/Confess: \*5x\*/);
      expect(t).toMatch(/Harga:\* 20 🪙 \/ Rp 20\.000/);
      expect(datas(lastEdit(bot))).toEqual([
        'admin_rank_toggle_vip', 'admin_rank_setlimit_vip_confess', 'admin_rank_setlimit_vip_hitme',
        'admin_rank_setlimit_vip_showme', 'admin_rank_price_edit_vip', 'admin_rank_emoji_vip', 'admin_rank_settings',
      ]);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
    });

    it('ubah limit lewat layar edit tersimpan', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_edit_vip');
      await click(bot, 'admin_rank_setlimit_vip_hitme');
      await say(bot, '9');
      expect((await rankRow('vip')).hitme_max_count).toBe(9);
    });

    it('ubah harga lewat layar edit tersimpan (koin x 1000)', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_edit_vip');
      await click(bot, 'admin_rank_price_edit_vip');
      await say(bot, '35');
      const r = await rankRow('vip');
      expect([r.price_coins, r.price_idr]).toEqual([35, 35000]);
    });

    it('nonaktifkan rank lewat layar edit', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_edit_vip');
      await click(bot, 'admin_rank_toggle_vip');
      expect(Number((await rankRow('vip')).is_active)).toBe(0);
    });

    it('rank tidak ada: pesan', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_edit_hantu');
      expect(lastSent(bot).text).toMatch(/tidak ditemukan/);
    });
  });

  describe('hapus rank', () => {
    it('rank tanpa pemakai: konfirmasi lalu terhapus; daftar diperbarui dengan catatan', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_delete_lama');
      expect(lastEdit(bot).text).toMatch(/Konfirmasi Hapus Rank/);
      expect(datas(lastEdit(bot))).toEqual(['admin_rank_delete_confirm_lama', 'admin_rank_management']);
      expect(await rankRow('lama')).toBeDefined(); // belum dihapus

      await click(bot, 'admin_rank_delete_confirm_lama');
      expect(await rankRow('lama')).toBeUndefined();
      expect(lastEdit(bot).text).toMatch(/Rank \*lama\* berhasil dihapus/);
      expect(datas(lastEdit(bot))).not.toContain('admin_rank_edit_lama');
      // rank lain utuh
      expect(await rankRow('vip')).toBeDefined();
      expect(await rankRow('member')).toBeDefined();
    });

    it('"delete_confirm_<rank>" dikenali sebagai konfirmasi (bukan menghapus rank bernama "confirm_<rank>")', async () => {
      await db.query("INSERT INTO rank_confession_limits (`rank`, max_count, is_active) VALUES ('confirmlama', 1, 1)");
      const bot = buildBot();
      await click(bot, 'admin_rank_delete_confirm_lama');
      expect(await rankRow('lama')).toBeUndefined();
      expect(await rankRow('confirmlama')).toBeDefined();
    });

    it('rank masih dipakai user: ditolak dengan jumlah pemakai, tidak ada tombol hapus', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_delete_vip');
      expect(lastEdit(bot).text).toMatch(/tidak bisa dihapus/);
      expect(lastEdit(bot).text).toMatch(/\*1\* user/);
      expect(datas(lastEdit(bot))).toEqual(['admin_rank_edit_vip', 'admin_rank_management']);
      expect(await rankRow('vip')).toBeDefined();
    });

    it('konfirmasi dipaksa untuk rank yang masih dipakai: tidak terhapus', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_delete_confirm_vip');
      expect(await rankRow('vip')).toBeDefined();
      expect(lastEdit(bot).text).toMatch(/tidak dihapus/);
    });

    it('user mendapat rank itu di antara konfirmasi dan penghapusan: penghapusan atomik menolak', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_delete_lama'); // layar konfirmasi
      await db.query("UPDATE users SET `rank` = 'lama' WHERE telegram_id = 201");
      await click(bot, 'admin_rank_delete_confirm_lama');
      expect(await rankRow('lama')).toBeDefined();
    });

    it('rank member tidak bisa dihapus walau callback dipaksa', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_delete_member');
      expect(bot.callsTo('answerCallbackQuery').at(-1).payload.show_alert).toBe(true);
      await click(bot, 'admin_rank_delete_confirm_member');
      expect(await rankRow('member')).toBeDefined();
    });

    it('rank tidak ada: pesan, tanpa error', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_delete_hantu');
      expect(lastEdit(bot).text).toMatch(/tidak ditemukan/);
      await click(bot, 'admin_rank_delete_confirm_hantu');
      expect(lastEdit(bot).text).toMatch(/tidak dihapus/);
      expect(bot.errors).toHaveLength(0);
    });

    it('repo: deleteRankLimitIfUnused menolak rank yang dipakai dan menghapus yang tidak', async () => {
      expect(await RankLimitRepo.deleteRankLimitIfUnused('vip')).toBe(false);
      expect(await RankLimitRepo.deleteRankLimitIfUnused('lama')).toBe(true);
      expect(await RankLimitRepo.deleteRankLimitIfUnused('lama')).toBe(false);
      expect(await RankLimitRepo.countUsersWithRank('vip')).toBe(1);
    });
  });
});

// Fitur P2: Panel admin bot — alur input teks (rate limit, rank, harga, promote, referral, iklan, cari user, ban/unban),
// tombol rank yang dulu tidak terdaftar, dan sinkronisasi config (Database.setConfig <-> configService).
// MySQL test asli; Telegram di-stub. Panel dipasang lewat startCommand (seperti src/bot.js).
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import startCommand from '../../src/commands/start.js';
import { Database } from '../../src/commands/database.js';
import { configService } from '../../src/services/config.service.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { textMessage, callbackQuery, command } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const ADMIN = Number(process.env.ADMIN_ID);
const OTHER = 111111;
const TARGET = 333333;
const TABLES = ['users', 'bot_config', 'rank_confession_limits', 'referral_rewards', 'user_bans', 'confessions', 'user_wallets', 'coin_transactions'];
const q = async (sql, params = []) => (await db.query(sql, params))[0];
const cfg = async (key) => (await q('SELECT `value` FROM bot_config WHERE `key` = ?', [key]))[0]?.value;

function buildBot() {
  const bot = createTestBot();
  startCommand(bot);
  return bot;
}
const say = (bot, text, userId = ADMIN) => sendUpdate(bot, textMessage(text, { userId }));
const click = (bot, data, userId = ADMIN) => sendUpdate(bot, callbackQuery(data, { userId }));
const replies = (bot) => bot.callsTo('sendMessage').map((c) => c.payload.text);
const last = (bot) => bot.calls.filter((c) => c.method === 'sendMessage' || c.method === 'editMessageText').at(-1)?.payload.text;

describe('panel admin bot', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
    configService.cache.clear();
    await db.query(
      "INSERT INTO rank_confession_limits (`rank`, max_count, is_active, hitme_max_count, showme_max_count, price_coins, price_idr) VALUES ('member', 1, 1, 1, 1, 0, 0), ('vip', 5, 1, 5, 5, 10, 10000)"
    );
    await seedUser({ telegram_id: TARGET, username: 'target', rank: 'member' });
    await seedUser({ telegram_id: OTHER, username: 'other', rank: 'member' });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  describe('sinkronisasi config', () => {
    it('Database.setConfig juga memperbarui cache configService (tanpa restart)', async () => {
      await Database.setConfig('ads_watch_daily_limit', '9');
      expect(configService.get('ads_watch_daily_limit', '3')).toBe('9');
      expect(await cfg('ads_watch_daily_limit')).toBe('9');
    });

    it('configService.set menulis DB lalu cache; Database.getConfig melihat nilai baru', async () => {
      await configService.set('maintenance_mode_enabled', '1');
      expect(configService.isMaintenanceMode()).toBe(true);
      expect(await Database.getConfig('maintenance_mode_enabled', '0')).toBe('1');
    });

    it('configService.set gagal di DB: cache tidak berubah', async () => {
      configService.cache.set('k', 'lama');
      const spy = vi.spyOn(db, 'query').mockRejectedValueOnce(new Error('db down'));
      await expect(configService.set('k', 'baru')).rejects.toThrow('db down');
      spy.mockRestore();
      expect(configService.get('k')).toBe('lama');
    });
  });

  describe('akses', () => {
    it('teks dari non-admin tidak pernah diproses sebagai input admin', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rl_set_hours', ADMIN);
      bot.resetCalls();
      await say(bot, '7', OTHER);
      expect(await cfg('confession_window_hours')).toBeUndefined();
    });

    it('/cancel membatalkan input', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rl_set_hours');
      await say(bot, '/cancel');
      expect(last(bot)).toMatch(/Dibatalkan/);
      await say(bot, '5');
      expect(await cfg('confession_window_hours')).toBeUndefined();
    });

    it('state tak dikenal: teks diteruskan (tidak ditelan)', async () => {
      const bot = buildBot();
      const seen = vi.fn();
      bot.on('text', (ctx, next) => { seen(); return next(); });
      // state kosong -> teks admin biasa harus lewat
      await say(bot, 'halo biasa');
      expect(seen).toHaveBeenCalled();
    });
  });

  describe('rate limit', () => {
    it('menu rate limit tidak lagi menawarkan "Maks per window" (tidak pernah dibaca kode)', async () => {
      const bot = buildBot();
      await click(bot, 'admin_set_ratelimit');
      const m = bot.callsTo('editMessageText')[0].payload;
      const data = m.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(data).toEqual(['admin_rl_set_hours', 'admin_rl_set_msg_hit', 'admin_rl_set_msg_success', 'admin_rl_reset', 'admin_settings']);
      expect(m.text).toMatch(/ditentukan oleh rank/);
      expect(m.text).not.toMatch(/Maksimal menfess/);
    });

    it('set_hours: desimal valid, di luar 0.1-720 ditolak; DB & cache sinkron', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rl_set_hours');
      await say(bot, '0.05');
      expect(last(bot)).toMatch(/0\.1 sampai 720/);
      await say(bot, '721');
      expect(last(bot)).toMatch(/0\.1 sampai 720/);
      await say(bot, '12.5');
      expect(await cfg('confession_window_hours')).toBe('12.5');
      expect(configService.get('confession_window_hours')).toBe('12.5');
    });

    it('pesan rate limit: panjang 10-500; teks dengan markdown/placeholder tersimpan dan preview tidak gagal', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rl_set_msg_hit');
      await say(bot, 'pendek');
      expect(last(bot)).toMatch(/10 sampai 500/);
      const msg = 'Tunggu ya {count}x _dalam_ *{hours}* jam [{next_time}';
      await say(bot, msg);
      expect(await cfg('ratelimit_msg_hit')).toBe(msg);
      expect(last(bot)).toMatch(/Preview/);
      expect(last(bot)).not.toMatch(/Gagal/);
    });

    it('reset ke default menulis jam window & dua pesan', async () => {
      const bot = buildBot();
      await Database.setConfig('confession_window_hours', '9');
      await click(bot, 'admin_rl_reset_confirm');
      expect(await cfg('confession_max_per_window')).toBeUndefined();
      expect(await cfg('confession_window_hours')).toBe('8');
      expect(await cfg('ratelimit_msg_hit')).toMatch(/\{count\}/);
    });
  });

  describe('rank', () => {
    it('layar edit rank: ubah limit Hit Me lewat tombol -> teks -> DB', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_limit_edit_vip');
      const data = bot.callsTo('editMessageText')[0].payload.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(data).toContain('admin_rank_setlimit_vip_hitme');
      expect(data).toContain('admin_rank_toggle_vip');

      await click(bot, 'admin_rank_setlimit_vip_hitme');
      await say(bot, '9');
      const [r] = await q("SELECT max_count, hitme_max_count, showme_max_count FROM rank_confession_limits WHERE `rank` = 'vip'");
      expect(r).toEqual({ max_count: 5, hitme_max_count: 9, showme_max_count: 5 });
      expect(last(bot)).toMatch(/Limit Hit Me rank vip diperbarui: 9x/);
    });

    it('limit di luar 1-100 atau bukan angka ditolak', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_setlimit_vip_confess');
      for (const bad of ['0', '101', 'x', '1.5']) {
        await say(bot, bad);
        expect(last(bot)).toMatch(/1 sampai 100/);
      }
      expect((await q("SELECT max_count FROM rank_confession_limits WHERE `rank` = 'vip'"))[0].max_count).toBe(5);
    });

    it('toggle aktif/nonaktif rank lewat tombol; member tidak bisa dinonaktifkan', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_toggle_vip');
      expect((await q("SELECT is_active FROM rank_confession_limits WHERE `rank` = 'vip'"))[0].is_active).toBe(0);
      await click(bot, 'admin_rank_toggle_vip');
      expect((await q("SELECT is_active FROM rank_confession_limits WHERE `rank` = 'vip'"))[0].is_active).toBe(1);
      await click(bot, 'admin_rank_toggle_member');
      expect((await q("SELECT is_active FROM rank_confession_limits WHERE `rank` = 'member'"))[0].is_active).toBe(1);
      expect(bot.callsTo('answerCallbackQuery').at(-1).payload.text).toMatch(/tidak bisa dinonaktifkan/);
    });

    it('ubah harga rank: koin x 1000 = Rp', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_price_edit_vip');
      await say(bot, 'abc');
      expect(last(bot)).toMatch(/angka koin yang valid/);
      await say(bot, '25');
      const [r] = await q("SELECT price_coins, price_idr FROM rank_confession_limits WHERE `rank` = 'vip'");
      expect(r).toEqual({ price_coins: 25, price_idr: 25000 });
    });

    it('rank system toggle menulis DB dan cache', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_toggle');
      expect(await cfg('rank_system_enabled')).toBe('1');
      expect(configService.get('rank_system_enabled')).toBe('1');
    });

    it('promote user: ID -> pilih rank -> users.rank berubah; ID tidak ada / bukan angka ditolak', async () => {
      const bot = buildBot();
      await click(bot, 'admin_promote_user');
      await say(bot, 'abc');
      expect(last(bot)).toMatch(/ID tidak valid/);
      await say(bot, '999999');
      expect(last(bot)).toMatch(/tidak ditemukan/);
      await say(bot, String(TARGET));
      const btn = bot.callsTo('sendMessage').at(-1).payload.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(btn).toEqual(['admin_do_promote_333333_vip', 'admin_rank_settings']);
      await click(bot, btn[0]);
      expect((await q('SELECT `rank` FROM users WHERE telegram_id = ?', [TARGET]))[0].rank).toBe('vip');
    });
  });

  describe('iklan & referral', () => {
    it('batas harian iklan: simpan 0-100; DB & configService sinkron; tampil menu iklan sesudahnya', async () => {
      const bot = buildBot();
      await click(bot, 'admin_ad_set_limit');
      await say(bot, '101');
      expect(last(bot)).toMatch(/0 sampai 100/);
      await say(bot, '7');
      expect(await cfg('ads_watch_daily_limit')).toBe('7');
      expect(configService.get('ads_watch_daily_limit', '3')).toBe('7');
      expect(bot.errors).toHaveLength(0);
      expect(last(bot)).toMatch(/Pengaturan Tonton Iklan/);
      expect(last(bot)).toMatch(/7 kali/);
    });

    it('batas iklan 0 diterima (matikan lewat batas)', async () => {
      const bot = buildBot();
      await click(bot, 'admin_ad_set_limit');
      await say(bot, '0');
      expect(await cfg('ads_watch_daily_limit')).toBe('0');
    });

    it('reward referral publik per level', async () => {
      await db.query('INSERT INTO referral_rewards (level, reward_amount) VALUES (1, 0.5), (2, 0.25)');
      const bot = buildBot();
      await click(bot, 'admin_ref_edit_public_2');
      await say(bot, '-1');
      expect(last(bot)).toMatch(/angka koin yang valid/);
      await say(bot, '0.75');
      expect((await q('SELECT reward_amount FROM referral_rewards WHERE level = 2'))[0].reward_amount).toBe(0.75);
      expect(last(bot)).toMatch(/Level 2/);
    });

    it('rank minimum referral: menu menampilkan bawaan gold, pilihan urut harga, simpan ke DB + cache', async () => {
      await db.query("INSERT INTO rank_confession_limits (`rank`, max_count, is_active, price_idr) VALUES ('gold', 9, 1, 25000)");
      const bot = buildBot();
      await click(bot, 'admin_referral_settings');
      expect(last(bot)).toMatch(/Rank minimum: gold/);
      await click(bot, 'admin_ref_min_rank');
      const opts = bot.calls.filter((c) => c.method === 'editMessageText').at(-1).payload.reply_markup.inline_keyboard.flat();
      expect(opts.map((b) => b.callback_data)).toEqual([
        'admin_ref_min_rank_set_member', 'admin_ref_min_rank_set_vip', 'admin_ref_min_rank_set_gold', 'admin_referral_settings',
      ]);
      expect(opts.find((b) => b.callback_data === 'admin_ref_min_rank_set_gold').text).toMatch(/✅/);
      await click(bot, 'admin_ref_min_rank_set_vip');
      expect(await cfg('referral_min_rank')).toBe('vip');
      expect(configService.get('referral_min_rank')).toBe('vip');
      expect(last(bot)).toMatch(/Rank minimum: vip/);
    });

    it('rank minimum referral tidak ada di daftar rank (bawaan gold belum dibuat): peringatan di menu', async () => {
      const bot = buildBot();
      await click(bot, 'admin_referral_settings');
      expect(last(bot)).toMatch(/tidak ada di daftar rank/);
    });

    it('rank minimum referral: rank yang tidak ada ditolak, nilai lama tetap', async () => {
      const bot = buildBot();
      await click(bot, 'admin_ref_min_rank_set_palsu');
      expect(await cfg('referral_min_rank')).toBeUndefined();
      const ans = bot.callsTo('answerCallbackQuery').at(-1).payload;
      expect(ans.text).toMatch(/tidak ditemukan/);
    });

    it('reward co-founder disimpan di bot_config', async () => {
      const bot = buildBot();
      await click(bot, 'admin_ref_reward_cofounder');
      await say(bot, '1.5');
      expect(await cfg('referral_cofounder_reward')).toBe('1.5');
      expect(last(bot)).toMatch(/Pengaturan Referral/);
    });

    it('tambah dan hapus co-founder', async () => {
      const bot = buildBot();
      await click(bot, 'admin_ref_add_cofounder');
      await say(bot, '999999');
      expect(last(bot)).toMatch(/tidak ditemukan/);
      await say(bot, String(TARGET));
      expect((await q('SELECT is_cofounder FROM users WHERE telegram_id = ?', [TARGET]))[0].is_cofounder).toBe(1);
      expect(last(bot)).toMatch(/Kelola Co-founder/);
      await click(bot, `admin_ref_remove_confirm_${TARGET}`);
      expect((await q('SELECT is_cofounder FROM users WHERE telegram_id = ?', [TARGET]))[0].is_cofounder).toBe(0);
    });
  });

  describe('cari user', () => {
    it('cari berdasarkan username lalu tampil hasil', async () => {
      const bot = buildBot();
      await click(bot, 'admin_search_user');
      await say(bot, 'x'.repeat(51));
      expect(last(bot)).toMatch(/terlalu panjang/);
      await say(bot, 'targ');
      expect(last(bot)).toMatch(/Hasil/);
      expect(last(bot)).toMatch(/1 user/);
    });
  });

  describe('ban / unban', () => {
    const rows = () => q('SELECT * FROM user_bans ORDER BY id');

    it('ban permanen: ID -> alasan -> konfirmasi -> user_bans terisi', async () => {
      const bot = buildBot();
      await click(bot, 'admin_ban_user');
      await say(bot, 'abc');
      expect(last(bot)).toMatch(/ID tidak valid/);
      await say(bot, '999999');
      expect(last(bot)).toMatch(/tidak ditemukan/);
      await say(bot, String(TARGET));
      expect(last(bot)).toMatch(/alasan ban/);
      await say(bot, 'spam _berulang_ *keras*');
      expect(last(bot)).toMatch(/spam/);
      expect(await rows()).toHaveLength(0); // belum dieksekusi

      const exec = bot.callsTo('sendMessage').at(-1).payload.reply_markup.inline_keyboard.flat().map((b) => b.callback_data).find((d) => d?.startsWith('admin_ban_exec_'));
      expect(exec).toBe(`admin_ban_exec_${TARGET}_permanent`);
      await click(bot, exec);
      const [b] = await rows();
      expect(b).toMatchObject({ ban_type: 'permanent', reason: 'spam _berulang_ *keras*', is_active: 1 });
      expect(String(b.user_id ?? b.telegram_id)).toBe(String(TARGET));
    });

    it('ban permanen lewat Skip Alasan', async () => {
      const bot = buildBot();
      await click(bot, 'admin_ban_user');
      await say(bot, String(TARGET));
      await click(bot, `admin_ban_skip_reason_${TARGET}_permanent`);
      await click(bot, `admin_ban_exec_${TARGET}_permanent`);
      expect((await rows())[0].reason).toBeNull();
    });

    it('ban sementara dengan durasi custom: validasi 0.5-8760 jam, expires_at terisi', async () => {
      const bot = buildBot();
      await click(bot, 'admin_tempban_user');
      await say(bot, String(TARGET));
      const btns = bot.callsTo('sendMessage').at(-1).payload.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(btns).toContain(`admin_tempban_custom_${TARGET}`);
      await click(bot, `admin_tempban_custom_${TARGET}`);
      await say(bot, '0.1');
      expect(last(bot)).toMatch(/0\.5 sampai 8760/);
      await say(bot, '2');
      await say(bot, '-');
      await click(bot, `admin_ban_exec_${TARGET}_temporary_2`);
      const [b] = await rows();
      expect(b.ban_type).toBe('temporary');
      expect(b.expires_at).not.toBeNull();
      const hours = (new Date(b.expires_at) - Date.now()) / 3600000;
      expect(hours).toBeGreaterThan(1.8);
      expect(hours).toBeLessThan(2.2);
    });

    it('cek status ban: tanpa ban dan dengan ban (ada tombol unban)', async () => {
      const bot = buildBot();
      await click(bot, 'admin_check_ban');
      await say(bot, String(TARGET));
      expect(last(bot)).toMatch(/Tidak di-ban/);

      await db.query("INSERT INTO user_bans (user_id, ban_type, reason, banned_by, is_active) VALUES (?, 'permanent', 'x', ?, 1)", [TARGET, ADMIN]).catch(async () =>
        db.query("INSERT INTO user_bans (telegram_id, ban_type, reason, banned_by, is_active) VALUES (?, 'permanent', 'x', ?, 1)", [TARGET, ADMIN]));
      await click(bot, 'admin_check_ban');
      await say(bot, String(TARGET));
      expect(last(bot)).toMatch(/Sedang di-ban/);
      const data = bot.callsTo('sendMessage').at(-1).payload.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(data).toContain(`admin_unban_exec_${TARGET}`);
    });

    it('unban: ID -> konfirmasi -> ban dicabut; user tanpa ban dikabari', async () => {
      const bot = buildBot();
      await click(bot, 'admin_unban_user');
      await say(bot, String(TARGET));
      expect(last(bot)).toMatch(/tidak sedang dalam status ban/);

      await Database.createBan(TARGET, 'permanent', 'x', null, ADMIN);
      expect(await Database.getActiveBan(TARGET)).not.toBeNull();
      await click(bot, 'admin_unban_user');
      await say(bot, String(TARGET));
      expect(last(bot)).toMatch(/Lanjutkan unban/);
      await click(bot, `admin_unban_exec_${TARGET}`);
      expect(await Database.getActiveBan(TARGET)).toBeFalsy();
    });
  });

  describe('Panel lain tidak rusak', () => {
    it('menu pengaturan, statistik, dan daftar user tampil tanpa error', async () => {
      const bot = buildBot();
      for (const a of ['admin_settings', 'admin_stats', 'admin_users', 'admin_list_users_0', 'admin_feature_flags', 'admin_rank_settings', 'admin_rank_limits', 'admin_rank_prices', 'admin_set_ratelimit', 'admin_referral_settings', 'admin_ad_settings', 'admin_ban', 'admin_banned_users_0', 'admin_new_users', 'admin_user_stats']) {
        bot.resetCalls();
        await click(bot, a);
        expect(bot.errors, a).toHaveLength(0);
        expect(bot.callsTo('editMessageText').length + bot.callsTo('sendMessage').length, a).toBeGreaterThan(0);
      }
    });

    it('/start admin tetap menampilkan panel', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('start', '', { userId: ADMIN }));
      expect(replies(bot)[0]).toMatch(/Admin Panel/);
    });
  });
});

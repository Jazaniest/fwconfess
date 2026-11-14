// Fitur P2: State input teks panel admin bot (ban, cari user, setelan, draf broadcast) kini hidup di sesi:
// kedaluwarsa 10 menit, dibatalkan oleh perintah "/..." dan alur teks lain, bertahan saat restart.
// Memakai setupBot() asli + MySQL test (sesi di bot_sessions); hanya Telegram yang di-stub.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { setupBot } from '../../src/bot.js';
import { FLOW_TTL_MS, adminInput } from '../../src/utils/flow-state.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { command, textMessage, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const ADMIN = Number(process.env.ADMIN_ID);
const OTHER = 222222;
const TABLES = [
  'users', 'confessions', 'anonymous_chats', 'hitme_requests', 'action_rate_limits', 'user_bans',
  'rank_confession_limits', 'bot_config', 'leaderboards', 'achievements', 'user_achievements', 'dagetan', 'daget_winners',
  'broadcasts', 'admin_logs', 'bot_sessions',
];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const boot = () => {
  const bot = createTestBot({ session: false });
  bot.app = setupBot(bot);
  return bot;
};
const say = (bot, text, userId = ADMIN) => sendUpdate(bot, textMessage(text, { userId }));
const click = (bot, data, userId = ADMIN) => sendUpdate(bot, callbackQuery(data, { userId }));
const cmd = (bot, name, userId = ADMIN) => sendUpdate(bot, command(name, '', { userId }));
const sessionOf = async (id = ADMIN) => {
  const rows = await q("SELECT data FROM bot_sessions WHERE scope = 'tg' AND session_key = ?", [`${id}:${id}`]);
  return rows[0] ? JSON.parse(rows[0].data) : null;
};
/** Semua teks yang dikirim/diedit bot sejak resetCalls(). */
const out = (bot) => bot.calls.map((c) => c.payload?.text ?? '').join('\n');
const later = (ms) => vi.setSystemTime(Date.now() + ms);

describe('state input admin di sesi', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 0);
    vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
    process.env.BROADCAST_DELAY_MS = '0';
    await resetDb(TABLES);
    await db.query("INSERT INTO rank_confession_limits (`rank`, max_count, is_active, hitme_max_count, showme_max_count) VALUES ('member', 5, 1, 1, 1)");
    await seedUser({ telegram_id: ADMIN, username: 'admin', gender: 'laki-laki', origin: 'Jakarta', rank: 'member' });
    await seedUser({ telegram_id: OTHER, username: 'alice', gender: 'perempuan', origin: 'Bandung', rank: 'member' });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    delete process.env.BROADCAST_DELAY_MS;
    await closeDb();
  });

  describe('input ban', () => {
    it('dalam batas waktu: teks diproses sebagai input (kontrol)', async () => {
      const bot = boot();
      await click(bot, 'admin_ban_user');
      bot.resetCalls();
      await say(bot, 'bukan-angka');
      expect(out(bot)).toMatch(/ID tidak valid/);
    });

    it('lewat 10 menit: kedaluwarsa, teks admin berikutnya TIDAK tertelan sebagai ID ban', async () => {
      const bot = boot();
      await click(bot, 'admin_ban_user');
      later(FLOW_TTL_MS + 1000);
      bot.resetCalls();
      await say(bot, '222222');
      expect(out(bot)).not.toMatch(/Info User|ID tidak valid|tidak ditemukan/);
      expect((await sessionOf())?.adminInput).toBeUndefined();
    });

    it('perintah "/..." membatalkan input admin yang tertinggal', async () => {
      const bot = boot();
      await click(bot, 'admin_ban_user');
      expect((await sessionOf()).adminInput.state.action).toBe('ban_user_id');
      await cmd(bot, 'start');
      expect((await sessionOf())?.adminInput).toBeUndefined();
      bot.resetCalls();
      await say(bot, '222222');
      expect(out(bot)).not.toMatch(/Info User|ID tidak valid/);
    });

    it('/cancel membatalkan dan membersihkan sesi', async () => {
      const bot = boot();
      await click(bot, 'admin_ban_user');
      await cmd(bot, 'cancel');
      expect(out(bot)).toMatch(/dibatalkan/i);
      expect(await sessionOf()).toBeNull();
    });

    it('admin memulai menfess saat input admin tertunda: menfess menang, input admin dibuang', async () => {
      const bot = boot();
      await click(bot, 'admin_ban_user');
      await click(bot, 'btn_confess');
      expect((await sessionOf())?.adminInput).toBeUndefined();
      await say(bot, 'menfess dari admin');
      const rows = await q('SELECT message_text FROM confessions WHERE telegram_id = ?', [ADMIN]);
      expect(rows.map((r) => r.message_text)).toEqual(['menfess dari admin']);
    });

    it('admin membuka input admin saat menfess tertunda: input admin menang, teks BUKAN menfess', async () => {
      const bot = boot();
      await click(bot, 'btn_confess');
      await click(bot, 'admin_ban_user');
      expect((await sessionOf())?.isWritingConfession).toBeUndefined();
      bot.resetCalls();
      await say(bot, 'halo');
      expect(out(bot)).toMatch(/ID tidak valid/);
      expect(await q('SELECT id FROM confessions WHERE telegram_id = ?', [ADMIN])).toHaveLength(0);
    });

    it('bertahan saat restart: langkah berikutnya tetap berjalan di bot baru', async () => {
      await click(boot(), 'admin_ban_user');
      const after = boot(); // restart
      await say(after, String(OTHER));
      expect(out(after)).toMatch(/Info User/);
      expect((await sessionOf()).adminInput.state.action).toBe('ban_reason');
    });

    it('non-admin tidak pernah mendapat state admin', async () => {
      const bot = boot();
      await click(bot, 'admin_ban_user', OTHER);
      expect((await sessionOf(OTHER))?.adminInput).toBeUndefined();
    });
  });

  describe('cari user', () => {
    it('hasil pencarian bisa dipaginasi dalam 10 menit, setelah itu "sesi pencarian habis"', async () => {
      const bot = boot();
      await click(bot, 'admin_search_user');
      await say(bot, 'alice');
      expect(out(bot)).toMatch(/alice/);

      later(5 * 60_000);
      bot.resetCalls();
      await click(bot, 'admin_search_results_0');
      expect(out(bot)).toMatch(/alice/);
      expect(out(bot)).not.toMatch(/Sesi pencarian habis/);

      later(FLOW_TTL_MS + 1000);
      bot.resetCalls();
      await click(bot, 'admin_search_results_0');
      expect(out(bot)).toMatch(/Sesi pencarian habis/);
    });

    it('state pencarian dibuang oleh perintah lain (tidak tersimpan selamanya)', async () => {
      const bot = boot();
      await click(bot, 'admin_search_user');
      await say(bot, 'alice');
      expect((await sessionOf()).adminInput.state.searchQuery).toBe('alice');
      await cmd(bot, 'start');
      expect((await sessionOf())?.adminInput).toBeUndefined();
    });

    it('bertahan saat restart: query diproses di bot baru', async () => {
      await click(boot(), 'admin_search_user');
      const after = boot();
      await say(after, 'alice');
      expect(out(after)).toMatch(/alice/);
    });
  });

  describe('draf broadcast', () => {
    const toTarget = async (bot) => {
      await click(bot, 'admin_broadcast_all');
      await click(bot, 'admin_bc_target_all');
    };

    it('draf tersimpan di sesi; perintah "/..." membatalkannya dan teks berikutnya bukan draf', async () => {
      const bot = boot();
      await toTarget(bot);
      expect((await sessionOf()).adminBroadcast.step).toBe('message');
      await cmd(bot, 'start');
      expect((await sessionOf())?.adminBroadcast).toBeUndefined();
      bot.resetCalls();
      await say(bot, 'ini pengumuman penting untuk semua');
      expect(out(bot)).not.toMatch(/Konfirmasi Broadcast/);
    });

    it('bertahan saat restart: pesan ditulis di bot baru sampai layar konfirmasi', async () => {
      await toTarget(boot());
      const after = boot();
      await say(after, 'ini pengumuman penting untuk semua');
      expect(out(after)).toMatch(/Konfirmasi Broadcast/);
      expect((await sessionOf()).adminBroadcast.step).toBe('confirm');

      const third = boot(); // restart lagi tepat sebelum menekan Kirim
      third.resetCalls();
      await click(third, 'admin_bc_confirm_no');
      expect((await sessionOf())?.adminBroadcast).toBeUndefined();
    });

    it('tombol Kirim setelah 10 menit: draf kedaluwarsa, tidak ada yang terkirim', async () => {
      const bot = boot();
      await toTarget(bot);
      await say(bot, 'ini pengumuman penting untuk semua');
      later(FLOW_TTL_MS + 1000);
      bot.resetCalls();
      await click(bot, 'admin_bc_confirm_yes');
      expect(out(bot)).toMatch(/Tidak ada broadcast yang menunggu konfirmasi/);
      expect(bot.callsTo('sendMessage').filter((c) => Number(c.payload.chat_id) === OTHER)).toHaveLength(0);
    });

    it('memulai input admin lain membuang draf broadcast (dan sebaliknya)', async () => {
      const bot = boot();
      await toTarget(bot);
      await click(bot, 'admin_ban_user');
      let s = await sessionOf();
      expect(s.adminBroadcast).toBeUndefined();
      expect(s.adminInput.state.action).toBe('ban_user_id');
      await toTarget(bot);
      s = await sessionOf();
      expect(s.adminInput).toBeUndefined();
      expect(s.adminBroadcast.step).toBe('message');
    });
  });

  describe('adminInput(ctx) (unit)', () => {
    it('antarmuka mirip Map; set memulai alur admin; get setelah TTL mengosongkan', () => {
      const ctx = { from: { id: 1 }, session: { isWritingConfession: true } };
      const input = adminInput(ctx);
      expect(input.has(1)).toBe(false);
      input.set(1, { action: 'x' });
      expect(ctx.session.isWritingConfession).toBeUndefined(); // alur lain dibatalkan
      expect(ctx.session.textFlow.name).toBe('admin');
      expect(input.get(1)).toEqual({ action: 'x' });
      expect(input.has(1)).toBe(true);
      later(FLOW_TTL_MS + 1);
      expect(input.get(1)).toBeUndefined();
      expect(ctx.session.adminInput).toBeUndefined();
      input.set(1, { action: 'y' });
      expect(input.delete(1)).toBe(true);
      expect(input.has(1)).toBe(false);
    });

    it('tanpa sesi: tidak melempar', () => {
      const input = adminInput({ from: { id: 1 } });
      expect(input.set(1, { a: 1 }).has(1)).toBe(false);
      expect(input.delete(1)).toBe(true);
    });
  });
});

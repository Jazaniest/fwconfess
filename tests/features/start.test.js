// Fitur P1: /start, menu utama, cek membership channel+grup, tombol Lihat Menfess, bantuan, /menfess gate,
// kode referral dari /start, tombol toggle referral/iklan di panel admin (admin.js). MySQL test, Telegram di-stub.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import startCommand from '../../src/commands/start.js';
import { configService } from '../../src/services/config.service.js';
import { createTestBot, sendUpdate, deferred } from '../helpers/bot.js';
import { command, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const U = 111111;
const ADMIN = Number(process.env.ADMIN_ID);
const CHANNEL = process.env.TARGET_CHANNEL_ID;
const GROUP = process.env.DISCUSSION_GROUP_ID;
const TABLES = ['users', 'confessions', 'bot_config'];
const q = async (sql, params = []) => (await db.query(sql, params))[0];
const same = (a, b) => String(a) === String(b);

// status per chat id: { [chatId]: 'member' | 'left' | ... | { status, is_member } | Error }
function buildBot(members = {}, responses = {}) {
  const bot = createTestBot({
    responses: {
      getChatMember: (p) => {
        const v = members[String(p.chat_id)] ?? 'member';
        if (v instanceof Error) throw v;
        const base = typeof v === 'string' ? { status: v } : v;
        return { ...base, user: { id: p.user_id, is_bot: false, first_name: 'T' } };
      },
      ...responses,
    },
  });
  bot.use((ctx, next) => { bot.lastSession = ctx.session; return next(); });
  bot.start_ = startCommand(bot);
  return bot;
}

const texts = (bot) => bot.callsTo('sendMessage').map((c) => c.payload.text);
const buttons = (call) => (call.payload.reply_markup?.inline_keyboard ?? []).flat();
const cbData = (call) => buttons(call).map((b) => b.callback_data).filter(Boolean);
const start = (bot, payload = '', userId = U, o = {}) => sendUpdate(bot, command('start', payload, { userId, ...o }));
const click = (bot, data, userId = U) => sendUpdate(bot, callbackQuery(data, { userId }));

describe('fitur /start & menu', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
    await seedUser({ telegram_id: U });
    configService.cache.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  describe('/start user biasa', () => {
    it('anggota channel+grup: menu utama dengan sapaan nama', async () => {
      const bot = buildBot();
      await start(bot);
      const [m] = bot.callsTo('sendMessage');
      expect(m.payload.text).toMatch(/Halo Tester/);
      expect(cbData(m)).toEqual(['btn_confess', 'btn_profile', 'btn_view', 'btn_daget', 'btn_donasi', 'btn_saldo', 'btn_help']);
    });

    it('tombol fitur opsional mengikuti saklar dari panel admin, tanpa restart', async () => {
      const bot = buildBot();
      await start(bot);
      const before = cbData(bot.callsTo('sendMessage')[0]);
      for (const cb of ['btn_leaderboard', 'btn_referral', 'btn_watch_ad']) expect(before).not.toContain(cb);

      for (const k of ['feature_leaderboard_enabled', 'feature_referral_enabled', 'feature_watch_ad_enabled']) {
        await configService.set(k, '1');
      }
      bot.resetCalls();
      await start(bot);
      const after = cbData(bot.callsTo('sendMessage')[0]);
      for (const cb of ['btn_leaderboard', 'btn_referral', 'btn_watch_ad']) expect(after).toContain(cb);
      expect(after.at(-1)).toBe('btn_help');
    });

    it('tombol Upgrade Rank hanya muncul bila rank_system_enabled = 1', async () => {
      const bot = buildBot();
      await db.query("INSERT INTO bot_config (`key`, `value`) VALUES ('rank_system_enabled', '1')");
      await start(bot);
      expect(cbData(bot.callsTo('sendMessage')[0])).toContain('show_rank_menu');
    });

    it('bukan anggota channel: tombol Join Channel, tanpa menu', async () => {
      const bot = buildBot({ [CHANNEL]: 'left' });
      await start(bot);
      const m = bot.callsTo('sendMessage')[0];
      expect(m.payload.text).toMatch(/Channel: Belum bergabung/);
      expect(m.payload.text).toMatch(/Grup Diskusi: ✅/);
      expect(buttons(m).map((b) => b.text)).toEqual(['📣 Join Channel', '🔄 Cek Keanggotaan']);
      expect(cbData(m)).toEqual(['check_membership']);
    });

    it('bukan anggota grup: tombol Join Grup', async () => {
      const bot = buildBot({ [GROUP]: 'kicked' });
      await start(bot);
      const m = bot.callsTo('sendMessage')[0];
      expect(m.payload.text).toMatch(/Channel: ✅/);
      expect(buttons(m).map((b) => b.text)).toContain('💬 Join Grup');
    });

    it('keduanya belum: dua tombol join', async () => {
      const bot = buildBot({ [CHANNEL]: 'left', [GROUP]: 'left' });
      await start(bot);
      expect(buttons(bot.callsTo('sendMessage')[0]).map((b) => b.text)).toEqual(['📣 Join Channel', '💬 Join Grup', '🔄 Cek Keanggotaan']);
    });

    it('status administrator/creator dihitung anggota', async () => {
      const bot = buildBot({ [CHANNEL]: 'administrator', [GROUP]: 'creator' });
      await start(bot);
      expect(texts(bot)[0]).toMatch(/Halo/);
    });

    it('restricted yang MASIH anggota (is_member=true) lolos; restricted yang sudah keluar (is_member=false) tidak', async () => {
      let bot = buildBot({ [CHANNEL]: { status: 'restricted', is_member: true } });
      await start(bot);
      expect(texts(bot)[0]).toMatch(/Halo/);

      bot = buildBot({ [CHANNEL]: { status: 'restricted', is_member: false } });
      await start(bot);
      expect(texts(bot)[0]).toMatch(/Channel: Belum bergabung/);
    });

    it('API Telegram error saat cek (bot bukan admin channel, dll.): fail closed -> diminta join', async () => {
      const bot = buildBot({ [CHANNEL]: new Error('Bad Request: chat not found') });
      await start(bot);
      // Tetap fail closed (tanpa menu), tetapi pesannya tidak menuduh user "belum bergabung".
      expect(texts(bot)[0]).toMatch(/belum bisa memastikan keanggotaan/);
      expect(texts(bot).join()).not.toMatch(/Halo/);
    });

    it('/start di grup: ditolak, tidak membuka menu', async () => {
      const bot = buildBot();
      await start(bot, '', U, { chatType: 'supergroup' });
      expect(texts(bot)[0]).toMatch(/chat pribadi/);
      expect(texts(bot).join()).not.toMatch(/Halo/);
    });
  });

  describe('/start admin', () => {
    it('admin langsung ke Admin Panel (tanpa cek membership), newline asli (bukan "\\n" literal)', async () => {
      const bot = buildBot({ [CHANNEL]: 'left', [GROUP]: 'left' });
      await start(bot, '', ADMIN);
      const m = bot.callsTo('sendMessage')[0];
      expect(m.payload.text).toMatch(/Admin Panel/);
      expect(m.payload.text).not.toContain('\\n');
      expect(m.payload.text).toContain('\n\n');
      expect(cbData(m)).toContain('admin_stats');
    });

    it('nama admin dengan karakter Markdown tidak merusak panel', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('start', '', { userId: ADMIN, from: { first_name: 'Ad_min*`[x' } }));
      expect(bot.callsTo('sendMessage')[0].payload.text).toContain('Adminx');
    });

    it('admin di grup: Admin Panel TIDAK ditampilkan di chat umum', async () => {
      const bot = buildBot();
      await start(bot, '', ADMIN, { chatType: 'supergroup' });
      expect(texts(bot).join()).not.toMatch(/Admin Panel/);
    });
  });

  describe('kode referral dari /start', () => {
    const referrer = async (bot) => bot.lastSession?.referrerId;

    it.each([['222222', 222222], ['  333333 ', 333333]])('payload %j -> referrerId %i', async (payload, expected) => {
      const bot = buildBot();
      await start(bot, payload);
      expect(await referrer(bot)).toBe(expected);
    });

    it.each([['123abc'], ['1e3'], ['-5'], ['0'], ['abc'], ['12.5'], ['1234567890123456'], [String(U)]])('payload %j diabaikan', async (payload) => {
      const bot = buildBot();
      await start(bot, payload);
      expect(await referrer(bot)).toBeUndefined();
    });
  });

  describe('check_membership', () => {
    it('masih belum bergabung: pesan diedit, tanpa menu', async () => {
      const bot = buildBot({ [CHANNEL]: 'left' });
      await click(bot, 'check_membership');
      expect(bot.callsTo('editMessageText')[0].payload.text).toMatch(/Belum bergabung/);
      expect(texts(bot)).toHaveLength(0);
    });

    it('sudah bergabung: pesan sukses lalu menu utama setelah 1,5 detik', async () => {
      const bot = buildBot();
      await click(bot, 'check_membership');
      expect(bot.callsTo('editMessageText')[0].payload.text).toMatch(/berhasil diverifikasi/);
      expect(texts(bot)).toHaveLength(0);
      await vi.waitFor(() => expect(texts(bot)[0]).toMatch(/Halo/), { timeout: 4000, interval: 100 });
    });

    it('menu gagal tampil di timer: tidak jadi unhandled rejection', async () => {
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        const bot = createTestBot({
          responses: {
            sendMessage: () => { throw new Error('boom'); },
            getChatMember: (p) => ({ status: 'member', user: { id: p.user_id, is_bot: false, first_name: 'T' } }),
          },
        });
        startCommand(bot);
        await click(bot, 'check_membership');
        await new Promise((r) => setTimeout(r, 1900)); // timer 1,5 detik di kode
        await new Promise((r) => setImmediate(r));
        expect(unhandled).not.toHaveBeenCalled();
      } finally {
        process.off('unhandledRejection', unhandled);
      }
    });
  });

  describe('Lihat Menfess (btn_view)', () => {
    it('belum ada menfess: pesan kosong + tombol menu', async () => {
      const bot = buildBot();
      await click(bot, 'btn_view');
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
      const m = bot.callsTo('sendMessage')[0];
      expect(m.payload.text).toMatch(/belum punya menfess/);
      expect(cbData(m)).toEqual(['back_to_main']);
    });

    it('menampilkan maks 5 terbaru yang published, terpotong 80 karakter, dengan link channel', async () => {
      for (let i = 1; i <= 7; i++) {
        await db.query(
          "INSERT INTO confessions (telegram_id, message_text, status, channel_message_id, created_at) VALUES (?, ?, 'published', ?, NOW() - INTERVAL ? HOUR)",
          [U, `pesan ke-${i} ${'x'.repeat(100)}`, 9000 + i, i]
        );
      }
      await db.query("INSERT INTO confessions (telegram_id, message_text, status) VALUES (?, 'GAGAL', 'failed')", [U]);
      await seedUser({ telegram_id: 222222, username: 'lain' });
      await db.query("INSERT INTO confessions (telegram_id, message_text, status) VALUES (222222, 'MILIK ORANG LAIN', 'published')");

      const bot = buildBot();
      await click(bot, 'btn_view');
      const t = texts(bot)[0];
      expect(t).toMatch(/5 menfess terakhir/);
      expect(t).toContain('pesan ke-1 ');
      expect(t).toContain('pesan ke-5 ');
      expect(t).not.toContain('pesan ke-6 ');
      expect(t).not.toContain('GAGAL');
      expect(t).not.toContain('MILIK ORANG LAIN');
      expect(t).toContain('…');
      expect(t).toContain('https://t.me/c/1000000001/9001');
      expect(bot.callsTo('sendMessage')[0].payload.parse_mode).toBeUndefined();
    });

    it('teks dengan karakter Markdown/baris baru tampil aman', async () => {
      await db.query("INSERT INTO confessions (telegram_id, message_text, status) VALUES (?, ?, 'published')", [U, 'baris1\n\n_miring_ *tebal* `kode`']);
      const bot = buildBot();
      await click(bot, 'btn_view');
      expect(texts(bot)[0]).toContain('baris1 _miring_ *tebal* `kode`');
    });
  });

  describe('bantuan & navigasi', () => {
    it('btn_help dan setiap topik bantuan mengedit pesan; kembali ke daftar bantuan', async () => {
      const bot = buildBot();
      await click(bot, 'btn_help');
      expect(bot.callsTo('editMessageText')[0].payload.text).toMatch(/Bantuan FWB Confess Bot/);
      for (const a of ['help_menfess', 'help_chat', 'help_rules', 'help_commands', 'help_privacy']) {
        bot.resetCalls();
        await click(bot, a);
        const e = bot.callsTo('editMessageText')[0].payload;
        expect(e.text.length).toBeGreaterThan(20);
        expect(e.reply_markup.inline_keyboard[0][0].callback_data).toBe('btn_help');
      }
    });

    it('bantuan Daftar Perintah hanya menyebut perintah fitur yang aktif', async () => {
      const bot = buildBot();
      await click(bot, 'help_commands');
      expect(bot.callsTo('editMessageText')[0].payload.text).not.toContain('/ajakteman');
      await configService.set('feature_referral_enabled', '1');
      bot.resetCalls();
      await click(bot, 'help_commands');
      expect(bot.callsTo('editMessageText')[0].payload.text).toContain('/ajakteman');
    });

    it('/rules dan /privacy menjawab teks', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('rules'));
      await sendUpdate(bot, command('privacy'));
      expect(texts(bot)[0]).toMatch(/Aturan Perilaku/);
      expect(texts(bot)[1]).toMatch(/Pemberitahuan Privasi/);
    });

    it('back_to_main menghapus pesan lama lalu menampilkan menu', async () => {
      const bot = buildBot();
      await click(bot, 'back_to_main');
      expect(bot.callsTo('deleteMessage')).toHaveLength(1);
      expect(texts(bot)[0]).toMatch(/Halo/);
    });

    it('back_to_main: menu baru dikirim bersamaan dengan penghapusan pesan lama (tidak menunggu)', async () => {
      const gate = deferred();
      const bot = buildBot({}, { deleteMessage: () => gate.promise });
      const done = click(bot, 'back_to_main');
      try {
        await vi.waitFor(() => expect(texts(bot)).toHaveLength(1), { timeout: 2000, interval: 20 });
        expect(texts(bot)[0]).toMatch(/Halo/);
      } finally {
        gate.resolve(true);
        await done;
      }
    });

    it('back_to_main: penghapusan gagal (pesan sudah hilang) tidak menggagalkan menu', async () => {
      const bot = buildBot({}, { deleteMessage: () => { throw new Error('Bad Request: message to delete not found'); } });
      await click(bot, 'back_to_main');
      expect(texts(bot)[0]).toMatch(/Halo/);
    });

    it('/menfess: anggota dapat tombol Tulis Menfess; non-anggota diminta join', async () => {
      let bot = buildBot();
      await sendUpdate(bot, command('menfess'));
      expect(cbData(bot.callsTo('sendMessage')[0])).toEqual(['btn_confess']);

      bot = buildBot({ [GROUP]: 'left' });
      await sendUpdate(bot, command('menfess'));
      expect(texts(bot)[0]).toMatch(/harus bergabung/);
    });

    it('/menfess di grup ditolak', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('menfess', '', { chatType: 'supergroup' }));
      expect(texts(bot)[0]).toMatch(/chat pribadi/);
    });
  });

  describe('admin: toggle referral & iklan (admin.js)', () => {
    const flag = async (key) => (await q('SELECT `value` FROM bot_config WHERE `key` = ?', [key]))[0]?.value;

    it('toggle referral: nilai di DB bergantian 1/0, tanpa ReferenceError, callback dijawab sekali', async () => {
      const bot = buildBot();
      await click(bot, 'admin_ref_toggle_feature', ADMIN);
      expect(bot.errors).toHaveLength(0);
      expect(await flag('feature_referral_enabled')).toBe('1');
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
      await click(bot, 'admin_ref_toggle_feature', ADMIN);
      expect(await flag('feature_referral_enabled')).toBe('0');
    });

    it('toggle iklan: DB bergantian', async () => {
      const bot = buildBot();
      await click(bot, 'admin_ad_toggle_feature', ADMIN);
      expect(await flag('feature_watch_ad_enabled')).toBe('1');
      expect(bot.errors).toHaveLength(0);
    });

    it('non-admin ditolak, DB tidak berubah', async () => {
      const bot = buildBot();
      await click(bot, 'admin_ref_toggle_feature', U);
      await click(bot, 'admin_ad_toggle_feature', U);
      expect(await flag('feature_referral_enabled')).toBeUndefined();
      expect(await flag('feature_watch_ad_enabled')).toBeUndefined();
    });
  });
});

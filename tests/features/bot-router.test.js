// Fitur P1: rakitan bot (src/bot.js setupBot) - urutan middleware (maintenance, ban, badge) dan
// router teks global (chat anonim > registrasi > menfess > daget > edit origin).
// Memakai setupBot() asli (semua command terdaftar) + MySQL test; hanya Telegram yang di-stub.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { setupBot, NO_FLOW_HINT } from '../../src/bot.js';
import { configService } from '../../src/services/config.service.js';
import { isAdmin } from '../../src/middleware/admin-auth.js';
import * as BanRepo from '../../src/repositories/ban.repo.js';
import { badgeEnforcer } from '../../src/middleware/badge-enforcer.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { command, textMessage, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const A = 111111; // pemilik menfess (confessor)
const B = 222222; // hitter
const OUTSIDER = 333333;
const ADMIN = 999000;
const GROUP = Number(process.env.DISCUSSION_GROUP_ID);
const TABLES = [
  'users', 'confessions', 'anonymous_chats', 'hitme_requests', 'action_rate_limits', 'user_bans',
  'rank_confession_limits', 'bot_config', 'leaderboards', 'achievements', 'user_achievements', 'user_badges',
  'dagetan', 'daget_winners', 'bot_sessions', // setupBot() menyinkronkan scheduler daget dari tabel ini; sesi bot di MySQL
];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const same = (a, b) => String(a) === String(b);

function buildBot(opts = {}) {
  const bot = createTestBot({ session: false, ...opts });
  bot.app = setupBot(bot);
  return bot;
}
const to = (bot, id) => bot.callsTo('sendMessage').filter((c) => same(c.payload.chat_id, id));
const texts = (bot, id) => to(bot, id).map((c) => c.payload.text);
const say = (bot, text, userId = A, o = {}) => sendUpdate(bot, textMessage(text, { userId, ...o }));
const click = (bot, data, userId = A, o = {}) => sendUpdate(bot, callbackQuery(data, { userId, ...o }));
const DEFAULT_MSG = 'Bot sedang dalam perbaikan.';
const setMaintenance = async (on, msg = DEFAULT_MSG) => {
  await configService.set('maintenance_mode_enabled', on ? '1' : '0');
  await configService.set('maintenance_mode_message', msg);
};
const ban = (userId) => BanRepo.createBan(userId, 'permanent', 'spam', null, ADMIN);

describe('rakitan bot: middleware + router teks', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 0); // job cleanup hit me
    process.env.ADMIN_ID = String(ADMIN);
    await resetDb(TABLES);
    await configService.init();
    await setMaintenance(false);
    await db.query("INSERT INTO rank_confession_limits (`rank`, max_count, is_active, hitme_max_count, showme_max_count) VALUES ('member', 3, 1, 1, 1)");
    await seedUser({ telegram_id: A, username: 'alice', gender: 'perempuan', origin: 'Bandung', rank: 'member' });
    await seedUser({ telegram_id: B, username: 'bob', gender: 'laki-laki', origin: 'Medan', rank: 'member' });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    delete process.env.ADMIN_ID;
    await setMaintenance(false);
    await closeDb();
  });

  describe('isAdmin', () => {
    it('id admin benar, id lain salah', () => {
      expect(isAdmin(ADMIN)).toBe(true);
      expect(isAdmin(String(ADMIN))).toBe(true);
      expect(isAdmin(A)).toBe(false);
    });
    it('update tanpa pengirim (undefined/null) tidak melempar', () => {
      expect(isAdmin(undefined)).toBe(false);
      expect(isAdmin(null)).toBe(false);
    });
    it('ADMIN_ID tidak diset: semua false', () => {
      delete process.env.ADMIN_ID;
      expect(isAdmin(ADMIN)).toBe(false);
      process.env.ADMIN_ID = String(ADMIN);
    });
  });

  describe('router teks', () => {
    it('teks biasa tanpa state apa pun: tanpa error, hanya dibalas petunjuk /start', async () => {
      const bot = buildBot();
      await say(bot, 'halo bot');
      expect(bot.errors).toHaveLength(0);
      expect(texts(bot, A)).toEqual([NO_FLOW_HINT]);
      expect(bot.callsTo('sendMessage')).toHaveLength(1);
    });

    it('registrasi lewat bot lengkap: /register -> gender -> asal -> tersimpan', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('register', '', { userId: OUTSIDER }));
      await click(bot, 'gender_male', OUTSIDER);
      await say(bot, 'Jakarta', OUTSIDER);
      const [u] = await q('SELECT gender, origin FROM users WHERE telegram_id = ?', [OUTSIDER]);
      expect(u.origin).toBe('Jakarta');
      expect(u.gender).toBe('male');
    });

    it('menfess lewat bot lengkap: btn_confess -> teks -> tersimpan & terkirim ke channel', async () => {
      const bot = buildBot();
      await click(bot, 'btn_confess', A);
      await say(bot, 'ini rahasia saya', A);
      const rows = await q('SELECT message_text, status FROM confessions WHERE telegram_id = ?', [A]);
      expect(rows).toHaveLength(1);
      expect(rows[0].status).toBe('published');
      expect(to(bot, process.env.TARGET_CHANNEL_ID)).toHaveLength(1);
    });

    it('edit origin: edit_origin -> teks -> users.origin berubah; "-" mengosongkan', async () => {
      const bot = buildBot();
      await click(bot, 'edit_origin', A);
      await say(bot, 'Surabaya', A);
      expect((await q('SELECT origin FROM users WHERE telegram_id = ?', [A]))[0].origin).toBe('Surabaya');
      expect(texts(bot, A).at(-1)).toMatch(/Origin berhasil diubah ke Surabaya/);

      await click(bot, 'edit_origin', A);
      await say(bot, '-', A);
      expect((await q('SELECT origin FROM users WHERE telegram_id = ?', [A]))[0].origin).toBeNull();
    });

    it('edit origin hanya untuk user yang menekan tombol', async () => {
      const bot = buildBot();
      await click(bot, 'edit_origin', A);
      await say(bot, 'Bogor', B);
      expect((await q('SELECT origin FROM users WHERE telegram_id = ?', [B]))[0].origin).toBe('Medan');
      expect(texts(bot, A)).toHaveLength(1); // hanya prompt edit_origin untuk A
      expect(texts(bot, B)).toEqual([NO_FLOW_HINT]); // B tidak sedang mengedit: teksnya hanya dibalas petunjuk
    });

    it('teks diproses sekali saja (edit origin tidak membalas dobel)', async () => {
      const bot = buildBot();
      await click(bot, 'edit_origin', A);
      bot.resetCalls();
      await say(bot, 'Malang', A);
      expect(bot.callsTo('sendMessage')).toHaveLength(1);
    });
  });

  describe('chat anonim di router', () => {
    let chatId;
    beforeEach(async () => {
      const [conf] = await db.query("INSERT INTO confessions (telegram_id, message_text, status, channel_message_id) VALUES (?, 'x', 'published', 7001)", [A]);
      const [res] = await db.query(
        "INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status, last_message_at) VALUES (?, ?, ?, 'active', NOW())",
        [conf.insertId, A, B]
      );
      chatId = res.insertId;
    });

    it('teks dari hitter diteruskan ke pemilik menfess (bukan diproses fitur lain)', async () => {
      const bot = buildBot();
      await say(bot, 'halo dari hitter', B);
      expect(texts(bot, A).some((t) => t.includes('halo dari hitter'))).toBe(true);
      expect(bot.errors).toHaveLength(0);
    });

    it('teks dari pemilik diteruskan ke hitter', async () => {
      const bot = buildBot();
      await say(bot, 'balasan pemilik', A);
      expect(texts(bot, B).some((t) => t.includes('balasan pemilik'))).toBe(true);
    });

    it('chat aktif menang atas state menfess pending (teks tidak jadi menfess)', async () => {
      const bot = buildBot();
      await click(bot, 'btn_confess', B);
      bot.resetCalls();
      await say(bot, 'ini seharusnya ke pemilik', B);
      expect(await q('SELECT * FROM confessions WHERE telegram_id = ?', [B])).toHaveLength(0);
      expect(texts(bot, A).some((t) => t.includes('ini seharusnya ke pemilik'))).toBe(true);
    });

    it('teks di grup dari user yang sedang chat TIDAK diteruskan ke lawan', async () => {
      const bot = buildBot();
      await say(bot, 'obrolan grup biasa', B, { chatType: 'supergroup', chatId: GROUP });
      expect(to(bot, A)).toHaveLength(0);
    });

    it('perintah "/xyz" tidak diteruskan ke lawan chat', async () => {
      const bot = buildBot();
      await say(bot, '/perintahtakdikenal', B);
      expect(to(bot, A)).toHaveLength(0);
    });

    it('/endchat mengakhiri sesi dan teks berikutnya tidak diteruskan lagi', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('endchat', '', { userId: B }));
      expect((await q('SELECT status FROM anonymous_chats WHERE id = ?', [chatId]))[0].status).toBe('ended');
      bot.resetCalls();
      await say(bot, 'masih ada?', B);
      expect(to(bot, A)).toHaveLength(0);
    });

    it('user di luar chat tidak ikut terteruskan', async () => {
      const bot = buildBot();
      await say(bot, 'saya orang lain', OUTSIDER);
      // tidak diteruskan ke siapa pun: satu-satunya kiriman adalah petunjuk untuk si pengirim sendiri
      expect(bot.callsTo('sendMessage').map((c) => [c.payload.chat_id, c.payload.text])).toEqual([[OUTSIDER, NO_FLOW_HINT]]);
    });
  });

  describe('maintenance', () => {
    it('aktif: user biasa di chat pribadi dapat pesan default, handler tidak jalan', async () => {
      await setMaintenance(true);
      const bot = buildBot();
      await sendUpdate(bot, command('start', '', { userId: A }));
      expect(texts(bot, A)).toEqual(['Bot sedang dalam perbaikan.']);
    });

    it('pesan kustom dipakai', async () => {
      await setMaintenance(true, 'Balik jam 5 ya');
      const bot = buildBot();
      await say(bot, 'halo', A);
      expect(texts(bot, A)).toEqual(['Balik jam 5 ya']);
    });

    it('tombol: dijawab alert, bukan pesan baru', async () => {
      await setMaintenance(true);
      const bot = buildBot();
      await click(bot, 'btn_confess', A);
      const ans = bot.callsTo('answerCallbackQuery');
      expect(ans).toHaveLength(1);
      expect(ans[0].payload.text).toBe('Bot sedang dalam perbaikan.');
      expect(ans[0].payload.show_alert).toBe(true);
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('admin tetap dilayani', async () => {
      await setMaintenance(true);
      const bot = buildBot();
      await sendUpdate(bot, command('start', '', { userId: ADMIN }));
      expect(texts(bot, ADMIN).join(' ')).not.toMatch(/perbaikan/);
      expect(bot.callsTo('sendMessage').length).toBeGreaterThan(0);
    });

    it('di grup: pesan anggota diabaikan diam-diam (tidak membalas di grup)', async () => {
      await setMaintenance(true);
      const bot = buildBot();
      await say(bot, 'ngobrol di grup', A, { chatType: 'supergroup', chatId: GROUP });
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('gagal membalas (user blokir bot): tidak melempar', async () => {
      await setMaintenance(true);
      const bot = buildBot({ responses: { sendMessage: () => { throw Object.assign(new Error('Forbidden'), { code: 403 }); } } });
      await say(bot, 'halo', A);
      expect(bot.errors).toHaveLength(0);
    });

    it('update tanpa pengirim (channel_post) saat maintenance: tidak melempar', async () => {
      await setMaintenance(true);
      const bot = buildBot();
      await sendUpdate(bot, {
        update_id: 1,
        channel_post: { message_id: 1, date: 0, chat: { id: -100123, type: 'channel', title: 'C' }, text: 'post' },
      });
      expect(bot.errors).toHaveLength(0);
    });

    it('nonaktif lagi: kembali normal', async () => {
      await setMaintenance(true);
      await setMaintenance(false);
      const bot = buildBot();
      await sendUpdate(bot, command('start', '', { userId: A }));
      expect(texts(bot, A).join(' ')).not.toMatch(/perbaikan/);
    });
  });

  describe('ban di rakitan penuh', () => {
    it('user di-ban: /start ditolak, teks menfess tidak diproses', async () => {
      await ban(A);
      const bot = buildBot();
      await sendUpdate(bot, command('start', '', { userId: A }));
      expect(texts(bot, A)[0]).toMatch(/Akses Ditolak/);
      await click(bot, 'btn_confess', A);
      await say(bot, 'tetap mau kirim', A);
      expect(await q('SELECT * FROM confessions WHERE telegram_id = ?', [A])).toHaveLength(0);
    });

    it('ban tidak berlaku untuk user lain', async () => {
      await ban(A);
      const bot = buildBot();
      await click(bot, 'btn_confess', B);
      await say(bot, 'halo dari bob', B);
      expect(await q('SELECT * FROM confessions WHERE telegram_id = ?', [B])).toHaveLength(1);
    });
  });

  describe('badge enforcer (grup)', () => {
    const inGroup = (bot, userId = A) => say(bot, 'halo grup', userId, { chatType: 'supergroup', chatId: GROUP });
    const memberWithTitle = (title) => ({
      getChatMember: (p) => ({ status: 'administrator', custom_title: title, user: { id: p.user_id, is_bot: false, first_name: 'T' } }),
    });

    it('chat pribadi: tidak query/panggil API badge', async () => {
      const bot = buildBot();
      await say(bot, 'halo', A);
      expect(bot.callsTo('getChatMember')).toHaveLength(0);
    });

    it('grup + badge aktif + title beda: title diset', async () => {
      await db.query("INSERT INTO user_badges (user_id, badge_title, badge_icon, expires_at) VALUES (?, 'Juara', '🏆', NOW() + INTERVAL 1 DAY)", [A]);
      const bot = buildBot({ responses: memberWithTitle('') });
      await inGroup(bot);
      const set = bot.callsTo('setChatAdministratorCustomTitle');
      expect(set).toHaveLength(1);
      expect(set[0].payload.custom_title).toBe('🏆 Juara');
    });

    it('title sudah sama: tidak memanggil API ubah title', async () => {
      await db.query("INSERT INTO user_badges (user_id, badge_title, badge_icon, expires_at) VALUES (?, 'Juara', '🏆', NOW() + INTERVAL 1 DAY)", [A]);
      const bot = buildBot({ responses: memberWithTitle('🏆 Juara') });
      await inGroup(bot);
      expect(bot.callsTo('setChatAdministratorCustomTitle')).toHaveLength(0);
    });

    it('badge kedaluwarsa + masih ada title: title dihapus', async () => {
      await db.query("INSERT INTO user_badges (user_id, badge_title, badge_icon, expires_at) VALUES (?, 'Juara', '🏆', NOW() - INTERVAL 1 DAY)", [A]);
      const bot = buildBot({ responses: memberWithTitle('🏆 Juara') });
      await inGroup(bot);
      const set = bot.callsTo('setChatAdministratorCustomTitle');
      expect(set).toHaveLength(1);
      expect(set[0].payload.custom_title).toBe('');
    });

    it('tanpa badge dan tanpa title: tidak ada panggilan ubah', async () => {
      const bot = buildBot({ responses: memberWithTitle(undefined) });
      await inGroup(bot);
      expect(bot.callsTo('setChatAdministratorCustomTitle')).toHaveLength(0);
    });

    it('API menolak (bukan admin / 400): error ditelan, update tetap diproses', async () => {
      await db.query("INSERT INTO user_badges (user_id, badge_title, badge_icon, expires_at) VALUES (?, 'Juara', '🏆', NOW() + INTERVAL 1 DAY)", [A]);
      const bot = buildBot({
        responses: {
          getChatMember: () => { throw Object.assign(new Error('Bad Request: user is not an administrator'), { code: 400 }); },
        },
      });
      await inGroup(bot);
      expect(bot.errors).toHaveLength(0);
      expect(console.error).not.toHaveBeenCalled();
    });

    it('error tak terduga dicatat tapi update tetap lanjut', async () => {
      const bot = buildBot({ responses: { getChatMember: () => { throw Object.assign(new Error('boom'), { code: 500 }); } } });
      await inGroup(bot);
      expect(bot.errors).toHaveLength(0);
      expect(console.error).toHaveBeenCalled();
    });

    describe('cache per user (hemat 1 panggilan Telegram per pesan grup)', () => {
      it('pesan berikutnya dari user yang sama tidak memeriksa ulang', async () => {
        const bot = buildBot({ responses: memberWithTitle('') });
        await inGroup(bot);
        await inGroup(bot);
        await inGroup(bot);
        expect(bot.callsTo('getChatMember')).toHaveLength(1);
      });

      it('user lain tetap diperiksa sendiri-sendiri', async () => {
        const bot = buildBot({ responses: memberWithTitle('') });
        await inGroup(bot, A);
        await inGroup(bot, B);
        await inGroup(bot, A);
        expect(bot.callsTo('getChatMember').map((c) => c.payload.user_id)).toEqual([A, B]);
      });

      it('pemeriksaan yang gagal (bot bukan admin) juga tidak diulang tiap pesan', async () => {
        const bot = buildBot({
          responses: {
            getChatMember: () => { throw Object.assign(new Error('Bad Request: not enough rights'), { code: 400 }); },
          },
        });
        await inGroup(bot);
        await inGroup(bot);
        expect(bot.callsTo('getChatMember')).toHaveLength(1);
      });

      it('setelah masa cache lewat diperiksa lagi: badge baru/kedaluwarsa tetap diterapkan', async () => {
        let t = 1_000_000;
        const bot = createTestBot({ session: false, responses: memberWithTitle('') });
        bot.use(badgeEnforcer({ ttlMs: 60_000, now: () => t }));
        const msg = () => sendUpdate(bot, textMessage('halo grup', { userId: A, chatType: 'supergroup', chatId: GROUP }));

        await msg();
        expect(bot.callsTo('setChatAdministratorCustomTitle')).toHaveLength(0); // belum punya badge

        await db.query("INSERT INTO user_badges (user_id, badge_title, badge_icon, expires_at) VALUES (?, 'Juara', '🏆', NOW() + INTERVAL 1 DAY)", [A]);
        t += 59_000;
        await msg();
        expect(bot.callsTo('getChatMember')).toHaveLength(1); // masih dalam masa cache

        t += 2_000;
        await msg();
        expect(bot.callsTo('getChatMember')).toHaveLength(2);
        expect(bot.callsTo('setChatAdministratorCustomTitle').at(-1).payload.custom_title).toBe('🏆 Juara');
      });
    });
  });

  describe('callback tanpa pemilik di grup', () => {
    it('klik tombol di grup tidak memicu badge (hanya pesan teks)', async () => {
      const bot = buildBot();
      await click(bot, 'noop_unknown', A, { chatType: 'supergroup', chatId: GROUP });
      expect(bot.callsTo('getChatMember')).toHaveLength(0);
    });
  });
});

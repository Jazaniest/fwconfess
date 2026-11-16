// Fitur P1: Router teks global (src/bot.js) - prioritas antar alur input teks, state basi, dan pembatalan.
// Memakai setupBot() asli (semua command terdaftar) + MySQL test; hanya Telegram yang di-stub.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { setupBot, NO_FLOW_HINT } from '../../src/bot.js';
import { FLOW_TTL_MS, expireStaleFlow, clearTextFlows, startFlow } from '../../src/utils/flow-state.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { command, textMessage, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const ADMIN = Number(process.env.ADMIN_ID);
const A = 111111;
const B = 222222;
const NEW = 333333; // belum terdaftar
const CHANNEL = process.env.TARGET_CHANNEL_ID;
const TABLES = [
  'users', 'confessions', 'anonymous_chats', 'hitme_requests', 'action_rate_limits', 'user_bans',
  'rank_confession_limits', 'bot_config', 'leaderboards', 'achievements', 'user_achievements', 'dagetan', 'daget_winners',
  'bot_sessions',
];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const same = (a, b) => String(a) === String(b);
// Sesi bot disimpan di MySQL (bot_sessions); kuncinya "userId:chatId" (chat privat: sama).
const sessionOf = async (id) => {
  const rows = await q("SELECT data FROM bot_sessions WHERE scope = 'tg' AND session_key = ?", [`${id}:${id}`]);
  return rows[0] ? JSON.parse(rows[0].data) : null;
};
const editingOrigin = async (id) => (await sessionOf(id))?.originEdit === true;

function buildBot() {
  const bot = createTestBot({ session: false });
  bot.app = setupBot(bot);
  return bot;
}
const say = (bot, text, userId = A, o = {}) => sendUpdate(bot, textMessage(text, { userId, ...o }));
const click = (bot, data, userId = A, o = {}) => sendUpdate(bot, callbackQuery(data, { userId, ...o }));
const cmd = (bot, name, userId = A) => sendUpdate(bot, command(name, '', { userId }));
const toChannel = (bot) => bot.callsTo('sendMessage').filter((c) => same(c.payload.chat_id, CHANNEL));
const confessionsOf = (id) => q('SELECT * FROM confessions WHERE telegram_id = ?', [id]);
const originOf = async (id) => (await q('SELECT origin FROM users WHERE telegram_id = ?', [id]))[0].origin;
const texts = (bot, id) => bot.callsTo('sendMessage').filter((c) => same(c.payload.chat_id, id)).map((c) => c.payload.text);

describe('router teks: prioritas & state basi', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 0);
    await resetDb(TABLES);
    await db.query("INSERT INTO rank_confession_limits (`rank`, max_count, is_active, hitme_max_count, showme_max_count) VALUES ('member', 5, 1, 1, 1), ('vip', 9, 1, 3, 3)");
    await seedUser({ telegram_id: A, username: 'alice', gender: 'perempuan', origin: 'Bandung', rank: 'member' });
    await seedUser({ telegram_id: B, username: 'bob', gender: 'laki-laki', origin: 'Medan', rank: 'member' });
    await seedUser({ telegram_id: ADMIN, username: 'admin', rank: 'member' });
    process.env.ADMIN_ID = String(ADMIN);
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  describe('teks tanpa alur aktif (bot tidak boleh diam di chat pribadi)', () => {
    it('teks biasa di chat pribadi: dibalas satu petunjuk ke /start', async () => {
      const bot = buildBot();
      await say(bot, 'halo');
      expect(texts(bot, A)).toHaveLength(1);
      expect(texts(bot, A)[0]).toMatch(/\/start/);
      expect(toChannel(bot)).toHaveLength(0);
    });

    it('user belum terdaftar juga mendapat petunjuk', async () => {
      const bot = buildBot();
      await say(bot, 'halo', NEW);
      expect(texts(bot, NEW)).toHaveLength(1);
      expect(texts(bot, NEW)[0]).toMatch(/\/start/);
    });

    it('menfess yang kedaluwarsa (> 10 menit): teks berikutnya dibalas petunjuk, bukan diam', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
      const bot = buildBot();
      await click(bot, 'btn_confess');
      bot.resetCalls();
      vi.setSystemTime(new Date(Date.now() + FLOW_TTL_MS + 1000));
      await say(bot, 'ini maunya menfess');
      expect(toChannel(bot)).toHaveLength(0);
      expect(texts(bot, A)).toHaveLength(1);
      expect(texts(bot, A)[0]).toMatch(/\/start/);
    });

    it('perintah tidak dikenal di chat pribadi: dibalas petunjuk', async () => {
      const bot = buildBot();
      await cmd(bot, 'tidakada');
      expect(texts(bot, A)).toHaveLength(1);
      expect(texts(bot, A)[0]).toMatch(/Perintah tidak dikenal/);
      expect(texts(bot, A)[0]).toMatch(/\/start/);
    });

    it('teks di grup tanpa alur: tetap tidak dibalas', async () => {
      const bot = buildBot();
      await say(bot, 'halo grup', A, { chatType: 'supergroup', chatId: Number(process.env.DISCUSSION_GROUP_ID) });
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('alur aktif tetap menang: teks menfess terbit, tanpa petunjuk', async () => {
      const bot = buildBot();
      await click(bot, 'btn_confess');
      bot.resetCalls();
      await say(bot, 'menfess sungguhan');
      expect(toChannel(bot)).toHaveLength(1);
      expect(texts(bot, A).some((t) => /Tidak ada yang sedang menunggu|Perintah tidak dikenal/.test(t))).toBe(false);
    });
  });

  describe('menfess yang ditinggalkan', () => {
    it('menfess pending lebih dari 10 menit kedaluwarsa: teks berikutnya TIDAK terbit', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
      const bot = buildBot();
      await click(bot, 'btn_confess');
      vi.setSystemTime(new Date(Date.now() + FLOW_TTL_MS + 1000));
      await say(bot, 'ini teks biasa, bukan menfess');
      expect(await confessionsOf(A)).toHaveLength(0);
      expect(toChannel(bot)).toHaveLength(0);
    });

    it('dalam batas waktu: tetap terbit seperti biasa', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
      const bot = buildBot();
      await click(bot, 'btn_confess');
      vi.setSystemTime(new Date(Date.now() + FLOW_TTL_MS - 5000));
      await say(bot, 'menfess yang sah');
      expect(await confessionsOf(A)).toHaveLength(1);
    });

    it('perintah lain ("/profile", "/start", ...) membatalkan menfess yang tertinggal', async () => {
      const bot = buildBot();
      await click(bot, 'btn_confess');
      await cmd(bot, 'profile');
      bot.resetCalls();
      await say(bot, 'teks setelah pindah urusan');
      expect(await confessionsOf(A)).toHaveLength(0);
      expect(toChannel(bot)).toHaveLength(0);
    });

    it('/cancel membatalkan menfess; pesan sesuai', async () => {
      const bot = buildBot();
      await click(bot, 'btn_confess');
      await cmd(bot, 'cancel');
      expect(texts(bot, A).at(-1)).toMatch(/Pengiriman menfess dibatalkan/);
      await say(bot, 'sesudah batal');
      expect(await confessionsOf(A)).toHaveLength(0);
    });

    it('/cancel tanpa proses apa pun: pesan "tidak ada proses"', async () => {
      const bot = buildBot();
      await cmd(bot, 'cancel');
      expect(texts(bot, A).at(-1)).toMatch(/Tidak ada proses/);
    });

    it('/cancel juga membatalkan edit origin yang menunggu', async () => {
      const bot = buildBot();
      await click(bot, 'edit_origin');
      expect(await editingOrigin(A)).toBe(true);
      await cmd(bot, 'cancel');
      expect(await editingOrigin(A)).toBe(false);
      expect(texts(bot, A).at(-1)).toMatch(/dibatalkan/);
      await say(bot, 'Jakarta');
      expect(await originOf(A)).toBe('Bandung');
    });
  });

  describe('yang terakhir menang (satu alur aktif per user)', () => {
    it('menfess lalu edit origin: teks menjadi origin, BUKAN menfess', async () => {
      const bot = buildBot();
      await click(bot, 'btn_confess');
      await click(bot, 'edit_origin');
      await say(bot, 'Surabaya');
      expect(await originOf(A)).toBe('Surabaya');
      expect(await confessionsOf(A)).toHaveLength(0);
    });

    it('edit origin lalu menfess: teks menjadi menfess, origin tidak berubah', async () => {
      const bot = buildBot();
      await click(bot, 'edit_origin');
      await click(bot, 'btn_confess');
      await say(bot, 'ini menfess saya');
      expect(await confessionsOf(A)).toHaveLength(1);
      expect(await originOf(A)).toBe('Bandung');
      expect(await editingOrigin(A)).toBe(false);
    });

    it('menfess lalu buat daget (admin): judul daget, BUKAN menfess publik', async () => {
      const bot = buildBot();
      await click(bot, 'btn_confess', ADMIN);
      await click(bot, 'daget_create', ADMIN);
      await say(bot, 'Giveaway Pulsa 50rb', ADMIN);
      expect(await confessionsOf(ADMIN)).toHaveLength(0);
      expect(toChannel(bot)).toHaveLength(0);
      expect(texts(bot, ADMIN).at(-1)).toMatch(/Langkah 2 dari 5/);
    });

    it('buat daget lalu menfess: teks menjadi menfess dan sesi daget dibatalkan', async () => {
      const bot = buildBot();
      await click(bot, 'daget_create', ADMIN);
      await click(bot, 'btn_confess', ADMIN);
      await say(bot, 'menfess dari admin', ADMIN);
      expect(await confessionsOf(ADMIN)).toHaveLength(1);
      bot.resetCalls();
      await say(bot, 'judul yang terlambat', ADMIN);
      expect(texts(bot, ADMIN).some((t) => /Langkah 2/.test(t))).toBe(false);
    });

    it('registrasi biasa (user baru) tetap berjalan: teks asal tersimpan sebagai origin', async () => {
      const bot = buildBot();
      await cmd(bot, 'register', NEW);
      await click(bot, 'gender_male', NEW);
      await say(bot, 'Jakarta', NEW);
      expect((await q('SELECT origin FROM users WHERE telegram_id = ?', [NEW]))[0].origin).toBe('Jakarta');
    });

    it('registrasi menggantung lalu perintah lain: teks berikutnya tidak menjadi origin akun', async () => {
      const bot = buildBot();
      await cmd(bot, 'register', NEW);
      await click(bot, 'gender_female', NEW);
      await cmd(bot, 'rules', NEW); // berpindah urusan
      await say(bot, 'teks lain yang bukan asal', NEW);
      expect(await q('SELECT * FROM users WHERE telegram_id = ?', [NEW])).toHaveLength(0);
    });
  });

  describe('chat anonim menang atas alur lain', () => {
    let chatId;
    beforeEach(async () => {
      const [conf] = await db.query("INSERT INTO confessions (telegram_id, message_text, status, channel_message_id) VALUES (?, 'x', 'published', 7001)", [A]);
      const [res] = await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status, last_message_at) VALUES (?, ?, ?, 'active', NOW())", [conf.insertId, A, B]);
      chatId = res.insertId;
    });

    it('edit origin tertunda + chat aktif: teks diteruskan ke lawan, origin TIDAK berubah (tidak bocor ke profil publik)', async () => {
      const bot = buildBot();
      // sisa dari tombol "Ubah Origin" sebelum chat dimulai (sesi sudah tersimpan di MySQL)
      await db.query("INSERT INTO bot_sessions (scope, session_key, data, expires_at) VALUES ('tg', ?, ?, ?)", [`${B}:${B}`, JSON.stringify({ originEdit: true }), Date.now() + 3_600_000]);
      await say(bot, 'halo ini pesan pribadi untuk lawan chat', B);
      expect(await originOf(B)).toBe('Medan');
      expect(texts(bot, A).some((t) => t.includes('halo ini pesan pribadi'))).toBe(true);
    });

    it('menfess tertunda + chat aktif: teks diteruskan, bukan terbit publik', async () => {
      const bot = buildBot();
      await click(bot, 'btn_confess', B);
      bot.resetCalls();
      await say(bot, 'pesan untuk lawan chat saja', B);
      expect(await confessionsOf(B)).toHaveLength(0);
      expect(toChannel(bot)).toHaveLength(0);
      expect(texts(bot, A).some((t) => t.includes('pesan untuk lawan chat saja'))).toBe(true);
    });

    it('setelah chat berakhir, teks tidak diteruskan lagi', async () => {
      const bot = buildBot();
      await cmd(bot, 'endchat', B);
      expect((await q('SELECT status FROM anonymous_chats WHERE id = ?', [chatId]))[0].status).toBe('ended');
      bot.resetCalls();
      await say(bot, 'masih terdengar?', B);
      expect(texts(bot, A)).toHaveLength(0);
    });
  });

  describe('teks tanpa alur', () => {
    it('user biasa: teks bebas tidak diproses apa pun, hanya dibalas petunjuk', async () => {
      const bot = buildBot();
      await say(bot, 'halo bot');
      expect(bot.callsTo('sendMessage').map((c) => [c.payload.chat_id, c.payload.text])).toEqual([[A, NO_FLOW_HINT]]);
      expect(await confessionsOf(A)).toHaveLength(0);
    });

    it('teks di grup dari user dengan alur aktif tidak diproses', async () => {
      const bot = buildBot();
      await click(bot, 'btn_confess');
      await say(bot, 'obrolan grup', A, { chatType: 'supergroup', chatId: -1001000000002 });
      expect(await confessionsOf(A)).toHaveLength(0);
      // alur di chat pribadi tetap hidup
      await say(bot, 'menfess asli');
      expect(await confessionsOf(A)).toHaveLength(1);
    });
  });
});

describe('flow-state (unit)', () => {
  it('startFlow membersihkan alur lain; expireStaleFlow hanya setelah TTL; clearTextFlows menghapus semuanya', () => {
    const ctx = { from: { id: 9 }, session: { isWritingConfession: true, confessionUser: {}, daget: { step: 'title' }, registration: { telegram_id: 9 }, originEdit: true } };
    startFlow(ctx, 'origin');
    expect(ctx.session.isWritingConfession).toBeUndefined();
    expect(ctx.session.daget).toBeUndefined();
    expect(ctx.session.registration).toBeUndefined();
    expect(ctx.session.originEdit).toBe(true); // alur milik 'origin' sendiri tidak dihapus
    expect(ctx.session.textFlow.name).toBe('origin');

    const at = ctx.session.textFlow.at;
    expect(expireStaleFlow(ctx, at + FLOW_TTL_MS)).toBe(false);
    expect(expireStaleFlow(ctx, at + FLOW_TTL_MS + 1)).toBe(true);
    expect(ctx.session.originEdit).toBeUndefined();
    expect(ctx.session.textFlow).toBeUndefined();
    expect(expireStaleFlow(ctx)).toBe(false); // tidak ada alur
  });

  it('registrasi yang sudah selesai tidak dihapus', () => {
    const ctx = { from: { id: 9 }, session: { registration: { telegram_id: 9, gender: 'male', done: true } } };
    clearTextFlows(ctx);
    expect(ctx.session.registration.done).toBe(true);
  });

  it('tanpa sesi: tidak melempar', () => {
    expect(() => clearTextFlows({ from: { id: 1 } })).not.toThrow();
    expect(() => startFlow({ from: { id: 1 } }, 'confess')).not.toThrow();
  });
});

// Fitur P1: Hit me / Super Hit / persetujuan / chat anonim / end chat / admin chat.
// Memakai hitMeCommand asli (ChatManager + RequestManager) + MySQL test; hanya Telegram yang di-stub.
// Di luar cakupan: Reveal identitas (reveal-manager.js masih memakai tabel chat_sessions lama; tombolnya
// dinonaktifkan di chat-manager.js) dan router teks di src/bot.js (butuh startBot()).
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import hitMeCommand from '../../src/commands/hitme.js';
import * as EconomyRepo from '../../src/repositories/economy.repo.js';
import { createTestBot, sendUpdate, deferred } from '../helpers/bot.js';
import { command, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const HITTER = 111111;
const OWNER = 222222;
const HITTER2 = 333333;
const ADMIN = 999001;
const TABLES = [
  'users', 'confessions', 'anonymous_chats', 'hitme_requests', 'action_rate_limits', 'rank_confession_limits',
  'bot_config', 'leaderboards', 'user_wallets', 'coin_transactions', 'achievements', 'user_achievements',
];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const same = (a, b) => String(a) === String(b);

function buildBot({ blocked = [], ...opts } = {}) {
  const bot = createTestBot({
    responses: {
      sendMessage: (p) => {
        if (blocked.some((id) => same(id, p.chat_id))) {
          throw Object.assign(new Error('Forbidden: bot was blocked by the user'), { code: 403 });
        }
        return { message_id: 1, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text };
      },
      ...opts.responses,
    },
  });
  bot.hit = hitMeCommand(bot);
  return bot;
}

const to = (bot, id) => bot.callsTo('sendMessage').filter((c) => same(c.payload.chat_id, id));
const texts = (bot, id) => to(bot, id).map((c) => c.payload.text);
const click = (bot, data, userId, o = {}) => sendUpdate(bot, callbackQuery(data, { userId, ...o }));
const hit = (bot, userId = HITTER, ownerId = OWNER, o = {}) => click(bot, `hitme_${ownerId}`, userId, o);
const requests = () => q('SELECT * FROM hitme_requests ORDER BY id');
const chats = () => q('SELECT * FROM anonymous_chats ORDER BY id');
const approvalBtn = (bot, kind) => {
  const msgs = to(bot, OWNER).filter((c) => c.payload.reply_markup?.inline_keyboard);
  const last = msgs.at(-1);
  return last?.payload.reply_markup.inline_keyboard.flat().find((b) => b.callback_data.startsWith(`${kind}_hitme_`))?.callback_data;
};

describe('fitur Hit me / chat anonim', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 0); // job cleanup dipanggil manual
    process.env.ADMIN_ID = String(ADMIN);
    await resetDb(TABLES);
    await db.query(
      "INSERT INTO rank_confession_limits (`rank`, max_count, is_active, hitme_max_count, showme_max_count) VALUES ('member', 1, 1, 1, 1), ('vip', 5, 1, 5, 5)"
    );
    await seedUser({ telegram_id: HITTER, username: 'hitter', gender: 'laki-laki', origin: 'Bandung', rank: 'member' });
    await seedUser({ telegram_id: OWNER, username: 'owner', gender: 'perempuan', origin: 'Surabaya', rank: 'member' });
    await seedUser({ telegram_id: HITTER2, username: 'hitter2', gender: 'laki-laki', origin: 'Medan', rank: 'member' });
    await db.query("INSERT INTO confessions (telegram_id, message_text, status, channel_message_id) VALUES (?, 'rahasia', 'published', 7001)", [OWNER]);
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    delete process.env.ADMIN_ID;
    await closeDb();
  });

  describe('Hit Me: permintaan', () => {
    it('happy path: request pending, pembuat dapat tombol Terima/Tolak, hitter dapat konfirmasi, kuota & leaderboard tercatat', async () => {
      const bot = buildBot();
      await hit(bot);

      const [r] = await requests();
      expect(r).toMatchObject({ status: 'pending', is_super_hit: 0 });
      expect(String(r.confession_author_id)).toBe(String(OWNER));
      expect(String(r.hitter_id)).toBe(String(HITTER));

      const ownerMsg = to(bot, OWNER)[0].payload;
      expect(ownerMsg.text).toMatch(/Hit Me Request/);
      expect(ownerMsg.text).toMatch(/Bandung/);
      expect(approvalBtn(bot, 'approve')).toBe(`approve_hitme_${r.id}`);
      expect(approvalBtn(bot, 'decline')).toBe(`decline_hitme_${r.id}`);
      expect(texts(bot, HITTER).join()).toMatch(/Permintaan Hit Me Terkirim/);

      expect(await q("SELECT * FROM action_rate_limits WHERE telegram_id = ? AND action_type = 'hitme'", [HITTER])).toHaveLength(1);
      const lb = await q("SELECT score FROM leaderboards WHERE user_id = ? AND type = 'weekly_hitme_received'", [OWNER]);
      expect(lb[0].score).toBe(1);
    });

    it('hit pertama membuka achievement FIRST_HIT dan memberi tahu pembuat', async () => {
      await db.query("INSERT INTO achievements (name, title, description, icon) VALUES ('FIRST_HIT', 'Hit Pertama', 'Dapat hit', '💝')");
      const bot = buildBot();
      await hit(bot);
      expect(texts(bot, OWNER).some((t) => /Achievement Unlocked/.test(t))).toBe(true);
      expect(await q('SELECT * FROM user_achievements WHERE user_id = ?', [OWNER])).toHaveLength(1);
    });

    it('hitter belum terdaftar: tombol daftar, tanpa request', async () => {
      const bot = buildBot();
      await hit(bot, 555555);
      expect(texts(bot, 555555)[0]).toMatch(/belum terdaftar/);
      expect(to(bot, 555555)[0].payload.reply_markup.inline_keyboard[0][0].callback_data).toBe('btn_register');
      expect(await requests()).toHaveLength(0);
    });

    it('hit confession sendiri ditolak', async () => {
      const bot = buildBot();
      await hit(bot, OWNER, OWNER);
      expect(texts(bot, OWNER)[0]).toMatch(/tidak bisa hit confession sendiri/);
      expect(await requests()).toHaveLength(0);
    });

    it('pembuat tidak terdaftar / tidak punya confession ditolak', async () => {
      const bot = buildBot();
      await hit(bot, HITTER, 777777);
      expect(texts(bot, HITTER).at(-1)).toMatch(/tidak ditemukan atau belum terdaftar/);
      await db.query("UPDATE confessions SET status = 'failed'");
      await hit(bot);
      expect(texts(bot, HITTER).at(-1)).toMatch(/Data confession tidak ditemukan/);
      expect(await requests()).toHaveLength(0);
    });

    it('request ganda ke orang yang sama ditolak', async () => {
      await db.query("UPDATE rank_confession_limits SET hitme_max_count = 5 WHERE `rank` = 'member'");
      const bot = buildBot();
      await hit(bot);
      await hit(bot);
      expect(await requests()).toHaveLength(1);
      expect(texts(bot, HITTER).at(-1)).toMatch(/sudah mengirim permintaan/);
    });

    it('batas Hit Me per rank (member=1): request kedua ke pembuat lain ditolak, tanpa notifikasi', async () => {
      await seedUser({ telegram_id: 444444, username: 'o2' });
      await db.query("INSERT INTO confessions (telegram_id, message_text, status, channel_message_id) VALUES (444444, 'b', 'published', 7002)");
      const bot = buildBot();
      await hit(bot);
      await hit(bot, HITTER, 444444);
      expect(texts(bot, HITTER).at(-1)).toMatch(/batas maksimal Hit Me/);
      expect(await requests()).toHaveLength(1);
      expect(to(bot, 444444)).toHaveLength(0);
    });

    it('rank system on: rank vip (hitme_max_count 5) boleh lebih dari 1', async () => {
      await db.query("INSERT INTO bot_config (`key`, `value`) VALUES ('rank_system_enabled', '1')");
      await db.query("UPDATE users SET `rank` = 'vip' WHERE telegram_id = ?", [HITTER]);
      for (const id of [444444, 444445]) {
        await seedUser({ telegram_id: id, username: `o${id}` });
        await db.query("INSERT INTO confessions (telegram_id, message_text, status, channel_message_id) VALUES (?, 'b', 'published', ?)", [id, id]);
      }
      const bot = buildBot();
      await hit(bot, HITTER, OWNER);
      await hit(bot, HITTER, 444444);
      await hit(bot, HITTER, 444445);
      expect(await requests()).toHaveLength(3);
    });

    it('pembuat memblokir bot: request dihapus, hitter diberi tahu, kuota tidak terpakai', async () => {
      const bot = buildBot({ blocked: [OWNER] });
      await hit(bot);
      expect(await requests()).toHaveLength(0);
      expect(texts(bot, HITTER).at(-1)).toMatch(/gagal dikirim/);
      expect(await q('SELECT * FROM action_rate_limits')).toHaveLength(0);
      expect(await q('SELECT * FROM leaderboards')).toHaveLength(0);
    });
  });

  describe('Hit Me dari channel/grup', () => {
    it('balasan masuk ke DM hitter, tidak ada pesan ke chat umum', async () => {
      const bot = buildBot();
      const CH = -1001000000009;
      await hit(bot, HITTER, OWNER, { chatId: CH, chatType: 'supergroup' });
      expect(to(bot, CH)).toHaveLength(0);
      expect(texts(bot, HITTER).join()).toMatch(/Permintaan Hit Me Terkirim/);
      expect(await requests()).toHaveLength(1);
    });

    it('pesan penolakan (mis. batas rank) juga ke DM, bukan ke chat umum', async () => {
      const bot = buildBot();
      const CH = -1001000000009;
      await hit(bot);
      await db.query('DELETE FROM hitme_requests');
      await hit(bot, HITTER, OWNER, { chatId: CH, chatType: 'supergroup' });
      expect(to(bot, CH)).toHaveLength(0);
      expect(texts(bot, HITTER).at(-1)).toMatch(/batas maksimal Hit Me/);
    });

    it('hitter belum start bot (DM 403): alert, tanpa request', async () => {
      const bot = buildBot({ blocked: [HITTER] });
      await hit(bot, HITTER, OWNER, { chatId: -1001000000009, chatType: 'supergroup' });
      const alerts = bot.callsTo('answerCallbackQuery');
      expect(alerts.at(-1).payload.text).toMatch(/start chat dengan bot/);
      expect(alerts.at(-1).payload.show_alert).toBe(true);
      expect(await requests()).toHaveLength(0);
    });

    it('hitter tak bisa di-DM: pembuat confession TIDAK dihubungi, kuota tidak terpakai, alert satu-satunya jawaban', async () => {
      const bot = buildBot({ blocked: [HITTER] });
      await hit(bot, HITTER, OWNER, { chatId: -1001000000009, chatType: 'supergroup' });
      expect(to(bot, OWNER)).toHaveLength(0);
      expect(await q('SELECT * FROM action_rate_limits')).toHaveLength(0);
      expect(await q('SELECT * FROM leaderboards')).toHaveLength(0);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1); // Telegram hanya menampilkan jawaban pertama
    });

    it('user belum terdaftar & belum start bot: alert, tanpa request', async () => {
      const bot = buildBot({ blocked: [555555] });
      await hit(bot, 555555, OWNER, { chatId: -1001000000009, chatType: 'supergroup' });
      const alerts = bot.callsTo('answerCallbackQuery');
      expect(alerts).toHaveLength(1);
      expect(alerts[0].payload.text).toMatch(/start chat dengan bot/);
      expect(alerts[0].payload.show_alert).toBe(true);
      expect(await requests()).toHaveLength(0);
    });

    it('tanpa pesan uji terpisah: tanda terima adalah satu-satunya DM ke hitter, dikirim SEBELUM pembuat dihubungi', async () => {
      const bot = buildBot();
      await hit(bot, HITTER, OWNER, { chatId: -1001000000009, chatType: 'supergroup' });
      expect(texts(bot, HITTER)).toEqual(['📤 *Permintaan Hit Me Terkirim!*']);
      expect(bot.callsTo('sendMessage').map((c) => String(c.payload.chat_id))).toEqual([String(HITTER), String(OWNER)]);
    });

    it('callback dijawab sekali, dengan toast yang mengarahkan ke chat pribadi', async () => {
      const bot = buildBot();
      await hit(bot, HITTER, OWNER, { chatId: -1001000000009, chatType: 'supergroup' });
      const answers = bot.callsTo('answerCallbackQuery');
      expect(answers).toHaveLength(1);
      expect(answers[0].payload.text).toMatch(/Cek chat pribadi dengan bot/);
      expect(answers[0].payload.show_alert).toBeUndefined();
    });

    it('klik di chat pribadi: callback dijawab sekali tanpa teks', async () => {
      const bot = buildBot();
      await hit(bot);
      const answers = bot.callsTo('answerCallbackQuery');
      expect(answers).toHaveLength(1);
      expect(answers[0].payload.text).toBeUndefined();
    });
  });

  describe('antrian & persetujuan', () => {
    it('hitter kedua menunggu: pembuat hanya dinotifikasi untuk request pertama', async () => {
      const bot = buildBot();
      await hit(bot, HITTER);
      await hit(bot, HITTER2);
      expect(await requests()).toHaveLength(2);
      expect(to(bot, OWNER).filter((c) => c.payload.reply_markup)).toHaveLength(1);
    });

    it('terima: sesi chat aktif, kedua pihak diberi tahu, request approved', async () => {
      const bot = buildBot();
      await hit(bot);
      await click(bot, approvalBtn(bot, 'approve'), OWNER);

      const [c] = await chats();
      expect(c.status).toBe('active');
      expect(String(c.confessor_id)).toBe(String(OWNER));
      expect(String(c.hitter_id)).toBe(String(HITTER));
      expect((await requests())[0].status).toBe('approved');
      expect(texts(bot, OWNER).at(-1)).toMatch(/Chat anonymous telah dimulai/);
      expect(texts(bot, HITTER).at(-1)).toMatch(/Hitter/);
      expect(await bot.hit.chatManager.isUserInChat(HITTER)).toBe(true);
      expect(await bot.hit.chatManager.isUserInChat(OWNER)).toBe(true);
    });

    it('terima: pemberitahuan ke kedua pihak dan edit pesan dikirim bersamaan (bukan berurutan)', async () => {
      const gate = deferred();
      let hold = false;
      const bot = buildBot({
        responses: {
          sendMessage: (p) => {
            const msg = { message_id: 1, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text };
            // Tahan kiriman ke pembuat confession: kiriman lain tidak boleh ikut tertahan.
            return hold && same(p.chat_id, OWNER) ? gate.promise.then(() => msg) : msg;
          },
        },
      });
      await hit(bot);
      const data = approvalBtn(bot, 'approve');
      bot.resetCalls();
      hold = true;
      const done = click(bot, data, OWNER);
      try {
        await vi.waitFor(() => {
          expect(texts(bot, HITTER).some((t) => /Kamu adalah \*Hitter\*/.test(t))).toBe(true);
          expect(bot.callsTo('editMessageText')).toHaveLength(1);
        }, { timeout: 2000, interval: 20 });
      } finally {
        gate.resolve();
        await done;
      }
    });

    it('terima: pemberitahuan ke pembuat gagal, hitter tetap diberi tahu dan sesi tetap aktif', async () => {
      let fail = false;
      const bot = buildBot({
        responses: {
          sendMessage: (p) => {
            if (fail && same(p.chat_id, OWNER)) throw Object.assign(new Error('Forbidden: bot was blocked by the user'), { code: 403 });
            return { message_id: 1, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text };
          },
        },
      });
      await hit(bot);
      const data = approvalBtn(bot, 'approve');
      fail = true;
      await click(bot, data, OWNER);
      expect(texts(bot, HITTER).some((t) => /Kamu adalah \*Hitter\*/.test(t))).toBe(true);
      expect((await chats())[0].status).toBe('active');
      expect(bot.callsTo('editMessageText').at(-1).payload.text).toMatch(/Permintaan Diterima/);
    });

    it('tolak: hitter diberi tahu; antrian maju ke hitter berikutnya', async () => {
      const bot = buildBot();
      await hit(bot, HITTER);
      await hit(bot, HITTER2);
      await click(bot, approvalBtn(bot, 'decline'), OWNER);

      const rows = await requests();
      expect(rows.map((r) => r.status)).toEqual(['declined', 'pending']);
      expect(texts(bot, HITTER).at(-1)).toMatch(/ditolak/);
      expect(to(bot, OWNER).filter((c) => c.payload.reply_markup)).toHaveLength(2); // notifikasi kedua
      expect(approvalBtn(bot, 'approve')).toBe(`approve_hitme_${rows[1].id}`);
    });

    it('Super Hit didahulukan dalam antrian', async () => {
      const bot = buildBot();
      await hit(bot, HITTER);
      await db.query("INSERT INTO hitme_requests (confession_author_id, hitter_id, confession_id, is_super_hit) VALUES (?, ?, 1, 1)", [OWNER, HITTER2]);
      await click(bot, approvalBtn(bot, 'decline'), OWNER);
      const next = approvalBtn(bot, 'approve');
      const superRow = (await requests()).find((r) => r.is_super_hit === 1);
      expect(next).toBe(`approve_hitme_${superRow.id}`);
      expect(to(bot, OWNER).at(-1).payload.text).toMatch(/Super Hit Request/);
    });

    it('klik Terima dua kali: hanya satu sesi', async () => {
      const bot = buildBot();
      await hit(bot);
      const data = approvalBtn(bot, 'approve');
      await Promise.all([click(bot, data, OWNER), click(bot, data, OWNER)]);
      expect(await chats()).toHaveLength(1);
    });

    it('bukan pembuat confession yang menekan Terima/Tolak: diabaikan', async () => {
      const bot = buildBot();
      await hit(bot);
      await click(bot, approvalBtn(bot, 'approve'), 888888);
      await click(bot, approvalBtn(bot, 'decline'), 888888);
      expect((await requests())[0].status).toBe('pending');
      expect(await chats()).toHaveLength(0);
    });

    it('Terima ketika salah satu sudah dalam chat lain: ditolak otomatis, tanpa sesi baru', async () => {
      const bot = buildBot();
      await hit(bot);
      await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status) VALUES (1, ?, 888888, 'active')", [OWNER]);
      await click(bot, approvalBtn(bot, 'approve'), OWNER);
      expect(await chats()).toHaveLength(1);
      expect((await requests())[0].status).toBe('declined');
    });

    it('request sudah diproses: pesan "tidak valid"', async () => {
      const bot = buildBot();
      await hit(bot);
      const data = approvalBtn(bot, 'decline');
      await click(bot, data, OWNER);
      await click(bot, data, OWNER);
      const edits = bot.callsTo('editMessageText').map((c) => c.payload.text);
      expect(edits.at(-1)).toMatch(/tidak valid/);
    });
  });

  describe('balapan persetujuan (A11)', () => {
    const OWNER2 = 444444;
    const insertPending = async (authorId, hitterId, confessionId) => {
      const [r] = await db.query(
        "INSERT INTO hitme_requests (confession_author_id, hitter_id, confession_id, status) VALUES (?, ?, ?, 'pending')",
        [authorId, hitterId, confessionId]
      );
      return r.insertId;
    };
    const activeChatsOf = async (userId) =>
      q("SELECT * FROM anonymous_chats WHERE status = 'active' AND (confessor_id = ? OR hitter_id = ?)", [userId, userId]);

    beforeEach(async () => {
      await seedUser({ telegram_id: OWNER2, username: 'owner2', gender: 'perempuan', origin: 'Malang', rank: 'member' });
      await db.query("INSERT INTO confessions (telegram_id, message_text, status, channel_message_id) VALUES (?, 'rahasia2', 'published', 7002)", [OWNER2]);
    });

    it('satu hitter di-approve dua pemilik BERSAMAAN: hanya satu chat aktif untuk hitter', async () => {
      for (let i = 0; i < 8; i++) {
        await q('DELETE FROM anonymous_chats');
        await q('DELETE FROM hitme_requests');
        const a = await insertPending(OWNER, HITTER, 1);
        const b = await insertPending(OWNER2, HITTER, 2);
        const bot = buildBot();
        await Promise.all([click(bot, `approve_hitme_${a}`, OWNER), click(bot, `approve_hitme_${b}`, OWNER2)]);
        expect(await activeChatsOf(HITTER)).toHaveLength(1);
      }
    });

    it('satu pemilik meng-approve dua hitter BERSAMAAN: hanya satu chat aktif untuk pemilik', async () => {
      for (let i = 0; i < 8; i++) {
        await q('DELETE FROM anonymous_chats');
        await q('DELETE FROM hitme_requests');
        const a = await insertPending(OWNER, HITTER, 1);
        const b = await insertPending(OWNER, HITTER2, 1);
        const bot = buildBot();
        await Promise.all([click(bot, `approve_hitme_${a}`, OWNER), click(bot, `approve_hitme_${b}`, OWNER)]);
        expect(await activeChatsOf(OWNER)).toHaveLength(1);
      }
    });

    it('yang kalah balapan: request ditolak (bukan tersangkut approved tanpa chat), hitter diberi tahu', async () => {
      const a = await insertPending(OWNER, HITTER, 1);
      const b = await insertPending(OWNER, HITTER2, 1);
      const bot = buildBot();
      await Promise.all([click(bot, `approve_hitme_${a}`, OWNER), click(bot, `approve_hitme_${b}`, OWNER)]);
      const rows = await requests();
      const approved = rows.filter((r) => r.status === 'approved');
      expect(approved).toHaveLength(1);
      expect(rows.filter((r) => r.status === 'declined')).toHaveLength(1);
      const loser = rows.find((r) => r.status === 'declined');
      expect(texts(bot, loser.hitter_id).some((t) => /ditolak|tidak bisa dimulai/.test(t))).toBe(true);
      expect(await chats()).toHaveLength(1);
    });

    it('createChatSession: pihak yang sudah punya chat aktif -> null, tidak ada baris baru', async () => {
      const bot = buildBot();
      await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status) VALUES (1, ?, 888888, 'active')", [OWNER]);
      expect(await bot.hit.chatManager.createChatSession(1, OWNER2, HITTER)).toBeTruthy();
      expect(await bot.hit.chatManager.createChatSession(1, OWNER, HITTER2)).toBeNull();
      expect(await bot.hit.chatManager.createChatSession(2, OWNER2, HITTER2)).toBeNull(); // OWNER2 sudah di chat dengan HITTER
      expect(await chats()).toHaveLength(2);
    });

    it('klik ganda approve pada request yang sama: tetap satu chat', async () => {
      const a = await insertPending(OWNER, HITTER, 1);
      const bot = buildBot();
      await Promise.all([click(bot, `approve_hitme_${a}`, OWNER), click(bot, `approve_hitme_${a}`, OWNER)]);
      expect(await chats()).toHaveLength(1);
      expect((await requests())[0].status).toBe('approved');
    });
  });

  describe('validasi sesi aktif', () => {
    it('hitter sedang dalam chat: alert, tanpa request', async () => {
      await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status) VALUES (1, 888888, ?, 'active')", [HITTER]);
      const bot = buildBot();
      await hit(bot);
      const a = bot.callsTo('answerCallbackQuery').at(-1).payload;
      expect(a.text).toMatch(/sedang dalam sesi chat lain/);
      expect(a.show_alert).toBe(true);
      expect(await requests()).toHaveLength(0);
    });

    it('pembuat sedang dalam chat: ditolak dengan pesan', async () => {
      await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status) VALUES (1, ?, 888888, 'active')", [OWNER]);
      const bot = buildBot();
      await hit(bot);
      expect(texts(bot, HITTER).at(-1)).toMatch(/sedang dalam chat dengan user lain/);
      expect(await requests()).toHaveLength(0);
    });

    it('sesi lama berstatus ended/expired tidak menghalangi', async () => {
      await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status) VALUES (1, ?, ?, 'ended'), (1, ?, ?, 'expired')", [OWNER, HITTER, OWNER, HITTER]);
      const bot = buildBot();
      await hit(bot);
      expect(await requests()).toHaveLength(1);
    });
  });

  describe('chat anonim', () => {
    async function startChat(bot) {
      await hit(bot);
      await click(bot, approvalBtn(bot, 'approve'), OWNER);
      bot.resetCalls();
    }
    const send = (bot, from, text) => {
      const ctx = { telegram: bot.telegram, reply: (t) => bot.telegram.sendMessage(from, t) };
      return bot.hit.chatManager.sendAnonymousMessage(ctx, from, text);
    };

    it('pesan diteruskan ke lawan dengan label peran, tanpa parse_mode', async () => {
      const bot = buildBot();
      await startChat(bot);
      expect(await send(bot, HITTER, 'halo')).toBe(true);
      expect(to(bot, OWNER)[0].payload).toMatchObject({ text: '💝 Hitter: halo' });
      expect(to(bot, OWNER)[0].payload.parse_mode).toBeUndefined();
      expect(await send(bot, OWNER, 'hai juga')).toBe(true);
      expect(to(bot, HITTER)[0].payload.text).toBe('👤 Confessor: hai juga');
    });

    it('karakter Markdown (* _ `) di pesan tidak merusak pengiriman', async () => {
      const bot = buildBot();
      await startChat(bot);
      expect(await send(bot, HITTER, 'ini *tebal tanpa tutup dan _miring `kode')).toBe(true);
      expect(to(bot, OWNER)[0].payload.text).toContain('*tebal tanpa tutup');
    });

    it('pesan memperbarui last_message_at', async () => {
      const bot = buildBot();
      await startChat(bot);
      await db.query("UPDATE anonymous_chats SET last_message_at = NOW() - INTERVAL 30 MINUTE");
      await send(bot, HITTER, 'x');
      const [c] = await q('SELECT TIMESTAMPDIFF(MINUTE, last_message_at, NOW()) AS age FROM anonymous_chats');
      expect(c.age).toBe(0);
    });

    it('user tanpa sesi: "tidak sedang dalam chat"', async () => {
      const bot = buildBot();
      expect(await send(bot, HITTER, 'x')).toBe(false);
      expect(texts(bot, HITTER)[0]).toMatch(/tidak sedang dalam chat anonymous/);
    });

    it('lawan memblokir bot: pengirim diberi tahu, tidak crash', async () => {
      const blocked = [];
      const bot = buildBot({ blocked });
      await startChat(bot);
      blocked.push(OWNER);
      expect(await send(bot, HITTER, 'x')).toBe(false);
      expect(texts(bot, HITTER).at(-1)).toMatch(/Gagal mengirim pesan/);
    });

    it('/endchat mengakhiri sesi dan memberi tahu kedua pihak; /endchat kedua tidak berlaku', async () => {
      const bot = buildBot();
      await startChat(bot);
      await sendUpdate(bot, command('endchat', '', { userId: HITTER }));
      expect((await chats())[0].status).toBe('ended');
      expect(texts(bot, HITTER).at(-1)).toMatch(/Chat Anonymous Berakhir/);
      expect(texts(bot, OWNER).at(-1)).toMatch(/Chat Anonymous Berakhir/);
      expect((await chats())[0].ended_at).not.toBeNull();

      bot.resetCalls();
      await sendUpdate(bot, command('endchat', '', { userId: HITTER }));
      expect(texts(bot, HITTER).at(-1)).toMatch(/tidak sedang dalam chat/);
      expect(to(bot, OWNER)).toHaveLength(0);
    });

    it('/endchat: lawan chat diberi tahu bersamaan dengan yang mengakhiri (tidak menunggu)', async () => {
      const gate = deferred();
      let hold = false;
      const bot = buildBot({
        responses: {
          sendMessage: (p) => {
            const msg = { message_id: 1, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text };
            return hold && same(p.chat_id, HITTER) ? gate.promise.then(() => msg) : msg;
          },
        },
      });
      await startChat(bot);
      hold = true;
      const done = sendUpdate(bot, command('endchat', '', { userId: HITTER }));
      try {
        await vi.waitFor(() => expect(texts(bot, OWNER).at(-1)).toMatch(/Chat Anonymous Berakhir/), { timeout: 2000, interval: 20 });
      } finally {
        gate.resolve();
        await done;
      }
      expect(texts(bot, HITTER).at(-1)).toMatch(/Chat Anonymous Berakhir/);
    });

    it('tombol End Chat dari pesan awal sesi (end_chat_<id>) berfungsi', async () => {
      const bot = buildBot();
      await hit(bot);
      await click(bot, approvalBtn(bot, 'approve'), OWNER);
      const sessionBtn = to(bot, HITTER).at(-1).payload.reply_markup.inline_keyboard.flat().map((b) => b.callback_data).find((d) => d.startsWith('end_chat_'));
      expect(sessionBtn).toMatch(/^end_chat_\d+$/);
      await click(bot, sessionBtn, HITTER);
      expect((await chats())[0].status).toBe('ended');
    });

    it('end chat dua kali bersamaan: pemberitahuan hanya sekali', async () => {
      const bot = buildBot();
      await startChat(bot);
      await Promise.all([
        sendUpdate(bot, command('endchat', '', { userId: HITTER })),
        sendUpdate(bot, command('endchat', '', { userId: OWNER })),
      ]);
      const ended = [...texts(bot, HITTER), ...texts(bot, OWNER)].filter((t) => /Chat Anonymous Berakhir/.test(t));
      expect(ended).toHaveLength(2); // masing-masing pihak tepat sekali
    });

    it('setelah chat berakhir, kedua pihak bisa Hit Me lagi', async () => {
      await db.query("UPDATE rank_confession_limits SET hitme_max_count = 5 WHERE `rank` = 'member'");
      const bot = buildBot();
      await startChat(bot);
      await sendUpdate(bot, command('endchat', '', { userId: OWNER }));
      await hit(bot, HITTER2);
      expect((await requests()).filter((r) => r.status === 'pending')).toHaveLength(1);
    });

    it('/endchat di grup diabaikan', async () => {
      const bot = buildBot();
      await startChat(bot);
      await sendUpdate(bot, command('endchat', '', { userId: HITTER, chatType: 'supergroup' }));
      expect((await chats())[0].status).toBe('active');
    });

    it('continue_chat membalas petunjuk', async () => {
      const bot = buildBot();
      await click(bot, 'continue_chat', HITTER);
      expect(texts(bot, HITTER)[0]).toMatch(/Chat Anonymous Berlanjut/);
    });

    it('cleanupInactiveSessions: sesi tak aktif > 1 jam jadi expired, yang baru tidak', async () => {
      const bot = buildBot();
      await startChat(bot);
      await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status, last_message_at) VALUES (1, 5, 6, 'active', NOW() - INTERVAL 2 HOUR)");
      const { ChatManager } = await import('../../src/handlers/chat/chat-manager.js');
      await ChatManager.cleanupInactiveSessions();
      expect((await chats()).map((c) => c.status)).toEqual(['active', 'expired']);
    });
  });

  describe('Super Hit', () => {
    const coins = async (id = HITTER) => (await EconomyRepo.getWallet(id)).balance;

    it('saldo cukup: 1 koin terpotong, request is_super_hit, tanpa kuota Hit Me', async () => {
      await EconomyRepo.addCoins(HITTER, 3, 'test', 'seed');
      const bot = buildBot();
      await click(bot, `superhit_${OWNER}`, HITTER);
      expect(await coins()).toBe(2);
      const [r] = await requests();
      expect(r.is_super_hit).toBe(1);
      expect(texts(bot, OWNER)[0]).toMatch(/Super Hit Request/);
      expect(await q("SELECT * FROM action_rate_limits WHERE action_type = 'hitme'")).toHaveLength(0);
      const tx = await q("SELECT type, amount FROM coin_transactions WHERE user_id = ? AND type = 'spend_super_hit'", [HITTER]);
      expect(tx).toHaveLength(1);
    });

    it('Super Hit mengabaikan batas rank (dua kali ke pembuat berbeda)', async () => {
      await EconomyRepo.addCoins(HITTER, 5, 'test', 'seed');
      await seedUser({ telegram_id: 444444, username: 'o2' });
      await db.query("INSERT INTO confessions (telegram_id, message_text, status, channel_message_id) VALUES (444444, 'b', 'published', 7002)");
      const bot = buildBot();
      await click(bot, `superhit_${OWNER}`, HITTER);
      await click(bot, `superhit_444444`, HITTER);
      expect(await requests()).toHaveLength(2);
      expect(await coins()).toBe(3);
    });

    it('saldo kurang: tidak ada potongan/request, tombol top up', async () => {
      const bot = buildBot();
      await click(bot, `superhit_${OWNER}`, HITTER);
      expect(await coins()).toBe(0);
      expect(await requests()).toHaveLength(0);
      expect(texts(bot, HITTER)[0]).toMatch(/Koin tidak cukup/);
      expect(to(bot, HITTER)[0].payload.reply_markup.inline_keyboard[0][0].callback_data).toBe('topup');
    });

    it('validasi gagal (hit diri sendiri): koin dikembalikan (refund_super_hit)', async () => {
      await EconomyRepo.addCoins(OWNER, 2, 'test', 'seed');
      const bot = buildBot();
      await click(bot, `superhit_${OWNER}`, OWNER);
      expect(await coins(OWNER)).toBe(2);
      expect(texts(bot, OWNER).join('\n')).toMatch(/koin kamu sudah dikembalikan/i);
      expect(await q("SELECT * FROM coin_transactions WHERE type = 'refund_super_hit'")).toHaveLength(1);
    });

    it('pembuat memblokir bot: koin dikembalikan', async () => {
      await EconomyRepo.addCoins(HITTER, 1, 'test', 'seed');
      const bot = buildBot({ blocked: [OWNER] });
      await click(bot, `superhit_${OWNER}`, HITTER);
      expect(await coins()).toBe(1);
      expect(await requests()).toHaveLength(0);
    });

    it('dari channel: semua balasan ke DM', async () => {
      const bot = buildBot();
      const CH = -1001000000009;
      await click(bot, `superhit_${OWNER}`, HITTER, { chatId: CH, chatType: 'supergroup' });
      expect(to(bot, CH)).toHaveLength(0);
      expect(texts(bot, HITTER).join('\n')).toMatch(/Koin tidak cukup/);
    });

    it('dari channel, hitter tak bisa di-DM: koin utuh, tanpa request, pembuat tidak dihubungi, alert', async () => {
      await EconomyRepo.addCoins(HITTER, 2, 'test', 'seed');
      const bot = buildBot({ blocked: [HITTER] });
      await click(bot, `superhit_${OWNER}`, HITTER, { chatId: -1001000000009, chatType: 'supergroup' });
      expect(await coins()).toBe(2);
      expect(await requests()).toHaveLength(0);
      expect(to(bot, OWNER)).toHaveLength(0);
      const alerts = bot.callsTo('answerCallbackQuery');
      expect(alerts).toHaveLength(1);
      expect(alerts[0].payload.text).toMatch(/start chat dengan bot/);
      expect(alerts[0].payload.show_alert).toBe(true);
    });

    it('dari channel: tanpa pesan uji terpisah, tanda terima lalu permintaan ke pembuat', async () => {
      await EconomyRepo.addCoins(HITTER, 1, 'test', 'seed');
      const bot = buildBot();
      await click(bot, `superhit_${OWNER}`, HITTER, { chatId: -1001000000009, chatType: 'supergroup' });
      expect(texts(bot, HITTER)).toEqual(['🌟 *Super Hit Terkirim!*']);
      expect(bot.callsTo('sendMessage').map((c) => String(c.payload.chat_id))).toEqual([String(HITTER), String(OWNER)]);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
    });

    it('sedang dalam chat: ditolak sebelum koin dipotong', async () => {
      await EconomyRepo.addCoins(HITTER, 2, 'test', 'seed');
      await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status) VALUES (1, 888888, ?, 'active')", [HITTER]);
      const bot = buildBot();
      await click(bot, `superhit_${OWNER}`, HITTER);
      expect(await coins()).toBe(2);
    });
  });

  describe('request kedaluwarsa (job)', () => {
    const age = (id, min) => db.query('UPDATE hitme_requests SET created_at = NOW() - INTERVAL ? MINUTE WHERE id = ?', [min, id]);

    it('> 10 menit jadi expired, hitter diberi tahu; yang baru tidak disentuh', async () => {
      const bot = buildBot();
      await hit(bot, HITTER);
      const [r1] = await requests();
      await age(r1.id, 11);
      expect(await bot.hit.requestManager.cleanupExpired()).toBe(1);
      expect((await requests())[0].status).toBe('expired');
      expect(texts(bot, HITTER).at(-1)).toMatch(/kedaluwarsa/);

      await hit(bot, HITTER2);
      expect(await bot.hit.requestManager.cleanupExpired()).toBe(0);
    });

    it('request tertua (yang tampil) kedaluwarsa: antrian maju ke berikutnya', async () => {
      const bot = buildBot();
      await hit(bot, HITTER);
      await hit(bot, HITTER2);
      const [r1, r2] = await requests();
      await age(r1.id, 11);
      await bot.hit.requestManager.cleanupExpired();
      expect(approvalBtn(bot, 'approve')).toBe(`approve_hitme_${r2.id}`);
      expect(to(bot, OWNER).filter((c) => c.payload.reply_markup)).toHaveLength(2);
    });

    it('semua kedaluwarsa bersamaan: tidak ada notifikasi ke request yang sudah expired', async () => {
      const bot = buildBot();
      await hit(bot, HITTER);
      await hit(bot, HITTER2);
      for (const r of await requests()) await age(r.id, 15);
      await bot.hit.requestManager.cleanupExpired();
      expect((await requests()).map((r) => r.status)).toEqual(['expired', 'expired']);
      expect(to(bot, OWNER).filter((c) => c.payload.reply_markup)).toHaveLength(1);
    });
  });

  describe('command admin chat', () => {
    it('hanya ADMIN_ID; non-admin ditolak', async () => {
      const bot = buildBot();
      for (const c of ['chatstatus', 'forceend', 'debugchat', 'syncsessions', 'forceuser']) {
        bot.resetCalls();
        await sendUpdate(bot, command(c, '1', { userId: HITTER }));
        expect(texts(bot, HITTER)[0]).toMatch(/hanya untuk admin/);
      }
    });

    it('/chatstatus menampilkan jumlah sesi & request pending', async () => {
      const bot = buildBot();
      await hit(bot);
      await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status) VALUES (1, 5, 6, 'active')");
      bot.resetCalls();
      await sendUpdate(bot, command('chatstatus', '', { userId: ADMIN }));
      const t = texts(bot, ADMIN)[0];
      expect(t).toMatch(/Active Chat Users: 1/);
      expect(t).toMatch(/Pending Requests: 1/);
      expect(t).toMatch(/5 \(confessor\), 6 \(hitter\)/);
    });

    it('/forceend mengakhiri sesi user & memberi tahu kedua pihak; id salah / tanpa sesi', async () => {
      const bot = buildBot();
      await hit(bot);
      await click(bot, approvalBtn(bot, 'approve'), OWNER);
      bot.resetCalls();
      await sendUpdate(bot, command('forceend', String(HITTER), { userId: ADMIN }));
      expect((await chats())[0].status).toBe('ended');
      expect(texts(bot, OWNER)[0]).toMatch(/diakhiri oleh administrator/);
      expect(texts(bot, ADMIN)[0]).toMatch(/berhasil diakhiri/);

      await sendUpdate(bot, command('forceend', String(HITTER), { userId: ADMIN }));
      expect(texts(bot, ADMIN).at(-1)).toMatch(/tidak sedang dalam chat session/);
      await sendUpdate(bot, command('forceend', 'abc', { userId: ADMIN }));
      expect(texts(bot, ADMIN).at(-1)).toMatch(/harus berupa angka/);
      await sendUpdate(bot, command('forceend', '', { userId: ADMIN }));
      expect(texts(bot, ADMIN).at(-1)).toMatch(/Gunakan: \/forceend/);
    });

    it('/forceuser membersihkan sesi aktif user tanpa notifikasi', async () => {
      const bot = buildBot();
      await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status) VALUES (1, 5, 6, 'active')");
      await sendUpdate(bot, command('forceuser', '6', { userId: ADMIN }));
      expect((await chats())[0].status).toBe('ended');
      expect(texts(bot, ADMIN)[0]).toMatch(/berhasil/);
      expect(to(bot, 5)).toHaveLength(0);
    });

    it('/syncsessions dan /debugchat tidak melempar', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('syncsessions', '', { userId: ADMIN }));
      await sendUpdate(bot, command('debugchat', '', { userId: ADMIN }));
      expect(bot.errors).toHaveLength(0);
      expect(texts(bot, ADMIN).join()).toMatch(/Selesai/);
    });

    it('tombol Force Cleanup hanya untuk diri sendiri', async () => {
      const bot = buildBot();
      await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status) VALUES (1, ?, 6, 'active')", [HITTER]);
      await click(bot, `force_cleanup_${OWNER}`, HITTER);
      expect(texts(bot, HITTER)[0]).toMatch(/hanya bisa cleanup session sendiri/);
      expect((await chats())[0].status).toBe('active');
      await click(bot, `force_cleanup_${HITTER}`, HITTER);
      expect((await chats())[0].status).toBe('ended');
    });
  });
});

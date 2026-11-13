// Fitur P2: Reveal identitas di chat anonim (src/handlers/chat/reveal-manager.js).
// Status di anonymous_chats (reveal_requested_by, revealed_at; migrations/004). MySQL test, Telegram di-stub.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import hitMeCommand from '../../src/commands/hitme.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { command, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const CONF = 222222; // confessor
const HIT = 111111; // hitter
const OUT = 555555; // bukan peserta
const TABLES = ['users', 'confessions', 'anonymous_chats', 'hitme_requests', 'action_rate_limits', 'rank_confession_limits', 'bot_config', 'leaderboards'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const same = (a, b) => String(a) === String(b);

function buildBot({ blocked = [], getChat } = {}) {
  const bot = createTestBot({
    responses: {
      sendMessage: (p) => {
        if (blocked.some((id) => same(id, p.chat_id))) throw new Error('Forbidden: bot was blocked by the user');
        return { message_id: 1, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text };
      },
      getChat: getChat ?? ((p) => ({ id: p.chat_id, type: 'private', first_name: `Nama${p.chat_id}`, last_name: 'Belakang', username: `tg${p.chat_id}` })),
    },
  });
  bot.hit = hitMeCommand(bot);
  return bot;
}

const to = (bot, id) => bot.callsTo('sendMessage').filter((c) => same(c.payload.chat_id, id));
const texts = (bot, id) => to(bot, id).map((c) => c.payload.text);
const click = (bot, data, userId) => sendUpdate(bot, callbackQuery(data, { userId }));
const cmd = (bot, c, userId, o = {}) => sendUpdate(bot, command(c, '', { userId, ...o }));
const chatRow = async () => (await q('SELECT * FROM anonymous_chats'))[0];
const btn = (bot, userId, kind) =>
  to(bot, userId).flatMap((c) => c.payload.reply_markup?.inline_keyboard?.flat() ?? []).find((b) => b.callback_data.startsWith(kind))?.callback_data;

describe('fitur Reveal identitas', () => {
  let sid;
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 0);
    await resetDb(TABLES);
    await seedUser({ telegram_id: HIT, username: 'hitter', gender: 'laki-laki', origin: 'Bandung', rank: 'member' });
    await seedUser({ telegram_id: CONF, username: 'owner', gender: 'perempuan', origin: 'Surabaya', rank: 'vip' });
    await db.query("INSERT INTO confessions (telegram_id, message_text, status) VALUES (?, 'x', 'published')", [CONF]);
    const [r] = await db.query("INSERT INTO anonymous_chats (confession_id, confessor_id, hitter_id, status, last_message_at) VALUES (1, ?, ?, 'active', NOW())", [CONF, HIT]);
    sid = r.insertId;
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  it('pesan awal sesi memuat tombol Reveal untuk kedua pihak', async () => {
    const bot = buildBot();
    await bot.hit.chatManager.notifySessionStart(CONF, HIT, sid);
    for (const id of [CONF, HIT]) {
      const data = to(bot, id)[0].payload.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(data).toContain(`reveal_request_${sid}`);
    }
  });

  describe('permintaan', () => {
    it('/reveal: lawan dapat tombol setuju/tolak, peminta dapat konfirmasi, tersimpan di DB', async () => {
      const bot = buildBot();
      await cmd(bot, 'reveal', HIT);
      expect(texts(bot, CONF)[0]).toMatch(/Hitter ingin reveal/);
      expect(btn(bot, CONF, 'reveal_accept_')).toBe(`reveal_accept_${sid}`);
      expect(btn(bot, CONF, 'reveal_decline_')).toBe(`reveal_decline_${sid}`);
      expect(texts(bot, HIT)[0]).toMatch(/Permintaan Reveal Terkirim/);
      expect(String((await chatRow()).reveal_requested_by)).toBe(String(HIT));
    });

    it('tombol reveal_request_<id> sama dengan /reveal', async () => {
      const bot = buildBot();
      await click(bot, `reveal_request_${sid}`, CONF);
      expect(texts(bot, HIT)[0]).toMatch(/Confessor ingin reveal/);
    });

    it('tanpa sesi aktif: ditolak', async () => {
      const bot = buildBot();
      await cmd(bot, 'reveal', OUT);
      expect(texts(bot, OUT)[0]).toMatch(/tidak sedang dalam chat anonymous/);
    });

    it('di grup diabaikan', async () => {
      const bot = buildBot();
      await cmd(bot, 'reveal', HIT, { chatType: 'supergroup' });
      expect(bot.calls).toHaveLength(0);
    });

    it('minta dua kali: lawan hanya dinotifikasi sekali', async () => {
      const bot = buildBot();
      await cmd(bot, 'reveal', HIT);
      await cmd(bot, 'reveal', HIT);
      expect(to(bot, CONF)).toHaveLength(1);
      expect(texts(bot, HIT).at(-1)).toMatch(/masih menunggu/);
    });

    it('tombol dari sesi lama (id beda) ditolak', async () => {
      const bot = buildBot();
      await click(bot, `reveal_request_${sid + 99}`, HIT);
      expect(texts(bot, HIT)[0]).toMatch(/tidak aktif/);
      expect((await chatRow()).reveal_requested_by).toBeNull();
    });

    it('lawan memblokir bot: permintaan dibatalkan dan peminta diberi tahu', async () => {
      const bot = buildBot({ blocked: [CONF] });
      await cmd(bot, 'reveal', HIT);
      expect((await chatRow()).reveal_requested_by).toBeNull();
      expect(texts(bot, HIT).at(-1)).toMatch(/gagal dikirim/);
    });
  });

  describe('setuju', () => {
    it('kedua pihak menerima kartu identitas; revealed_at terisi', async () => {
      const bot = buildBot();
      await cmd(bot, 'reveal', HIT);
      bot.resetCalls();
      await click(bot, `reveal_accept_${sid}`, CONF);

      const row = await chatRow();
      expect(row.revealed_at).not.toBeNull();
      const toConf = texts(bot, CONF)[0];
      expect(toConf).toMatch(/Hitter Identity/);
      expect(toConf).toMatch(/Nama: Nama111111 Belakang/);
      expect(toConf).toMatch(/@tg111111/);
      expect(toConf).toMatch(/Gender: laki-laki/);
      expect(toConf).toMatch(/Origin: Bandung/);
      const toHit = texts(bot, HIT)[0];
      expect(toHit).toMatch(/Confessor Identity/);
      expect(toHit).toMatch(/Rank: vip/);
      expect(bot.callsTo('editMessageText').at(-1).payload.text).toMatch(/Berhasil Di-reveal/);
    });

    it('klik setuju dua kali: kartu hanya dikirim sekali', async () => {
      const bot = buildBot();
      await cmd(bot, 'reveal', HIT);
      bot.resetCalls();
      await Promise.all([click(bot, `reveal_accept_${sid}`, CONF), click(bot, `reveal_accept_${sid}`, CONF)]);
      expect(to(bot, HIT)).toHaveLength(1);
      expect(to(bot, CONF)).toHaveLength(1);
    });

    it('peminta tidak bisa menyetujui permintaannya sendiri; orang luar diabaikan', async () => {
      const bot = buildBot();
      await cmd(bot, 'reveal', HIT);
      await click(bot, `reveal_accept_${sid}`, HIT);
      await click(bot, `reveal_accept_${sid}`, OUT);
      expect((await chatRow()).revealed_at).toBeNull();
    });

    it('lawan sudah meminta lebih dulu: /reveal dari sisi lain langsung reveal mutual', async () => {
      const bot = buildBot();
      await cmd(bot, 'reveal', HIT);
      bot.resetCalls();
      await cmd(bot, 'reveal', CONF);
      expect((await chatRow()).revealed_at).not.toBeNull();
      expect(texts(bot, HIT)[0]).toMatch(/Confessor Identity/);
    });

    it('sudah reveal: /reveal lagi memberi pesan "sudah"', async () => {
      const bot = buildBot();
      await cmd(bot, 'reveal', HIT);
      await click(bot, `reveal_accept_${sid}`, CONF);
      await cmd(bot, 'reveal', HIT);
      expect(texts(bot, HIT).at(-1)).toMatch(/sudah di-reveal/);
    });

    it('nama Telegram dengan karakter Markdown tidak merusak pengiriman (tanpa parse_mode)', async () => {
      const bot = buildBot({ getChat: (p) => ({ id: p.chat_id, type: 'private', first_name: 'A_B*[x`', username: 'u_name' }) });
      await cmd(bot, 'reveal', HIT);
      await click(bot, `reveal_accept_${sid}`, CONF);
      const msg = to(bot, CONF).at(-1).payload;
      expect(msg.text).toContain('A_B*[x`');
      expect(msg.parse_mode).toBeUndefined();
    });

    it('getChat gagal: tetap reveal dengan data DB', async () => {
      const bot = buildBot({ getChat: () => { throw new Error('chat not found'); } });
      await cmd(bot, 'reveal', HIT);
      await click(bot, `reveal_accept_${sid}`, CONF);
      expect(texts(bot, CONF).at(-1)).toMatch(/Username: @hitter/);
      expect((await chatRow()).revealed_at).not.toBeNull();
    });

    it('sesi sudah berakhir: setuju ditolak', async () => {
      const bot = buildBot();
      await cmd(bot, 'reveal', HIT);
      await db.query("UPDATE anonymous_chats SET status = 'ended'");
      await click(bot, `reveal_accept_${sid}`, CONF);
      expect((await chatRow()).revealed_at).toBeNull();
      expect(bot.callsTo('editMessageText').at(-1).payload.text).toMatch(/tidak aktif/);
    });
  });

  describe('tolak', () => {
    it('peminta diberi tahu; permintaan dihapus sehingga bisa diminta lagi', async () => {
      const bot = buildBot();
      await cmd(bot, 'reveal', HIT);
      await click(bot, `reveal_decline_${sid}`, CONF);
      expect(texts(bot, HIT).at(-1)).toMatch(/Reveal Ditolak/);
      expect((await chatRow()).reveal_requested_by).toBeNull();
      expect((await chatRow()).revealed_at).toBeNull();

      await cmd(bot, 'reveal', HIT);
      expect(to(bot, CONF)).toHaveLength(2); // permintaan baru terkirim
    });

    it('peminta dan orang luar tidak bisa menolak', async () => {
      const bot = buildBot();
      await cmd(bot, 'reveal', HIT);
      await click(bot, `reveal_decline_${sid}`, HIT);
      await click(bot, `reveal_decline_${sid}`, OUT);
      expect(String((await chatRow()).reveal_requested_by)).toBe(String(HIT));
    });
  });

  describe('setelah reveal', () => {
    const send = (bot, from, text) =>
      bot.hit.chatManager.sendAnonymousMessage({ telegram: bot.telegram, reply: (t) => bot.telegram.sendMessage(from, t) }, from, text);

    it('sebelum reveal label peran; sesudah reveal label @username pengirim', async () => {
      const bot = buildBot();
      await send(bot, HIT, 'a');
      expect(texts(bot, CONF).at(-1)).toBe('💝 Hitter: a');

      await cmd(bot, 'reveal', HIT);
      await click(bot, `reveal_accept_${sid}`, CONF);
      await send(bot, HIT, 'b');
      await send(bot, CONF, 'c');
      expect(texts(bot, CONF).at(-1)).toBe('@hitter: b');
      expect(texts(bot, HIT).at(-1)).toBe('@owner: c');
    });

    it('checkMutualRevealStatus mengikuti DB', async () => {
      const bot = buildBot();
      expect((await bot.hit.revealManager.checkMutualRevealStatus(sid)).bothRevealed).toBe(false);
      await cmd(bot, 'reveal', HIT);
      await click(bot, `reveal_accept_${sid}`, CONF);
      expect((await bot.hit.revealManager.checkMutualRevealStatus(sid)).bothRevealed).toBe(true);
    });
  });
});

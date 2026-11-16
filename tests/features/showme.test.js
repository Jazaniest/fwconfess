// Fitur P2: Show Me (minta -> setuju/tolak). Memakai showMeHandler asli + MySQL test; hanya Telegram yang di-stub.
// Request Show Me disimpan di memori handler (bukan DB); yang ditulis ke DB hanya action_rate_limits ('showme').
// Perilaku bertanda [KARAKTERISASI] hanya merekam kondisi sekarang (lihat pertanyaan terbuka di STATUS.md).
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import showMeHandler from '../../src/handlers/showme/showme.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const OWNER = 222222;
const REQ = 111111;
const REQ2 = 333333;
const CH_MSG = 7001; // channel_message_id confession milik OWNER
const TABLES = ['users', 'confessions', 'action_rate_limits', 'rank_confession_limits', 'bot_config', 'showme_requests'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const same = (a, b) => String(a) === String(b);

function buildBot({ inChat = [], ownerUsername = 'owner_x', failOwner = null, failGetChat = false, failEdit = false, breakRef = null } = {}) {
  let seq = 9000;
  const sent = []; // { chat, id } semua pesan yang dibuat bot
  const bot = createTestBot({
    responses: {
      sendMessage: (p) => {
        if (breakRef?.on && same(p.chat_id, REQ)) throw new Error('network down');
        if (failOwner && same(p.chat_id, OWNER) && p.reply_markup?.inline_keyboard) throw failOwner;
        const id = ++seq;
        sent.push({ chat: p.chat_id, id });
        return { message_id: id, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text };
      },
      editMessageText: (p) => {
        if (breakRef?.on && same(p.chat_id, REQ)) throw new Error('network down');
        if (failEdit) throw new Error('Bad Request: message to edit not found');
        return { message_id: p.message_id, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text };
      },
      getChat: (p) => {
        if (failGetChat) throw new Error('Bad Request: chat not found');
        return { id: p.chat_id, type: 'private', username: ownerUsername ?? undefined };
      },
    },
  });
  bot.sent = sent;
  // Async seperti ChatManager.isUserInChat asli: stub sinkron pernah menyembunyikan `await` yang hilang di handler.
  const chatManager = { isUserInChat: async (id) => inChat.includes(id) };
  bot.showMe = showMeHandler(bot, chatManager);
  return bot;
}

const toChat = (bot, id) => bot.callsTo('sendMessage').filter((c) => same(c.payload.chat_id, id));
const texts = (bot, id) => toChat(bot, id).map((c) => c.payload.text);
const edits = (bot, id) => bot.callsTo('editMessageText').filter((c) => same(c.payload.chat_id, id));
const ownerNotifs = (bot) => toChat(bot, OWNER).filter((c) => c.payload.reply_markup?.inline_keyboard);
const requestIds = (bot) =>
  ownerNotifs(bot).map((c) => c.payload.reply_markup.inline_keyboard[0][0].callback_data.split(':')[1]);
const click = (bot, data, userId) => sendUpdate(bot, callbackQuery(data, { userId }));
const askShowMe = (bot, userId = REQ, channelMsgId = CH_MSG) => click(bot, `show_me:${channelMsgId}`, userId);
const actionRows = (userId) => q("SELECT * FROM action_rate_limits WHERE telegram_id = ? AND action_type = 'showme'", [userId]);
const insertAction = (userId, type, hoursAgo) =>
  db.query(
    'INSERT INTO action_rate_limits (telegram_id, action_type, sent_at) VALUES (?, ?, NOW() - INTERVAL ? HOUR)',
    [userId, type, hoursAgo]
  );

describe('fitur Show Me', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
    await db.query(
      "INSERT INTO rank_confession_limits (`rank`, max_count, is_active, hitme_max_count, showme_max_count) VALUES ('member', 1, 1, 1, 2), ('vip', 5, 1, 5, 4)"
    );
    await seedUser({ telegram_id: OWNER, username: 'owner_x', gender: 'perempuan', origin: 'Surabaya', rank: 'member' });
    await seedUser({ telegram_id: REQ, username: 'req', gender: 'laki-laki', origin: 'Bandung', rank: 'member' });
    await db.query(
      "INSERT INTO confessions (telegram_id, message_text, status, channel_message_id) VALUES (?, 'rahasia', 'published', ?)",
      [OWNER, CH_MSG]
    );
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });
  afterAll(closeDb);

  describe('minta (show_me)', () => {
    it('happy path: owner dapat notifikasi + tombol, peminta dapat konfirmasi, kuota tercatat di DB', async () => {
      const bot = buildBot();
      await askShowMe(bot);

      expect(texts(bot, REQ)).toHaveLength(1);
      expect(texts(bot, REQ)[0]).toContain('Permintaan Show Me terkirim');

      const [notif] = ownerNotifs(bot);
      expect(notif.payload.parse_mode).toBe('MarkdownV2');
      expect(notif.payload.text).toContain('laki\\-laki');
      expect(notif.payload.text).toContain('Bandung');
      expect(notif.payload.text).not.toContain('req'); // username peminta tidak bocor
      const [row] = notif.payload.reply_markup.inline_keyboard;
      expect(row.map((b) => b.text)).toEqual(['✅ Setuju', '❌ Tolak']);
      expect(row[0].callback_data).toMatch(/^approve_show:req_/);
      expect(row[1].callback_data).toMatch(/^reject_show:req_/);

      const rows = await actionRows(REQ);
      expect(rows).toHaveLength(1);
      expect(rows[0].action_type).toBe('showme');
      expect(await q('SELECT * FROM action_rate_limits')).toHaveLength(1);
      expect(await bot.showMe.getPendingRequestsCount()).toBe(1);
      expect(await bot.showMe.getOwnerQueueCount(OWNER)).toBe(1);
      // tidak menyentuh data confession / user
      expect((await q('SELECT status, channel_message_id FROM confessions'))[0]).toMatchObject({ status: 'published', channel_message_id: CH_MSG });
    });

    it('user baru (belum terdaftar): ditolak, tidak ada notifikasi ke owner, tidak ada baris DB', async () => {
      const bot = buildBot();
      await askShowMe(bot, 555555);
      expect(texts(bot, 555555)[0]).toContain('belum terdaftar');
      expect(toChat(bot, 555555)[0].payload.reply_markup.inline_keyboard[0][0].callback_data).toBe('btn_register');
      expect(ownerNotifs(bot)).toHaveLength(0);
      expect(await q('SELECT * FROM action_rate_limits')).toHaveLength(0);
      expect(await bot.showMe.getPendingRequestsCount()).toBe(0);
    });

    it('user lama dengan rank lain: rank peminta tampil di notifikasi owner', async () => {
      await seedUser({ telegram_id: REQ2, username: 'vipuser', gender: 'perempuan', origin: 'Medan', rank: 'vip' });
      const bot = buildBot();
      await askShowMe(bot, REQ2);
      expect(ownerNotifs(bot)[0].payload.text).toContain('vip');
      expect(ownerNotifs(bot)[0].payload.text).toContain('Medan');
    });

    it('confession sendiri: ditolak tanpa catatan kuota', async () => {
      const bot = buildBot();
      await askShowMe(bot, OWNER);
      expect(texts(bot, OWNER)[0]).toContain('tidak bisa melakukan Show Me pada confession sendiri');
      expect(ownerNotifs(bot)).toHaveLength(0);
      expect(await q('SELECT * FROM action_rate_limits')).toHaveLength(0);
    });

    it.each([['99999'], ['abc'], ['0'], ['-1'], ['9'.repeat(25)], ["1' OR '1'='1"], ['%']])(
      'input aneh show_me:%s -> "tidak ditemukan", tidak ada efek samping',
      async (arg) => {
        const bot = buildBot();
        await askShowMe(bot, REQ, arg);
        expect(texts(bot, REQ)).toEqual(['❌ Confession tidak ditemukan\\.']);
        expect(ownerNotifs(bot)).toHaveLength(0);
        expect(await q('SELECT * FROM action_rate_limits')).toHaveLength(0);
        expect(await bot.showMe.getPendingRequestsCount()).toBe(0);
      }
    );

    it('id dengan awalan angka valid ("7001abc") ditolak (harus angka murni)', async () => {
      const bot = buildBot();
      await askShowMe(bot, REQ, `${CH_MSG}abc`);
      expect(texts(bot, REQ)).toEqual(['❌ Confession tidak ditemukan\\.']);
      expect(ownerNotifs(bot)).toHaveLength(0);
      expect(await actionRows(REQ)).toHaveLength(0);
    });

    it('sedang dalam sesi chat: ditolak lewat answerCbQuery, tidak ada pesan/DB', async () => {
      const bot = buildBot({ inChat: [REQ] });
      await askShowMe(bot);
      const answers = bot.callsTo('answerCallbackQuery');
      // Telegram hanya menampilkan jawaban PERTAMA sebuah callback: alert harus jadi satu-satunya jawaban.
      expect(answers).toHaveLength(1);
      expect(answers[0].payload.text).toContain('sedang dalam sesi chat');
      expect(answers[0].payload.show_alert).toBe(true);
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
      expect(await q('SELECT * FROM action_rate_limits')).toHaveLength(0);
    });

    it('tombol ditekan dua kali: permintaan kedua ditolak, hanya 1 notifikasi & 1 baris kuota', async () => {
      const bot = buildBot();
      await askShowMe(bot);
      await askShowMe(bot);
      expect(texts(bot, REQ).at(-1)).toContain('sudah mengirim permintaan Show Me untuk confession ini');
      expect(ownerNotifs(bot)).toHaveLength(1);
      expect(await actionRows(REQ)).toHaveLength(1);
      expect(await bot.showMe.getPendingRequestsCount()).toBe(1);
    });

    it('tombol ditekan bersamaan (Promise.all): hanya satu request & satu baris kuota', async () => {
      const bot = buildBot();
      await Promise.all([askShowMe(bot), askShowMe(bot), askShowMe(bot)]);
      expect(await bot.showMe.getPendingRequestsCount()).toBe(1);
      expect(await actionRows(REQ)).toHaveLength(1);
      expect(ownerNotifs(bot)).toHaveLength(1);
      expect(texts(bot, REQ)).toHaveLength(1);
    });

    it('klik paralel ke confession berbeda tidak melewati kuota', async () => {
      await db.query("INSERT INTO confessions (telegram_id, message_text, status, channel_message_id) VALUES (?, 'b', 'published', 7002), (?, 'c', 'published', 7003)", [OWNER, OWNER]);
      await insertAction(REQ, 'showme', 1); // sisa 1 dari 2
      const bot = buildBot();
      await Promise.all([askShowMe(bot, REQ, 7001), askShowMe(bot, REQ, 7002), askShowMe(bot, REQ, 7003)]);
      expect(await actionRows(REQ)).toHaveLength(2);
    });

    it('id internal confessions.id (bukan channel message id) tidak dikenali', async () => {
      // Tombol dari menfess memakai channel_message_id (dites di confess.test.js).
      const [{ id }] = await q('SELECT id FROM confessions');
      expect(id).not.toBe(CH_MSG);
      const bot = buildBot();
      await askShowMe(bot, REQ, id);
      expect(texts(bot, REQ)).toEqual(['❌ Confession tidak ditemukan\\.']);
      expect(ownerNotifs(bot)).toHaveLength(0);
    });

    it('origin dengan karakter MarkdownV2 di-escape di notifikasi owner', async () => {
      await db.query('UPDATE users SET origin = ? WHERE telegram_id = ?', ['Jakarta-Selatan (Kebayoran).', REQ]);
      const bot = buildBot();
      await askShowMe(bot);
      expect(ownerNotifs(bot)[0].payload.text).toContain('Jakarta\\-Selatan \\(Kebayoran\\)\\.');
    });

    describe('rate limit (action_rate_limits)', () => {
      it('batas rank member = 2: permintaan ke-3 diblokir, DB tidak bertambah', async () => {
        await insertAction(REQ, 'showme', 1);
        await insertAction(REQ, 'showme', 2);
        const bot = buildBot();
        await askShowMe(bot);
        expect(texts(bot, REQ)[0]).toContain('sudah melakukan Show Me 2x dalam 8 jam terakhir');
        expect(texts(bot, REQ)[0]).toContain('Coba lagi setelah');
        expect(texts(bot, REQ)[0]).toMatch(/Coba lagi setelah: \d{2} \S+ \d{4} pukul \d{2}\\\.\d{2} WIB/); // WIB, "." di-escape (MarkdownV2)
        expect(ownerNotifs(bot)).toHaveLength(0);
        expect(await actionRows(REQ)).toHaveLength(2);
      });

      it('di bawah batas: lolos dan baris kuota bertambah', async () => {
        await insertAction(REQ, 'showme', 1);
        const bot = buildBot();
        await askShowMe(bot);
        expect(ownerNotifs(bot)).toHaveLength(1);
        expect(await actionRows(REQ)).toHaveLength(2);
      });

      it('aksi lebih tua dari jendela 8 jam tidak dihitung', async () => {
        await insertAction(REQ, 'showme', 9);
        await insertAction(REQ, 'showme', 10);
        const bot = buildBot();
        await askShowMe(bot);
        expect(ownerNotifs(bot)).toHaveLength(1);
      });

      it('aksi confess/hitme dan aksi user lain tidak mengurangi kuota showme', async () => {
        await insertAction(REQ, 'confess', 1);
        await insertAction(REQ, 'hitme', 1);
        await insertAction(REQ2, 'showme', 1);
        await insertAction(REQ2, 'showme', 1);
        const bot = buildBot();
        await askShowMe(bot);
        expect(ownerNotifs(bot)).toHaveLength(1);
      });

      it('jendela mengikuti bot_config.confession_window_hours', async () => {
        await db.query("INSERT INTO bot_config (`key`, `value`) VALUES ('confession_window_hours', '1')");
        await insertAction(REQ, 'showme', 2);
        await insertAction(REQ, 'showme', 3);
        const bot = buildBot();
        await askShowMe(bot);
        expect(ownerNotifs(bot)).toHaveLength(1);
      });

      it('rank system off: rank vip tetap memakai batas member (2)', async () => {
        await db.query("UPDATE users SET `rank` = 'vip' WHERE telegram_id = ?", [REQ]);
        await insertAction(REQ, 'showme', 1);
        await insertAction(REQ, 'showme', 1);
        const bot = buildBot();
        await askShowMe(bot);
        expect(ownerNotifs(bot)).toHaveLength(0);
        expect(texts(bot, REQ)[0]).toContain('2x');
      });

      it('rank system on: rank vip memakai showme_max_count vip (4)', async () => {
        await db.query("INSERT INTO bot_config (`key`, `value`) VALUES ('rank_system_enabled', '1')");
        await db.query("UPDATE users SET `rank` = 'vip' WHERE telegram_id = ?", [REQ]);
        await insertAction(REQ, 'showme', 1);
        await insertAction(REQ, 'showme', 1);
        await insertAction(REQ, 'showme', 1);
        const bot = buildBot();
        await askShowMe(bot);
        expect(ownerNotifs(bot)).toHaveLength(1);
        await resetDb(['action_rate_limits']);
        for (let i = 0; i < 4; i++) await insertAction(REQ, 'showme', 1);
        const bot2 = buildBot();
        await askShowMe(bot2);
        expect(ownerNotifs(bot2)).toHaveLength(0);
        expect(texts(bot2, REQ)[0]).toContain('4x');
      });

      it('showme_max_count NULL: batas default 1 (bukan terblokir selamanya)', async () => {
        await db.query("UPDATE rank_confession_limits SET showme_max_count = NULL WHERE `rank` = 'member'");
        const bot = buildBot();
        await askShowMe(bot);
        expect(ownerNotifs(bot)).toHaveLength(1);
        const bot2 = buildBot();
        await click(bot2, `show_me:${CH_MSG}`, REQ);
        expect(texts(bot2, REQ)[0]).toContain('1x');
      });

      it('rank tanpa baris di rank_confession_limits: batas default 1', async () => {
        await resetDb(['rank_confession_limits']);
        await insertAction(REQ, 'showme', 1);
        const bot = buildBot();
        await askShowMe(bot);
        expect(ownerNotifs(bot)).toHaveLength(0);
        expect(texts(bot, REQ)[0]).toContain('1x');
      });
    });

    describe('antrian per owner', () => {
      beforeEach(async () => {
        await seedUser({ telegram_id: REQ2, username: 'req2', gender: 'perempuan', origin: 'Medan', rank: 'member' });
      });

      it('peminta kedua mengantre: owner hanya dapat 1 notifikasi aktif', async () => {
        const bot = buildBot();
        await askShowMe(bot, REQ);
        await askShowMe(bot, REQ2);
        expect(ownerNotifs(bot)).toHaveLength(1);
        expect(await bot.showMe.getOwnerQueueCount(OWNER)).toBe(2);
        expect(await actionRows(REQ2)).toHaveLength(1);
      });

      it('setelah setuju, peminta berikutnya diberi tahu dan owner dapat notifikasi baru', async () => {
        const bot = buildBot();
        await askShowMe(bot, REQ);
        await askShowMe(bot, REQ2);
        await click(bot, `approve_show:${requestIds(bot)[0]}`, OWNER);

        expect(texts(bot, REQ2).at(-1)).toContain('Permintaan kamu sedang diproses');
        expect(ownerNotifs(bot)).toHaveLength(2);
        expect(await bot.showMe.getOwnerQueueCount(OWNER)).toBe(1);
      });

      it('setelah tolak, antrian berikutnya juga maju; setelah semua selesai antrian kosong', async () => {
        const bot = buildBot();
        await askShowMe(bot, REQ);
        await askShowMe(bot, REQ2);
        await click(bot, `reject_show:${requestIds(bot)[0]}`, OWNER);
        expect(ownerNotifs(bot)).toHaveLength(2);
        await click(bot, `approve_show:${requestIds(bot)[1]}`, OWNER);
        expect(await bot.showMe.getOwnerQueueCount(OWNER)).toBe(0);
        expect(await bot.showMe.getPendingRequestsCount()).toBe(0);
      });
    });

    describe('gagal kirim ke owner', () => {
      it('owner memblokir bot (403): peminta diberi tahu, request dibersihkan', async () => {
        const err = Object.assign(new Error('Forbidden: bot was blocked by the user'), { code: 403 });
        const bot = buildBot({ failOwner: err });
        await askShowMe(bot);
        expect(edits(bot, REQ).at(-1).payload.text).toContain('memblokir bot');
        expect(await bot.showMe.getPendingRequestsCount()).toBe(0);
        expect(await bot.showMe.getOwnerQueueCount(OWNER)).toBe(0);
      });

      it('kuota showme TIDAK terpakai bila notifikasi ke owner gagal', async () => {
        const err = Object.assign(new Error('Forbidden'), { code: 403 });
        const bot = buildBot({ failOwner: err });
        await askShowMe(bot);
        expect(await actionRows(REQ)).toHaveLength(0);
      });

      it('error Telegram lain: pesan gagal generik', async () => {
        const bot = buildBot({ failOwner: new Error('Bad Request: can\'t parse entities') });
        await askShowMe(bot);
        expect(edits(bot, REQ).at(-1).payload.text).toContain('Gagal mengirim permintaan Show Me');
        expect(await bot.showMe.getPendingRequestsCount()).toBe(0);
      });

      it('setelah gagal, permintaan ulang dapat diproses (antrian tidak macet)', async () => {
        const err = Object.assign(new Error('Forbidden'), { code: 403 });
        const bot = buildBot({ failOwner: err });
        await askShowMe(bot);
        const bot2 = buildBot(); // handler baru, request lama sudah bersih
        await askShowMe(bot2);
        expect(ownerNotifs(bot2)).toHaveLength(1);
      });
    });
  });

  describe('setuju (approve_show)', () => {
    async function setup(opts) {
      const bot = buildBot(opts);
      await askShowMe(bot);
      const rid = requestIds(bot)[0];
      const pendingMsgId = bot.sent.find((s) => same(s.chat, REQ)).id;
      bot.resetCalls();
      return { bot, rid, pendingMsgId };
    }

    it('happy path: data owner dikirim ke peminta (edit pesan menunggu), owner dapat konfirmasi', async () => {
      const { bot, rid, pendingMsgId } = await setup();
      await click(bot, `approve_show:${rid}`, OWNER);

      const [edit] = edits(bot, REQ);
      expect(edit.payload.message_id).toBe(pendingMsgId);
      expect(edit.payload.parse_mode).toBe('MarkdownV2');
      expect(edit.payload.text).toContain('PERMINTAAN SHOW ME DISETUJUI');
      expect(edit.payload.text).toContain('@owner\\_x');
      expect(edit.payload.text).toContain('perempuan');
      expect(edit.payload.text).toContain('Surabaya');
      expect(edit.payload.reply_markup.inline_keyboard[0][0].url).toBe('https://t.me/owner_x');
      expect(texts(bot, OWNER)).toEqual(['✅ Data kamu berhasil dibagikan\\!']);
      expect(await bot.showMe.getPendingRequestsCount()).toBe(0);
      expect(await bot.showMe.getOwnerQueueCount(OWNER)).toBe(0);
    });

    it('owner tanpa username Telegram: tombol memakai tg://user?id', async () => {
      const { bot, rid } = await setup({ ownerUsername: null });
      await click(bot, `approve_show:${rid}`, OWNER);
      const [edit] = edits(bot, REQ);
      expect(edit.payload.text).toContain('Tidak tersedia');
      expect(edit.payload.reply_markup.inline_keyboard[0][0].url).toBe(`tg://user?id=${OWNER}`);
    });

    it('origin owner dengan karakter MarkdownV2 di-escape di pesan data', async () => {
      await db.query('UPDATE users SET origin = ? WHERE telegram_id = ?', ['Jakarta-Selatan.', OWNER]);
      const { bot, rid } = await setup();
      await click(bot, `approve_show:${rid}`, OWNER);
      expect(edits(bot, REQ)[0].payload.text).toContain('Jakarta\\-Selatan\\.');
    });

    it('edit gagal: fallback kirim pesan baru ke peminta', async () => {
      const { bot, rid } = await setup({ failEdit: true });
      await click(bot, `approve_show:${rid}`, OWNER);
      expect(texts(bot, REQ).some((t) => t.includes('PERMINTAAN SHOW ME DISETUJUI'))).toBe(true);
    });

    it('tombol setuju ditekan dua kali: kedua kali "tidak ditemukan", data tidak dikirim ulang', async () => {
      const { bot, rid } = await setup();
      await click(bot, `approve_show:${rid}`, OWNER);
      await click(bot, `approve_show:${rid}`, OWNER);
      expect(edits(bot, REQ)).toHaveLength(1);
      expect(texts(bot, OWNER).at(-1)).toContain('tidak ditemukan atau sudah kedaluwarsa');
    });

    it('setuju lalu tolak (callback silang): tolak ditolak sebagai "tidak ditemukan"', async () => {
      const { bot, rid } = await setup();
      await click(bot, `approve_show:${rid}`, OWNER);
      await click(bot, `reject_show:${rid}`, OWNER);
      expect(edits(bot, REQ)).toHaveLength(1);
      expect(texts(bot, OWNER).at(-1)).toContain('tidak ditemukan atau sudah kedaluwarsa');
    });

    it('bukan owner (peminta atau orang lain): ditolak, request tetap pending dan owner masih bisa setuju', async () => {
      const { bot, rid } = await setup();
      await click(bot, `approve_show:${rid}`, REQ);
      await click(bot, `approve_show:${rid}`, 444444);
      expect(texts(bot, REQ).at(-1)).toContain('tidak memiliki otoritas');
      expect(texts(bot, 444444).at(-1)).toContain('tidak memiliki otoritas');
      expect(edits(bot, REQ)).toHaveLength(0);
      expect(await bot.showMe.getPendingRequestsCount()).toBe(1);

      await click(bot, `approve_show:${rid}`, OWNER);
      expect(edits(bot, REQ)).toHaveLength(1);
    });

    it('id request tidak dikenal / aneh: "tidak ditemukan", tidak ada kebocoran data', async () => {
      const { bot } = await setup();
      for (const bad of ['req_0_x', 'x', "' OR 1=1", '9'.repeat(40)]) {
        await click(bot, `approve_show:${bad}`, OWNER);
      }
      expect(texts(bot, OWNER).every((t) => t.includes('tidak ditemukan atau sudah kedaluwarsa'))).toBe(true);
      expect(edits(bot, REQ)).toHaveLength(0);
      expect(await bot.showMe.getPendingRequestsCount()).toBe(1);
    });

    it('owner sudah tidak ada di DB: ditolak, request tetap pending', async () => {
      const { bot, rid } = await setup();
      await db.query('DELETE FROM users WHERE telegram_id = ?', [OWNER]);
      await click(bot, `approve_show:${rid}`, OWNER);
      expect(texts(bot, OWNER).at(-1)).toContain('Data kamu tidak ditemukan di database');
      expect(edits(bot, REQ)).toHaveLength(0);
      expect(await bot.showMe.getPendingRequestsCount()).toBe(1);
    });

    it('getChat gagal: owner dapat pesan error, request tetap pending (bisa dicoba lagi)', async () => {
      const { bot, rid } = await setup({ failGetChat: true });
      await click(bot, `approve_show:${rid}`, OWNER);
      expect(texts(bot, OWNER).at(-1)).toContain('Gagal mengambil data Telegram');
      expect(edits(bot, REQ)).toHaveLength(0);
      expect(await bot.showMe.getPendingRequestsCount()).toBe(1);
    });

    it('persetujuan tidak mengubah DB (kuota & confession tetap)', async () => {
      const { bot, rid } = await setup();
      const before = await q('SELECT * FROM action_rate_limits');
      await click(bot, `approve_show:${rid}`, OWNER);
      expect(await q('SELECT * FROM action_rate_limits')).toEqual(before);
      expect(await q('SELECT * FROM confessions')).toHaveLength(1);
    });

    it('peminta boleh minta lagi setelah selesai (selama kuota ada); kuota terpakai tiap permintaan', async () => {
      const { bot, rid } = await setup();
      await click(bot, `approve_show:${rid}`, OWNER);
      await askShowMe(bot);
      expect(ownerNotifs(bot)).toHaveLength(1); // calls di-reset oleh setup(); ini notifikasi baru
      expect(await actionRows(REQ)).toHaveLength(2);
    });
  });

  describe('tolak (reject_show)', () => {
    async function setup() {
      const bot = buildBot();
      await askShowMe(bot);
      const rid = requestIds(bot)[0];
      const pendingMsgId = bot.sent.find((s) => same(s.chat, REQ)).id;
      bot.resetCalls();
      return { bot, rid, pendingMsgId };
    }

    it('happy path: peminta diberi tahu tanpa data owner, owner dapat konfirmasi', async () => {
      const { bot, rid, pendingMsgId } = await setup();
      await click(bot, `reject_show:${rid}`, OWNER);

      const [edit] = edits(bot, REQ);
      expect(edit.payload.message_id).toBe(pendingMsgId);
      expect(edit.payload.text).toContain('Permintaan Show Me Ditolak');
      for (const secret of ['owner', 'Surabaya', 'perempuan', String(OWNER)]) {
        expect(edit.payload.text).not.toContain(secret);
      }
      expect(edit.payload.reply_markup).toBeUndefined();
      expect(texts(bot, OWNER)[0]).toContain('berhasil ditolak');
      expect(await bot.showMe.getPendingRequestsCount()).toBe(0);
      expect(bot.callsTo('getChat')).toHaveLength(0);
    });

    it('tombol tolak ditekan dua kali: kedua kali "tidak ditemukan"', async () => {
      const { bot, rid } = await setup();
      await click(bot, `reject_show:${rid}`, OWNER);
      await click(bot, `reject_show:${rid}`, OWNER);
      expect(edits(bot, REQ)).toHaveLength(1);
      expect(texts(bot, OWNER).at(-1)).toContain('tidak ditemukan atau sudah kedaluwarsa');
    });

    it('tolak lalu setuju (callback silang): setuju tidak membocorkan data', async () => {
      const { bot, rid } = await setup();
      await click(bot, `reject_show:${rid}`, OWNER);
      await click(bot, `approve_show:${rid}`, OWNER);
      expect(edits(bot, REQ)).toHaveLength(1);
      expect(edits(bot, REQ)[0].payload.text).toContain('Ditolak');
      expect(texts(bot, OWNER).at(-1)).toContain('tidak ditemukan atau sudah kedaluwarsa');
    });

    it('bukan owner: ditolak, request tetap pending', async () => {
      const { bot, rid } = await setup();
      await click(bot, `reject_show:${rid}`, REQ);
      expect(texts(bot, REQ).at(-1)).toContain('tidak memiliki otoritas');
      expect(edits(bot, REQ)).toHaveLength(0);
      expect(await bot.showMe.getPendingRequestsCount()).toBe(1);
    });

    it('id request tidak dikenal: "tidak ditemukan"', async () => {
      const { bot } = await setup();
      await click(bot, 'reject_show:nope', OWNER);
      expect(texts(bot, OWNER).at(-1)).toContain('tidak ditemukan atau sudah kedaluwarsa');
      expect(await bot.showMe.getPendingRequestsCount()).toBe(1);
    });

    it('kuota tetap terpakai setelah ditolak (disengaja: anti-spam; DB tidak berubah)', async () => {
      const { bot, rid } = await setup();
      await click(bot, `reject_show:${rid}`, OWNER);
      expect(await actionRows(REQ)).toHaveLength(1);
    });
  });

  describe('tersimpan di DB (showme_requests)', () => {
    const statusOf = async (rid) => (await q('SELECT status FROM showme_requests WHERE request_id = ?', [rid]))[0]?.status;

    it('baris tersimpan benar: pending + notified_at terisi + pending_msg_id', async () => {
      const bot = buildBot();
      await askShowMe(bot);
      const [row] = await q('SELECT * FROM showme_requests');
      expect(row).toMatchObject({ from_user_id: REQ, to_user_id: OWNER, message_id: CH_MSG, status: 'pending' });
      expect(row.request_id).toBe(requestIds(bot)[0]);
      expect(row.pending_msg_id).toBe(bot.sent.find((s) => same(s.chat, REQ)).id);
      expect(row.notified_at).not.toBeNull();
      expect(row.resolved_at).toBeNull();
    });

    it('yang mengantre: notified_at NULL sampai gilirannya', async () => {
      await seedUser({ telegram_id: REQ2, username: 'req2' });
      const bot = buildBot();
      await askShowMe(bot, REQ);
      await askShowMe(bot, REQ2);
      const rows = await q('SELECT from_user_id, notified_at FROM showme_requests ORDER BY id');
      expect(rows[0].notified_at).not.toBeNull();
      expect(rows[1].notified_at).toBeNull();
      await click(bot, `approve_show:${requestIds(bot)[0]}`, OWNER);
      expect((await q('SELECT notified_at FROM showme_requests ORDER BY id'))[1].notified_at).not.toBeNull();
    });

    it('status akhir: approved / rejected / failed tercatat dengan resolved_at', async () => {
      await seedUser({ telegram_id: REQ2, username: 'req2' });
      const bot = buildBot();
      await askShowMe(bot, REQ);
      await askShowMe(bot, REQ2);
      const [r1] = requestIds(bot);
      await click(bot, `approve_show:${r1}`, OWNER);
      const r2 = requestIds(bot)[1];
      await click(bot, `reject_show:${r2}`, OWNER);
      expect(await statusOf(r1)).toBe('approved');
      expect(await statusOf(r2)).toBe('rejected');
      expect((await q('SELECT resolved_at FROM showme_requests')).every((r) => r.resolved_at)).toBe(true);

      const err = Object.assign(new Error('Forbidden'), { code: 403 });
      const bad = buildBot({ failOwner: err });
      await askShowMe(bad, REQ, CH_MSG);
      expect((await q("SELECT status FROM showme_requests WHERE status = 'failed'"))).toHaveLength(1);
    });

    it('tahan restart: handler/bot baru tetap bisa menyetujui request lama', async () => {
      const bot1 = buildBot();
      await askShowMe(bot1);
      const rid = requestIds(bot1)[0];
      const pendingMsgId = bot1.sent.find((s) => same(s.chat, REQ)).id;

      const bot2 = buildBot(); // simulasi bot restart: memori kosong
      await click(bot2, `approve_show:${rid}`, OWNER);
      expect(edits(bot2, REQ)[0].payload.message_id).toBe(pendingMsgId);
      expect(edits(bot2, REQ)[0].payload.text).toContain('PERMINTAAN SHOW ME DISETUJUI');
      expect(await statusOf(rid)).toBe('approved');
    });

    it('tahan restart: duplikat tetap terdeteksi oleh handler baru', async () => {
      await askShowMe(buildBot());
      const bot2 = buildBot();
      await askShowMe(bot2);
      expect(texts(bot2, REQ).at(-1)).toContain('sudah mengirim permintaan Show Me');
      expect(await q('SELECT * FROM showme_requests')).toHaveLength(1);
    });

    it('setuju dua kali bersamaan: data hanya dikirim sekali', async () => {
      const bot = buildBot();
      await askShowMe(bot);
      const rid = requestIds(bot)[0];
      bot.resetCalls();
      await Promise.all([click(bot, `approve_show:${rid}`, OWNER), click(bot, `approve_show:${rid}`, OWNER)]);
      expect(edits(bot, REQ)).toHaveLength(1);
      expect(texts(bot, OWNER).filter((t) => t.includes('berhasil dibagikan'))).toHaveLength(1);
    });

    it('setuju & tolak bersamaan: hanya salah satu yang menang', async () => {
      const bot = buildBot();
      await askShowMe(bot);
      const rid = requestIds(bot)[0];
      bot.resetCalls();
      await Promise.all([click(bot, `approve_show:${rid}`, OWNER), click(bot, `reject_show:${rid}`, OWNER)]);
      expect(edits(bot, REQ)).toHaveLength(1);
    });

    it('pengiriman data gagal total: request dibuka kembali, owner bisa coba lagi', async () => {
      const breakRef = { on: false };
      const bot = buildBot({ breakRef });
      await askShowMe(bot);
      const rid = requestIds(bot)[0];
      breakRef.on = true;
      await click(bot, `approve_show:${rid}`, OWNER);
      expect(await statusOf(rid)).toBe('pending');
      expect(texts(bot, OWNER).at(-1)).toContain('Terjadi kesalahan');

      breakRef.on = false;
      await click(bot, `approve_show:${rid}`, OWNER);
      expect(await statusOf(rid)).toBe('approved');
    });
  });

  describe('kedaluwarsa 24 jam', () => {
    const age = (rid, hours) =>
      db.query('UPDATE showme_requests SET created_at = NOW() - INTERVAL ? HOUR WHERE request_id = ?', [hours, rid]);
    const statusOf = async (rid) => (await q('SELECT status FROM showme_requests WHERE request_id = ?', [rid]))[0]?.status;

    it('request > 24 jam ditandai expired, peminta diberi pesan, tombol lama "tidak ditemukan"', async () => {
      const bot = buildBot();
      await askShowMe(bot);
      const rid = requestIds(bot)[0];
      const pendingMsgId = bot.sent.find((s) => same(s.chat, REQ)).id;
      await age(rid, 25);
      bot.resetCalls();

      expect(await bot.showMe.cleanupExpired()).toBe(1);

      const [edit] = edits(bot, REQ);
      expect(edit.payload.message_id).toBe(pendingMsgId);
      expect(edit.payload.parse_mode).toBe('MarkdownV2');
      expect(edit.payload.text).toContain('Permintaan Show Me kedaluwarsa');
      expect(edit.payload.text).not.toContain('owner');
      expect(await statusOf(rid)).toBe('expired');
      expect(await bot.showMe.getPendingRequestsCount()).toBe(0);

      await click(bot, `approve_show:${rid}`, OWNER);
      expect(texts(bot, OWNER).at(-1)).toContain('tidak ditemukan atau sudah kedaluwarsa');
      expect(edits(bot, REQ)).toHaveLength(1); // tidak ada data bocor
    });

    it('request < 24 jam tidak disentuh; cleanup kedua kali tidak memberi pesan ganda', async () => {
      const bot = buildBot();
      await askShowMe(bot);
      const rid = requestIds(bot)[0];
      await age(rid, 23);
      bot.resetCalls();
      expect(await bot.showMe.cleanupExpired()).toBe(0);
      expect(bot.calls).toHaveLength(0);
      expect(await statusOf(rid)).toBe('pending');

      await age(rid, 25);
      await bot.showMe.cleanupExpired();
      bot.resetCalls();
      expect(await bot.showMe.cleanupExpired()).toBe(0);
      expect(bot.calls).toHaveLength(0);
    });

    it('request aktif kedaluwarsa: antrian berikutnya dinotifikasi ke owner', async () => {
      await seedUser({ telegram_id: REQ2, username: 'req2', gender: 'perempuan', origin: 'Medan' });
      const bot = buildBot();
      await askShowMe(bot, REQ);
      await askShowMe(bot, REQ2);
      const [r1] = requestIds(bot);
      await age(r1, 25);
      bot.resetCalls();

      await bot.showMe.cleanupExpired();

      expect(edits(bot, REQ)[0].payload.text).toContain('kedaluwarsa');
      expect(texts(bot, REQ2).at(-1)).toContain('Permintaan kamu sedang diproses');
      expect(ownerNotifs(bot)).toHaveLength(1);
      expect(ownerNotifs(bot)[0].payload.text).toContain('Medan');
      expect(await bot.showMe.getOwnerQueueCount(OWNER)).toBe(1);
    });

    it('request di antrian (bukan aktif) kedaluwarsa: owner tidak dinotifikasi ulang', async () => {
      await seedUser({ telegram_id: REQ2, username: 'req2' });
      const bot = buildBot();
      await askShowMe(bot, REQ);
      await askShowMe(bot, REQ2);
      const r2 = (await q('SELECT request_id FROM showme_requests ORDER BY id'))[1].request_id;
      await age(r2, 25);
      bot.resetCalls();
      await bot.showMe.cleanupExpired();
      expect(edits(bot, REQ2)).toHaveLength(1);
      expect(ownerNotifs(bot)).toHaveLength(0);
      expect(await bot.showMe.getOwnerQueueCount(OWNER)).toBe(1);
    });

    it('semua request owner kedaluwarsa sekaligus: semua peminta diberi tahu, antrian kosong', async () => {
      await seedUser({ telegram_id: REQ2, username: 'req2' });
      const bot = buildBot();
      await askShowMe(bot, REQ);
      await askShowMe(bot, REQ2);
      await db.query('UPDATE showme_requests SET created_at = NOW() - INTERVAL 30 HOUR');
      bot.resetCalls();
      expect(await bot.showMe.cleanupExpired()).toBe(2);
      expect(edits(bot, REQ)).toHaveLength(1);
      expect(edits(bot, REQ2)).toHaveLength(1);
      expect(ownerNotifs(bot)).toHaveLength(0);
      expect(await bot.showMe.getPendingRequestsCount()).toBe(0);
    });

    it('request yang sudah disetujui/ditolak tidak ikut kedaluwarsa', async () => {
      const bot = buildBot();
      await askShowMe(bot);
      const rid = requestIds(bot)[0];
      await click(bot, `approve_show:${rid}`, OWNER);
      await age(rid, 48);
      bot.resetCalls();
      expect(await bot.showMe.cleanupExpired()).toBe(0);
      expect(await statusOf(rid)).toBe('approved');
      expect(bot.calls).toHaveLength(0);
    });

    it('edit pesan peminta gagal: fallback kirim pesan baru; gagal total tidak menghentikan cleanup', async () => {
      await seedUser({ telegram_id: REQ2, username: 'req2' });
      const bot = buildBot({ failEdit: true });
      await askShowMe(bot, REQ);
      await askShowMe(bot, REQ2);
      await db.query('UPDATE showme_requests SET created_at = NOW() - INTERVAL 30 HOUR');
      bot.resetCalls();
      expect(await bot.showMe.cleanupExpired()).toBe(2);
      expect(texts(bot, REQ).some((t) => t.includes('kedaluwarsa'))).toBe(true);
      expect(texts(bot, REQ2).some((t) => t.includes('kedaluwarsa'))).toBe(true);
    });

    it('timer per jam menjalankan cleanup otomatis', async () => {
      vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
      const bot = buildBot();

      await askShowMe(bot);
      const rid = requestIds(bot)[0];
      await age(rid, 25);
      vi.advanceTimersByTime(60 * 60 * 1000);
      await vi.waitFor(async () => expect(await statusOf(rid)).toBe('expired'), { timeout: 5000, interval: 50 });
      expect(edits(bot, REQ).at(-1).payload.text).toContain('kedaluwarsa');
    });
  });
});


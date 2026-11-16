// Fitur P1: kirim menfess (btn_confess -> teks -> tersimpan di DB -> terkirim ke channel).
// Memakai kode asli: confessCommand + createBanMiddleware + MySQL test. Hanya Telegram yang di-stub.
// Perilaku bertanda [KARAKTERISASI] merekam apa yang dilakukan kode SAAT INI; benar/salahnya belum
// diputuskan (lihat pertanyaan terbuka di STATUS.md) - jangan "diperbaiki" tanpa keputusan.
import express from 'express';
import session from 'express-session';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import adminRouter from '../../src/routes/admin.js';
import * as UserRepo from '../../src/repositories/user.repo.js';
import { formatConfessionMessage } from '../../src/utils/formatters.js';
import confessCommand from '../../src/commands/confess.js';
import createBanMiddleware from '../../src/middleware/ban.js';
import * as BanRepo from '../../src/repositories/ban.repo.js';
import { createTestBot, sendUpdate, deferred } from '../helpers/bot.js';
import { renderLegacyMarkdown } from '../helpers/telegram-markdown.js';
import { callbackQuery, textMessage, command } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const CHANNEL = process.env.TARGET_CHANNEL_ID; // -1001000000001
const GROUP = process.env.DISCUSSION_GROUP_ID; // -1001000000002
const ADMIN_ID = Number(process.env.ADMIN_ID); // 999000
const CHANNEL_MSG_ID = 7001;
const GROUP_MSG_ID = 7002;
const U = 111111;
const TABLES = [
  'users', 'confessions', 'action_rate_limits', 'user_bans', 'leaderboards',
  'rank_confession_limits', 'achievements', 'user_achievements',
];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const same = (a, b) => String(a) === String(b);

/** Bot dengan rangkaian yang sama seperti src/bot.js: session -> ban -> confessCommand -> router teks. */
function buildBot({ failChannel = false, failGroup = false, groupGate = null } = {}) {
  const fakeMsg = (p, id, type) => ({
    message_id: id, date: 0, chat: { id: p.chat_id, type }, text: p.text,
  });
  let seq = 9000;
  const bot = createTestBot({
    responses: {
      sendMessage: (p) => {
        if (same(p.chat_id, CHANNEL)) {
          if (failChannel) throw new Error('Bad Request: chat not found');
          return fakeMsg(p, CHANNEL_MSG_ID, 'channel');
        }
        if (same(p.chat_id, GROUP)) {
          if (failGroup) throw new Error('Forbidden: bot was kicked');
          // groupGate: kiriman ke grup "masih di jalan" sampai promise ini selesai (uji kirim bersamaan)
          if (groupGate) return groupGate.then(() => fakeMsg(p, GROUP_MSG_ID, 'supergroup'));
          return fakeMsg(p, GROUP_MSG_ID, 'supergroup');
        }
        return fakeMsg(p, ++seq, 'private');
      },
    },
  });
  bot.use(createBanMiddleware());
  const confess = confessCommand(bot, CHANNEL, {});
  // Sama dengan cabang confession di router teks src/bot.js:70-72.
  bot.on('text', (ctx, next) =>
    confess.isUserPending(ctx) ? confess.handleConfessText(ctx, next) : next());
  return bot;
}

const press = (bot, userId = U, opts = {}) => sendUpdate(bot, callbackQuery('btn_confess', { userId, ...opts }));
const submit = (bot, text, userId = U) => sendUpdate(bot, textMessage(text, { userId }));
const toChat = (bot, chatId) => bot.callsTo('sendMessage').filter((c) => same(c.payload.chat_id, chatId));
const replies = (bot, userId = U) => toChat(bot, userId).map((c) => c.payload.text);
const channelMsgs = (bot) => toChat(bot, CHANNEL);
const confessions = () => q('SELECT * FROM confessions ORDER BY id');
const rateRows = () => q('SELECT * FROM action_rate_limits ORDER BY id');
const insertAction = (userId, type, hoursAgo) =>
  db.query(
    'INSERT INTO action_rate_limits (telegram_id, action_type, sent_at) VALUES (?, ?, NOW() - INTERVAL ? HOUR)',
    [userId, type, hoursAgo]
  );

/** Alur lengkap sukses: tekan tombol, lalu kirim teks. */
async function sendConfession(bot, text, userId = U) {
  await press(bot, userId);
  await submit(bot, text, userId);
}

describe('fitur kirim menfess', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
    await seedUser({ telegram_id: U, username: 'alice' });
  });
  afterAll(closeDb);

  describe('happy path', () => {
    it('menyimpan ke DB, mengirim ke grup diskusi + channel, lalu memasang tombol', async () => {
      const bot = buildBot();
      await press(bot);
      expect(replies(bot).at(-1)).toContain('Kirim Menfess');
      bot.resetCalls();

      await submit(bot, 'Halo dunia #curhat #galau');

      // urutan kirim: status "mengirim" -> grup diskusi -> channel -> pesan sukses
      expect(bot.callsTo('sendMessage').map((c) => String(c.payload.chat_id))).toEqual([
        String(U), GROUP, CHANNEL, String(U),
      ]);
      expect(replies(bot)[1]).toContain('Menfess berhasil dipublish');

      const [chMsg] = channelMsgs(bot);
      expect(chMsg.payload.parse_mode).toBe('Markdown');
      expect(chMsg.payload.text.startsWith('💭 *ANONYMOUS CONFESSION*\n\nHalo dunia\n\n')).toBe(true);
      expect(chMsg.payload.text.endsWith('\n\n#curhat #galau')).toBe(true);
      expect(toChat(bot, GROUP)[0].payload.text).toBe(chMsg.payload.text);
      // Channel dikirim bersamaan dengan grup diskusi, jadi saat terbit baru ada tombol Hit Me.
      expect(chMsg.payload.reply_markup.inline_keyboard).toEqual([
        [{ text: '💝 Hit Me', callback_data: `hitme_${U}` }],
      ]);

      // tombol Comment (butuh id pesan grup), Show Me & Report dipasang lewat editMessageReplyMarkup ke pesan channel
      const [row] = await confessions();
      const [edit] = bot.callsTo('editMessageReplyMarkup');
      expect(String(edit.payload.chat_id)).toBe(CHANNEL);
      expect(edit.payload.message_id).toBe(CHANNEL_MSG_ID);
      expect(edit.payload.reply_markup.inline_keyboard[0]).toEqual([
        { text: '💬 Comment', url: `https://t.me/c/1000000002/${GROUP_MSG_ID}/${GROUP_MSG_ID}` },
        { text: '💝 Hit Me', callback_data: `hitme_${U}` },
      ]);
      const flat = edit.payload.reply_markup.inline_keyboard.flat();
      expect(flat).toContainEqual(expect.objectContaining({ callback_data: `show_me:${CHANNEL_MSG_ID}` }));
      expect(flat).toContainEqual({ text: '🚩 Report', callback_data: `report_start_${CHANNEL_MSG_ID}` });
      expect(row.id).not.toBe(CHANNEL_MSG_ID);
    });

    it('grup diskusi dan channel dikirim bersamaan: channel tidak menunggu grup', async () => {
      const gate = deferred();
      const bot = buildBot({ groupGate: gate.promise });
      await press(bot);
      const done = submit(bot, 'Halo paralel');
      try {
        await vi.waitFor(() => expect(channelMsgs(bot)).toHaveLength(1), { timeout: 2000, interval: 20 });
        // tombol Comment butuh id pesan grup: edit menunggu grup selesai
        expect(bot.callsTo('editMessageReplyMarkup')).toHaveLength(0);
      } finally {
        gate.resolve();
        await done;
      }
      const [edit] = bot.callsTo('editMessageReplyMarkup');
      expect(edit.payload.reply_markup.inline_keyboard[0][0]).toEqual(
        { text: '💬 Comment', url: `https://t.me/c/1000000002/${GROUP_MSG_ID}/${GROUP_MSG_ID}` }
      );
      expect(replies(bot).at(-1)).toContain('Menfess berhasil dipublish');
      expect((await confessions())[0].status).toBe('published');
    });

    it('channel gagal saat grup masih berjalan: menfess gagal bersih, tidak ada edit tombol', async () => {
      const bot = buildBot({ failChannel: true });
      await sendConfession(bot, 'gagal channel');
      expect(bot.callsTo('editMessageReplyMarkup')).toHaveLength(0);
      expect((await confessions())[0].status).toBe('failed');
      expect(await rateRows()).toHaveLength(0);
    });

    it('data yang tersimpan benar (query langsung)', async () => {
      const bot = buildBot();
      await sendConfession(bot, 'Halo dunia #curhat #galau');

      const rows = await confessions();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        telegram_id: U,
        message_text: 'Halo dunia', // hashtag dibuang dari isi
        tags: '#curhat,#galau',
        status: 'published',
        channel_message_id: CHANNEL_MSG_ID,
      });
      expect((await q('SELECT confession_count FROM users WHERE telegram_id = ?', [U]))[0].confession_count).toBe(1);

      const rl = await rateRows();
      expect(rl).toHaveLength(1);
      expect(rl[0]).toMatchObject({ telegram_id: U, action_type: 'confess' });
      expect(rl[0].sent_at).toBeInstanceOf(Date);

      const lb = await q('SELECT * FROM leaderboards');
      expect(lb).toHaveLength(1);
      expect(lb[0]).toMatchObject({ user_id: U, type: 'weekly_confessions', score: 1 });
    });

    it('sesi menulis dihapus setelah kirim: teks berikutnya diabaikan', async () => {
      const bot = buildBot();
      await sendConfession(bot, 'pertama');
      const before = bot.calls.length;
      await submit(bot, 'ini bukan menfess');
      expect(bot.calls.length).toBe(before);
      expect(await confessions()).toHaveLength(1);
    });

    it('grup diskusi gagal: tetap terbit di channel, hanya tombol Hit Me', async () => {
      const bot = buildBot({ failGroup: true });
      await sendConfession(bot, 'tanpa komentar');

      const [chMsg] = channelMsgs(bot);
      expect(chMsg.payload.reply_markup.inline_keyboard).toEqual([
        [{ text: '💝 Hit Me', callback_data: `hitme_${U}` }],
      ]);
      expect((await confessions())[0].status).toBe('published');
    });
  });

  describe('pra-syarat tombol & /cancel', () => {
    it('user belum terdaftar: ditolak dengan tombol daftar, tidak ada sesi', async () => {
      const bot = buildBot();
      await press(bot, 555);
      const [msg] = toChat(bot, 555);
      expect(msg.payload.text).toContain('belum terdaftar');
      expect(JSON.stringify(msg.payload.reply_markup)).toContain('btn_register');

      await submit(bot, 'menfess tanpa akun', 555);
      expect(await confessions()).toHaveLength(0);
      expect(channelMsgs(bot)).toHaveLength(0);
    });

    it('bukan chat pribadi: tombol ditolak dengan alert', async () => {
      const bot = buildBot();
      await press(bot, U, { chatType: 'supergroup', chatId: -1001999999999 });
      expect(bot.callsTo('answerCallbackQuery').at(-1).payload.show_alert).toBe(true);
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('menekan tombol dua kali: balasan "sudah dalam mode"', async () => {
      const bot = buildBot();
      await press(bot);
      await press(bot);
      expect(replies(bot).at(-1)).toContain('sudah dalam mode');
    });

    it('/cancel membatalkan sesi; teks sesudahnya tidak disimpan', async () => {
      const bot = buildBot();
      await press(bot);
      await sendUpdate(bot, command('cancel'));
      expect(replies(bot).at(-1)).toContain('dibatalkan');

      await submit(bot, 'sudah batal');
      expect(await confessions()).toHaveLength(0);
    });

    it('/cancel tanpa sesi: pesan "tidak ada proses"', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('cancel'));
      expect(replies(bot).at(-1)).toContain('Tidak ada proses');
    });

    it('teks berawalan "/" saat menulis diabaikan, sesi tetap hidup', async () => {
      const bot = buildBot();
      await press(bot);
      await submit(bot, '/foo');
      expect(await confessions()).toHaveLength(0);

      await submit(bot, 'menfess asli');
      expect((await confessions())[0].message_text).toBe('menfess asli');
    });
  });

  describe('variasi input', () => {
    // Batas dinamis = 4096 - panjang header/footer - margin 100 (tanpa hashtag di test ini).
    async function maxBodyFor(userId = U) {
      const user = await UserRepo.getUserById(userId);
      return 4096 - `${formatConfessionMessage('', user)}\n\n`.length - 100;
    }

    it('isi tepat di batas dinamis diterima; pesan channel masih di bawah 4096', async () => {
      const max = await maxBodyFor();
      expect(max).toBeGreaterThan(3000);
      expect(max).toBeLessThan(4000);
      const bot = buildBot();
      await sendConfession(bot, 'a'.repeat(max));
      const [row] = await confessions();
      expect(row.message_text).toHaveLength(max);
      expect(row.status).toBe('published');
      expect(channelMsgs(bot)[0].payload.text.length).toBe(4096 - 100);
    });

    it('isi 1 karakter melewati batas ditolak: tidak ada yang tersimpan/terkirim', async () => {
      const max = await maxBodyFor();
      const bot = buildBot();
      await sendConfession(bot, 'a'.repeat(max + 1));
      expect(replies(bot).at(-1)).toContain(`Maksimal ${max} karakter`);
      expect(await confessions()).toHaveLength(0);
      expect(channelMsgs(bot)).toHaveLength(0);
      expect(await rateRows()).toHaveLength(0);
    });

    it('batas ikut menyusut jika ada hashtag (footer lebih panjang) dan hashtag tidak dihitung sebagai isi', async () => {
      const max = (await maxBodyFor()) - '\n\n#curhat'.length + '\n\n'.length;
      const bot = buildBot();
      await sendConfession(bot, `#curhat ${'a'.repeat(max)}`);
      expect((await confessions())[0].status).toBe('published');
      expect(channelMsgs(bot)[0].payload.text.length).toBeLessThanOrEqual(4096 - 100);

      const bot2 = buildBot();
      await resetDb(['confessions', 'action_rate_limits']);
      await sendConfession(bot2, `#curhat ${'a'.repeat(max + 1)}`);
      expect(replies(bot2).at(-1)).toContain('terlalu panjang');
    });

    it('penolakan karena panjang menghabiskan sesi: teks berikutnya diabaikan', async () => {
      const bot = buildBot();
      await sendConfession(bot, 'a'.repeat((await maxBodyFor()) + 1));
      const before = bot.calls.length;
      await submit(bot, 'versi pendek');
      expect(bot.calls.length).toBe(before);
      expect(await confessions()).toHaveLength(0);
    });

    it('emoji (4-byte, ZWJ) tersimpan persis sama di DB dan ikut terkirim', async () => {
      const text = 'Halo 😀🔥 keluarga 👨‍👩‍👧 café';
      const bot = buildBot();
      await sendConfession(bot, text);
      expect((await confessions())[0].message_text).toBe(text);
      expect(channelMsgs(bot)[0].payload.text).toContain('😀🔥');
    });

    it('karakter Markdown di isi menfess: DB menyimpan mentah; di channel hanya _ * ` [ yang di-escape (parse_mode Markdown gaya lama)', async () => {
      const raw = 'Halo. *tebal* _miring_ [x](y) - oke!';
      const bot = buildBot();
      await sendConfession(bot, raw);
      expect((await confessions())[0].message_text).toBe(raw);
      const { text, parse_mode } = channelMsgs(bot)[0].payload;
      expect(parse_mode).toBe('Markdown');
      // tanda baca biasa (. ! - ( )) TIDAK diberi backslash: di gaya lama backslash itu tampil apa adanya
      expect(text).toContain('Halo. \\*tebal\\* \\_miring\\_ \\[x](y) - oke!');
      expect(renderLegacyMarkdown(text)).toContain(raw); // tampil ke pembaca persis seperti yang diketik
    });

    it('origin berisi "*": pesan channel tetap bisa di-parse dan origin tampil utuh', async () => {
      await db.query("UPDATE users SET origin = 'Kota *Baru*' WHERE telegram_id = ?", [U]);
      const bot = buildBot();
      await sendConfession(bot, 'halo');
      const shown = renderLegacyMarkdown(channelMsgs(bot)[0].payload.text); // melempar bila entitas tidak tertutup
      expect(shown).toContain('Origin: Kota *Baru*');
      expect((await confessions())[0].status).toBe('published');
    });

    it('tepat 3 hashtag diterima', async () => {
      const bot = buildBot();
      await sendConfession(bot, '#a #b #c teks');
      const [row] = await confessions();
      expect(row.tags).toBe('#a,#b,#c');
      expect(row.message_text).toBe('teks');
    });

    it('lebih dari 3 hashtag ditolak dengan pesan; tidak tersimpan/terkirim/tercatat', async () => {
      const bot = buildBot();
      await sendConfession(bot, '#a #b #c #d teks');
      expect(replies(bot).at(-1)).toContain('maksimal 3 hashtag');
      expect(await confessions()).toHaveLength(0);
      expect(channelMsgs(bot)).toHaveLength(0);
      expect(await rateRows()).toHaveLength(0);
    });

    it.each([['hanya hashtag', '#a #b'], ['hanya spasi', '   '], ['string kosong', '']])(
      'isi kosong (%s) ditolak dengan pesan; tidak tersimpan/terkirim/tercatat',
      async (_label, text) => {
        const bot = buildBot();
        await sendConfession(bot, text);
        expect(replies(bot).at(-1)).toContain('isi menfess tidak boleh kosong');
        expect(await confessions()).toHaveLength(0);
        expect(channelMsgs(bot)).toHaveLength(0);
        expect(await rateRows()).toHaveLength(0);
      }
    );

    it('penolakan kosong tidak memotong saldo gratis', async () => {
      await db.query('UPDATE users SET free_menfess_balance = 2 WHERE telegram_id = ?', [U]);
      const bot = buildBot();
      await sendConfession(bot, '#a');
      expect((await q('SELECT free_menfess_balance AS b FROM users WHERE telegram_id = ?', [U]))[0].b).toBe(2);
    });
  });

  describe('rate limit & kirim berturut-turut', () => {
    it('kirim kedua langsung ditolak di tombol; tidak ada menfess kedua', async () => {
      const bot = buildBot();
      await sendConfession(bot, 'pertama');
      await press(bot);
      expect(replies(bot).at(-1)).toContain('batas maksimal');

      await submit(bot, 'kedua');
      expect(await confessions()).toHaveLength(1);
      expect(await rateRows()).toHaveLength(1);
      expect(channelMsgs(bot)).toHaveLength(1);
    });

    it('limit dicek ulang saat teks dikirim (sesi terbuka lalu limit penuh)', async () => {
      const bot = buildBot();
      await press(bot);
      await insertAction(U, 'confess', 1); // mis. kirim dari perangkat lain
      await submit(bot, 'terlambat');

      expect(replies(bot).at(-1)).toContain('1x dalam 8 jam');
      expect(replies(bot).at(-1)).toContain('Coba lagi setelah');
      // waktu ke user selalu WIB, tidak mengikuti zona waktu server (server UTC meleset 7 jam)
      expect(replies(bot).at(-1)).toMatch(/\d{2} \S+ \d{4} pukul \d{2}\.\d{2} WIB/);
      expect(await confessions()).toHaveLength(0);
      expect(channelMsgs(bot)).toHaveLength(0);
      expect(await rateRows()).toHaveLength(1); // tidak bertambah
    });

    it('jendela 8 jam memakai sent_at: 9 jam lalu lolos, 7 jam lalu terblokir', async () => {
      const bot = buildBot();
      await insertAction(U, 'confess', 9);
      await sendConfession(bot, 'lolos');
      expect(await confessions()).toHaveLength(1);

      await resetDb(['confessions', 'action_rate_limits']);
      await insertAction(U, 'confess', 7);
      await press(bot);
      expect(replies(bot).at(-1)).toContain('batas maksimal');
    });

    it('rate limit hanya menghitung action_type confess', async () => {
      const bot = buildBot();
      await insertAction(U, 'hitme', 1);
      await insertAction(U, 'showme', 1);
      await sendConfession(bot, 'tetap boleh');
      expect(await confessions()).toHaveLength(1);
    });

    it('rate limit per user: user lain tidak terpengaruh', async () => {
      await seedUser({ telegram_id: 222222, username: 'bob' });
      const bot = buildBot();
      await sendConfession(bot, 'dari alice', U);
      await sendConfession(bot, 'dari bob', 222222);
      expect((await confessions()).map((r) => r.telegram_id)).toEqual([U, 222222]);
    });

    it('batas per rank: rank dengan max_count=3 bisa kirim 3x, ke-4 ditolak', async () => {
      await db.query(
        'INSERT INTO rank_confession_limits (`rank`, max_count, is_active, hitme_max_count, showme_max_count) VALUES (?, 3, 1, 5, 5)',
        ['member']
      );
      const bot = buildBot();
      for (const t of ['satu', 'dua', 'tiga']) await sendConfession(bot, t);
      expect((await confessions()).map((r) => r.message_text)).toEqual(['satu', 'dua', 'tiga']);

      await press(bot);
      expect(replies(bot).at(-1)).toContain('batas maksimal');
      expect(await confessions()).toHaveLength(3);
    });

    it('batas per rank dicek juga saat teks dikirim (limit 2, sesi dibuka saat sisa 1 lalu terisi)', async () => {
      await db.query(
        'INSERT INTO rank_confession_limits (`rank`, max_count, is_active, hitme_max_count, showme_max_count) VALUES (?, 2, 1, 5, 5)',
        ['member']
      );
      const bot = buildBot();
      await sendConfession(bot, 'satu');
      await press(bot);
      await insertAction(U, 'confess', 1);
      await submit(bot, 'dua');
      expect(replies(bot).at(-1)).toContain('2x dalam 8 jam');
      expect(await confessions()).toHaveLength(1);
    });

    it('rank tanpa baris rank_confession_limits: batas default 1; rank lain tidak mempengaruhi', async () => {
      await db.query(
        'INSERT INTO rank_confession_limits (`rank`, max_count, is_active, hitme_max_count, showme_max_count) VALUES (?, 9, 1, 9, 9)',
        ['vip']
      );
      const bot = buildBot();
      await sendConfession(bot, 'satu');
      await press(bot);
      expect(replies(bot).at(-1)).toContain('batas maksimal');
    });
  });

  describe('saldo menfess gratis', () => {
    it('melewati rate limit, mengurangi saldo, dan tidak mencatat action_rate_limits', async () => {
      await db.query('UPDATE users SET free_menfess_balance = 2 WHERE telegram_id = ?', [U]);
      await insertAction(U, 'confess', 1); // limit sebenarnya sudah penuh
      const bot = buildBot();

      await sendConfession(bot, 'gratis satu');
      expect(replies(bot).at(-1)).toContain('Sisa saldo: *1*');
      await sendConfession(bot, 'gratis dua');
      expect(replies(bot).at(-1)).toContain('Sisa saldo: *0*');

      expect(await confessions()).toHaveLength(2);
      expect((await q('SELECT free_menfess_balance AS b FROM users WHERE telegram_id = ?', [U]))[0].b).toBe(0);
      expect(await rateRows()).toHaveLength(1); // hanya baris awal
    });

    it('kirim gratis gagal di channel: saldo TIDAK berubah, lalu bisa dicoba lagi', async () => {
      await db.query('UPDATE users SET free_menfess_balance = 1 WHERE telegram_id = ?', [U]);
      const failing = buildBot({ failChannel: true });
      await sendConfession(failing, 'gagal gratis');

      expect((await confessions())[0].status).toBe('failed');
      expect((await q('SELECT free_menfess_balance AS b FROM users WHERE telegram_id = ?', [U]))[0].b).toBe(1);
      expect(replies(failing).at(-1)).toContain('Terjadi kesalahan');

      const healthy = buildBot();
      await sendConfession(healthy, 'berhasil');
      expect((await q('SELECT free_menfess_balance AS b FROM users WHERE telegram_id = ?', [U]))[0].b).toBe(0);
    });
  });

  describe('kegagalan kirim ke channel (alur reguler)', () => {
    it('ditandai failed, tidak memakai jatah rate limit, user dapat pesan error dan bisa mengulang', async () => {
      const failing = buildBot({ failChannel: true });
      await sendConfession(failing, 'akan gagal');

      let [row] = await confessions();
      expect(row).toMatchObject({ status: 'failed', channel_message_id: null });
      expect(await rateRows()).toHaveLength(0);
      expect(replies(failing).at(-1)).toContain('Terjadi kesalahan');
      // confession_count tetap naik (disengaja menurut komentar di failConfession)
      expect((await q('SELECT confession_count AS c FROM users WHERE telegram_id = ?', [U]))[0].c).toBe(1);

      const healthy = buildBot();
      await sendConfession(healthy, 'coba lagi');
      const rows = await confessions();
      expect(rows.map((r) => r.status)).toEqual(['failed', 'published']);
    });
  });

  describe('user diblokir', () => {
    it('ban permanen: tombol ditolak dengan pesan ban, tidak ada sesi/menfess', async () => {
      await BanRepo.createBan(U, 'permanent', 'spam', null, ADMIN_ID);
      const bot = buildBot();
      await press(bot);

      expect(replies(bot)).toHaveLength(1);
      expect(replies(bot)[0]).toContain('Akses Ditolak');
      expect(replies(bot)[0]).toContain('permanen');
      expect(replies(bot)[0]).toContain('spam');
      await submit(bot, 'menfess saat diban');
      expect(await confessions()).toHaveLength(0);
      expect(channelMsgs(bot)).toHaveLength(0);
    });

    it('user di-ban setelah membuka sesi: teks diblokir dan tidak tersimpan', async () => {
      const bot = buildBot();
      await press(bot);
      await BanRepo.createBan(U, 'permanent', 'baru diban', null, ADMIN_ID);
      await submit(bot, 'terlambat');

      expect(replies(bot).at(-1)).toContain('Akses Ditolak');
      expect(await confessions()).toHaveLength(0);
      expect(channelMsgs(bot)).toHaveLength(0);
    });

    it('ban sementara yang masih aktif: ditolak dengan keterangan "sampai"', async () => {
      await db.query(
        "INSERT INTO user_bans (telegram_id, ban_type, expires_at, banned_by) VALUES (?, 'temporary', NOW() + INTERVAL 1 DAY, ?)",
        [U, ADMIN_ID]
      );
      const bot = buildBot();
      await press(bot);
      expect(replies(bot)[0]).toContain('sampai');
      expect(replies(bot)[0]).toMatch(/sampai \d{2} \S+ \d{4} pukul \d{2}\.\d{2} WIB/);
      expect(await confessions()).toHaveLength(0);
    });

    it('ban sementara yang sudah kedaluwarsa: boleh kirim, baris ban dinonaktifkan', async () => {
      await db.query(
        "INSERT INTO user_bans (telegram_id, ban_type, expires_at, banned_by) VALUES (?, 'temporary', NOW() - INTERVAL 1 HOUR, ?)",
        [U, ADMIN_ID]
      );
      const bot = buildBot();
      await sendConfession(bot, 'sudah bebas');

      expect(await confessions()).toHaveLength(1);
      const [ban] = await q('SELECT is_active, unbanned_at FROM user_bans WHERE telegram_id = ?', [U]);
      expect(ban.is_active).toBe(0);
      expect(ban.unbanned_at).not.toBeNull();
    });

    it('setelah unban (removeBan) user bisa kirim lagi', async () => {
      await BanRepo.createBan(U, 'permanent', 'x', null, ADMIN_ID);
      await BanRepo.removeBan(U, ADMIN_ID);
      const bot = buildBot();
      await sendConfession(bot, 'kembali');
      expect(await confessions()).toHaveLength(1);
    });

    it('admin (ADMIN_ID) tidak terkena pengecekan ban', async () => {
      await seedUser({ telegram_id: ADMIN_ID, username: 'boss' });
      await db.query(
        "INSERT INTO user_bans (telegram_id, ban_type, banned_by) VALUES (?, 'permanent', 1)",
        [ADMIN_ID]
      );
      const bot = buildBot();
      await sendConfession(bot, 'dari admin', ADMIN_ID);
      expect(await confessions()).toHaveLength(1);
    });

    it('user yang memblokir bot (is_active=0 tanpa user_bans) tetap bisa kirim; getActiveBan mereset is_active ke 1 (perilaku dipertahankan)', async () => {
      await db.query('UPDATE users SET is_active = 0 WHERE telegram_id = ?', [U]);
      const bot = buildBot();
      await sendConfession(bot, 'masih bisa');

      expect(await confessions()).toHaveLength(1);
      expect((await q('SELECT is_active FROM users WHERE telegram_id = ?', [U]))[0].is_active).toBe(1);
    });
  });

  describe('suspend cepat admin (banUser/unbanUser -> user_bans)', () => {
    const activeBans = () => q('SELECT * FROM user_bans WHERE telegram_id = ? AND is_active = 1', [U]);
    const isActive = async () => (await q('SELECT is_active FROM users WHERE telegram_id = ?', [U]))[0].is_active;

    it('banUser menulis ban permanen "admin suspend" + is_active=0', async () => {
      await BanRepo.banUser(U);
      const bans = await activeBans();
      expect(bans).toHaveLength(1);
      expect(bans[0]).toMatchObject({ ban_type: 'permanent', reason: 'admin suspend', expires_at: null });
      expect(await isActive()).toBe(0);
    });

    it('suspend -> kirim ditolak, dan tetap ditolak walau user mencoba lagi / user lain kirim (tidak di-reset)', async () => {
      await seedUser({ telegram_id: 222222, username: 'bob' });
      await BanRepo.banUser(U);
      const bot = buildBot();

      await press(bot);
      expect(replies(bot)[0]).toContain('Akses Ditolak');
      expect(replies(bot)[0]).toContain('admin suspend');
      await sendConfession(bot, 'dari bob', 222222);
      await press(bot);
      await submit(bot, 'coba paksa');

      expect(replies(bot).filter((t) => t.includes('Akses Ditolak')).length).toBe(3);
      expect((await confessions()).map((r) => r.telegram_id)).toEqual([222222]);
      expect(await activeBans()).toHaveLength(1);
      expect(await isActive()).toBe(0);
    });

    it('suspend dua kali tidak menumpuk ban aktif', async () => {
      await BanRepo.banUser(U);
      await BanRepo.banUser(U);
      expect(await activeBans()).toHaveLength(1);
    });

    it('unban -> ban ditutup, is_active=1, dan bisa kirim lagi', async () => {
      await BanRepo.banUser(U);
      await BanRepo.unbanUser(U);
      expect(await activeBans()).toHaveLength(0);
      expect(await isActive()).toBe(1);
      const [ban] = await q('SELECT unbanned_at FROM user_bans WHERE telegram_id = ?', [U]);
      expect(ban.unbanned_at).not.toBeNull();

      const bot = buildBot();
      await sendConfession(bot, 'sudah bebas');
      expect(await confessions()).toHaveLength(1);
    });

    it('unban juga menutup ban dari alur ban biasa (createBan)', async () => {
      await BanRepo.createBan(U, 'permanent', 'x', null, ADMIN_ID);
      await BanRepo.unbanUser(U);
      expect(await activeBans()).toHaveLength(0);
      expect(await isActive()).toBe(1);
    });

    describe('route web admin', () => {
      function app() {
        const a = express();
        a.use(session({ secret: 't', resave: false, saveUninitialized: true }));
        a.use((req, _res, next) => { req.session.adminAuthed = true; next(); });
        a.use('/admin', adminRouter);
        return a;
      }

      it('POST /suspend menulis user_bans + is_active=0 lalu redirect; menfess ditolak', async () => {
        const res = await request(app()).post(`/admin/users/${U}/suspend`);
        expect(res.status).toBe(302);
        expect(res.headers.location).toBe('/admin/users');
        expect(await activeBans()).toHaveLength(1);
        expect((await activeBans())[0].reason).toBe('admin suspend');
        expect(await isActive()).toBe(0);

        const bot = buildBot();
        await press(bot);
        expect(replies(bot)[0]).toContain('Akses Ditolak');
        expect(await confessions()).toHaveLength(0);
      });

      it('POST /activate menutup ban + is_active=1; menfess bisa lagi', async () => {
        await BanRepo.banUser(U);
        const res = await request(app()).post(`/admin/users/${U}/activate`);
        expect(res.status).toBe(302);
        expect(await activeBans()).toHaveLength(0);
        expect(await isActive()).toBe(1);

        const bot = buildBot();
        await sendConfession(bot, 'aktif lagi');
        expect(await confessions()).toHaveLength(1);
      });

      it('telegram_id non-angka ditolak 400 tanpa menyentuh DB', async () => {
        const res = await request(app()).post('/admin/users/abc/suspend');
        expect(res.status).toBe(400);
        expect(await q('SELECT id FROM user_bans')).toHaveLength(0);
      });

      it('tanpa login admin: redirect ke login, tidak ada ban', async () => {
        const a = express();
        a.use(session({ secret: 't', resave: false, saveUninitialized: true }));
        a.use('/admin', adminRouter);
        const res = await request(a).post(`/admin/users/${U}/suspend`);
        expect(res.headers.location).toBe('/admin/login');
        expect(await q('SELECT id FROM user_bans')).toHaveLength(0);
      });
    });
  });
});

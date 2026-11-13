// Fitur P2: Lapor konten (tombol Report di channel -> pilih alasan di DM -> tersimpan di tabel reports).
// Memakai reportHandler asli (+ confessCommand untuk alur end-to-end) + MySQL test; hanya Telegram yang di-stub.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import reportHandler from '../../src/handlers/report/report.js';
import confessCommand from '../../src/commands/confess.js';
import * as ReportRepo from '../../src/repositories/report.repo.js';
import { Database } from '../../src/commands/database.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { callbackQuery, textMessage } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const CHANNEL = process.env.TARGET_CHANNEL_ID;
const AUTHOR = 111111;
const REPORTER = 222222;
const OTHER = 333333;
const MSG_ID = 7001;
const TABLES = ['users', 'confessions', 'reports', 'rank_confession_limits', 'action_rate_limits', 'leaderboards', 'achievements', 'user_achievements'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const same = (a, b) => String(a) === String(b);
const reports = () => q('SELECT * FROM reports ORDER BY id');
let confessionId;

function buildBot(opts) {
  const bot = createTestBot(opts);
  reportHandler(bot, CHANNEL);
  return bot;
}
// Klik tombol di postingan channel (bukan chat pribadi).
const startReport = (bot, userId = REPORTER, msgId = MSG_ID) =>
  sendUpdate(bot, callbackQuery(`report_start_${msgId}`, { userId, chatType: 'channel', chatId: Number(CHANNEL) }));
// Klik tombol di DM bot.
const dm = (bot, data, userId = REPORTER) => sendUpdate(bot, callbackQuery(data, { userId }));
const answers = (bot) => bot.callsTo('answerCallbackQuery').map((c) => c.payload);
const dmTo = (bot, id) => bot.callsTo('sendMessage').filter((c) => same(c.payload.chat_id, id));

describe('fitur lapor konten', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
    await seedUser({ telegram_id: AUTHOR, username: 'penulis' });
    await seedUser({ telegram_id: REPORTER, username: 'pelapor' });
    await seedUser({ telegram_id: OTHER, username: 'lain' });
    const [r] = await db.query("INSERT INTO confessions (telegram_id, message_text, status, channel_message_id) VALUES (?, 'isi menfess', 'published', ?)", [AUTHOR, MSG_ID]);
    confessionId = r.insertId;
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  describe('langkah 1: klik tombol Report di channel', () => {
    it('sukses: pilihan 5 alasan + batal dikirim ke DM, callback dijawab sekali', async () => {
      const bot = buildBot();
      await startReport(bot);
      const msg = dmTo(bot, REPORTER).at(-1).payload;
      expect(msg.text).toMatch(/Pilih alasan/);
      const data = msg.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(data).toEqual(['report_reason_spam', 'report_reason_sara', 'report_reason_inappropriate', 'report_reason_fake_identity', 'report_reason_other', 'report_cancel']);
      expect(answers(bot)).toHaveLength(1);
      expect(answers(bot)[0].text).toMatch(/chat pribadi/);
      expect(await reports()).toHaveLength(0); // belum disimpan
    });

    it.each([
      ['user belum terdaftar', () => startReport, 999999, MSG_ID, /belum terdaftar/],
      ['confession tidak ada', () => startReport, REPORTER, 424242, /tidak ditemukan/],
      ['laporan atas menfess sendiri', () => startReport, AUTHOR, MSG_ID, /milik sendiri/],
    ])('%s: alert benar-benar tampil (satu jawaban dengan teks), tanpa DM', async (_n, _f, userId, msgId, text) => {
      const bot = buildBot();
      await startReport(bot, userId, msgId);
      const a = answers(bot);
      expect(a).toHaveLength(1);
      expect(a[0].show_alert).toBe(true);
      expect(a[0].text).toMatch(text);
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('sudah pernah melapor menfess yang sama: alert, tanpa DM', async () => {
      await ReportRepo.saveReport(REPORTER, confessionId, 'spam');
      const bot = buildBot();
      await startReport(bot);
      expect(answers(bot)).toHaveLength(1);
      expect(answers(bot)[0].text).toMatch(/sudah pernah/);
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('bot tidak bisa DM (user belum /start atau memblokir): alert petunjuk, tanpa sesi menggantung', async () => {
      const bot = buildBot({ responses: { sendMessage: () => { throw Object.assign(new Error('Forbidden: bot can\'t initiate conversation with a user'), { code: 403 }); } } });
      await startReport(bot);
      expect(bot.errors).toHaveLength(0);
      expect(answers(bot)).toHaveLength(1);
      expect(answers(bot)[0].text).toMatch(/\/start/);
      expect(answers(bot)[0].show_alert).toBe(true);
      // tidak ada sesi: memilih alasan -> kedaluwarsa
      await dm(bot, 'report_reason_spam');
      expect(bot.callsTo('editMessageText').at(-1).payload.text).toMatch(/kedaluwarsa/);
      expect(await reports()).toHaveLength(0);
    });
  });

  describe('langkah 2: pilih alasan', () => {
    it.each(['spam', 'sara', 'inappropriate', 'fake_identity', 'other'])('alasan %s tersimpan (pending) dengan id menfess dan pelapor', async (reason) => {
      const bot = buildBot();
      await startReport(bot);
      await dm(bot, `report_reason_${reason}`);
      const rows = await reports();
      expect(rows).toHaveLength(1);
      expect(String(rows[0].reporter_id)).toBe(String(REPORTER));
      expect(rows[0].target_message_id).toBe(confessionId);
      expect(rows[0].reason).toBe(reason);
      expect(rows[0].status).toBe('pending');
      expect(bot.callsTo('editMessageText').at(-1).payload.text).toMatch(/Laporan berhasil dikirim/);
    });

    it('laporan terhubung ke menfess: getReportWithDetail memuat isi & penulis', async () => {
      const bot = buildBot();
      await startReport(bot);
      await dm(bot, 'report_reason_spam');
      const [r] = await reports();
      const detail = await ReportRepo.getReportWithDetail(r.id);
      expect(detail.confession_text).toBe('isi menfess');
      expect(String(detail.confessor_id)).toBe(String(AUTHOR));
      expect(detail.channel_message_id).toBe(MSG_ID);
    });

    it('klik ganda pada alasan: hanya satu laporan', async () => {
      const bot = buildBot();
      await startReport(bot);
      await Promise.all([dm(bot, 'report_reason_spam'), dm(bot, 'report_reason_spam')]);
      expect(await reports()).toHaveLength(1);
    });

    it('alasan tanpa sesi: kedaluwarsa, tidak tersimpan', async () => {
      const bot = buildBot();
      await dm(bot, 'report_reason_spam');
      expect(bot.callsTo('editMessageText').at(-1).payload.text).toMatch(/kedaluwarsa/);
      expect(await reports()).toHaveLength(0);
    });

    it('alasan palsu: ditolak, tidak tersimpan', async () => {
      const bot = buildBot();
      await startReport(bot);
      await dm(bot, 'report_reason_hack');
      expect(bot.callsTo('editMessageText').at(-1).payload.text).toMatch(/tidak valid/);
      expect(await reports()).toHaveLength(0);
    });

    it('sesi satu user tidak bisa dipakai user lain', async () => {
      const bot = buildBot();
      await startReport(bot);
      await dm(bot, 'report_reason_spam', OTHER);
      expect(await reports()).toHaveLength(0);
      expect(bot.callsTo('editMessageText').at(-1).payload.text).toMatch(/kedaluwarsa/);
    });

    it('batal: sesi dihapus, alasan sesudahnya kedaluwarsa', async () => {
      const bot = buildBot();
      await startReport(bot);
      await dm(bot, 'report_cancel');
      expect(bot.callsTo('editMessageText').at(-1).payload.text).toMatch(/dibatalkan/);
      await dm(bot, 'report_reason_spam');
      expect(await reports()).toHaveLength(0);
    });

    it('melapor menfess lain sebelum selesai: sesi terakhir yang dipakai', async () => {
      const [r2] = await db.query("INSERT INTO confessions (telegram_id, message_text, status, channel_message_id) VALUES (?, 'kedua', 'published', 7002)", [AUTHOR]);
      const bot = buildBot();
      await startReport(bot, REPORTER, MSG_ID);
      await startReport(bot, REPORTER, 7002);
      await dm(bot, 'report_reason_other');
      const rows = await reports();
      expect(rows).toHaveLength(1);
      expect(rows[0].target_message_id).toBe(r2.insertId);
    });

    it('dua pelapor berbeda atas menfess yang sama: dua laporan', async () => {
      const bot = buildBot();
      await startReport(bot, REPORTER);
      await dm(bot, 'report_reason_spam', REPORTER);
      await startReport(bot, OTHER);
      await dm(bot, 'report_reason_sara', OTHER);
      expect(await reports()).toHaveLength(2);
    });

    it('setelah melapor, klik Report lagi atas menfess sama ditolak', async () => {
      const bot = buildBot();
      await startReport(bot);
      await dm(bot, 'report_reason_spam');
      bot.resetCalls();
      await startReport(bot);
      expect(answers(bot)[0].text).toMatch(/sudah pernah/);
      expect(await reports()).toHaveLength(1);
    });

    it('sesi lama tetap valid tetapi sudah pernah melapor (balapan antar sesi): tidak dobel', async () => {
      const bot = buildBot();
      await startReport(bot); // sesi dibuat
      await ReportRepo.saveReport(REPORTER, confessionId, 'spam'); // laporan masuk lewat jalur lain
      await dm(bot, 'report_reason_sara');
      expect(await reports()).toHaveLength(1);
      expect(bot.callsTo('editMessageText').at(-1).payload.text).toMatch(/sudah pernah/);
    });

    it('DB gagal menyimpan: pesan gagal + tombol coba lagi, lalu berhasil tanpa mengulang dari channel', async () => {
      const bot = buildBot();
      await startReport(bot);
      const spy = vi.spyOn(Database, 'saveReport').mockRejectedValueOnce(new Error('db down'));
      await dm(bot, 'report_reason_spam');
      const edit = bot.callsTo('editMessageText').at(-1).payload;
      expect(edit.text).toMatch(/Gagal mengirim laporan/);
      expect(edit.reply_markup.inline_keyboard[0][0].callback_data).toBe('report_reason_spam');
      spy.mockRestore();
      await dm(bot, 'report_reason_spam');
      expect(await reports()).toHaveLength(1);
    });
  });

  describe('end-to-end dari menfess yang diterbitkan', () => {
    it('tombol Report pada postingan channel membuka alur laporan untuk menfess itu', async () => {
      let seq = 8000;
      const bot = createTestBot({
        responses: {
          sendMessage: (p) => ({ message_id: same(p.chat_id, CHANNEL) ? ++seq : 1, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text }),
        },
      });
      const confess = confessCommand(bot, CHANNEL, {});
      bot.on('text', (ctx, next) => (confess.isUserPending(ctx) ? confess.handleConfessText(ctx, next) : next()));
      await db.query("INSERT INTO rank_confession_limits (`rank`, max_count, is_active, hitme_max_count, showme_max_count) VALUES ('member', 3, 1, 1, 1)");

      await sendUpdate(bot, callbackQuery('btn_confess', { userId: AUTHOR }));
      await sendUpdate(bot, textMessage('menfess untuk dilaporkan', { userId: AUTHOR }));

      const edited = bot.callsTo('editMessageReplyMarkup').find((c) => same(c.payload.chat_id, CHANNEL));
      const btn = edited.payload.reply_markup.inline_keyboard.flat().find((b) => /^report_start_\d+$/.test(b.callback_data || ''));
      expect(btn).toBeDefined();

      await sendUpdate(bot, callbackQuery(btn.callback_data, { userId: REPORTER, chatType: 'channel', chatId: Number(CHANNEL) }));
      await sendUpdate(bot, callbackQuery('report_reason_inappropriate', { userId: REPORTER }));
      const rows = await reports();
      expect(rows).toHaveLength(1);
      const [conf] = await q("SELECT id FROM confessions WHERE message_text = 'menfess untuk dilaporkan'");
      expect(rows[0].target_message_id).toBe(conf.id);
    });
  });
});

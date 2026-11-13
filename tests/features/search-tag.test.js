// Fitur P3: Cari tag (/tag, /caritagar) + paginasi. Memakai searchCommand asli (+ confessCommand untuk
// alur end-to-end) dan MySQL test; hanya Telegram yang di-stub.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import searchCommand from '../../src/commands/search.js';
import confessCommand from '../../src/commands/confess.js';
import * as ConfessionRepo from '../../src/repositories/confession.repo.js';
import { configService } from '../../src/services/config.service.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { command, callbackQuery, textMessage } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const CHANNEL = process.env.TARGET_CHANNEL_ID; // -1001000000001
const CHANNEL_SHORT = String(CHANNEL).replace(/^-100/, '');
const U = 111111;
const TABLES = ['users', 'confessions', 'bot_config', 'action_rate_limits', 'leaderboards', 'rank_confession_limits', 'achievements', 'user_achievements'];

const setTagging = (on) => configService.set('feature_tagging_enabled', on ? '1' : '0');
let msgSeq;
async function add({ text = 'isi menfess', tags = '#cinta', status = 'published', msg = undefined, at = null } = {}) {
  const mid = msg === undefined ? ++msgSeq : msg;
  const [r] = await db.query(
    'INSERT INTO confessions (telegram_id, message_text, tags, status, channel_message_id, created_at) VALUES (?, ?, ?, ?, ?, COALESCE(?, NOW()))',
    [U, text, tags, status, mid, at]
  );
  return { id: r.insertId, msg: mid };
}

function buildBot(opts) {
  const bot = createTestBot(opts);
  searchCommand(bot);
  return bot;
}
const tagCmd = (bot, args = '', o = {}, name = 'tag') => sendUpdate(bot, command(name, args, o));
const lastSent = (bot) => bot.callsTo('sendMessage').at(-1)?.payload;
const lastEdit = (bot) => bot.callsTo('editMessageText').at(-1)?.payload;
const navData = (p) => (p?.reply_markup?.inline_keyboard ?? []).flat().map((b) => b.callback_data);

describe('fitur cari tag', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    msgSeq = 9000;
    await resetDb(TABLES);
    await configService.init();
    await setTagging(true);
    await seedUser({ telegram_id: U, username: 'penulis', rank: 'member' });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await setTagging(false);
    await closeDb();
  });

  describe('perintah', () => {
    it('fitur nonaktif: pesan "tidak aktif"', async () => {
      await setTagging(false);
      const bot = buildBot();
      await tagCmd(bot, 'cinta');
      expect(lastSent(bot).text).toMatch(/tidak aktif/);
    });

    it.each([[''], ['cin-ta'], ['a'.repeat(41)], ['##cinta'], ['#'], ['cinta!']])('argumen %j tidak valid: petunjuk pemakaian, tanpa query', async (args) => {
      await add();
      const bot = buildBot();
      await tagCmd(bot, args);
      expect(lastSent(bot).text).toMatch(/Gunakan: `?\/tag/);
    });

    it('menemukan menfess berdasarkan tag dengan atau tanpa "#", lewat /tag maupun /caritagar', async () => {
      await add({ text: 'curhat cinta', tags: '#cinta' });
      for (const [args, name] of [['cinta', 'tag'], ['#cinta', 'tag'], ['cinta', 'caritagar']]) {
        const bot = buildBot();
        await tagCmd(bot, args, {}, name);
        expect(lastSent(bot).text, `${name} ${args}`).toContain('curhat cinta');
        expect(lastSent(bot).text).toMatch(/\(1 ditemukan\)/);
      }
    });

    it('/tag@namabot dan spasi ganda tetap terbaca', async () => {
      await add({ text: 'menfess satu' });
      const bot = buildBot();
      await tagCmd(bot, 'cinta', {}, 'tag@test_bot');
      expect(lastSent(bot).text).toContain('menfess satu');
      const bot2 = buildBot();
      await sendUpdate(bot2, command('tag', '  cinta'));
      expect(lastSent(bot2).text).toContain('menfess satu');
    });

    it('tag cocok utuh (bukan sebagian) dan tidak peduli huruf besar/kecil', async () => {
      await add({ text: 'tentang cinta', tags: '#cinta' });
      await add({ text: 'tentang cintaku', tags: '#cintaku' });
      const bot = buildBot();
      await tagCmd(bot, 'cin');
      expect(lastSent(bot).text).toMatch(/Tidak ada menfess/);
      await tagCmd(bot, 'CINTA');
      expect(lastSent(bot).text).toContain('tentang cinta"');
      expect(lastSent(bot).text).not.toContain('cintaku');
    });

    it('menfess dengan beberapa tag ditemukan lewat tiap tag', async () => {
      await add({ text: 'banyak tag', tags: '#cinta,#galau,#kampus' });
      for (const t of ['cinta', 'galau', 'kampus']) {
        const bot = buildBot();
        await tagCmd(bot, t);
        expect(lastSent(bot).text, t).toContain('banyak tag');
      }
    });

    it('hanya menfess terbit: pending/failed/deleted tidak ikut (dan tidak dihitung)', async () => {
      await add({ text: 'terbit', status: 'published' });
      await add({ text: 'masih pending', status: 'pending', msg: null });
      await add({ text: 'gagal kirim', status: 'failed', msg: null });
      await add({ text: 'sudah dihapus admin', status: 'deleted' });
      const bot = buildBot();
      await tagCmd(bot, 'cinta');
      const t = lastSent(bot).text;
      expect(t).toContain('terbit');
      expect(t).toMatch(/\(1 ditemukan\)/);
      for (const x of ['pending', 'gagal kirim', 'dihapus admin']) expect(t).not.toContain(x);
    });

    it('tak ada hasil: pesan "Tidak ada menfess"', async () => {
      const bot = buildBot();
      await tagCmd(bot, 'kosong');
      expect(lastSent(bot).text).toMatch(/Tidak ada menfess yang ditemukan dengan tag \*#kosong\*/);
    });

    it('terbaru dulu', async () => {
      await add({ text: 'paling lama', at: '2025-01-01 10:00:00' });
      await add({ text: 'paling baru', at: '2025-03-01 10:00:00' });
      await add({ text: 'tengah', at: '2025-02-01 10:00:00' });
      const bot = buildBot();
      await tagCmd(bot, 'cinta');
      const t = lastSent(bot).text;
      expect(t.indexOf('paling baru')).toBeLessThan(t.indexOf('tengah'));
      expect(t.indexOf('tengah')).toBeLessThan(t.indexOf('paling lama'));
    });

    it('isi dipotong 100 karakter; tautan ke channel memakai format t.me/c/<id>/<pesan>', async () => {
      const { msg } = await add({ text: 'x'.repeat(150), msg: 4321 });
      const bot = buildBot();
      await tagCmd(bot, 'cinta');
      const t = lastSent(bot).text;
      expect(t).toContain('x'.repeat(100) + '...');
      expect(t).not.toContain('x'.repeat(101));
      expect(t).toContain(`https://t.me/c/${CHANNEL_SHORT}/${msg}`);
      expect(lastSent(bot).disable_web_page_preview).toBe(true);
    });

    it('menfess terbit tanpa channel_message_id: tanpa tautan rusak', async () => {
      await add({ text: 'tanpa id pesan', msg: null });
      const bot = buildBot();
      await tagCmd(bot, 'cinta');
      expect(lastSent(bot).text).toContain('tanpa id pesan');
      expect(lastSent(bot).text).not.toMatch(/null|undefined|\/c\/\d+\/\)/);
    });

    it('karakter Markdown pada isi dan nama tag di-escape', async () => {
      await add({ text: 'a_b *tebal* `kode` [x', tags: '#kata_kunci' });
      const bot = buildBot();
      await tagCmd(bot, 'kata_kunci');
      const t = lastSent(bot).text;
      expect(t).toContain('a\\_b \\*tebal\\* \\`kode\\` \\[x');
      expect(t).toContain('#kata\\_kunci');
      expect(bot.errors).toHaveLength(0);
    });

    it('bisa dipakai di grup', async () => {
      await add({ text: 'dari grup' });
      const bot = buildBot();
      await tagCmd(bot, 'cinta', { chatType: 'supergroup' });
      expect(lastSent(bot).text).toContain('dari grup');
    });

    it('error DB: pesan error, tidak melempar', async () => {
      const spy = vi.spyOn(ConfessionRepo, 'searchPublishedByTag').mockRejectedValueOnce(new Error('db down'));
      const bot = buildBot();
      await tagCmd(bot, 'cinta');
      spy.mockRestore();
      expect(lastSent(bot).text).toMatch(/Terjadi kesalahan/);
      expect(bot.errors).toHaveLength(0);
    });
  });

  describe('paginasi', () => {
    beforeEach(async () => {
      for (let i = 1; i <= 12; i++) await add({ text: `menfess nomor ${String(i).padStart(2, '0')}`, at: `2025-01-${String(i).padStart(2, '0')} 10:00:00` });
    });

    it('halaman pertama: 5 terbaru + tombol Selanjutnya saja', async () => {
      const bot = buildBot();
      await tagCmd(bot, 'cinta');
      const m = lastSent(bot);
      expect(m.text).toMatch(/12 ditemukan, halaman 1\/3/);
      expect(m.text).toContain('nomor 12');
      expect(m.text).toContain('nomor 08');
      expect(m.text).not.toContain('nomor 07');
      expect(navData(m)).toEqual(['tag_page_cinta_5']);
    });

    it('halaman tengah: Sebelumnya + Selanjutnya; halaman terakhir: 2 item + Sebelumnya saja', async () => {
      const bot = buildBot();
      await sendUpdate(bot, callbackQuery('tag_page_cinta_5'));
      expect(lastEdit(bot).text).toMatch(/halaman 2\/3/);
      expect(lastEdit(bot).text).toContain('nomor 07');
      expect(navData(lastEdit(bot))).toEqual(['tag_page_cinta_0', 'tag_page_cinta_10']);
      await sendUpdate(bot, callbackQuery('tag_page_cinta_10'));
      expect(lastEdit(bot).text).toMatch(/halaman 3\/3/);
      expect(lastEdit(bot).text).toContain('nomor 02');
      expect(lastEdit(bot).text).toContain('nomor 01');
      expect(navData(lastEdit(bot))).toEqual(['tag_page_cinta_5']);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(2);
    });

    it('offset di luar jangkauan: kembali ke halaman pertama', async () => {
      const bot = buildBot();
      await sendUpdate(bot, callbackQuery('tag_page_cinta_500'));
      expect(lastEdit(bot).text).toMatch(/halaman 1\/3/);
    });

    it('nama tag dengan underscore pada tombol terbaca benar', async () => {
      await add({ text: 'ber garis bawah', tags: '#kata_kunci_2' });
      const bot = buildBot();
      await sendUpdate(bot, callbackQuery('tag_page_kata_kunci_2_0'));
      expect(lastEdit(bot).text).toContain('ber garis bawah');
    });

    it('fitur dimatikan: tombol lama dijawab alert, tidak mengedit', async () => {
      await setTagging(false);
      const bot = buildBot();
      await sendUpdate(bot, callbackQuery('tag_page_cinta_5'));
      expect(bot.callsTo('answerCallbackQuery')[0].payload.show_alert).toBe(true);
      expect(bot.callsTo('editMessageText')).toHaveLength(0);
    });

    it('isi tidak berubah ("message is not modified"): dijawab sekali tanpa error', async () => {
      const bot = buildBot({ responses: { editMessageText: () => { throw Object.assign(new Error('400: message is not modified'), { description: 'Bad Request: message is not modified' }); } } });
      await sendUpdate(bot, callbackQuery('tag_page_cinta_5'));
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
      expect(bot.errors).toHaveLength(0);
    });

    it('error lain saat memuat halaman: dijawab sekali dengan pesan gagal', async () => {
      const spy = vi.spyOn(ConfessionRepo, 'searchPublishedByTag').mockRejectedValueOnce(new Error('db down'));
      const bot = buildBot();
      await sendUpdate(bot, callbackQuery('tag_page_cinta_5'));
      spy.mockRestore();
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
      expect(bot.callsTo('answerCallbackQuery')[0].payload.text).toMatch(/Gagal/);
    });

    it('callback dengan format salah tidak ditangani', async () => {
      const bot = buildBot();
      await sendUpdate(bot, callbackQuery('tag_page_cin-ta_0'));
      await sendUpdate(bot, callbackQuery('tag_page_cinta_-5'));
      expect(bot.callsTo('editMessageText')).toHaveLength(0);
    });
  });

  describe('end-to-end dari menfess yang dikirim', () => {
    it('menfess dengan hashtag yang dikirim lewat bot dapat dicari dengan /tag', async () => {
      await db.query("INSERT INTO rank_confession_limits (`rank`, max_count, is_active, hitme_max_count, showme_max_count) VALUES ('member', 3, 1, 1, 1)");
      await db.query('DELETE FROM confessions');
      let seq = 8000;
      const bot = createTestBot({
        responses: {
          sendMessage: (p) => ({ message_id: String(p.chat_id) === String(CHANNEL) ? ++seq : 1, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text }),
        },
      });
      const confess = confessCommand(bot, CHANNEL, {});
      searchCommand(bot);
      bot.on('text', (ctx, next) => (confess.isUserPending(ctx) ? confess.handleConfessText(ctx, next) : next()));

      await sendUpdate(bot, callbackQuery('btn_confess', { userId: U }));
      await sendUpdate(bot, textMessage('hari ini rindu sekali #Galau #cinta', { userId: U }));
      expect((await db.query('SELECT tags FROM confessions'))[0][0].tags).toBe('#Galau,#cinta');

      bot.resetCalls();
      await sendUpdate(bot, command('tag', 'galau', { userId: 222222 }));
      const t = bot.callsTo('sendMessage').at(-1).payload.text;
      expect(t).toContain('hari ini rindu sekali');
      expect(t).toContain(`https://t.me/c/${CHANNEL_SHORT}/8001`);
    });
  });
});

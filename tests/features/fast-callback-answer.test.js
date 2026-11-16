// Lag tombol: jawaban callback KOSONG (hanya mematikan ikon loading di tombol) tidak boleh menahan kerja handler.
// Tiap panggilan Telegram makan satu round-trip jaringan; menunggunya dulu menambah jeda itu ke setiap klik.
// Memakai setupBot() asli + MySQL test; hanya Telegram yang di-stub.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import { setupBot } from '../../src/bot.js';
import { configService } from '../../src/services/config.service.js';
import { fastCallbackAnswer } from '../../src/middleware/fast-callback-answer.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { callbackQuery, textMessage } from '../helpers/updates.js';
import { resetDb, closeDb, seedUser } from '../helpers/db.js';

const A = 111111;
const TABLES = [
  'users', 'confessions', 'anonymous_chats', 'hitme_requests', 'action_rate_limits', 'user_bans',
  'rank_confession_limits', 'bot_config', 'user_badges', 'dagetan', 'daget_winners', 'bot_sessions',
];

/** Promise yang diselesaikan dari luar: meniru panggilan Telegram yang belum kembali. */
function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

describe('jawaban callback cepat', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(globalThis, 'setInterval').mockImplementation(() => 0); // job cleanup hit me / show me
    await resetDb(TABLES);
    await configService.init();
    await seedUser({ telegram_id: A, username: 'alice', gender: 'perempuan', origin: 'Bandung', rank: 'member' });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  describe('rakitan bot asli (setupBot)', () => {
    it('klik tombol: balasan dikirim tanpa menunggu jawaban callback kosong selesai', async () => {
      const gate = deferred();
      const bot = createTestBot({ session: false, responses: { answerCallbackQuery: () => gate.promise } });
      setupBot(bot);

      const done = sendUpdate(bot, callbackQuery('btn_help', { userId: A }));
      try {
        // Jawaban callback masih "di jalan" (gate belum dibuka), tetapi isi menu sudah harus terkirim.
        await vi.waitFor(() => expect(bot.callsTo('editMessageText')).toHaveLength(1), { timeout: 2000, interval: 20 });
        expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1); // tetap dikirim, hanya tidak ditunggu
      } finally {
        gate.resolve(true);
        await done;
      }
    });
  });

  describe('middleware saja', () => {
    function plainBot(responses, handler) {
      const bot = createTestBot({ responses });
      bot.use(fastCallbackAnswer());
      bot.action('x', handler);
      return bot;
    }

    it('jawaban kosong: handler langsung menerima true, permintaan tetap dikirim sekali', async () => {
      let result;
      const bot = plainBot({}, async (ctx) => {
        result = await ctx.answerCbQuery();
        await ctx.reply('lanjut');
      });
      await sendUpdate(bot, callbackQuery('x'));
      expect(result).toBe(true);
      const answers = bot.callsTo('answerCallbackQuery');
      expect(answers).toHaveLength(1);
      expect(answers[0].payload.text).toBeUndefined();
      expect(bot.calls.map((c) => c.method)).toEqual(['answerCallbackQuery', 'sendMessage']);
    });

    it('update baru selesai setelah jawaban kosong tuntas (antrean per user & trace tetap akurat)', async () => {
      const gate = deferred();
      const bot = plainBot({ answerCallbackQuery: () => gate.promise }, async (ctx) => {
        await ctx.answerCbQuery();
        await ctx.reply('lanjut');
      });
      let finished = false;
      const done = sendUpdate(bot, callbackQuery('x')).then(() => { finished = true; });
      await vi.waitFor(() => expect(bot.callsTo('sendMessage')).toHaveLength(1), { timeout: 2000, interval: 20 });
      expect(finished).toBe(false);
      gate.resolve(true);
      await done;
      expect(finished).toBe(true);
    });

    it('jawaban kosong gagal (klik lama: query is too old): handler tetap jalan, error tidak naik', async () => {
      const bot = plainBot(
        { answerCallbackQuery: () => { throw new Error('Bad Request: query is too old'); } },
        async (ctx) => {
          await ctx.answerCbQuery();
          await ctx.reply('lanjut');
        }
      );
      await sendUpdate(bot, callbackQuery('x')); // melempar bila ada error yang sampai ke bot.catch
      expect(bot.callsTo('sendMessage')).toHaveLength(1);
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('Jawaban callback gagal'), 'Bad Request: query is too old');
    });

    it('toast teks biasa (tanpa opsi) juga tidak ditunggu, teksnya tetap terkirim', async () => {
      const gate = deferred();
      const bot = plainBot({ answerCallbackQuery: () => gate.promise }, async (ctx) => {
        await ctx.answerCbQuery('📋 Memuat profile...');
        await ctx.reply('isi profile');
      });
      const done = sendUpdate(bot, callbackQuery('x'));
      try {
        await vi.waitFor(() => expect(bot.callsTo('sendMessage')).toHaveLength(1), { timeout: 2000, interval: 20 });
        expect(bot.callsTo('answerCallbackQuery')[0].payload.text).toBe('📋 Memuat profile...');
      } finally {
        gate.resolve(true);
        await done;
      }
    });

    it('jawaban ber-opsi (alert) tetap ditunggu dan isinya utuh', async () => {
      const gate = deferred();
      const bot = plainBot({ answerCallbackQuery: () => gate.promise }, async (ctx) => {
        await ctx.answerCbQuery('Tidak boleh', { show_alert: true });
        await ctx.reply('sesudah alert');
      });
      const done = sendUpdate(bot, callbackQuery('x'));
      await new Promise((r) => setTimeout(r, 100));
      expect(bot.callsTo('sendMessage')).toHaveLength(0); // masih menunggu alert
      gate.resolve(true);
      await done;
      expect(bot.callsTo('sendMessage')).toHaveLength(1);
      expect(bot.callsTo('answerCallbackQuery')[0].payload).toMatchObject({ text: 'Tidak boleh', show_alert: true });
    });

    it('alert yang gagal tetap melempar ke handler', async () => {
      let caught;
      const bot = plainBot(
        { answerCallbackQuery: () => { throw new Error('Bad Request: boom'); } },
        async (ctx) => {
          try {
            await ctx.answerCbQuery('Tidak boleh', { show_alert: true });
          } catch (err) {
            caught = err;
          }
        }
      );
      await sendUpdate(bot, callbackQuery('x'));
      expect(caught?.message).toBe('Bad Request: boom');
    });

    it('error handler tetap naik walau jawaban kosong sedang berjalan', async () => {
      const bot = plainBot({}, async (ctx) => {
        await ctx.answerCbQuery();
        throw new Error('handler rusak');
      });
      await expect(sendUpdate(bot, callbackQuery('x'))).rejects.toThrow('handler rusak');
    });

    it('update bukan callback (pesan teks) tidak disentuh', async () => {
      const bot = createTestBot();
      bot.use(fastCallbackAnswer());
      bot.on('text', (ctx) => ctx.reply('ok'));
      await sendUpdate(bot, textMessage('halo'));
      expect(bot.callsTo('sendMessage')).toHaveLength(1);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(0);
    });
  });
});

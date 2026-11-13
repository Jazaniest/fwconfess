// Fitur P1: Komentar menfess (src/handlers/comment/comment.js). Tanpa DB; Telegram di-stub.
// Perilaku bertanda [KARAKTERISASI] hanya merekam kondisi sekarang.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import commentHandler, { validateDiscussionGroup, createThreadUrl } from '../../src/handlers/comment/comment.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { textMessage, command } from '../helpers/updates.js';

const GROUP = '-1001234567890';

describe('fitur komentar menfess', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.ADMIN_ID;
  });

  describe('sendToDiscussionGroup', () => {
    it('kirim ke grup dengan Markdown dan hasilkan URL komentar', async () => {
      const bot = createTestBot({ responses: { sendMessage: () => ({ message_id: 77 }) } });
      const c = commentHandler(bot, GROUP);
      const url = await c.sendToDiscussionGroup({ telegram: bot.telegram }, 'isi *menfess*');

      const [call] = bot.callsTo('sendMessage');
      expect(call.payload).toMatchObject({ chat_id: GROUP, text: 'isi *menfess*', parse_mode: 'Markdown' });
      // [KARAKTERISASI] format 3 segmen /c/<id>/<msg>/<msg>; belum dicek di Telegram asli
      expect(url).toBe('https://t.me/c/1234567890/77/77');
    });

    it('group id numerik (bukan string) tetap menghasilkan URL', async () => {
      const bot = createTestBot({ responses: { sendMessage: () => ({ message_id: 5 }) } });
      const url = await commentHandler(bot, -1001234567890).sendToDiscussionGroup({ telegram: bot.telegram }, 'x');
      expect(url).toBe('https://t.me/c/1234567890/5/5');
    });

    it('DISCUSSION_GROUP_ID kosong: tidak kirim apa pun, hasil null', async () => {
      const bot = createTestBot();
      const c = commentHandler(bot, undefined);
      expect(await c.sendToDiscussionGroup({ telegram: bot.telegram }, 'x')).toBeNull();
      expect(bot.calls).toHaveLength(0);
      expect(c.isCommentSystemEnabled()).toBe(false);
    });

    it('gagal kirim ke grup: null, tidak melempar (menfess tetap lanjut tanpa tombol komentar)', async () => {
      const bot = createTestBot({
        responses: { sendMessage: () => { throw new Error('Bad Request: chat not found'); } },
      });
      const c = commentHandler(bot, GROUP);
      await expect(c.sendToDiscussionGroup({ telegram: bot.telegram }, 'x')).resolves.toBeNull();
    });
  });

  describe('createInlineKeyboard', () => {
    const c = () => commentHandler(createTestBot(), GROUP);

    it('dengan URL: tombol Comment + Hit Me', () => {
      expect(c().createInlineKeyboard('https://t.me/c/1/2/2', 42)).toEqual([
        [
          { text: '💬 Comment', url: 'https://t.me/c/1/2/2' },
          { text: '💝 Hit Me', callback_data: 'hitme_42' },
        ],
      ]);
    });

    it('tanpa URL: hanya Hit Me', () => {
      expect(c().createInlineKeyboard(null, 42)).toEqual([[{ text: '💝 Hit Me', callback_data: 'hitme_42' }]]);
    });
  });

  describe('listener grup diskusi', () => {
    it('balasan di grup diskusi diproses lalu diteruskan ke handler berikutnya (next)', async () => {
      const bot = createTestBot();
      commentHandler(bot, GROUP);
      const after = vi.fn();
      bot.on('message', async (ctx, next) => { after(); return next(); });

      await sendUpdate(bot, {
        update_id: 1,
        message: {
          message_id: 10, date: 0, text: 'komentar',
          from: { id: 5, is_bot: false, first_name: 'X' },
          chat: { id: Number(GROUP), type: 'supergroup', title: 'G' },
          reply_to_message: { message_id: 9, date: 0, chat: { id: Number(GROUP), type: 'supergroup', title: 'G' } },
        },
      });
      expect(after).toHaveBeenCalledTimes(1);
      expect(bot.calls).toHaveLength(0); // tidak ada notifikasi ke pembuat (belum diimplementasikan)
    });

    it('pesan chat pribadi tidak terganggu', async () => {
      const bot = createTestBot();
      commentHandler(bot, GROUP);
      const after = vi.fn();
      bot.on('text', async (ctx, next) => { after(); return next(); });
      await sendUpdate(bot, textMessage('halo'));
      expect(after).toHaveBeenCalledTimes(1);
    });
  });

  describe('/debug_comments', () => {
    it('hanya ADMIN_ID yang dibalas', async () => {
      process.env.ADMIN_ID = '111111';
      const bot = createTestBot();
      commentHandler(bot, GROUP);
      await sendUpdate(bot, command('debug_comments', '', { userId: 999 }));
      expect(bot.calls).toHaveLength(0);
      await sendUpdate(bot, command('debug_comments', '', { userId: 111111 }));
      expect(bot.callsTo('sendMessage')[0].payload.text).toMatch(/Discussion Group: -1001234567890/);
    });

    it('ADMIN_ID tidak diset: tidak ada yang dibalas', async () => {
      const bot = createTestBot();
      commentHandler(bot, GROUP);
      await sendUpdate(bot, command('debug_comments', '', { userId: 111111 }));
      expect(bot.calls).toHaveLength(0);
    });
  });

  describe('utilitas', () => {
    it('validateDiscussionGroup: true bila getChat sukses, false bila gagal', async () => {
      const ok = createTestBot({ responses: { getChat: () => ({ id: 1, title: 'G', type: 'supergroup' }) } });
      expect(await validateDiscussionGroup(ok.telegram, GROUP)).toBe(true);
      const bad = createTestBot({ responses: { getChat: () => { throw new Error('nope'); } } });
      expect(await validateDiscussionGroup(bad.telegram, GROUP)).toBe(false);
    });

    it('createThreadUrl membuang prefix -100', () => {
      expect(createThreadUrl(GROUP, 9)).toBe('https://t.me/c/1234567890/9?thread=9');
    });

    it('stub: findConfessionAuthor null, getCommentStats nol', async () => {
      const c = commentHandler(createTestBot(), GROUP);
      expect(await c.findConfessionAuthor(1)).toBeNull();
      expect(await c.getCommentStats(1)).toEqual({ count: 0, lastComment: null });
    });
  });
});

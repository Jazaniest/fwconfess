// Fitur P2: Middleware - privateChatOnly, adminMiddleware, membership (checkMembership / tampilan join).
// (Ban, maintenance, badge, dan isAdmin sudah dites di confess.test.js dan bot-router.test.js.)
// Memakai middleware asli dengan bot uji; Telegram di-stub.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { privateChatOnly } from '../../src/middleware/private-chat-only.js';
import { adminMiddleware } from '../../src/middleware/admin-auth.js';
import { checkMembership, showJoinRequirement, buildJoinRequirement, getJoinLinks, clearMembershipCache } from '../../src/middleware/membership.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { textMessage, callbackQuery, command } from '../helpers/updates.js';

const ADMIN = Number(process.env.ADMIN_ID);
const CHANNEL = process.env.TARGET_CHANNEL_ID;
const GROUP = process.env.DISCUSSION_GROUP_ID;
const U = 111111;
const same = (a, b) => String(a) === String(b);

const member = (status, extra = {}) => ({ status, user: { id: U, is_bot: false, first_name: 'T' }, ...extra });
/** getChatMember per chat: nilai berupa objek anggota atau Error. */
const members = (map) => (p) => {
  const v = map[String(p.chat_id)];
  if (v instanceof Error) throw v;
  return v ?? member('member');
};
const tgError = (description, code = 400) => Object.assign(new Error(description), { code, description });

describe('privateChatOnly', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  const build = (msg) => {
    const bot = createTestBot();
    const reached = vi.fn();
    bot.command('rahasia', privateChatOnly(msg), (ctx) => { reached(); return ctx.reply('ok'); });
    bot.action('tombol', privateChatOnly(msg), (ctx) => { reached(); return ctx.answerCbQuery('ok'); });
    return { bot, reached };
  };

  it('chat pribadi: diteruskan ke handler', async () => {
    const { bot, reached } = build();
    await sendUpdate(bot, command('rahasia'));
    expect(reached).toHaveBeenCalledTimes(1);
    expect(bot.callsTo('sendMessage')[0].payload.text).toBe('ok');
  });

  it('grup: perintah ditolak dengan pesan bawaan + tombol "Mulai Chat Pribadi" ke bot', async () => {
    const { bot, reached } = build();
    await sendUpdate(bot, command('rahasia', '', { chatType: 'supergroup' }));
    expect(reached).not.toHaveBeenCalled();
    const m = bot.callsTo('sendMessage')[0].payload;
    expect(m.text).toMatch(/hanya bisa digunakan di chat pribadi/);
    expect(m.reply_markup.inline_keyboard[0][0].url).toBe('https://t.me/test_bot?start=help');
  });

  it('pesan kustom dipakai', async () => {
    const { bot } = build('Gunakan di DM ya');
    await sendUpdate(bot, command('rahasia', '', { chatType: 'group' }));
    expect(bot.callsTo('sendMessage')[0].payload.text).toBe('Gunakan di DM ya');
  });

  it('tombol di grup: alert (bukan pesan baru di grup), handler tidak jalan', async () => {
    const { bot, reached } = build('Hanya DM');
    await sendUpdate(bot, callbackQuery('tombol', { chatType: 'supergroup', chatId: -1001000000002 }));
    expect(reached).not.toHaveBeenCalled();
    const ans = bot.callsTo('answerCallbackQuery');
    expect(ans).toHaveLength(1);
    expect(ans[0].payload).toMatchObject({ text: 'Hanya DM', show_alert: true });
    expect(bot.callsTo('sendMessage')).toHaveLength(0);
  });

  it('tombol di chat pribadi: diteruskan', async () => {
    const { bot, reached } = build();
    await sendUpdate(bot, callbackQuery('tombol'));
    expect(reached).toHaveBeenCalledTimes(1);
  });

  it('gagal membalas di grup (bot dibisukan/dikeluarkan): tidak menjadi error handler', async () => {
    const bot = createTestBot({ responses: { sendMessage: () => { throw tgError('Forbidden: bot is not a member of the supergroup chat', 403); } } });
    bot.command('rahasia', privateChatOnly(), (ctx) => ctx.reply('ok'));
    await sendUpdate(bot, command('rahasia', '', { chatType: 'supergroup' }));
    expect(bot.errors).toHaveLength(0);
  });

  it('update tanpa chat (mis. inline query): diabaikan tanpa error', async () => {
    const bot = createTestBot();
    const reached = vi.fn();
    bot.use(privateChatOnly());
    bot.on('inline_query', reached);
    await sendUpdate(bot, { update_id: 1, inline_query: { id: 'q', from: { id: U, is_bot: false, first_name: 'T' }, query: 'x', offset: '' } });
    expect(reached).not.toHaveBeenCalled();
    expect(bot.errors).toHaveLength(0);
  });
});

describe('adminMiddleware', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  const build = () => {
    const bot = createTestBot();
    const reached = vi.fn();
    bot.action('admin_x', adminMiddleware, (ctx) => { reached(); return ctx.answerCbQuery('masuk'); });
    bot.command('admincmd', adminMiddleware, (ctx) => { reached(); return ctx.reply('masuk'); });
    return { bot, reached };
  };

  it('admin: diteruskan (tombol dan perintah)', async () => {
    const { bot, reached } = build();
    await sendUpdate(bot, callbackQuery('admin_x', { userId: ADMIN }));
    await sendUpdate(bot, command('admincmd', '', { userId: ADMIN }));
    expect(reached).toHaveBeenCalledTimes(2);
  });

  it('bukan admin menekan tombol: ditolak lewat jawaban callback', async () => {
    const { bot, reached } = build();
    await sendUpdate(bot, callbackQuery('admin_x', { userId: U }));
    expect(reached).not.toHaveBeenCalled();
    expect(bot.callsTo('answerCallbackQuery').at(-1).payload.text).toMatch(/Akses ditolak/);
  });

  it('bukan admin memakai PERINTAH: dibalas pesan biasa (sebelumnya answerCbQuery melempar error)', async () => {
    const { bot, reached } = build();
    await sendUpdate(bot, command('admincmd', '', { userId: U }));
    expect(reached).not.toHaveBeenCalled();
    expect(bot.callsTo('sendMessage')[0].payload.text).toMatch(/Akses ditolak/);
    expect(bot.errors).toHaveLength(0);
  });

  it('update tanpa pengirim (channel_post): ditolak tanpa error', async () => {
    const bot = createTestBot();
    const reached = vi.fn();
    bot.on('channel_post', adminMiddleware, reached);
    await sendUpdate(bot, { update_id: 1, channel_post: { message_id: 1, date: 0, chat: { id: -100123, type: 'channel', title: 'C' }, text: 'post' } });
    expect(reached).not.toHaveBeenCalled();
    expect(bot.errors).toHaveLength(0);
  });

  it('ADMIN_ID tidak diset: tidak ada yang lolos', async () => {
    const saved = process.env.ADMIN_ID;
    delete process.env.ADMIN_ID;
    try {
      const { bot, reached } = build();
      await sendUpdate(bot, callbackQuery('admin_x', { userId: ADMIN }));
      expect(reached).not.toHaveBeenCalled();
    } finally {
      process.env.ADMIN_ID = saved;
    }
  });
});

describe('membership', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.CHANNEL_URL;
    delete process.env.GROUP_URL;
  });

  const ctxFor = (responses) => {
    const bot = createTestBot({ responses: { getChatMember: members(responses) } });
    let captured;
    bot.use((ctx, next) => { captured = ctx; return next(); });
    return { bot, run: async () => { await sendUpdate(bot, textMessage('x', { userId: U })); return captured; } };
  };
  const check = async (responses) => {
    const { run } = ctxFor(responses);
    return checkMembership(await run(), U);
  };

  describe('checkMembership', () => {
    it.each([
      ['member', true], ['administrator', true], ['creator', true],
      ['left', false], ['kicked', false],
    ])('status %s -> %s', async (status, expected) => {
      const r = await check({ [CHANNEL]: member(status), [GROUP]: member('member') });
      expect(r.isChannelMember).toBe(expected);
      expect(r.isGroupMember).toBe(true);
      expect(r.error).toBe(false);
    });

    it('restricted: anggota hanya bila is_member bukan false (yang sudah keluar tapi dibatasi bukan anggota)', async () => {
      expect((await check({ [CHANNEL]: member('restricted', { is_member: true }) })).isChannelMember).toBe(true);
      expect((await check({ [CHANNEL]: member('restricted') })).isChannelMember).toBe(true);
      expect((await check({ [CHANNEL]: member('restricted', { is_member: false }) })).isChannelMember).toBe(false);
    });

    it('anggota channel tetapi belum di grup (dan sebaliknya): dilaporkan terpisah', async () => {
      const a = await check({ [CHANNEL]: member('member'), [GROUP]: member('left') });
      expect([a.isChannelMember, a.isGroupMember]).toEqual([true, false]);
      const b = await check({ [CHANNEL]: member('left'), [GROUP]: member('member') });
      expect([b.isChannelMember, b.isGroupMember]).toEqual([false, true]);
    });

    it('"user not found" dari Telegram = bukan anggota, BUKAN kegagalan pengecekan', async () => {
      const r = await check({ [CHANNEL]: tgError('Bad Request: user not found'), [GROUP]: member('member') });
      expect(r).toMatchObject({ isChannelMember: false, isGroupMember: true, error: false });
    });

    it('kegagalan di satu chat (bot bukan admin / chat tidak ada / 429): chat itu false + error, chat lain tetap akurat', async () => {
      for (const err of [tgError('Bad Request: chat not found'), tgError('Too Many Requests: retry after 5', 429), new Error('ETIMEDOUT')]) {
        const r = await check({ [CHANNEL]: err, [GROUP]: member('member') });
        expect(r).toMatchObject({ isChannelMember: false, isGroupMember: true, error: true });
      }
    });

    it('semua chat gagal: fail closed (tidak ada yang dianggap anggota), error=true', async () => {
      const r = await check({ [CHANNEL]: tgError('x', 500), [GROUP]: tgError('y', 500) });
      expect(r).toMatchObject({ isChannelMember: false, isGroupMember: false, error: true });
    });

    it('ID channel/grup di env kosong: error=true tanpa melempar', async () => {
      const saved = [process.env.TARGET_CHANNEL_ID, process.env.DISCUSSION_GROUP_ID];
      process.env.TARGET_CHANNEL_ID = '';
      process.env.DISCUSSION_GROUP_ID = '';
      try {
        const { bot, run } = ctxFor({ '': tgError('Bad Request: chat_id is empty') });
        const r = await checkMembership(await run(), U);
        expect(r.error).toBe(true);
        expect(bot.errors).toHaveLength(0);
      } finally {
        [process.env.TARGET_CHANNEL_ID, process.env.DISCUSSION_GROUP_ID] = saved;
      }
    });

    it('memeriksa channel dan grup dengan user yang diminta', async () => {
      const { bot, run } = ctxFor({});
      await checkMembership(await run(), 424242);
      const calls = bot.callsTo('getChatMember').map((c) => [String(c.payload.chat_id), c.payload.user_id]);
      expect(calls).toContainEqual([CHANNEL, 424242]);
      expect(calls).toContainEqual([GROUP, 424242]);
    });
  });

  describe('cache keanggotaan (A10)', () => {
    // ctx palsu: hanya telegram.getChatMember (checkMembership tidak memakai yang lain).
    const makeCtx = (status = () => 'member') => {
      const getChatMember = vi.fn(async (chatId, userId) => {
        const s = status(String(chatId), userId);
        if (s instanceof Error) throw s;
        return { status: s, user: { id: userId } };
      });
      return { ctx: { telegram: { getChatMember } }, getChatMember };
    };

    beforeEach(() => {
      process.env.MEMBERSHIP_CACHE_TTL_MS = '60000';
      clearMembershipCache();
    });
    afterEach(() => {
      vi.useRealTimers();
      process.env.MEMBERSHIP_CACHE_TTL_MS = '0'; // nilai bawaan test (tests/setup.js)
      clearMembershipCache();
    });

    it('anggota di-cache: cek berikutnya tidak memanggil Telegram lagi', async () => {
      const { ctx, getChatMember } = makeCtx();
      const a = await checkMembership(ctx, U);
      expect(getChatMember).toHaveBeenCalledTimes(2); // channel + grup
      const b = await checkMembership(ctx, U);
      expect(getChatMember).toHaveBeenCalledTimes(2);
      expect(b).toEqual(a);
      expect(b).toMatchObject({ isChannelMember: true, isGroupMember: true, error: false });
    });

    it('kedaluwarsa setelah TTL: dicek ulang ke Telegram', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
      const { ctx, getChatMember } = makeCtx();
      await checkMembership(ctx, U);
      vi.setSystemTime(Date.now() + 59_000);
      await checkMembership(ctx, U);
      expect(getChatMember).toHaveBeenCalledTimes(2);
      vi.setSystemTime(Date.now() + 2_000); // total 61 dtk
      await checkMembership(ctx, U);
      expect(getChatMember).toHaveBeenCalledTimes(4);
    });

    it('"bukan anggota" TIDAK di-cache: user yang baru bergabung langsung lolos saat cek ulang', async () => {
      let joined = false;
      const { ctx, getChatMember } = makeCtx(() => (joined ? 'member' : 'left'));
      expect(await checkMembership(ctx, U)).toMatchObject({ isChannelMember: false, isGroupMember: false });
      joined = true;
      expect(await checkMembership(ctx, U)).toMatchObject({ isChannelMember: true, isGroupMember: true, error: false });
      expect(getChatMember).toHaveBeenCalledTimes(4);
    });

    it('kegagalan pengecekan TIDAK di-cache dan tetap fail closed', async () => {
      vi.spyOn(console, 'error').mockImplementation(() => {});
      let down = true;
      const { ctx } = makeCtx(() => (down ? tgError('Too Many Requests', 429) : 'member'));
      expect(await checkMembership(ctx, U)).toMatchObject({ isChannelMember: false, error: true });
      down = false;
      expect(await checkMembership(ctx, U)).toMatchObject({ isChannelMember: true, isGroupMember: true, error: false });
    });

    it('cache per user dan per chat: anggota channel saja di-cache, grup tetap dicek tiap kali', async () => {
      const { ctx, getChatMember } = makeCtx((chat) => (chat === String(CHANNEL) ? 'member' : 'left'));
      await checkMembership(ctx, U);
      await checkMembership(ctx, U);
      const perChat = (chat) => getChatMember.mock.calls.filter(([c]) => String(c) === String(chat)).length;
      expect(perChat(CHANNEL)).toBe(1);
      expect(perChat(GROUP)).toBe(2);
      await checkMembership(ctx, 777); // user lain: tidak ikut cache U
      expect(perChat(CHANNEL)).toBe(2);
    });

    it('permintaan bersamaan untuk user yang sama digabung (satu panggilan per chat)', async () => {
      const { ctx, getChatMember } = makeCtx();
      const results = await Promise.all(Array.from({ length: 8 }, () => checkMembership(ctx, U)));
      expect(getChatMember).toHaveBeenCalledTimes(2);
      for (const r of results) expect(r).toMatchObject({ isChannelMember: true, isGroupMember: true });
    });

    it('MEMBERSHIP_CACHE_TTL_MS=0 mematikan cache; nilai tak valid memakai bawaan 60 dtk', async () => {
      process.env.MEMBERSHIP_CACHE_TTL_MS = '0';
      const off = makeCtx();
      await checkMembership(off.ctx, U);
      await checkMembership(off.ctx, U);
      expect(off.getChatMember).toHaveBeenCalledTimes(4);

      for (const bad of ['abc', '-5', '']) {
        process.env.MEMBERSHIP_CACHE_TTL_MS = bad;
        clearMembershipCache();
        const { ctx, getChatMember } = makeCtx();
        await checkMembership(ctx, U);
        await checkMembership(ctx, U);
        expect(getChatMember).toHaveBeenCalledTimes(2);
      }
    });

    it('clearMembershipCache memaksa cek ulang', async () => {
      const { ctx, getChatMember } = makeCtx();
      await checkMembership(ctx, U);
      clearMembershipCache();
      await checkMembership(ctx, U);
      expect(getChatMember).toHaveBeenCalledTimes(4);
    });

    it('ukuran cache dibatasi: entri tertua dibuang saat penuh, yang baru tetap ter-cache', async () => {
      const { ctx, getChatMember } = makeCtx();
      for (let id = 1; id <= 2600; id++) await checkMembership(ctx, id); // 2 entri per user = 5200 > batas 5000
      const before = getChatMember.mock.calls.length;
      await checkMembership(ctx, 2600); // terbaru: masih di cache
      expect(getChatMember.mock.calls.length).toBe(before);
      await checkMembership(ctx, 1); // tertua: sudah dibuang
      expect(getChatMember.mock.calls.length).toBe(before + 2);
    });
  });

  describe('tampilan join', () => {
    const urls = (kb) => kb.reply_markup.inline_keyboard.flat().filter((b) => b.url).map((b) => b.url);
    const data = (kb) => kb.reply_markup.inline_keyboard.flat().filter((b) => b.callback_data).map((b) => b.callback_data);

    it('belum bergabung di keduanya: dua tombol join + Cek Keanggotaan', () => {
      const { message, keyboard } = buildJoinRequirement({ isChannelMember: false, isGroupMember: false, error: false });
      expect(message).toMatch(/Channel: Belum bergabung/);
      expect(message).toMatch(/Grup Diskusi: Belum bergabung/);
      expect(urls(keyboard)).toEqual(['https://t.me/fwb_confess', 'https://t.me/fwb_confesschat']);
      expect(data(keyboard)).toEqual(['check_membership']);
    });

    it('hanya salah satu belum: tombol join hanya untuk yang kurang, yang sudah ditandai ✅', () => {
      let r = buildJoinRequirement({ isChannelMember: true, isGroupMember: false });
      expect(r.message).toMatch(/Channel: ✅ Sudah bergabung/);
      expect(urls(r.keyboard)).toEqual(['https://t.me/fwb_confesschat']);
      r = buildJoinRequirement({ isChannelMember: false, isGroupMember: true });
      expect(r.message).toMatch(/Grup Diskusi: ✅ Sudah bergabung/);
      expect(urls(r.keyboard)).toEqual(['https://t.me/fwb_confess']);
    });

    it('pengecekan gagal: pesan netral (bukan "belum bergabung"), kedua tautan + Cek Keanggotaan', () => {
      const { message, keyboard } = buildJoinRequirement({ isChannelMember: false, isGroupMember: false, error: true });
      expect(message).toMatch(/belum bisa memastikan keanggotaan/);
      expect(message).not.toMatch(/Belum bergabung/);
      expect(urls(keyboard)).toHaveLength(2);
      expect(data(keyboard)).toEqual(['check_membership']);
    });

    it('tautan dapat diatur lewat CHANNEL_URL / GROUP_URL (mis. undangan channel privat)', () => {
      process.env.CHANNEL_URL = 'https://t.me/+AbCdEfGh';
      process.env.GROUP_URL = 'https://t.me/grupku';
      expect(getJoinLinks()).toEqual({ channel: 'https://t.me/+AbCdEfGh', group: 'https://t.me/grupku' });
      const { keyboard } = buildJoinRequirement({ isChannelMember: false, isGroupMember: false });
      expect(urls(keyboard)).toEqual(['https://t.me/+AbCdEfGh', 'https://t.me/grupku']);
    });

    it('tautan kosong di env: kembali ke bawaan', () => {
      process.env.CHANNEL_URL = '';
      expect(getJoinLinks().channel).toBe('https://t.me/fwb_confess');
    });

    it('showJoinRequirement mengirim pesan + keyboard', async () => {
      const bot = createTestBot();
      bot.on('text', (ctx) => showJoinRequirement(ctx, { isChannelMember: false, isGroupMember: true }));
      await sendUpdate(bot, textMessage('x', { userId: U }));
      const m = bot.callsTo('sendMessage')[0].payload;
      expect(m.text).toMatch(/harus bergabung/);
      expect(same(m.chat_id, U)).toBe(true);
      expect(m.reply_markup.inline_keyboard.flat().map((b) => b.url || b.callback_data)).toEqual(['https://t.me/fwb_confess', 'check_membership']);
    });
  });
});

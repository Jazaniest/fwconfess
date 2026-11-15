// BOT_TRACE: pelacak waktu update dan panggilan Telegram (alat diagnosis lag).
import { describe, it, expect, afterEach } from 'vitest';
import { Telegraf, Telegram } from 'telegraf';
import { enableTrace, mergedMs } from '../../src/utils/trace.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const originalCallApi = Telegram.prototype.callApi;

afterEach(() => {
  Telegram.prototype.callApi = originalCallApi;
});

describe('mergedMs', () => {
  it('interval berurutan dijumlah; yang tumpang tindih tidak dihitung ganda', () => {
    expect(mergedMs([{ start: 0, end: 10 }, { start: 20, end: 30 }])).toBe(20);
    expect(mergedMs([{ start: 0, end: 10 }, { start: 5, end: 12 }])).toBe(12);
    expect(mergedMs([{ start: 0, end: 100 }, { start: 10, end: 20 }])).toBe(100);
    expect(mergedMs([])).toBe(0);
  });
});

describe('enableTrace', () => {
  function makeBot() {
    // callApi dasar palsu: 40 ms per panggilan, tanpa jaringan
    Telegram.prototype.callApi = async function fake(method) { await sleep(40); return { message_id: 1, method }; };
    const bot = new Telegraf('1:TEST');
    bot.botInfo = { id: 1, is_bot: true, first_name: 'T', username: 't' };
    const lines = [];
    enableTrace(bot, { log: (l) => lines.push(l) });
    return { bot, lines };
  }
  const textUpdate = (id) => ({ update_id: id, message: { message_id: 1, date: 0, from: { id: 77, is_bot: false, first_name: 'U' }, chat: { id: 77, type: 'private' }, text: 'halo' } });

  it('mencatat jenis update, user, jumlah dan rincian panggilan Telegram', async () => {
    const { bot, lines } = makeBot();
    bot.on('text', async (ctx) => { await ctx.reply('satu'); await ctx.reply('dua'); });
    await bot.handleUpdate(textUpdate(5));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/\[TRACE\] update 5 message\(text\) user=77 total=\d+ms \| telegram 2x=\d+ms \(sendMessage \d+, sendMessage \d+\)/);
    const total = Number(lines[0].match(/total=(\d+)ms/)[1]);
    expect(total).toBeGreaterThanOrEqual(75); // 2 x 40 ms berurutan
  });

  it('panggilan paralel tidak dihitung ganda pada waktu Telegram', async () => {
    const { bot, lines } = makeBot();
    bot.on('text', async (ctx) => { await Promise.all([ctx.reply('a'), ctx.reply('b'), ctx.reply('c')]); });
    await bot.handleUpdate(textUpdate(6));
    const tg = Number(lines[0].match(/telegram 3x=(\d+)ms/)[1]);
    expect(tg).toBeLessThan(100); // ~40 ms, bukan 120
  });

  it('update tanpa panggilan Telegram: tetap tercatat, tanpa kurung rincian', async () => {
    const { bot, lines } = makeBot();
    bot.on('text', async () => {});
    await bot.handleUpdate(textUpdate(7));
    expect(lines[0]).toMatch(/telegram 0x=0ms \| lainnya/);
    expect(lines[0]).not.toMatch(/telegram 0x=0ms \(/);
  });

  it('handler yang melempar: baris tetap dicatat dan galat tidak ditelan', async () => {
    const { bot, lines } = makeBot();
    bot.catch(() => {});
    bot.on('text', async () => { throw new Error('boom'); });
    await bot.handleUpdate(textUpdate(8));
    expect(lines).toHaveLength(1);
  });

  it('dua update bersamaan tidak saling mencampur rincian', async () => {
    const { bot, lines } = makeBot();
    bot.on('text', async (ctx) => { if (ctx.update.update_id === 1) { await ctx.reply('x'); await ctx.reply('y'); } else { await ctx.reply('z'); } });
    await Promise.all([bot.handleUpdate(textUpdate(1)), bot.handleUpdate(textUpdate(2))]);
    const byId = Object.fromEntries(lines.map((l) => [l.match(/update (\d+)/)[1], l]));
    expect(byId[1]).toMatch(/telegram 2x/);
    expect(byId[2]).toMatch(/telegram 1x/);
  });

  it('dipasang dua kali tidak menggandakan pembungkus callApi', async () => {
    const { bot } = makeBot();
    const wrapped = Telegram.prototype.callApi;
    enableTrace(bot, { log: () => {} });
    expect(Telegram.prototype.callApi).toBe(wrapped);
  });
});

// Antrean update per user: polling Telegraf menunggu SELURUH batch selesai sebelum mengambil update berikutnya,
// sehingga satu handler lambat menahan semua user. Wrapper ini memproses update tiap user berurutan tetapi
// antar user bersamaan, dan mengembalikan kontrol ke polling segera.
import { describe, it, expect, vi } from 'vitest';
import { serializeUpdatesPerUser, updateUserKey } from '../../src/utils/update-queue.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const msg = (userId, id) => ({ update_id: id, message: { message_id: id, from: { id: userId }, chat: { id: userId, type: 'private' }, text: 'x' } });

/** Bot palsu: handleUpdate asli mencatat awal/akhir dan lama kerja per update (dari update.work). */
function fakeBot({ failIds = [] } = {}) {
  const log = [];
  const bot = {
    errors: [],
    async handleUpdate(update, webhookResponse) {
      log.push(['start', update.update_id, webhookResponse]);
      await sleep(update.work ?? 0);
      if (failIds.includes(update.update_id)) throw new Error(`gagal ${update.update_id}`);
      log.push(['end', update.update_id]);
    },
  };
  return { bot, log };
}
const order = (log, kind) => log.filter((e) => e[0] === kind).map((e) => e[1]);

describe('updateUserKey', () => {
  it.each([
    [{ message: { from: { id: 7 } } }, '7'],
    [{ edited_message: { from: { id: 8 } } }, '8'],
    [{ callback_query: { from: { id: 9 } } }, '9'],
    [{ inline_query: { from: { id: 10 } } }, '10'],
    [{ my_chat_member: { from: { id: 11 } } }, '11'],
    [{ channel_post: { chat: { id: -100 } } }, null],
    [{}, null],
  ])('%j -> %j', (update, key) => {
    expect(updateUserKey(update)).toBe(key);
  });
});

describe('serializeUpdatesPerUser', () => {
  it('handleUpdate kembali SEGERA (polling tidak menunggu handler)', async () => {
    const { bot, log } = fakeBot();
    serializeUpdatesPerUser(bot);
    const t0 = performance.now();
    await bot.handleUpdate({ ...msg(1, 1), work: 200 });
    expect(performance.now() - t0).toBeLessThan(50);
    expect(order(log, 'end')).toEqual([]); // belum selesai
    await bot.drainUpdates(2000);
    expect(order(log, 'end')).toEqual([1]);
  });

  it('update satu user diproses BERURUTAN dan tidak tumpang tindih', async () => {
    const { bot, log } = fakeBot();
    serializeUpdatesPerUser(bot);
    await bot.handleUpdate({ ...msg(1, 1), work: 60 });
    await bot.handleUpdate({ ...msg(1, 2), work: 10 });
    await bot.handleUpdate({ ...msg(1, 3), work: 10 });
    await bot.drainUpdates(2000);
    expect(log.map((e) => `${e[0]}${e[1]}`)).toEqual(['start1', 'end1', 'start2', 'end2', 'start3', 'end3']);
  });

  it('user berbeda berjalan BERSAMAAN: user cepat tidak menunggu user lambat', async () => {
    const { bot, log } = fakeBot();
    serializeUpdatesPerUser(bot);
    await bot.handleUpdate({ ...msg(1, 1), work: 200 }); // lambat
    await bot.handleUpdate({ ...msg(2, 2), work: 10 }); // cepat
    await sleep(80);
    expect(order(log, 'end')).toEqual([2]); // user 2 sudah selesai saat user 1 masih bekerja
    await bot.drainUpdates(2000);
    expect(order(log, 'end')).toEqual([2, 1]);
  });

  it('handler yang melempar tidak memblokir antrean dan tidak menjadi unhandled rejection', async () => {
    const { bot, log } = fakeBot({ failIds: [1] });
    const onError = vi.fn();
    serializeUpdatesPerUser(bot, { onError });
    await bot.handleUpdate({ ...msg(1, 1), work: 5 });
    await bot.handleUpdate({ ...msg(1, 2), work: 5 });
    await bot.drainUpdates(2000);
    expect(order(log, 'end')).toEqual([2]);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(onError.mock.calls[0][0].message).toBe('gagal 1');
  });

  it('webhookResponse ditutup segera dan tidak diteruskan ke handler (respons HTTP selesai sebelum handler)', async () => {
    const { bot, log } = fakeBot();
    serializeUpdatesPerUser(bot);
    const res = { writableEnded: false, end: vi.fn(function end() { this.writableEnded = true; }) };
    await bot.handleUpdate(msg(1, 1), res);
    expect(res.end).toHaveBeenCalledTimes(1); // sebelum handler selesai
    await bot.drainUpdates(1000);
    expect(log[0]).toEqual(['start', 1, undefined]);
    // respons tanpa end() (bukan objek HTTP) tidak membuat handleUpdate melempar
    await expect(bot.handleUpdate(msg(2, 1), { fake: 'res' })).resolves.toBeUndefined();
  });

  it('update tanpa pengirim (channel_post) diproses langsung, tanpa antre', async () => {
    const { bot, log } = fakeBot();
    serializeUpdatesPerUser(bot);
    await bot.handleUpdate({ update_id: 1, channel_post: { chat: { id: -100 } }, work: 100 });
    await bot.handleUpdate({ update_id: 2, channel_post: { chat: { id: -100 } }, work: 5 });
    await sleep(40);
    expect(order(log, 'end')).toEqual([2]); // tidak saling menunggu
    await bot.drainUpdates(1000);
  });

  it('batas antrean per user: kelebihan dibuang dan dicatat (anti banjir)', async () => {
    const { bot, log } = fakeBot();
    const warn = vi.fn();
    serializeUpdatesPerUser(bot, { maxPending: 3, onDrop: warn });
    for (let i = 1; i <= 6; i++) await bot.handleUpdate({ ...msg(1, i), work: 20 });
    await bot.drainUpdates(3000);
    expect(order(log, 'end')).toEqual([1, 2, 3]);
    expect(warn).toHaveBeenCalledTimes(3);
    // setelah kosong, update baru diterima lagi
    await bot.handleUpdate({ ...msg(1, 7), work: 1 });
    await bot.drainUpdates(1000);
    expect(order(log, 'end')).toEqual([1, 2, 3, 7]);
  });

  it('tidak ada kebocoran memori: peta antrean kosong setelah semua selesai', async () => {
    const { bot } = fakeBot();
    serializeUpdatesPerUser(bot);
    for (let u = 1; u <= 20; u++) await bot.handleUpdate({ ...msg(u, u), work: 2 });
    expect(bot.pendingUpdateCount()).toBeGreaterThan(0);
    await bot.drainUpdates(2000);
    await sleep(10);
    expect(bot.pendingUpdateCount()).toBe(0);
  });

  it('drainUpdates berhenti di batas waktu bila ada update yang menggantung', async () => {
    const { bot } = fakeBot();
    serializeUpdatesPerUser(bot);
    await bot.handleUpdate({ ...msg(1, 1), work: 1000 });
    const t0 = performance.now();
    const done = await bot.drainUpdates(60);
    expect(done).toBe(false);
    expect(performance.now() - t0).toBeLessThan(400);
    await bot.drainUpdates(3000);
  });

  it('dipasang dua kali tidak membungkus dua kali', async () => {
    const { bot, log } = fakeBot();
    serializeUpdatesPerUser(bot);
    const once = bot.handleUpdate;
    serializeUpdatesPerUser(bot);
    expect(bot.handleUpdate).toBe(once);
    await bot.handleUpdate(msg(1, 1));
    await bot.drainUpdates(1000);
    expect(order(log, 'start')).toEqual([1]);
  });
});

// Mode webhook dengan middleware Telegraf ASLI (bukan tiruan): update yang dikirim Telegram ke /telegraf/<rahasia>
// harus sampai ke handler bot. Bug 2026-11-26: app.use(path, middleware) membuat Express membuang path dari req.url,
// sedangkan Telegraf mencocokkan path penuh dengan req.url -> semua update dijawab 404 di hosting.
import session from 'express-session';
import request from 'supertest';
import { describe, it, expect, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { serializeUpdatesPerUser } from '../../src/utils/update-queue.js';
import { createTestBot } from '../helpers/bot.js';
import { textMessage } from '../helpers/updates.js';

const PATH = '/telegraf/0123456789abcdef0123456789abcdef';

function build({ queue = false } = {}) {
  const bot = createTestBot({ session: false });
  // Bot asli (startBot) memasang antrean per user sebelum webhook dibuat.
  if (queue) serializeUpdatesPerUser(bot, { onError: () => {} });
  const seen = [];
  bot.on('text', (ctx) => { seen.push(ctx.message.text); });
  const app = createApp({
    bot,
    telegramWebhook: bot.webhookCallback(PATH),
    sessionStore: new session.MemoryStore(),
  });
  return { app, seen };
}

describe('webhook Telegraf asli di createApp', () => {
  it('POST ke path rahasia diteruskan ke handler bot (bukan 404)', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { app, seen } = build();
    const res = await request(app).post(PATH).set('Content-Type', 'application/json').send(textMessage('halo bot'));
    expect(res.status).toBe(200);
    expect(seen).toEqual(['halo bot']);
  });

  it('dengan antrean per user (seperti bot asli): respons HTTP selesai segera, update tetap diproses', async () => {
    const { app, seen } = build({ queue: true });
    // Tanpa perbaikan, respons tidak pernah ditutup: Telegram menunggu sampai timeout lalu mengirim ulang.
    const res = await request(app).post(PATH).set('Content-Type', 'application/json').send(textMessage('lewat antrean')).timeout(2000);
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(seen).toEqual(['lewat antrean']));
  });

  it('update tanpa pengirim (mis. update kosong) juga dijawab segera', async () => {
    const { app } = build({ queue: true });
    const res = await request(app).post(PATH).set('Content-Type', 'application/json').send({ update_id: 1 }).timeout(2000);
    expect(res.status).toBe(200);
  });

  it('path lain tidak memproses update; route biasa tetap jalan', async () => {
    const { app, seen } = build();
    expect((await request(app).post('/telegraf/tebakan').send(textMessage('x'))).status).toBe(404);
    expect(seen).toEqual([]);
    expect((await request(app).get('/')).text).toMatch(/alive/);
  });
});

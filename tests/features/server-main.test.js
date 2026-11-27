// Fitur P1: Bootstrap - server.js main(): mode polling/webhook, port terpakai, kegagalan polling.
// startBot di-mock (tidak menyentuh Telegram); server HTTP sungguhan di port acak (loopback).
import net from 'node:net';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';

const fakeBot = {
  launch: vi.fn(),
  createWebhook: vi.fn(),
  secretPathComponent: vi.fn(() => 'rahasia123'),
  stop: vi.fn(),
  telegram: {},
};

vi.mock('../../src/bot.js', () => ({ startBot: vi.fn(async () => fakeBot) }));

const { main, BOT_ALLOWED_UPDATES } = await import('../../server.js');
const { startBot } = await import('../../src/bot.js');
const { closeDb } = await import('../helpers/db.js');

const baseEnv = (over = {}) => ({ ...process.env, PORT: '0', BOT_MODE: 'polling', ...over });
const opened = [];
const track = (result) => {
  if (result.server) opened.push(result.server);
  return result;
};

describe('server.js main()', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    // Signature Telegraf: launch(config?, onLaunch?) atau launch(onLaunch); tidak selesai sampai stop.
    fakeBot.launch.mockReset().mockImplementation((config, onLaunch) => {
      (typeof config === 'function' ? config : onLaunch)?.();
      return new Promise(() => {});
    });
    // Seperti Telegraf asli: mencocokkan path penuh dengan req.url sendiri, selain itu next().
    fakeBot.createWebhook.mockReset().mockImplementation(async ({ path }) => (req, res, next) =>
      (req.method === 'POST' && req.url === path ? res.status(200).send('hook-ok') : next()));
    startBot.mockClear();
  });
  afterEach(async () => {
    await Promise.all(opened.splice(0).map((s) => new Promise((r) => { s.close(() => r()); s.closeAllConnections?.(); })));
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  it('import server.js tidak menjalankan apa pun (startBot belum dipanggil)', () => {
    expect(startBot).not.toHaveBeenCalled();
    expect(fakeBot.launch).not.toHaveBeenCalled();
  });

  it('listen:false (mode test): hanya merakit app; tidak membuka port dan tidak menjalankan bot', async () => {
    const { app, server, bot } = await main({ listen: false, env: baseEnv() });
    expect(server).toBeUndefined();
    expect(bot).toBe(fakeBot);
    expect(fakeBot.launch).not.toHaveBeenCalled();
    expect((await request(app).get('/')).status).toBe(200);
  });

  it('mode polling: server mendengarkan, bot.launch dipanggil sekali dengan callback onLaunch, webhook Telegram tidak dibuat', async () => {
    const result = track(await main({ listen: true, env: baseEnv() }));
    expect(result.server.listening).toBe(true);
    expect((await request(result.server).get('/')).text).toMatch(/alive/);
    expect(fakeBot.launch).toHaveBeenCalledTimes(1);
    // allowed_updates dikirim eksplisit: Telegram MENYIMPAN daftar lama bila tidak dikirim (klik tombol bisa hilang)
    expect(fakeBot.launch.mock.calls[0][0]).toEqual({ allowedUpdates: BOT_ALLOWED_UPDATES });
    expect(typeof fakeBot.launch.mock.calls[0][1]).toBe('function');
    expect(fakeBot.createWebhook).not.toHaveBeenCalled();
    expect(console.log).toHaveBeenCalledWith(expect.stringMatching(/POLLING/));
  });

  it('mode webhook: createWebhook(domain, path rahasia) dipasang pada app; bot.launch TIDAK dipanggil', async () => {
    const result = track(await main({ listen: true, env: baseEnv({ BOT_MODE: 'webhook', BOT_WEBHOOK_URL: 'https://bot.contoh.id' }) }));
    expect(fakeBot.createWebhook).toHaveBeenCalledWith({ domain: 'https://bot.contoh.id', path: '/telegraf/rahasia123', allowed_updates: BOT_ALLOWED_UPDATES });
    expect(BOT_ALLOWED_UPDATES).toEqual(expect.arrayContaining(['message', 'callback_query']));
    expect(fakeBot.launch).not.toHaveBeenCalled();
    const ok = await request(result.server).post('/telegraf/rahasia123').send({ update_id: 1 });
    expect(ok.status).toBe(200);
    expect(ok.text).toBe('hook-ok');
    expect((await request(result.server).post('/telegraf/tebakan').send({})).status).toBe(404);
  });

  it('mode webhook tanpa BOT_WEBHOOK_URL: gagal dengan pesan jelas', async () => {
    await expect(main({ listen: true, env: baseEnv({ BOT_MODE: 'webhook', BOT_WEBHOOK_URL: '' }) })).rejects.toThrow(/BOT_WEBHOOK_URL belum diisi/); // dicegat validator .env sebelum startBot
  });

  it('port sudah dipakai: main() ditolak (EADDRINUSE) alih-alih crash tanpa konteks', async () => {
    const blocker = net.createServer();
    await new Promise((r) => blocker.listen(0, r)); // tanpa host: sama dengan app.listen (dual-stack)
    const port = blocker.address().port;
    try {
      await expect(main({ listen: true, env: baseEnv({ PORT: String(port) }) })).rejects.toMatchObject({ code: 'EADDRINUSE' });
    } finally {
      await new Promise((r) => blocker.close(r));
    }
  });

  it('polling gagal (token ditolak, dll.): proses keluar dengan kode 1', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => undefined);
    fakeBot.launch.mockReset().mockImplementation(() => Promise.reject(new Error('401 Unauthorized')));
    track(await main({ listen: true, env: baseEnv() }));
    await vi.waitFor(() => expect(exit).toHaveBeenCalledWith(1));
  });

  it('.env tidak valid: main() gagal CEPAT dengan daftar semua masalah, tanpa memanggil startBot (tidak menyentuh DB/Telegram)', async () => {
    const env = baseEnv({ BOT_TOKEN: '', ADMIN_ID: 'bukan-angka', TARGET_CHANNEL_ID: '@kanal' });
    await expect(main({ listen: false, env })).rejects.toThrow(/Konfigurasi \.env tidak valid \(3 masalah\)/);
    await expect(main({ listen: false, env })).rejects.toThrow(/BOT_TOKEN belum diisi/);
    expect(startBot).not.toHaveBeenCalled();
  });

  it('peringatan .env dicetak tetapi tidak menghentikan start', async () => {
    const { app } = await main({ listen: false, env: baseEnv({ TRAKTEER_WEBHOOK_SECRET: '' }) });
    expect(console.warn).toHaveBeenCalledWith(expect.stringMatching(/TRAKTEER_WEBHOOK_SECRET belum diisi/));
    expect((await request(app).get('/')).status).toBe(200);
  });

  it('startBot gagal (mis. BOT_TOKEN hilang): main() ditolak dengan error aslinya', async () => {
    startBot.mockRejectedValueOnce(new Error('BOT_TOKEN tidak ditemukan di environment variables.'));
    await expect(main({ listen: false, env: baseEnv() })).rejects.toThrow(/BOT_TOKEN/);
  });
});

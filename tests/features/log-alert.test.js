// Log aktivitas: peringatan Telegram ke admin untuk error/fatal, dengan pembatasan (src/services/log-alert.js).
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createAlerter } from '../../src/services/log-alert.js';

const MIN = 60_000;
const FP = '9f2c1a7b3d4e5f60';

const entry = (over = {}) => ({ ts: 0, level: 'error', source: 'bot', title: 'Cannot read properties of undefined', message: 'm', fingerprint: FP, context: '{"userId":555777}', ...over });

describe('alerter', () => {
  let t;
  let telegram;
  let out;
  const make = (over = {}) => createAlerter({ telegram, adminId: '999000', appUrl: 'https://bot.contoh.id/', now: () => t, out, ...over });
  const texts = () => telegram.sendMessage.mock.calls.map((c) => c[1]);

  beforeEach(() => {
    t = 1_800_000_000_000;
    telegram = { sendMessage: vi.fn(async () => ({})) };
    out = { warn: vi.fn(), log: vi.fn(), error: vi.fn() };
  });

  it('debug/info/warn tidak dikirim', () => {
    const a = make();
    for (const level of ['debug', 'info', 'warn']) a.notify(entry({ level }));
    expect(telegram.sendMessage).not.toHaveBeenCalled();
  });

  it('error pertama dikirim segera ke ADMIN_ID, teks polos, tanpa userId', () => {
    const a = make();
    const e = entry();
    a.notify(e);
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    const [chatId, text, extra] = telegram.sendMessage.mock.calls[0];
    expect(chatId).toBe('999000');
    expect(extra?.parse_mode).toBeUndefined();
    expect(text).toBe([
      '🔴 ERROR · bot',
      'Cannot read properties of undefined',
      'Kejadian: 1',
      `Detail: https://bot.contoh.id/admin/logs/issues/${FP}`,
    ].join('\n'));
    expect(text).not.toContain('555777');
    expect(e.alerted).toBe(true);
  });

  it('angka panjang (id Telegram) di judul disamarkan', () => {
    const a = make();
    a.notify(entry({ title: 'Gagal mengirim DM ke hitter 5551234567: Forbidden', fingerprint: 'cccccccccccccccc' }));
    expect(texts()[0]).toContain('Gagal mengirim DM ke hitter <id>: Forbidden');
    expect(texts()[0]).not.toContain('5551234567');
  });

  it('flush menunggu kiriman yang belum selesai (maks timeout)', async () => {
    let release;
    telegram.sendMessage = vi.fn(() => new Promise((r) => { release = r; }));
    const a = make();
    a.notify(entry({ level: 'fatal' }));
    let done = false;
    const p = a.flush(1000).then(() => { done = true; });
    await Promise.resolve();
    expect(done).toBe(false);
    release({});
    await p;
    expect(done).toBe(true);
    // kiriman yang menggantung tidak menahan selamanya
    telegram.sendMessage = vi.fn(() => new Promise(() => {}));
    a.notify(entry({ level: 'fatal' }));
    await expect(a.flush(20)).resolves.toBeUndefined();
  });

  it('setTelegram: kiriman berikutnya lewat instance baru', () => {
    const a = make();
    const other = { sendMessage: vi.fn(async () => ({})) };
    a.setTelegram(other);
    a.notify(entry());
    expect(other.sendMessage).toHaveBeenCalledTimes(1);
    expect(telegram.sendMessage).not.toHaveBeenCalled();
  });

  it('tanpa APP_URL: tautan relatif', () => {
    const a = make({ appUrl: '' });
    a.notify(entry());
    expect(texts()[0]).toContain(`Detail: /admin/logs/issues/${FP}`);
  });

  it('badai error = 1 peringatan; setelah 10 menit menyebut jumlah yang ditahan', () => {
    const a = make();
    const entries = [];
    for (let i = 0; i < 100; i++) {
      const e = entry();
      entries.push(e);
      a.notify(e);
      t += 500;
    }
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    expect(entries.filter((e) => e.alerted)).toHaveLength(1);
    t += 10 * MIN;
    a.notify(entry());
    expect(telegram.sendMessage).toHaveBeenCalledTimes(2);
    expect(texts()[1]).toContain('Kejadian: 101 (+99 sejak peringatan terakhir)');
  });

  it('fatal mengabaikan jendela fingerprint', () => {
    const a = make();
    a.notify(entry({ level: 'fatal' }));
    a.notify(entry({ level: 'fatal' }));
    expect(telegram.sendMessage).toHaveBeenCalledTimes(2);
    expect(texts()[0].split('\n')[0]).toBe('🛑 FATAL · bot');
  });

  it('batas 20 per jam: sisanya diganti satu pesan pembisuan', () => {
    const a = make();
    for (let i = 0; i < 25; i++) a.notify(entry({ fingerprint: i.toString(16).padStart(16, '0') }));
    expect(telegram.sendMessage).toHaveBeenCalledTimes(21);
    expect(texts()[20]).toMatch(/^🔕 Peringatan log dibisukan sampai \d{2}\.\d{2} WIB\. Lihat \/admin\/logs\.$/);
    // satu jam kemudian kuota pulih
    t += 61 * MIN;
    a.notify(entry({ fingerprint: 'ffffffffffffffff' }));
    expect(telegram.sendMessage).toHaveBeenCalledTimes(22);
  });

  it('seed: fingerprint yang diperingatkan 5 menit lalu (sebelum restart) tidak dikirim', () => {
    const a = make();
    a.seed([{ fingerprint: FP, last_alert_at: String(t - 5 * MIN) }]);
    a.notify(entry());
    expect(telegram.sendMessage).not.toHaveBeenCalled();
    t += 6 * MIN;
    a.notify(entry());
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('clear(fp): kejadian berikutnya langsung diperingatkan', () => {
    const a = make();
    a.notify(entry());
    a.notify(entry());
    expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    a.clear(FP);
    a.notify(entry());
    expect(telegram.sendMessage).toHaveBeenCalledTimes(2);
  });

  it('enabled false atau tanpa ADMIN_ID: tidak pernah kirim', () => {
    make({ enabled: false }).notify(entry());
    make({ adminId: '' }).notify(entry());
    expect(telegram.sendMessage).not.toHaveBeenCalled();
  });

  it('sendMessage menolak/melempar: tidak melempar, out.warn dipanggil', async () => {
    telegram.sendMessage = vi.fn(async () => { throw new Error('403 Forbidden: bot was blocked'); });
    const a = make();
    expect(() => a.notify(entry())).not.toThrow();
    await vi.waitFor(() => expect(out.warn).toHaveBeenCalledTimes(1));
    expect(out.warn.mock.calls[0][0]).toMatch(/bot was blocked/);
    telegram.sendMessage = vi.fn(() => { throw new Error('sync'); });
    expect(() => make().notify(entry())).not.toThrow();
  });
});

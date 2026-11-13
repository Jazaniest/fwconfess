// Fitur P2: Panel admin - broadcast (menu, target, pesan, konfirmasi, pengiriman, laporan hasil).
// Memakai startCommand (yang memasang panel admin) asli + MySQL test; hanya Telegram yang di-stub.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import startCommand from '../../src/commands/start.js';
import { sendBroadcast, whenBroadcastIdle } from '../../src/handlers/admin/admin-broadcast.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { textMessage, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const ADMIN = Number(process.env.ADMIN_ID);
const ACTIVE = [101, 102, 103, 104, 105];
const BANNED = [201, 202];
const TABLES = ['users', 'broadcasts', 'admin_logs', 'bot_config', 'user_bans'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const same = (a, b) => String(a) === String(b);

function buildBot(opts) {
  const bot = createTestBot(opts);
  startCommand(bot);
  return bot;
}
const click = (bot, data, userId = ADMIN) => sendUpdate(bot, callbackQuery(data, { userId }));
const say = (bot, text, userId = ADMIN, o = {}) => sendUpdate(bot, textMessage(text, { userId, ...o }));
const edits = (bot) => bot.callsTo('editMessageText').map((c) => c.payload);
const lastEdit = (bot) => edits(bot).at(-1);
const datas = (payload) => (payload?.reply_markup?.inline_keyboard ?? []).flat().map((b) => b.callback_data);
/** Pesan broadcast yang diterima satu user (bukan pratinjau/UI admin). */
const receivedBy = (bot, id) => bot.callsTo('sendMessage').filter((c) => same(c.payload.chat_id, id));
const recipientsOf = (bot, text) =>
  [...new Set(bot.callsTo('sendMessage').filter((c) => c.payload.text === text && !same(c.payload.chat_id, ADMIN)).map((c) => Number(c.payload.chat_id)))].sort();

/** Jalankan alur lengkap sampai tombol Kirim ditekan. */
async function composeAndConfirm(bot, target = 'active', text = 'Halo semua, ini pengumuman') {
  await click(bot, 'admin_broadcast_all');
  await click(bot, `admin_bc_target_${target}`);
  await say(bot, text);
}

describe('panel admin: broadcast', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env.BROADCAST_DELAY_MS = '0';
    await resetDb(TABLES);
    await seedUser({ telegram_id: ADMIN, username: 'admin' });
    for (const id of ACTIVE) await seedUser({ telegram_id: id, username: `u${id}` });
    for (const id of BANNED) {
      await seedUser({ telegram_id: id, username: `b${id}` });
      await db.query('UPDATE users SET is_active = 0 WHERE telegram_id = ?', [id]);
    }
    // Draf broadcast disimpan global di modul: bersihkan sisa test sebelumnya.
    await click(buildBot(), 'admin_bc_confirm_no');
  });
  afterEach(async () => {
    vi.useRealTimers();
    await whenBroadcastIdle();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    delete process.env.BROADCAST_DELAY_MS;
    await closeDb();
  });

  describe('menu & navigasi (semua tombol terdaftar)', () => {
    it('menu: 4 tombol + kembali', async () => {
      const bot = buildBot();
      await click(bot, 'admin_broadcast');
      expect(datas(lastEdit(bot))).toEqual(['admin_broadcast_all', 'admin_broadcast_preview', 'admin_broadcast_write', 'back_to_admin']);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
    });

    it('bukan admin: ditolak', async () => {
      const bot = buildBot();
      for (const d of ['admin_broadcast', 'admin_broadcast_all', 'admin_bc_target_all', 'admin_bc_confirm_yes']) await click(bot, d, 555);
      expect(bot.callsTo('editMessageText')).toHaveLength(0);
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('Preview Audience: hitungan total/aktif/banned', async () => {
      const bot = buildBot();
      await click(bot, 'admin_broadcast_preview');
      const t = lastEdit(bot).text;
      expect(t).toMatch(/Total semua user: \*8\*/); // admin + 5 aktif + 2 banned
      expect(t).toMatch(/User aktif: \*6\*/);
      expect(t).toMatch(/User banned: \*2\*/);
    });

    it('Broadcast Baru -> pilih target (3 pilihan)', async () => {
      const bot = buildBot();
      await click(bot, 'admin_broadcast_all');
      expect(datas(lastEdit(bot))).toEqual(['admin_bc_target_all', 'admin_bc_target_active', 'admin_bc_target_banned', 'admin_broadcast']);
    });

    it('Tulis Pesan Langsung -> pilih target (3 pilihan)', async () => {
      const bot = buildBot();
      await click(bot, 'admin_broadcast_write');
      expect(datas(lastEdit(bot))).toEqual(['admin_bc_write_all', 'admin_bc_write_active', 'admin_bc_write_banned', 'admin_broadcast']);
    });

    it.each([['admin_bc_target_all'], ['admin_bc_target_active'], ['admin_bc_target_banned'], ['admin_bc_write_all'], ['admin_bc_write_active'], ['admin_bc_write_banned']])(
      '%s: meminta teks pesan', async (data) => {
        const bot = buildBot();
        await click(bot, data);
        expect(lastEdit(bot).text).toMatch(/Kirimkan teks pesan broadcast/);
        expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
      }
    );
  });

  describe('input pesan', () => {
    it('teks tanpa alur broadcast aktif: tidak ditangani (tanpa balasan)', async () => {
      const bot = buildBot();
      await say(bot, 'halo biasa saja');
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('tulis langsung: teks sebelum memilih target diminta memilih target (tidak diam-diam "semua user")', async () => {
      const bot = buildBot();
      await click(bot, 'admin_broadcast_write');
      await say(bot, 'pesan yang terlalu cepat dikirim');
      expect(bot.callsTo('sendMessage').at(-1).payload.text).toMatch(/Pilih target/);
      expect(datas(bot.callsTo('sendMessage').at(-1).payload)).not.toContain('admin_bc_confirm_yes');
    });

    it('terlalu pendek (< 5) dan terlalu panjang (> 4096) ditolak; tetap menunggu teks', async () => {
      const bot = buildBot();
      await click(bot, 'admin_bc_target_active');
      await say(bot, 'abc');
      expect(bot.callsTo('sendMessage').at(-1).payload.text).toMatch(/terlalu pendek/);
      await say(bot, 'x'.repeat(4097));
      expect(bot.callsTo('sendMessage').at(-1).payload.text).toMatch(/terlalu panjang/);
      await say(bot, 'pesan yang sah');
      expect(datas(bot.callsTo('sendMessage').at(-1).payload)).toContain('admin_bc_confirm_yes');
    });

    it('/cancel membatalkan; teks berikutnya bukan draf broadcast', async () => {
      const bot = buildBot();
      await click(bot, 'admin_bc_target_active');
      await say(bot, '/cancel');
      expect(bot.callsTo('sendMessage').at(-1).payload.text).toMatch(/dibatalkan/);
      bot.resetCalls();
      await say(bot, 'pesan setelah batal');
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('konfirmasi: pratinjau persis pesan + jumlah penerima sesuai target', async () => {
      const bot = buildBot();
      await composeAndConfirm(bot, 'active', 'Pengumuman penting hari ini');
      const sent = bot.callsTo('sendMessage');
      expect(sent[0].payload.text).toBe('Pengumuman penting hari ini'); // pratinjau ke admin
      expect(same(sent[0].payload.chat_id, ADMIN)).toBe(true);
      expect(sent[1].payload.text).toMatch(/Penerima: \*6\*/); // admin + 5 aktif
      expect(datas(sent[1].payload)).toEqual(['admin_bc_confirm_yes', 'admin_bc_confirm_no']);
    });

    it('teks admin di grup saat ada draf: tidak ditelan', async () => {
      const bot = buildBot();
      await click(bot, 'admin_bc_target_active');
      await say(bot, 'obrolan di grup', ADMIN, { chatType: 'supergroup', chatId: -1001000000002 });
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('draf kedaluwarsa setelah 10 menit: teks berikutnya diabaikan', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
      const bot = buildBot();
      await click(bot, 'admin_bc_target_active');
      vi.setSystemTime(new Date(Date.now() + 11 * 60_000));
      await say(bot, 'pesan terlambat sekali');
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('Markdown rusak: pratinjau tetap tampil sebagai teks biasa dengan peringatan', async () => {
      const bot = buildBot({
        responses: {
          sendMessage: (p) => {
            if (p.parse_mode === 'Markdown' && p.text.includes('halo_ *dunia')) {
              throw Object.assign(new Error("Bad Request: can't parse entities: Can't find end of the entity"), { code: 400, description: "Bad Request: can't parse entities" });
            }
            return { message_id: 1, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text };
          },
        },
      });
      await composeAndConfirm(bot, 'active', 'halo_ *dunia');
      const confirm = bot.callsTo('sendMessage').at(-1).payload;
      expect(confirm.text).toMatch(/Format Markdown pada pesan tidak valid/);
      expect(bot.errors).toHaveLength(0);
    });
  });

  describe('pengiriman', () => {
    it('target aktif: hanya user aktif (termasuk admin) menerima; hasil dilaporkan; riwayat & log tercatat', async () => {
      const bot = buildBot();
      await composeAndConfirm(bot, 'active', 'Halo semua pengguna');
      await click(bot, 'admin_bc_confirm_yes');
      await whenBroadcastIdle();

      expect(recipientsOf(bot, 'Halo semua pengguna')).toEqual(ACTIVE);
      for (const c of bot.callsTo('sendMessage').filter((x) => x.payload.text === 'Halo semua pengguna' && !same(x.payload.chat_id, ADMIN))) {
        expect(c.payload.parse_mode).toBe('Markdown');
      }
      const progress = edits(bot).find((e) => /Mengirim broadcast ke 6 user/.test(e.text));
      expect(progress).toBeDefined();
      const report = lastEdit(bot).text;
      expect(report).toMatch(/Broadcast Selesai/);
      expect(report).toMatch(/Total target: \*6\*/);
      expect(report).toMatch(/Terkirim: \*6\*/);
      expect(report).toMatch(/Memblokir bot: \*0\*/);

      expect(await q('SELECT message_text FROM broadcasts')).toEqual([{ message_text: '[active] Halo semua pengguna' }]);
      const [log] = await q('SELECT admin_action, target FROM admin_logs');
      expect(log.admin_action).toBe('broadcast_send');
      expect(log.target).toMatch(/active — 6 sent, 0 blocked, 0 failed/);
    });

    it('target semua: semua user; target banned: hanya yang nonaktif', async () => {
      let bot = buildBot();
      await composeAndConfirm(bot, 'all', 'Untuk semua orang');
      await click(bot, 'admin_bc_confirm_yes');
      await whenBroadcastIdle();
      expect(recipientsOf(bot, 'Untuk semua orang')).toEqual([...ACTIVE, ...BANNED].sort());

      bot = buildBot();
      await composeAndConfirm(bot, 'banned', 'Untuk yang banned');
      await click(bot, 'admin_bc_confirm_yes');
      await whenBroadcastIdle();
      expect(recipientsOf(bot, 'Untuk yang banned')).toEqual(BANNED);
    });

    it('alur "tulis langsung" juga mengirim', async () => {
      const bot = buildBot();
      await click(bot, 'admin_broadcast_write');
      await click(bot, 'admin_bc_write_banned');
      await say(bot, 'Lewat tulis langsung');
      await click(bot, 'admin_bc_confirm_yes');
      await whenBroadcastIdle();
      expect(recipientsOf(bot, 'Lewat tulis langsung')).toEqual(BANNED);
    });

    it('klik ganda "Kirim": hanya satu pengiriman per penerima', async () => {
      const bot = buildBot();
      await composeAndConfirm(bot, 'active', 'Jangan terkirim dua kali');
      await Promise.all([click(bot, 'admin_bc_confirm_yes'), click(bot, 'admin_bc_confirm_yes')]);
      await whenBroadcastIdle();
      for (const id of ACTIVE) {
        expect(receivedBy(bot, id).filter((c) => c.payload.text === 'Jangan terkirim dua kali')).toHaveLength(1);
      }
      expect(await q('SELECT * FROM broadcasts')).toHaveLength(1);
    });

    it('Kirim tanpa draf (tombol lama): tidak mengirim apa pun', async () => {
      const bot = buildBot();
      await click(bot, 'admin_bc_confirm_yes');
      expect(bot.callsTo('sendMessage').at(-1).payload.text).toMatch(/Tidak ada broadcast yang menunggu/);
      expect(await q('SELECT * FROM broadcasts')).toHaveLength(0);
    });

    it('Batal di konfirmasi: tidak mengirim, draf dihapus', async () => {
      const bot = buildBot();
      await composeAndConfirm(bot);
      await click(bot, 'admin_bc_confirm_no');
      expect(lastEdit(bot).text).toMatch(/dibatalkan/);
      await click(bot, 'admin_bc_confirm_yes');
      expect(recipientsOf(bot, 'Halo semua, ini pengumuman')).toEqual([]);
    });

    it('broadcast kedua saat yang pertama masih berjalan: ditolak, tidak ada pengiriman ganda', async () => {
      let release;
      const gate = new Promise((r) => { release = r; });
      const bot = buildBot({
        responses: {
          sendMessage: async (p) => {
            if (p.text === 'Broadcast lambat' && !same(p.chat_id, ADMIN)) await gate; // hanya pengiriman ke user yang tertahan
            return { message_id: 1, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text };
          },
        },
      });
      await composeAndConfirm(bot, 'active', 'Broadcast lambat');
      await click(bot, 'admin_bc_confirm_yes'); // mulai (tertahan di penerima pertama)

      await composeAndConfirm(bot, 'active', 'Broadcast kedua');
      await click(bot, 'admin_bc_confirm_yes');
      expect(bot.callsTo('sendMessage').at(-1).payload.text).toMatch(/Masih ada broadcast yang sedang berjalan/);

      release();
      await whenBroadcastIdle();
      expect(recipientsOf(bot, 'Broadcast lambat')).toEqual(ACTIVE);
      expect(recipientsOf(bot, 'Broadcast kedua')).toEqual([]);
      expect(await q('SELECT * FROM broadcasts')).toHaveLength(1);
    });

    it('tidak ada penerima: pesan, tanpa riwayat', async () => {
      await db.query('UPDATE users SET is_active = 1');
      const bot = buildBot();
      await composeAndConfirm(bot, 'banned', 'Tidak ada yang menerima');
      await click(bot, 'admin_bc_confirm_yes');
      await whenBroadcastIdle();
      expect(lastEdit(bot).text).toMatch(/Tidak ada penerima/);
      expect(await q('SELECT * FROM broadcasts')).toHaveLength(0);
    });
  });

  describe('kegagalan pengiriman', () => {
    const failFor = (map) => ({
      responses: {
        sendMessage: (p) => {
          const err = map[String(p.chat_id)];
          if (err && p.text === 'Pesan uji kegagalan') throw err;
          return { message_id: 1, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text };
        },
      },
    });
    const forbidden = () => Object.assign(new Error('Forbidden: bot was blocked by the user'), { code: 403 });
    const notFound = () => Object.assign(new Error('Bad Request: chat not found'), { code: 400 });

    it('user memblokir bot dihitung "blocked" dan TIDAK diubah menjadi nonaktif; kegagalan lain terpisah', async () => {
      const bot = buildBot(failFor({ 101: forbidden(), 102: forbidden(), 103: notFound() }));
      await composeAndConfirm(bot, 'active', 'Pesan uji kegagalan');
      await click(bot, 'admin_bc_confirm_yes');
      await whenBroadcastIdle();
      const report = lastEdit(bot).text;
      expect(report).toMatch(/Terkirim: \*3\*/);
      expect(report).toMatch(/Memblokir bot: \*2\*/);
      expect(report).toMatch(/Gagal lainnya: \*1\*/);
      const rows = await q('SELECT telegram_id, is_active FROM users WHERE telegram_id IN (101, 102, 103)');
      expect(rows.every((r) => Number(r.is_active) === 1)).toBe(true);
      expect((await q('SELECT target FROM admin_logs'))[0].target).toMatch(/3 sent, 2 blocked, 1 failed/);
    });

    it('format Markdown rusak: dikirim ulang sebagai teks biasa untuk semua penerima', async () => {
      const bot = buildBot({
        responses: {
          sendMessage: (p) => {
            if (p.parse_mode === 'Markdown' && p.text.includes('rusak_ *tanda')) {
              throw Object.assign(new Error("Bad Request: can't parse entities"), { code: 400, description: "Bad Request: can't parse entities: Can't find end" });
            }
            return { message_id: 1, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text };
          },
        },
      });
      await composeAndConfirm(bot, 'active', 'Pesan rusak_ *tanda');
      await click(bot, 'admin_bc_confirm_yes');
      await whenBroadcastIdle();
      const delivered = bot.callsTo('sendMessage').filter((c) => c.payload.text.includes('rusak_ *tanda') && !c.payload.parse_mode && !same(c.payload.chat_id, ADMIN));
      expect(new Set(delivered.map((c) => Number(c.payload.chat_id)))).toEqual(new Set(ACTIVE));
      expect(lastEdit(bot).text).toMatch(/teks biasa.*: \*6\*/);
      expect(lastEdit(bot).text).toMatch(/Terkirim: \*6\*/);
    });

    it('gagal mengedit laporan hasil: laporan dikirim sebagai pesan baru', async () => {
      const bot = buildBot({
        responses: {
          editMessageText: (p) => {
            if (/Broadcast Selesai/.test(p.text)) throw new Error('message to edit not found');
            return true;
          },
        },
      });
      await composeAndConfirm(bot);
      await click(bot, 'admin_bc_confirm_yes');
      await whenBroadcastIdle();
      expect(bot.callsTo('sendMessage').some((c) => same(c.payload.chat_id, ADMIN) && /Broadcast Selesai/.test(c.payload.text))).toBe(true);
    });

    it('gagal mencatat riwayat: broadcast tetap terkirim dan dilaporkan', async () => {
      await db.query('DROP TABLE IF EXISTS broadcasts_backup_tmp');
      const bot = buildBot();
      await composeAndConfirm(bot, 'active', 'Pesan untuk catat gagal');
      await db.query('RENAME TABLE broadcasts TO broadcasts_backup_tmp');
      try {
        await click(bot, 'admin_bc_confirm_yes');
        await whenBroadcastIdle();
      } finally {
        await db.query('RENAME TABLE broadcasts_backup_tmp TO broadcasts');
      }
      expect(recipientsOf(bot, 'Pesan untuk catat gagal')).toEqual(ACTIVE);
      expect(lastEdit(bot).text).toMatch(/Broadcast Selesai/);
    });
  });

  describe('sendBroadcast (unit)', () => {
    it('rate limit 429: menunggu retry_after lalu berhasil; 429 terus-menerus: gagal setelah beberapa percobaan', async () => {
      let calls = 0;
      const tg = {
        sendMessage: async (id) => {
          calls++;
          if (id === 1 && calls === 1) throw Object.assign(new Error('Too Many Requests'), { code: 429, parameters: { retry_after: 0 } });
          if (id === 2) throw Object.assign(new Error('Too Many Requests'), { code: 429, parameters: { retry_after: 0 } });
          return true;
        },
      };
      const r = await sendBroadcast(tg, [1, 2, 3], 'halo dunia');
      expect(r).toMatchObject({ total: 3, sent: 2, failed: 1, blocked: 0 });
      expect(calls).toBe(1 + 1 + 4 + 1); // id1: 429 lalu ok; id2: 1 percobaan + 3 ulang; id3: ok
    });

    it('daftar kosong: hasil nol', async () => {
      expect(await sendBroadcast({ sendMessage: async () => true }, [], 'x')).toEqual({ total: 0, sent: 0, blocked: 0, failed: 0, plain: 0 });
    });
  });
});

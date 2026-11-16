// Fitur P2: Daget (undian hadiah): daftar, wizard pembuatan (4 langkah), scheduler, undian.
// Memakai dagetCommand asli + MySQL test; hanya Telegram yang di-stub. Hanya `Date` dipalsukan saat perlu.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import dagetCommand, { parseDrawTime } from '../../src/handlers/daget.js';
import { dbCreateDaget, dbGetDagetById, dbDrawDaget } from '../../src/repositories/daget.repo.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { renderLegacyMarkdown } from '../helpers/telegram-markdown.js';
import { command, textMessage, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const CHANNEL = process.env.TARGET_CHANNEL_ID;
const GROUP = process.env.DISCUSSION_GROUP_ID;
const CREATOR = 111111;
const TABLES = ['users', 'rank_confession_limits', 'dagetan', 'daget_winners', 'bot_config'];
const MAX_TIMEOUT = 2 ** 31 - 1;

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const same = (a, b) => String(a) === String(b);

// Timer panjang (> 10 menit) dicatat dan tidak dijalankan; timer pendek (mysql2/telegraf) tetap asli.
let longTimers;
const realSetTimeout = globalThis.setTimeout;

function buildBot(opts) {
  const bot = createTestBot(opts);
  const daget = dagetCommand(bot, CHANNEL, GROUP);
  bot.on('text', async (ctx, next) => {
    if (daget.isUserInDagetSession(ctx) && (await daget.handleDagetText(ctx))) return;
    return next();
  });
  return bot;
}
const toChat = (bot, id) => bot.callsTo('sendMessage').filter((c) => same(c.payload.chat_id, id));
const lastTo = (bot, id) => toChat(bot, id).at(-1)?.payload;
const say = (bot, text, userId = CREATOR, o = {}) => sendUpdate(bot, textMessage(text, { userId, ...o }));
const click = (bot, data, userId = CREATOR) => sendUpdate(bot, callbackQuery(data, { userId }));
const dagetan = () => q('SELECT * FROM dagetan ORDER BY id');
const winnersOf = (id) => q('SELECT telegram_id, username FROM daget_winners WHERE daget_id = ?', [id]);

/** Format DD/MM/YYYY HH:MM dalam WIB untuk sebuah Date. */
function wib(date) {
  const d = new Date(date.getTime() + 7 * 3600 * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCDate())}/${p(d.getUTCMonth() + 1)}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}
const inFuture = (ms) => new Date(Math.floor((Date.now() + ms) / 60000) * 60000);

/** Jalankan wizard sampai layar konfirmasi. */
async function toConfirm(bot, { title = 'Giveaway Pulsa', prize = 'Pulsa 50rb', ranks = ['vip'], winners = '2', when = inFuture(2 * 3600_000) } = {}) {
  await click(bot, 'daget_create');
  await say(bot, title);
  await say(bot, prize);
  for (const r of ranks) await click(bot, `daget_rank_${r}`);
  await click(bot, 'daget_rank_confirm');
  await say(bot, winners);
  await say(bot, wib(when));
  return when;
}

describe('fitur daget', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    longTimers = [];
    vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn, ms, ...args) => {
      if (ms > 600_000) {
        longTimers.push(ms);
        return 0;
      }
      return realSetTimeout(fn, ms, ...args);
    });
    process.env.ADMIN_USERNAME = '@pengelola';
    process.env.ADMIN_ID = String(CREATOR); // pembuat daget = admin
    await resetDb(TABLES);
    await db.query(
      `INSERT INTO rank_confession_limits (\`rank\`, max_count, is_active, hitme_max_count, showme_max_count) VALUES
       ('member', 1, 1, 1, 1), ('vip', 5, 1, 5, 5), ('lama', 9, 0, 9, 9)`
    );
    await seedUser({ telegram_id: CREATOR, username: 'pembuat', rank: 'member' });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    delete process.env.ADMIN_USERNAME;
    delete process.env.ADMIN_ID;
    await resetDb(['dagetan', 'daget_winners']); // jangan wariskan daget ke file test lain (setupBot menyinkronkan scheduler)
    await closeDb();
  });

  describe('parseDrawTime', () => {
    it('waktu dibaca sebagai WIB (UTC+7) apa pun zona server', () => {
      expect(parseDrawTime('25/12/2026 20:00').toISOString()).toBe('2026-12-25T13:00:00.000Z');
      expect(parseDrawTime('01/01/2027 00:30').toISOString()).toBe('2026-12-31T17:30:00.000Z');
    });
    it('spasi berlebih di antara tanggal dan jam diterima; tepi dipangkas', () => {
      expect(parseDrawTime('  25/12/2026   20:00 ')).toBeInstanceOf(Date);
    });
    it('tahun kabisat', () => {
      expect(parseDrawTime('29/02/2028 10:00')).toBeInstanceOf(Date);
      expect(parseDrawTime('29/02/2027 10:00')).toBeNull();
    });
    it.each([
      ['31/02/2026 10:00'], ['32/01/2026 10:00'], ['00/01/2026 10:00'], ['10/13/2026 10:00'],
      ['25/12/2026 24:00'], ['25/12/2026 20:60'], ['25-12-2026 20:00'], ['25/12/26 20:00'], ['besok jam 8'], [''],
    ])('tidak valid: %j', (input) => {
      expect(parseDrawTime(input)).toBeNull();
    });
  });

  describe('repo: tanggal bolak-balik', () => {
    it('draw_at yang disimpan dibaca kembali sama (tanpa pergeseran zona waktu)', async () => {
      const when = new Date(Math.floor(Date.now() / 1000) * 1000 + 3 * 3600_000);
      const id = await dbCreateDaget('Tes', 1, ['vip'], when, CREATOR);
      const row = await dbGetDagetById(id);
      expect(new Date(row.draw_at).getTime()).toBe(when.getTime());
    });
  });

  describe('daftar daget', () => {
    it('kosong: pesan + tombol buat', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('daget'));
      expect(lastTo(bot, CREATOR).text).toMatch(/Tidak ada daget/);
      const data = lastTo(bot, CREATOR).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(data).toEqual(['daget_create', 'back_to_main']);
    });

    it('user biasa: bisa melihat daftar tetapi tanpa tombol buat', async () => {
      await seedUser({ telegram_id: 777, username: 'biasa' });
      const bot = buildBot();
      await sendUpdate(bot, command('daget', '', { userId: 777 }));
      const data = lastTo(bot, 777).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(data).toEqual(['back_to_main']);
    });

    it('menampilkan daget aktif (judul di-escape, rank, jumlah pemenang); yang sudah selesai tidak', async () => {
      await db.query(
        `INSERT INTO dagetan (title, winner_count, ranks, draw_at, created_by, status) VALUES
         ('Pulsa_50rb', 3, '["vip"]', NOW() + INTERVAL 1 DAY, ?, 'waiting'),
         ('Sudah Selesai', 1, '["vip"]', NOW() - INTERVAL 1 DAY, ?, 'drawn')`,
        [CREATOR, CREATOR]
      );
      const bot = buildBot();
      await sendUpdate(bot, command('daget'));
      const t = lastTo(bot, CREATOR).text;
      expect(t).toMatch(/Daget Aktif \(1\)/);
      // judul ada di dalam *tebal*: "_" aman di sana dan tidak boleh diberi backslash (akan tampil apa adanya)
      expect(renderLegacyMarkdown(t)).toContain('1. Pulsa_50rb');
      expect(t).not.toContain('\\');
      expect(t).toMatch(/Pemenang: 3 orang/);
      expect(t).toMatch(/WIB/);
      expect(t).not.toContain('Sudah Selesai');
    });

    it('ranks rusak (bukan JSON): tidak melempar', async () => {
      await db.query("INSERT INTO dagetan (title, winner_count, ranks, draw_at, status) VALUES ('X1', 1, 'bukan-json', NOW() + INTERVAL 1 DAY, 'waiting')");
      const bot = buildBot();
      await sendUpdate(bot, command('daget'));
      expect(bot.errors).toHaveLength(0);
      expect(lastTo(bot, CREATOR).text).toContain('X1');
    });

    it('btn_daget menampilkan daftar', async () => {
      const bot = buildBot();
      await click(bot, 'btn_daget');
      expect(lastTo(bot, CREATOR).text).toMatch(/Tidak ada daget/);
    });

    it('/daget di grup diabaikan', async () => {
      const bot = buildBot();
      await sendUpdate(bot, command('daget', '', { chatType: 'supergroup' }));
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });
  });

  describe('wizard pembuatan', () => {
    it('alur penuh: daget tersimpan, diumumkan ke channel, dijadwalkan', async () => {
      const bot = buildBot();
      const when = await toConfirm(bot);
      const confirm = lastTo(bot, CREATOR);
      expect(confirm.text).toMatch(/Konfirmasi Daget/);
      expect(confirm.text).toMatch(/Giveaway Pulsa/);
      expect(confirm.text).toMatch(/Peserta memenuhi syarat saat ini: 0 orang/);
      expect(confirm.text).toMatch(/2 orang/);
      expect(confirm.text).toContain('WIB');

      await click(bot, 'daget_confirm_yes');
      const [row] = await dagetan();
      expect(row.title).toBe('Giveaway Pulsa');
      expect(row.winner_count).toBe(2);
      expect(JSON.parse(row.ranks)).toEqual(['vip']);
      expect(String(row.created_by)).toBe(String(CREATOR));
      expect(row.status).toBe('waiting');
      expect(new Date(row.draw_at).getTime()).toBe(when.getTime());
      expect(toChat(bot, CHANNEL)).toHaveLength(1);
      expect(toChat(bot, CHANNEL)[0].payload.text).toMatch(/Daget Baru Telah Dibuat/);
      expect(lastTo(bot, CREATOR).text).toMatch(/Berhasil Dibuat/);
    });

    it('pilihan rank berasal dari rank aktif di rank_confession_limits (rank nonaktif tidak ada)', async () => {
      const bot = buildBot();
      await click(bot, 'daget_create');
      await say(bot, 'Judul Tes');
      await say(bot, 'Pulsa 50rb');
      const data = lastTo(bot, CREATOR).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(data).toContain('daget_rank_vip');
      expect(data).toContain('daget_rank_member');
      expect(data).not.toContain('daget_rank_lama');
    });

    it('tabel rank kosong: memakai daftar bawaan', async () => {
      await db.query('DELETE FROM rank_confession_limits');
      const bot = buildBot();
      await click(bot, 'daget_create');
      await say(bot, 'Judul Tes');
      await say(bot, 'Pulsa 50rb');
      const data = lastTo(bot, CREATOR).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(data).toContain('daget_rank_gold');
    });

    it('toggle rank: pilih -> terpilih, pilih lagi -> batal; "semua" menandai semua', async () => {
      const bot = buildBot();
      await click(bot, 'daget_create');
      await say(bot, 'Judul Tes');
      await say(bot, 'Pulsa 50rb');
      await click(bot, 'daget_rank_vip');
      const labels = () => bot.callsTo('editMessageReplyMarkup').at(-1).payload.reply_markup.inline_keyboard.flat().map((b) => b.text);
      expect(labels().find((l) => /Vip/.test(l))).toMatch(/✅/);
      await click(bot, 'daget_rank_vip');
      expect(labels().find((l) => /Vip/.test(l))).toMatch(/⬜/);
      await click(bot, 'daget_rank_all');
      expect(labels()[0]).toMatch(/Semua Rank/);
      expect(labels().filter((l) => /✅/.test(l)).length).toBeGreaterThanOrEqual(3);
    });

    it('lanjut tanpa rank: alert, tetap di langkah rank', async () => {
      const bot = buildBot();
      await click(bot, 'daget_create');
      await say(bot, 'Judul Tes');
      await say(bot, 'Pulsa 50rb');
      await click(bot, 'daget_rank_confirm');
      expect(bot.callsTo('answerCallbackQuery').at(-1).payload.show_alert).toBe(true);
      await say(bot, '3'); // bukan langkah jumlah pemenang
      expect(lastTo(bot, CREATOR).text).toMatch(/Gunakan tombol/);
    });

    it('rank palsu lewat callback tidak diterima', async () => {
      const bot = buildBot();
      await click(bot, 'daget_create');
      await say(bot, 'Judul Tes');
      await say(bot, 'Pulsa 50rb');
      await click(bot, 'daget_rank_hacker');
      await click(bot, 'daget_rank_confirm');
      expect(bot.callsTo('answerCallbackQuery').at(-1).payload.show_alert).toBe(true);
    });

    it('semua rank dipilih: label "Semua rank"', async () => {
      const bot = buildBot();
      await click(bot, 'daget_create');
      await say(bot, 'Judul Tes');
      await say(bot, 'Pulsa 50rb');
      await click(bot, 'daget_rank_all');
      await click(bot, 'daget_rank_confirm');
      expect(lastTo(bot, CREATOR).text).toMatch(/Semua rank/);
    });

    describe('input salah dijawab dengan pesan, langkah tidak maju', () => {
      it.each([['ab'], ['x'.repeat(201)]])('judul %#: ditolak', async (title) => {
        const bot = buildBot();
        await click(bot, 'daget_create');
        await say(bot, title);
        expect(lastTo(bot, CREATOR).text).toMatch(/3–200 karakter/);
        await say(bot, 'Judul Benar');
        expect(lastTo(bot, CREATOR).text).toMatch(/Langkah 2 dari 5/);
      });

      it.each([['abc'], ['0'], ['101'], ['1.5'], ['-2'], ['1e2'], ['1000']])('jumlah pemenang %j: ditolak', async (n) => {
        const bot = buildBot();
        await click(bot, 'daget_create');
        await say(bot, 'Judul Tes');
        await say(bot, 'Pulsa 50rb');
        await click(bot, 'daget_rank_vip');
        await click(bot, 'daget_rank_confirm');
        await say(bot, n);
        expect(lastTo(bot, CREATOR).text).toMatch(/angka 1–100/);
        await say(bot, '100');
        expect(lastTo(bot, CREATOR).text).toMatch(/Langkah 5 dari 5/);
      });

      it('petunjuk langkah 4 menyebut format dan WIB', async () => {
        const bot = buildBot();
        await toConfirm(bot);
        const prompt = toChat(bot, CREATOR).find((c) => /Langkah 5 dari 5/.test(c.payload.text)).payload.text;
        expect(prompt).toMatch(/DD\/MM\/YYYY HH:MM/);
        expect(prompt).toMatch(/WIB/);
      });

      it.each([['besok'], ['31/02/2030 10:00'], ['25/12/2030']])('waktu %j: format tidak valid', async (t) => {
        const bot = buildBot();
        await click(bot, 'daget_create');
        await say(bot, 'Judul Tes');
        await say(bot, 'Pulsa 50rb');
        await click(bot, 'daget_rank_vip');
        await click(bot, 'daget_rank_confirm');
        await say(bot, '1');
        await say(bot, t);
        expect(lastTo(bot, CREATOR).text).toMatch(/Format waktu tidak valid/);
      });

      it('waktu di masa lalu / kurang dari 1 menit: ditolak', async () => {
        const bot = buildBot();
        await click(bot, 'daget_create');
        await say(bot, 'Judul Tes');
        await say(bot, 'Pulsa 50rb');
        await click(bot, 'daget_rank_vip');
        await click(bot, 'daget_rank_confirm');
        await say(bot, '1');
        await say(bot, wib(new Date(Date.now() - 3600_000)));
        expect(lastTo(bot, CREATOR).text).toMatch(/minimal 1 menit/);
        await say(bot, wib(inFuture(30_000)));
        expect(lastTo(bot, CREATOR).text).toMatch(/minimal 1 menit/);
      });
    });

    it('peserta yang memenuhi syarat dihitung di layar konfirmasi', async () => {
      await seedUser({ telegram_id: 201, username: 'a', rank: 'vip' });
      await seedUser({ telegram_id: 202, username: 'b', rank: 'vip' });
      await seedUser({ telegram_id: 203, username: 'c', rank: 'member' });
      const bot = buildBot();
      await toConfirm(bot);
      expect(lastTo(bot, CREATOR).text).toMatch(/Peserta memenuhi syarat saat ini: 2 orang/);
    });

    it('klik ganda "Ya, Buat": hanya satu daget', async () => {
      const bot = buildBot();
      await toConfirm(bot);
      await Promise.all([click(bot, 'daget_confirm_yes'), click(bot, 'daget_confirm_yes')]);
      expect(await dagetan()).toHaveLength(1);
      expect(toChat(bot, CHANNEL)).toHaveLength(1);
    });

    it('batal di konfirmasi / di langkah mana pun: tidak ada daget, teks berikutnya bukan input wizard', async () => {
      const bot = buildBot();
      await toConfirm(bot);
      await click(bot, 'daget_confirm_no');
      expect(await dagetan()).toHaveLength(0);
      bot.resetCalls();
      await say(bot, 'halo');
      expect(bot.callsTo('sendMessage')).toHaveLength(0);

      await click(bot, 'daget_create');
      await click(bot, 'daget_cancel');
      await say(bot, 'Judul Tes');
      await say(bot, 'Pulsa 50rb');
      expect(await dagetan()).toHaveLength(0);
    });

    it('konfirmasi tanpa sesi (tombol lama): diabaikan', async () => {
      const bot = buildBot();
      await click(bot, 'daget_confirm_yes');
      expect(await dagetan()).toHaveLength(0);
    });

    it('waktu undian terlewat saat menunggu konfirmasi: ditolak, tidak dibuat', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date() });
      const bot = buildBot();
      await toConfirm(bot, { when: inFuture(5 * 60_000) });
      vi.setSystemTime(new Date(Date.now() + 30 * 60_000));
      await click(bot, 'daget_confirm_yes');
      expect(lastTo(bot, CREATOR).text).toMatch(/sudah lewat/);
      expect(await dagetan()).toHaveLength(0);
    });

    it('pengumuman channel gagal: daget tetap dibuat, pembuat diberi tahu', async () => {
      const bot = buildBot({ responses: { sendMessage: (p) => {
        if (same(p.chat_id, CHANNEL)) throw new Error('chat not found');
        return { message_id: 1, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text };
      } } });
      await toConfirm(bot);
      await click(bot, 'daget_confirm_yes');
      expect(await dagetan()).toHaveLength(1);
      expect(lastTo(bot, CREATOR).text).toMatch(/gagal terkirim/);
    });

    it('teks di grup dari user yang sedang dalam wizard tidak dianggap input', async () => {
      const bot = buildBot();
      await click(bot, 'daget_create');
      await say(bot, 'obrolan grup', CREATOR, { chatType: 'supergroup', chatId: -1001000000002 });
      expect(bot.callsTo('sendMessage').filter((c) => /Langkah 2/.test(c.payload.text))).toHaveLength(0);
    });

    it('daget 60 hari ke depan: timer dipecah (tidak melebihi batas 32-bit, tidak langsung berjalan)', async () => {
      const bot = buildBot();
      await toConfirm(bot, { when: inFuture(60 * 24 * 3600_000) });
      await click(bot, 'daget_confirm_yes');
      expect(longTimers.length).toBeGreaterThan(0);
      expect(Math.max(...longTimers)).toBeLessThanOrEqual(MAX_TIMEOUT);
      const [row] = await dagetan();
      expect(row.status).toBe('waiting');
    });
  });

  describe('hanya admin yang boleh membuat daget', () => {
    const USER = 777;
    beforeEach(() => seedUser({ telegram_id: USER, username: 'biasa', rank: 'vip' }));

    it('daget_create oleh user biasa: alert, tidak ada sesi wizard', async () => {
      const bot = buildBot();
      await click(bot, 'daget_create', USER);
      const ans = bot.callsTo('answerCallbackQuery').at(-1).payload;
      expect(ans.show_alert).toBe(true);
      expect(ans.text).toMatch(/Hanya admin/);
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
      await say(bot, 'Judul Tes', USER); // bukan input wizard
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('callback wizard langsung oleh user biasa tidak membuat daget', async () => {
      const bot = buildBot();
      for (const d of ['daget_rank_confirm', 'daget_confirm_yes', 'daget_rank_vip']) await click(bot, d, USER);
      expect(await dagetan()).toHaveLength(0);
    });

    it('user biasa tetap bisa melihat daftar daget aktif', async () => {
      await db.query("INSERT INTO dagetan (title, winner_count, ranks, draw_at, status) VALUES ('Terbuka', 1, '[\"vip\"]', NOW() + INTERVAL 1 DAY, 'waiting')");
      const bot = buildBot();
      await sendUpdate(bot, command('daget', '', { userId: USER }));
      expect(lastTo(bot, USER).text).toContain('Terbuka');
    });

    it('admin dari env lain: ADMIN_ID tidak diset -> tidak ada yang bisa membuat', async () => {
      delete process.env.ADMIN_ID;
      const bot = buildBot();
      await click(bot, 'daget_create', CREATOR);
      expect(bot.callsTo('answerCallbackQuery').at(-1).payload.show_alert).toBe(true);
    });
  });

  describe('undian', () => {
    const insertDaget = async ({ title = 'Pulsa', winners = 2, ranks = ['vip'], status = 'waiting', when = 'NOW() - INTERVAL 1 MINUTE' } = {}) => {
      const [r] = await db.query(
        `INSERT INTO dagetan (title, winner_count, ranks, draw_at, created_by, status) VALUES (?, ?, ?, ${when}, ?, ?)`,
        [title, winners, JSON.stringify(ranks), CREATOR, status]
      );
      return r.insertId;
    };
    const statusOf = async (id) => (await dbGetDagetById(id)).status;

    it('daget lewat waktu saat bot start diundi: pemenang dari peserta sah saja, pengumuman + DM', async () => {
      for (let i = 0; i < 4; i++) await seedUser({ telegram_id: 300 + i, username: `v${i}`, rank: 'vip' });
      await seedUser({ telegram_id: 310, username: 'biasa', rank: 'member' });
      await seedUser({ telegram_id: 311, username: 'nonaktif', rank: 'vip' });
      await db.query('UPDATE users SET is_active = 0 WHERE telegram_id = 311');
      const id = await insertDaget({ winners: 2 });
      const bot = buildBot();
      await vi.waitFor(async () => expect(await statusOf(id)).toBe('drawn'));
      const w = await winnersOf(id);
      expect(w).toHaveLength(2);
      for (const x of w) {
        expect([300, 301, 302, 303]).toContain(Number(x.telegram_id));
      }
      expect(new Set(w.map((x) => String(x.telegram_id))).size).toBe(2);
      await vi.waitFor(() => expect(toChat(bot, CHANNEL)).toHaveLength(1));
      expect(toChat(bot, CHANNEL)[0].payload.text).toMatch(/Pengumuman Pemenang/);
      for (const x of w) {
        await vi.waitFor(() => expect(lastTo(bot, x.telegram_id)?.text).toMatch(/kamu menang Daget/));
        expect(lastTo(bot, x.telegram_id).text).toContain('@pengelola');
      }
      expect((await dbGetDagetById(id)).drawn_at).not.toBeNull();
    });

    it('peserta lebih sedikit dari jumlah pemenang: semua menang', async () => {
      await seedUser({ telegram_id: 300, username: 'v0', rank: 'vip' });
      const id = await insertDaget({ winners: 5 });
      buildBot();
      await vi.waitFor(async () => expect(await statusOf(id)).toBe('drawn'));
      expect(await winnersOf(id)).toHaveLength(1);
    });

    it('tanpa peserta: dibatalkan + pengumuman, tanpa pemenang', async () => {
      const id = await insertDaget();
      const bot = buildBot();
      await vi.waitFor(async () => expect(await statusOf(id)).toBe('cancelled'));
      await vi.waitFor(() => expect(toChat(bot, CHANNEL)[0]?.payload.text).toMatch(/Dibatalkan/));
      expect(await winnersOf(id)).toHaveLength(0);
    });

    it('hanya status waiting yang diproses (drawn/cancelled tidak diundi ulang)', async () => {
      await seedUser({ telegram_id: 300, username: 'v0', rank: 'vip' });
      const a = await insertDaget({ status: 'drawn' });
      const b = await insertDaget({ status: 'cancelled' });
      const bot = buildBot();
      await new Promise((r) => realSetTimeout(r, 300));
      expect(await winnersOf(a)).toHaveLength(0);
      expect(await statusOf(b)).toBe('cancelled');
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });

    it('daget di masa depan: dijadwalkan, belum diundi', async () => {
      await seedUser({ telegram_id: 300, username: 'v0', rank: 'vip' });
      const id = await insertDaget({ when: 'NOW() + INTERVAL 2 DAY' });
      buildBot();
      await vi.waitFor(() => expect(longTimers.length).toBeGreaterThan(0));
      expect(await statusOf(id)).toBe('waiting');
    });

    it('dua pemicu bersamaan (dua instance bot): pemenang & pengumuman hanya sekali', async () => {
      for (let i = 0; i < 6; i++) await seedUser({ telegram_id: 300 + i, username: `v${i}`, rank: 'vip' });
      const id = await insertDaget({ winners: 2 });
      const a = buildBot();
      const b = buildBot();
      await vi.waitFor(async () => expect(await statusOf(id)).toBe('drawn'));
      await new Promise((r) => realSetTimeout(r, 400));
      expect(await winnersOf(id)).toHaveLength(2);
      expect(toChat(a, CHANNEL).length + toChat(b, CHANNEL).length).toBe(1);
    });

    it('dbDrawDaget langsung: kedua kali false, tidak menggandakan pemenang', async () => {
      const id = await insertDaget({ when: 'NOW() + INTERVAL 1 DAY' });
      await seedUser({ telegram_id: 300, username: 'v0', rank: 'vip' });
      const winners = [{ telegram_id: 300, username: 'v0' }];
      const results = await Promise.all([dbDrawDaget(id, winners), dbDrawDaget(id, winners)]);
      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await winnersOf(id)).toHaveLength(1);
    });

    it('judul & username berisi "_" tampil utuh pada pengumuman', async () => {
      await seedUser({ telegram_id: 300, username: 'nama_user', rank: 'vip' });
      const id = await insertDaget({ title: 'Hadiah_Besar', winners: 1 });
      const bot = buildBot();
      await vi.waitFor(async () => expect(await statusOf(id)).toBe('drawn'));
      await vi.waitFor(() => expect(toChat(bot, CHANNEL)).toHaveLength(1));
      const t = toChat(bot, CHANNEL)[0].payload.text;
      expect(t).toContain('*Hadiah_Besar*'); // di dalam tebal: tanpa backslash
      expect(t).toContain('@nama\\_user'); // di luar entitas: di-escape
      const shown = renderLegacyMarkdown(t);
      expect(shown).toContain('Hadiah_Besar');
      expect(shown).toContain('@nama_user');
    });

    it('judul berisi "*" dan tanda baca: pengumuman & DM pemenang bisa di-parse, judul tampil utuh', async () => {
      const title = 'Give-away 2*2=4! (spesial).';
      await seedUser({ telegram_id: 300, username: 'v0', rank: 'vip' });
      const id = await insertDaget({ title, winners: 1 });
      const bot = buildBot();
      await vi.waitFor(async () => expect(await statusOf(id)).toBe('drawn'));
      await vi.waitFor(() => expect(toChat(bot, CHANNEL)).toHaveLength(1));
      await vi.waitFor(() => expect(toChat(bot, 300)).toHaveLength(1));
      // renderLegacyMarkdown melempar bila ada entitas yang tidak tertutup (Telegram menolak pesan seperti itu)
      expect(renderLegacyMarkdown(toChat(bot, CHANNEL)[0].payload.text)).toContain(title);
      expect(renderLegacyMarkdown(toChat(bot, 300)[0].payload.text)).toContain(title);
    });

    it('user tanpa username: tampil sebagai ID', async () => {
      await seedUser({ telegram_id: 300, username: null, rank: 'vip' });
      const id = await insertDaget({ winners: 1 });
      const bot = buildBot();
      await vi.waitFor(async () => expect(await statusOf(id)).toBe('drawn'));
      await vi.waitFor(() => expect(toChat(bot, CHANNEL)).toHaveLength(1));
      expect(toChat(bot, CHANNEL)[0].payload.text).toContain('ID: 300');
    });

    it('DM ke pemenang gagal (bot diblokir) dan pengumuman channel gagal: undian tetap tercatat', async () => {
      await seedUser({ telegram_id: 300, username: 'v0', rank: 'vip' });
      const id = await insertDaget({ winners: 1 });
      buildBot({ responses: { sendMessage: () => { throw new Error('Forbidden'); } } });
      await vi.waitFor(async () => expect(await statusOf(id)).toBe('drawn'));
      expect(await winnersOf(id)).toHaveLength(1);
    });

    it('tanpa ADMIN_USERNAME: pesan memakai kata "admin" (bukan akun yang tertanam di kode)', async () => {
      delete process.env.ADMIN_USERNAME;
      await seedUser({ telegram_id: 300, username: 'v0', rank: 'vip' });
      const id = await insertDaget({ winners: 1 });
      const bot = buildBot();
      await vi.waitFor(async () => expect(await statusOf(id)).toBe('drawn'));
      await vi.waitFor(() => expect(lastTo(bot, 300)?.text).toMatch(/hubungi admin untuk|hubungi admin /));
      expect(lastTo(bot, 300).text).not.toContain('@jzxty');
    });

    it('ranks rusak pada baris: tidak melempar, dibatalkan (tanpa peserta)', async () => {
      const [r] = await db.query("INSERT INTO dagetan (title, winner_count, ranks, draw_at, status) VALUES ('X', 1, 'rusak', NOW() - INTERVAL 1 MINUTE, 'waiting')");
      buildBot();
      await vi.waitFor(async () => expect(await statusOf(r.insertId)).toBe('cancelled'));
    });
  });

  describe('hadiah', () => {
    const insertWithPrize = async (prize, extra = {}) => {
      const [r] = await db.query(
        "INSERT INTO dagetan (title, prize, winner_count, ranks, draw_at, created_by, status) VALUES (?, ?, 1, ?, NOW() + INTERVAL 1 DAY, ?, 'waiting')",
        ['Judul', prize, JSON.stringify(extra.ranks || ['vip']), CREATOR]
      );
      return r.insertId;
    };

    it('wizard: langkah 2 meminta hadiah, hadiah tersimpan, tampil di konfirmasi, channel, dan daftar', async () => {
      const bot = buildBot();
      await click(bot, 'daget_create');
      await say(bot, 'Giveaway Pulsa');
      expect(lastTo(bot, CREATOR).text).toMatch(/Langkah 2 dari 5 — Hadiah/);
      await say(bot, 'Pulsa 50rb');
      expect(lastTo(bot, CREATOR).text).toMatch(/Langkah 3 dari 5/);
      await click(bot, 'daget_rank_vip');
      await click(bot, 'daget_rank_confirm');
      await say(bot, '2');
      await say(bot, wib(inFuture(2 * 3600_000)));
      expect(lastTo(bot, CREATOR).text).toContain('Hadiah: *Pulsa 50rb*');
      await click(bot, 'daget_confirm_yes');
      const [row] = await dagetan();
      expect(row.prize).toBe('Pulsa 50rb');
      expect(toChat(bot, CHANNEL)[0].payload.text).toContain('Hadiah: *Pulsa 50rb*');
      await sendUpdate(bot, command('daget'));
      expect(lastTo(bot, CREATOR).text).toContain('Hadiah: *Pulsa 50rb*');
    });

    it.each([['x'], ['x'.repeat(201)]])('hadiah %#: panjang tidak sah ditolak, langkah tidak maju', async (prize) => {
      const bot = buildBot();
      await click(bot, 'daget_create');
      await say(bot, 'Judul Tes');
      await say(bot, prize);
      expect(lastTo(bot, CREATOR).text).toMatch(/Hadiah harus 2–200 karakter/);
      await say(bot, 'Pulsa 50rb');
      expect(lastTo(bot, CREATOR).text).toMatch(/Langkah 3 dari 5/);
    });

    it('teks hadiah berisi "_" dan "*" tampil utuh pada daftar', async () => {
      await insertWithPrize('Pulsa_50*rb');
      const bot = buildBot();
      await sendUpdate(bot, command('daget'));
      // hadiah ada di dalam *tebal*: "_" dibiarkan, "*" ditulis dengan menutup-membuka tebal
      expect(renderLegacyMarkdown(lastTo(bot, CREATOR).text)).toContain('Hadiah: Pulsa_50*rb');
    });

    it('daget lama tanpa hadiah (NULL): tidak ada baris hadiah, tidak error', async () => {
      await insertWithPrize(null);
      const bot = buildBot();
      await sendUpdate(bot, command('daget'));
      expect(bot.errors).toHaveLength(0);
      expect(lastTo(bot, CREATOR).text).not.toContain('Hadiah');
    });

    it('undian: hadiah disebut di pengumuman channel dan DM pemenang', async () => {
      await seedUser({ telegram_id: 300, username: 'v0', rank: 'vip' });
      const [r] = await db.query(
        "INSERT INTO dagetan (title, prize, winner_count, ranks, draw_at, created_by, status) VALUES ('Judul', 'Voucher 100rb', 1, '[\"vip\"]', NOW() - INTERVAL 1 MINUTE, ?, 'waiting')",
        [CREATOR]
      );
      const bot = buildBot();
      await vi.waitFor(async () => expect((await dbGetDagetById(r.insertId)).status).toBe('drawn'));
      await vi.waitFor(() => expect(toChat(bot, CHANNEL)).toHaveLength(1));
      expect(toChat(bot, CHANNEL)[0].payload.text).toContain('Hadiah: *Voucher 100rb*');
      await vi.waitFor(() => expect(lastTo(bot, 300)?.text).toContain('Hadiah: *Voucher 100rb*'));
    });
  });

  describe('batalkan daget (admin)', () => {
    const USER = 777;
    const insertWaiting = async (title = 'Pulsa', when = 'NOW() + INTERVAL 1 DAY') => {
      const [r] = await db.query(
        `INSERT INTO dagetan (title, prize, winner_count, ranks, draw_at, created_by, status) VALUES (?, 'Pulsa 50rb', 1, '["vip"]', ${when}, ?, 'waiting')`,
        [title, CREATOR]
      );
      return r.insertId;
    };
    const stopButtons = (bot, uid) => lastTo(bot, uid).reply_markup.inline_keyboard.flat().map((b) => b.callback_data).filter((d) => d.startsWith('daget_stop_'));
    const alertText = (bot) => bot.callsTo('answerCallbackQuery').at(-1).payload;

    it('daftar: admin melihat tombol batal per daget, user biasa tidak', async () => {
      const a = await insertWaiting('Satu');
      const b = await insertWaiting('Dua');
      await seedUser({ telegram_id: USER, username: 'biasa' });
      const bot = buildBot();
      await sendUpdate(bot, command('daget'));
      expect(stopButtons(bot, CREATOR)).toEqual([`daget_stop_${a}`, `daget_stop_${b}`]);
      await sendUpdate(bot, command('daget', '', { userId: USER }));
      expect(stopButtons(bot, USER)).toEqual([]);
    });

    it('alur penuh: konfirmasi -> batal; status cancelled, timer dihapus, pembatalan diumumkan, tidak pernah diundi', async () => {
      await seedUser({ telegram_id: 300, username: 'v0', rank: 'vip' });
      const id = await insertWaiting('Giveaway Batal', 'NOW() + INTERVAL 3 SECOND');
      const clearSpy = vi.spyOn(globalThis, 'clearTimeout');
      const bot = buildBot();
      await new Promise((r) => realSetTimeout(r, 200)); // syncScheduler menjadwalkan timer
      await click(bot, `daget_stop_${id}`);
      expect(lastTo(bot, CREATOR).text).toMatch(/Batalkan daget ini\?/);
      expect(lastTo(bot, CREATOR).text).toContain('Giveaway Batal');
      expect((await dbGetDagetById(id)).status).toBe('waiting'); // belum dieksekusi sebelum konfirmasi
      await click(bot, `daget_stopyes_${id}`);
      expect((await dbGetDagetById(id)).status).toBe('cancelled');
      expect(clearSpy).toHaveBeenCalled();
      const channel = toChat(bot, CHANNEL);
      expect(channel).toHaveLength(1);
      expect(channel[0].payload.text).toMatch(/Giveaway Batal.*Dibatalkan/s);
      expect(lastTo(bot, CREATOR).text).toMatch(/Daget dibatalkan/);
      // lewati waktu undian: tidak ada pemenang, tidak ada pengumuman pemenang, DM tidak terkirim
      await new Promise((r) => realSetTimeout(r, 3500));
      expect(await winnersOf(id)).toHaveLength(0);
      expect(toChat(bot, CHANNEL)).toHaveLength(1);
      expect(toChat(bot, 300)).toHaveLength(0);
      expect((await dbGetDagetById(id)).status).toBe('cancelled');
    });

    it('daftar setelah batal: daget tidak muncul lagi', async () => {
      const id = await insertWaiting('Hilang');
      const bot = buildBot();
      await click(bot, `daget_stopyes_${id}`);
      await sendUpdate(bot, command('daget'));
      expect(lastTo(bot, CREATOR).text).toMatch(/Tidak ada daget/);
    });

    it('"Tidak" pada konfirmasi kembali ke daftar tanpa membatalkan', async () => {
      const id = await insertWaiting('Tetap');
      const bot = buildBot();
      await click(bot, `daget_stop_${id}`);
      const data = lastTo(bot, CREATOR).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(data).toEqual([`daget_stopyes_${id}`, 'btn_daget']);
      await click(bot, 'btn_daget');
      expect(lastTo(bot, CREATOR).text).toContain('Tetap');
      expect((await dbGetDagetById(id)).status).toBe('waiting');
      expect(toChat(bot, CHANNEL)).toHaveLength(0);
    });

    it('user biasa: alert, daget tetap waiting, tanpa pengumuman', async () => {
      const id = await insertWaiting();
      await seedUser({ telegram_id: USER, username: 'biasa' });
      const bot = buildBot();
      await click(bot, `daget_stop_${id}`, USER);
      expect(alertText(bot).show_alert).toBe(true);
      expect(alertText(bot).text).toMatch(/Hanya admin/);
      await click(bot, `daget_stopyes_${id}`, USER);
      expect(alertText(bot).text).toMatch(/Hanya admin/);
      expect((await dbGetDagetById(id)).status).toBe('waiting');
      expect(toChat(bot, CHANNEL)).toHaveLength(0);
    });

    it('klik ganda "Ya, Batalkan": hanya satu pengumuman, klik kedua diberi alert', async () => {
      const id = await insertWaiting();
      const bot = buildBot();
      await click(bot, `daget_stopyes_${id}`);
      await click(bot, `daget_stopyes_${id}`);
      expect(toChat(bot, CHANNEL)).toHaveLength(1);
      expect(alertText(bot).text).toMatch(/sudah tidak aktif/);
    });

    it.each([['drawn'], ['cancelled']])('daget berstatus %s tidak bisa dibatalkan', async (status) => {
      const [r] = await db.query("INSERT INTO dagetan (title, winner_count, ranks, draw_at, status) VALUES ('Selesai', 1, '[\"vip\"]', NOW(), ?)", [status]);
      const bot = buildBot();
      await click(bot, `daget_stop_${r.insertId}`);
      expect(alertText(bot).text).toMatch(/sudah tidak aktif/);
      await click(bot, `daget_stopyes_${r.insertId}`);
      expect(alertText(bot).text).toMatch(/sudah tidak aktif/);
      expect((await dbGetDagetById(r.insertId)).status).toBe(status);
      expect(toChat(bot, CHANNEL)).toHaveLength(0);
    });

    it('id tidak ada: alert, tidak error', async () => {
      const bot = buildBot();
      await click(bot, 'daget_stop_999999');
      await click(bot, 'daget_stopyes_999999');
      expect(bot.errors).toHaveLength(0);
      expect(alertText(bot).text).toMatch(/sudah tidak aktif/);
    });

    it('pengumuman channel gagal: daget tetap dibatalkan dan admin diberi konfirmasi', async () => {
      const id = await insertWaiting();
      const bot = buildBot({ responses: { sendMessage: (p) => {
        if (same(p.chat_id, CHANNEL)) throw new Error('chat not found');
        return { message_id: 1, date: 0, chat: { id: p.chat_id, type: 'private' }, text: p.text };
      } } });
      await click(bot, `daget_stopyes_${id}`);
      expect((await dbGetDagetById(id)).status).toBe('cancelled');
      expect(lastTo(bot, CREATOR).text).toMatch(/Daget dibatalkan/);
    });

    it('judul berisi "_" dan "*" tampil utuh pada pengumuman pembatalan', async () => {
      const id = await insertWaiting('Pulsa_50rb *promo*');
      const bot = buildBot();
      await click(bot, `daget_stopyes_${id}`);
      expect(renderLegacyMarkdown(toChat(bot, CHANNEL)[0].payload.text)).toContain('Daget "Pulsa_50rb *promo*" Dibatalkan');
    });
  });
});

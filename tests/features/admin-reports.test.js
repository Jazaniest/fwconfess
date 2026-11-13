// Fitur P2: Panel admin - laporan user (daftar, filter, detail, tandai, hapus menfess dari channel)
// + halaman web /admin/reports. Memakai startCommand (yang memasang panel admin) asli + MySQL test.
import path from 'node:path';
import express from 'express';
import session from 'express-session';
import expressLayouts from 'express-ejs-layouts';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import startCommand from '../../src/commands/start.js';
import adminRouter from '../../src/routes/admin.js';
import * as ReportRepo from '../../src/repositories/report.repo.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const CHANNEL = process.env.TARGET_CHANNEL_ID;
const ADMIN = Number(process.env.ADMIN_ID);
const AUTHOR = 111111;
const REP1 = 222222;
const REP2 = 333333;
const TABLES = ['users', 'confessions', 'reports', 'bot_config', 'user_bans'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const same = (a, b) => String(a) === String(b);

function buildBot(opts) {
  const bot = createTestBot(opts);
  startCommand(bot);
  return bot;
}
const click = (bot, data, userId = ADMIN) => sendUpdate(bot, callbackQuery(data, { userId }));
const lastEdit = (bot) => bot.callsTo('editMessageText').at(-1)?.payload;
const btns = (payload) => (payload?.reply_markup?.inline_keyboard ?? []).flat();
const datas = (payload) => btns(payload).map((b) => b.callback_data);

async function addConfession(text = 'isi menfess', channelMsgId = 7001, status = 'published') {
  const [r] = await db.query('INSERT INTO confessions (telegram_id, message_text, status, channel_message_id) VALUES (?, ?, ?, ?)', [AUTHOR, text, status, channelMsgId ?? null]);
  return r.insertId;
}
async function addReport(confessionId, reporter = REP1, reason = 'spam', status = 'pending') {
  const r = await ReportRepo.saveReport(reporter, confessionId, reason);
  if (status !== 'pending') await ReportRepo.updateReportStatus(r.id, status);
  return r.id;
}
const statusOf = async (id) => (await q('SELECT status FROM reports WHERE id = ?', [id]))[0].status;

describe('panel admin: laporan', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
    await seedUser({ telegram_id: ADMIN, username: 'admin' });
    await seedUser({ telegram_id: AUTHOR, username: 'penulis' });
    await seedUser({ telegram_id: REP1, username: 'pelapor1' });
    await seedUser({ telegram_id: REP2, username: 'pelapor2' });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  describe('ringkasan', () => {
    it('hitungan per status + daftar pending dengan label alasan (tanpa nilai mentah ber-underscore)', async () => {
      const c = await addConfession();
      await addReport(c, REP1, 'fake_identity');
      await addReport(c, REP2, 'sara');
      const h = await addReport(await addConfession('lain', 7002), REP1, 'spam');
      await ReportRepo.updateReportStatus(h, 'handled');
      await addReport(await addConfession('lain2', 7003), REP2, 'other', 'rejected');
      const bot = buildBot();
      await click(bot, 'admin_reports');
      const t = lastEdit(bot).text;
      expect(t).toMatch(/Total: \*4\*\s+\|\s+⏰ Pending: \*2\*/);
      expect(t).toMatch(/Ditangani: \*1\*\s+\|\s+❌ Ditolak: \*1\*/);
      expect(t).toContain('Identitas Palsu');
      expect(t).not.toContain('fake_identity');
      expect(datas(lastEdit(bot))).toEqual(['admin_reports_filter_pending_0', 'admin_reports_filter_handled_0', 'admin_reports_filter_rejected_0', 'back_to_admin']);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1); // dijawab sekali
    });

    it('tanpa laporan: "Tidak ada laporan pending"', async () => {
      const bot = buildBot();
      await click(bot, 'admin_reports');
      expect(lastEdit(bot).text).toMatch(/Tidak ada laporan pending/);
    });

    it('bukan admin: ditolak, tidak ada data', async () => {
      const bot = buildBot();
      await click(bot, 'admin_reports', REP1);
      expect(bot.callsTo('editMessageText')).toHaveLength(0);
      expect(bot.callsTo('answerCallbackQuery').at(-1).payload.text).toMatch(/Akses ditolak/);
    });

    it('error DB: pesan error, tidak melempar', async () => {
      const spy = vi.spyOn(ReportRepo, 'getReportStats').mockRejectedValue(new Error('db down'));
      const bot = buildBot();
      await click(bot, 'admin_reports');
      spy.mockRestore();
      expect(bot.errors).toHaveLength(0);
    });
  });

  describe('filter & halaman', () => {
    it.each([['pending'], ['handled'], ['rejected']])('filter %s hanya menampilkan statusnya', async (status) => {
      const c = await addConfession();
      const ids = {
        pending: await addReport(c, REP1, 'spam'),
        handled: await addReport(c, REP2, 'sara', 'handled'),
        rejected: await addReport(await addConfession('x', 7009), REP1, 'other', 'rejected'),
      };
      const bot = buildBot();
      await click(bot, `admin_reports_filter_${status}_0`);
      const t = lastEdit(bot).text;
      expect(t).toContain(`#${ids[status]}`);
      for (const other of Object.keys(ids).filter((k) => k !== status)) expect(t).not.toContain(`#${ids[other]}\``);
      expect(datas(lastEdit(bot))).toContain(`admin_report_detail_${ids[status]}_${status}_0`);
    });

    it('7 laporan pending: halaman 1 berisi 5 + Selanjutnya; halaman 2 berisi 2 + Sebelumnya', async () => {
      for (let i = 0; i < 7; i++) {
        await seedUser({ telegram_id: 5000 + i, username: `u${i}` });
        await addReport(await addConfession(`m${i}`, 8000 + i), 5000 + i, 'spam');
      }
      const bot = buildBot();
      await click(bot, 'admin_reports_filter_pending_0');
      let d = datas(lastEdit(bot));
      expect(d.filter((x) => x.startsWith('admin_report_detail_'))).toHaveLength(5);
      expect(d).toContain('admin_reports_filter_pending_5');
      expect(d).not.toContain('admin_reports_filter_pending_0'); // tidak ada "Sebelumnya" di halaman pertama
      await click(bot, 'admin_reports_filter_pending_5');
      d = datas(lastEdit(bot));
      expect(d.filter((x) => x.startsWith('admin_report_detail_'))).toHaveLength(2);
      expect(d).toContain('admin_reports_filter_pending_0');
      expect(d).not.toContain('admin_reports_filter_pending_10');
    });

    it('kosong: pesan "Tidak ada laporan dengan status ini"', async () => {
      const bot = buildBot();
      await click(bot, 'admin_reports_filter_handled_0');
      expect(lastEdit(bot).text).toMatch(/Tidak ada laporan dengan status ini/);
    });

    it('status filter palsu: ditolak tanpa query aneh', async () => {
      const bot = buildBot();
      await click(bot, 'admin_reports_filter_foo_0');
      expect(lastEdit(bot).text).toMatch(/tidak valid/);
      expect(bot.errors).toHaveLength(0);
    });
  });

  describe('detail laporan', () => {
    it('pending: info lengkap + tombol tandai/tolak/hapus + kembali', async () => {
      const c = await addConfession('halo dunia');
      const id = await addReport(c, REP1, 'inappropriate');
      const bot = buildBot();
      await click(bot, `admin_report_detail_${id}_pending_0`);
      const t = lastEdit(bot).text;
      expect(t).toContain(`Detail Laporan #${id}`);
      expect(t).toContain(String(REP1));
      expect(t).toContain(String(AUTHOR));
      expect(t).toContain('halo dunia');
      expect(t).toContain('Konten Tidak Pantas');
      expect(datas(lastEdit(bot))).toEqual([
        `admin_report_status_${id}_handled_pending_0`,
        `admin_report_status_${id}_rejected_pending_0`,
        `admin_report_delete_${id}_pending_0`,
        'admin_reports_filter_pending_0',
      ]);
    });

    it('sudah ditangani: tanpa tombol tindakan', async () => {
      const id = await addReport(await addConfession(), REP1, 'spam', 'handled');
      const bot = buildBot();
      await click(bot, `admin_report_detail_${id}_handled_0`);
      expect(datas(lastEdit(bot))).toEqual(['admin_reports_filter_handled_0']);
    });

    it('isi menfess berisi karakter Markdown di-escape (detail tetap bisa dibuka)', async () => {
      const id = await addReport(await addConfession('a_b *tebal* `kode` [x'), REP1, 'spam');
      const bot = buildBot();
      await click(bot, `admin_report_detail_${id}_pending_0`);
      const t = lastEdit(bot).text;
      expect(t).toContain('a\\_b \\*tebal\\* \\`kode\\` \\[x');
    });

    it('isi lebih dari 200 karakter dipotong dengan "..."', async () => {
      const id = await addReport(await addConfession('x'.repeat(300)), REP1, 'spam');
      const bot = buildBot();
      await click(bot, `admin_report_detail_${id}_pending_0`);
      const t = lastEdit(bot).text;
      expect(t).toContain('x'.repeat(200) + '...');
      expect(t).not.toContain('x'.repeat(201));
    });

    it('menfess sudah tidak ada di DB: laporan tetap terbuka dengan keterangan, tanpa tombol hapus', async () => {
      const c = await addConfession();
      const id = await addReport(c, REP1, 'spam');
      await db.query('DELETE FROM confessions WHERE id = ?', [c]);
      const bot = buildBot();
      await click(bot, `admin_report_detail_${id}_pending_0`);
      expect(lastEdit(bot).text).toMatch(/tidak ditemukan di database/);
      expect(lastEdit(bot).text).not.toContain('undefined');
      expect(datas(lastEdit(bot)).some((d) => d.startsWith('admin_report_delete_'))).toBe(false);
    });

    it('menfess tanpa channel_message_id: tanpa tombol hapus', async () => {
      const id = await addReport(await addConfession('x', null, 'failed'), REP1, 'spam');
      const bot = buildBot();
      await click(bot, `admin_report_detail_${id}_pending_0`);
      expect(datas(lastEdit(bot)).some((d) => d.startsWith('admin_report_delete_'))).toBe(false);
    });

    it('laporan tidak ada: pesan dengan tombol kembali', async () => {
      const bot = buildBot();
      await click(bot, 'admin_report_detail_9999_pending_0');
      expect(lastEdit(bot).text).toMatch(/tidak ditemukan/);
      expect(datas(lastEdit(bot))).toContain('admin_reports_filter_pending_0');
    });

    it('laporan yang menfessnya terhapus tetap muncul di daftar & hitungan (LEFT JOIN)', async () => {
      const c = await addConfession();
      await addReport(c, REP1, 'spam');
      await db.query('DELETE FROM confessions WHERE id = ?', [c]);
      const bot = buildBot();
      await click(bot, 'admin_reports_filter_pending_0');
      expect(datas(lastEdit(bot)).filter((d) => d.startsWith('admin_report_detail_'))).toHaveLength(1);
    });
  });

  describe('tandai ditangani / tolak', () => {
    it.each([['handled', /Ditangani/], ['rejected', /Ditolak/]])('%s: status berubah', async (status, label) => {
      const id = await addReport(await addConfession(), REP1, 'spam');
      const bot = buildBot();
      await click(bot, `admin_report_status_${id}_${status}_pending_0`);
      expect(await statusOf(id)).toBe(status);
      expect(lastEdit(bot).text).toMatch(label);
      expect(datas(lastEdit(bot))).toEqual(['admin_reports_filter_pending_0']);
    });

    it('klik ganda: tidak error, status akhir tetap', async () => {
      const id = await addReport(await addConfession(), REP1, 'spam');
      const bot = buildBot();
      await Promise.all([click(bot, `admin_report_status_${id}_handled_pending_0`), click(bot, `admin_report_status_${id}_handled_pending_0`)]);
      expect(await statusOf(id)).toBe('handled');
      expect(bot.errors).toHaveLength(0);
    });

    it('id tidak ada: "tidak ditemukan", bukan sukses palsu', async () => {
      const bot = buildBot();
      await click(bot, 'admin_report_status_9999_handled_pending_0');
      expect(lastEdit(bot).text).toMatch(/tidak ditemukan/);
    });

    it('bukan admin: status tidak berubah', async () => {
      const id = await addReport(await addConfession(), REP1, 'spam');
      const bot = buildBot();
      await click(bot, `admin_report_status_${id}_handled_pending_0`, REP2);
      expect(await statusOf(id)).toBe('pending');
    });
  });

  describe('hapus menfess dari channel', () => {
    it('layar konfirmasi: Ya, Hapus / Batal (kembali ke detail)', async () => {
      const id = await addReport(await addConfession(), REP1, 'spam');
      const bot = buildBot();
      await click(bot, `admin_report_delete_${id}_pending_0`);
      expect(lastEdit(bot).text).toMatch(/Konfirmasi Hapus/);
      expect(datas(lastEdit(bot))).toEqual([`admin_report_delete_confirm_${id}_pending_0`, `admin_report_detail_${id}_pending_0`]);
      expect(bot.callsTo('deleteMessage')).toHaveLength(0);
    });

    it('konfirmasi: pesan channel dihapus, laporan selesai, menfess ditandai deleted, laporan lain atas menfess sama ikut selesai', async () => {
      const c = await addConfession('buruk', 7001);
      const other = await addConfession('baik', 7002);
      const id = await addReport(c, REP1, 'spam');
      const sibling = await addReport(c, REP2, 'sara');
      const unrelated = await addReport(other, REP2, 'other');
      const bot = buildBot();
      await click(bot, `admin_report_delete_confirm_${id}_pending_0`);

      const del = bot.callsTo('deleteMessage');
      expect(del).toHaveLength(1);
      expect(same(del[0].payload.chat_id, CHANNEL)).toBe(true);
      expect(del[0].payload.message_id).toBe(7001);
      expect(await statusOf(id)).toBe('handled');
      expect(await statusOf(sibling)).toBe('handled');
      expect(await statusOf(unrelated)).toBe('pending');
      expect((await q('SELECT status FROM confessions WHERE id = ?', [c]))[0].status).toBe('deleted');
      expect((await q('SELECT status FROM confessions WHERE id = ?', [other]))[0].status).toBe('published');
      expect(lastEdit(bot).text).toMatch(/berhasil dihapus/);
    });

    it('menfess yang dihapus tidak muncul lagi di "Lihat Menfess" milik penulis', async () => {
      const c = await addConfession('buruk', 7001);
      await addConfession('baik', 7002);
      const id = await addReport(c, REP1, 'spam');
      const bot = buildBot();
      await click(bot, `admin_report_delete_confirm_${id}_pending_0`);
      bot.resetCalls();
      await click(bot, 'btn_view', AUTHOR);
      const t = bot.calls.filter((x) => x.method === 'sendMessage' || x.method === 'editMessageText').at(-1).payload.text;
      expect(t).toContain('7002');
      expect(t).not.toMatch(/\/7001\b/);
    });

    it('Telegram menolak penghapusan (sudah terhapus): peringatan, laporan tetap selesai, menfess tidak diubah', async () => {
      const c = await addConfession('buruk', 7001);
      const id = await addReport(c, REP1, 'spam');
      const sibling = await addReport(c, REP2, 'sara');
      const bot = buildBot({ responses: { deleteMessage: () => { throw new Error('Bad Request: message to delete not found'); } } });
      await click(bot, `admin_report_delete_confirm_${id}_pending_0`);
      expect(lastEdit(bot).text).toMatch(/Gagal menghapus/);
      expect(await statusOf(id)).toBe('handled');
      expect(await statusOf(sibling)).toBe('pending');
      expect((await q('SELECT status FROM confessions WHERE id = ?', [c]))[0].status).toBe('published');
    });

    it('callback konfirmasi dipaksa untuk menfess tanpa channel_message_id: tidak memanggil deleteMessage', async () => {
      const id = await addReport(await addConfession('x', null, 'failed'), REP1, 'spam');
      const bot = buildBot();
      await click(bot, `admin_report_delete_confirm_${id}_pending_0`);
      expect(bot.callsTo('deleteMessage')).toHaveLength(0);
      expect(lastEdit(bot).text).toMatch(/Gagal menghapus/);
    });

    it('laporan tidak ada: tidak ada penghapusan', async () => {
      const bot = buildBot();
      await click(bot, 'admin_report_delete_confirm_9999_pending_0');
      expect(bot.callsTo('deleteMessage')).toHaveLength(0);
      expect(lastEdit(bot).text).toMatch(/tidak ditemukan/);
    });

    it('bukan admin tidak bisa menghapus menfess orang lain', async () => {
      const id = await addReport(await addConfession(), REP1, 'spam');
      const bot = buildBot();
      await click(bot, `admin_report_delete_confirm_${id}_pending_0`, REP2);
      expect(bot.callsTo('deleteMessage')).toHaveLength(0);
      expect(await statusOf(id)).toBe('pending');
    });
  });

  describe('halaman web /admin/reports', () => {
    function app(authed = true) {
      const a = express();
      a.use(expressLayouts);
      a.set('layout', 'layout');
      a.set('view engine', 'ejs');
      a.set('views', path.resolve('./views'));
      a.use(session({ secret: 't', resave: false, saveUninitialized: true }));
      if (authed) a.use((req, _res, next) => { req.session.adminAuthed = true; req.session.adminUsername = 'admin'; next(); });
      a.use('/admin', adminRouter);
      return a;
    }

    it('tanpa login: redirect ke /admin/login', async () => {
      const res = await request(app(false)).get('/admin/reports');
      expect(res.status).toBe(302);
      expect(res.headers.location).toBe('/admin/login');
    });

    it('login: menampilkan ringkasan dan baris laporan (termasuk yang menfessnya terhapus)', async () => {
      const c = await addConfession();
      await addReport(c, REP1, 'spam');
      const gone = await addConfession('hilang', 7002);
      await addReport(gone, REP2, 'sara');
      await db.query('DELETE FROM confessions WHERE id = ?', [gone]);
      const res = await request(app()).get('/admin/reports');
      expect(res.status).toBe(200);
      expect(res.text).toContain('spam');
      expect(res.text).toContain('sara');
      expect(res.text).toContain(String(REP1));
      expect(res.text).toMatch(/Pending/);
    });

    it('kosong: "Belum ada laporan"', async () => {
      const res = await request(app()).get('/admin/reports');
      expect(res.status).toBe(200);
      expect(res.text).toContain('Belum ada laporan');
    });

    it('halaman di luar jangkauan / negatif: tidak error', async () => {
      expect((await request(app()).get('/admin/reports?page=99')).status).toBe(200);
      expect((await request(app()).get('/admin/reports?page=-3')).status).toBe(200);
      expect((await request(app()).get('/admin/reports?page=abc')).status).toBe(200);
    });
  });
});

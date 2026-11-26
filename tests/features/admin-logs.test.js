// Log aktivitas: halaman web /admin/logs (tab Masalah, tab Semua log, detail masalah, tandai selesai).
// createApp asli: login bcrypt + CSRF + sesi MySQL.
import bcrypt from 'bcrypt';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { loginLimiter } from '../../src/routes/admin.js';
import * as LogRepo from '../../src/repositories/log.repo.js';
import { configureLogger, resetLogger } from '../../src/services/logger.js';
import { createTestBot } from '../helpers/bot.js';
import { resetDb, closeDb } from '../helpers/db.js';

const PASSWORD = 'rahasia-banget';
const HASH = bcrypt.hashSync(PASSWORD, 4);
const realHash = process.env.ADMIN_PASSWORD_HASH;
const csrfOf = (html) => /name="_csrf" value="([^"]+)"/.exec(html)?.[1];
const FP1 = 'aaaaaaaaaaaaaaaa';
const FP2 = 'bbbbbbbbbbbbbbbb';
// 2026-11-26 01:15 UTC = 08.15 WIB
const T = Date.UTC(2026, 10, 26, 1, 15);
const DAY = 24 * 60 * 60 * 1000;

async function loggedIn() {
  const agent = request.agent(createApp({ bot: createTestBot() }));
  const page = await agent.get('/admin/login');
  const res = await agent.post('/admin/login').type('form')
    .send({ username: process.env.ADMIN_USERNAME, password: PASSWORD, _csrf: csrfOf(page.text) });
  expect(res.status).toBe(302);
  return agent;
}

async function seed() {
  const base = { source: 'bot', count: 1, lastStack: null, lastAlertAt: null };
  await LogRepo.upsertIssues([
    { ...base, fingerprint: FP1, level: 'error', title: 'Cannot read properties of undefined', count: 37, firstSeen: T - 6 * DAY, lastSeen: T, lastStack: 'TypeError: Cannot read\n    at f (src/a.js:1:1)' },
    { ...base, fingerprint: FP2, level: 'warn', title: 'Masalah lama yang sudah beres', firstSeen: T - DAY, lastSeen: T - DAY },
  ]);
  await LogRepo.setIssueStatus(FP2, 'resolved', T);
  await LogRepo.insertLogs([
    { ts: T, level: 'error', source: 'bot', message: 'Cannot read properties of undefined', context: '{"updateId":5}', stack: 'TypeError: Cannot read', fingerprint: FP1 },
    { ts: T - 1000, level: 'info', source: 'admin', message: 'Login <script>alert(1)</script> berhasil', context: null, stack: null, fingerprint: null },
    { ts: T - 2 * DAY, level: 'warn', source: 'console', message: 'diskon 50%_ lama', context: null, stack: null, fingerprint: FP2 },
  ]);
}

describe('panel admin web: /admin/logs', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env.ADMIN_PASSWORD_HASH = HASH;
    loginLimiter.clear();
    await resetDb(['app_logs', 'app_log_issues', 'bot_sessions']);
    await seed();
  });
  afterEach(() => {
    resetLogger();
    vi.restoreAllMocks();
    process.env.ADMIN_PASSWORD_HASH = realHash;
  });
  afterAll(closeDb);

  it('tanpa login: redirect ke /admin/login', async () => {
    const res = await request(createApp({ bot: createTestBot() })).get('/admin/logs');
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe('/admin/login');
  });

  it('menu navigasi memuat Logs', async () => {
    const agent = await loggedIn();
    const res = await agent.get('/admin');
    expect(res.text).toContain('href="/admin/logs"');
  });

  it('tab masalah: judul, jumlah, waktu WIB; status resolved tersaring', async () => {
    const agent = await loggedIn();
    const res = await agent.get('/admin/logs');
    expect(res.status).toBe(200);
    expect(res.text).toContain('Cannot read properties of undefined');
    expect(res.text).toContain('37');
    expect(res.text).toContain('08.15 WIB');
    expect(res.text).toContain(`/admin/logs/issues/${FP1}`);
    expect(res.text).not.toContain('Masalah lama yang sudah beres');
    expect(res.text).toMatch(/Masalah \(1 terbuka\)/);

    const resolved = await agent.get('/admin/logs?status=resolved');
    expect(resolved.text).toContain('Masalah lama yang sudah beres');
    expect(resolved.text).not.toContain(`/admin/logs/issues/${FP1}`);
    const warnOnly = await agent.get('/admin/logs?status=all&level=warn');
    expect(warnOnly.text).toContain('Masalah lama yang sudah beres');
    expect(warnOnly.text).not.toContain(`/admin/logs/issues/${FP1}`);
  });

  it('semua log: filter tingkat/source/q; HTML di pesan di-escape', async () => {
    const agent = await loggedIn();
    const all = await agent.get('/admin/logs?tab=all');
    expect(all.status).toBe(200);
    expect(all.text).toContain('Login &lt;script&gt;alert(1)&lt;/script&gt; berhasil');
    expect(all.text).not.toContain('<script>alert(1)</script>');
    expect(all.text).toContain('{&#34;updateId&#34;:5}');

    const warnUp = await agent.get('/admin/logs?tab=all&level=warn');
    expect(warnUp.text).not.toContain('Login &lt;script&gt;');
    expect(warnUp.text).toContain('diskon 50%_ lama');

    const bySource = await agent.get('/admin/logs?tab=all&source=admin');
    expect(bySource.text).toContain('Login &lt;script&gt;');
    expect(bySource.text).not.toContain('diskon 50%_ lama');

    const byText = await agent.get(`/admin/logs?tab=all&q=${encodeURIComponent('50%_')}`);
    expect(byText.text).toContain('diskon 50%_ lama');
    expect(byText.text).not.toContain('Login &lt;script&gt;');
  });

  it('semua log: filter tanggal WIB', async () => {
    const agent = await loggedIn();
    const res = await agent.get('/admin/logs?tab=all&from=2026-11-26&to=2026-11-26');
    expect(res.text).toContain('Login &lt;script&gt;');
    expect(res.text).not.toContain('diskon 50%_ lama');
  });

  it('detail masalah: stack + kejadian; tandai selesai mengubah status + membersihkan jendela peringatan', async () => {
    const alerter = { notify: vi.fn(), clear: vi.fn() };
    configureLogger({ alerter });
    const agent = await loggedIn();
    const res = await agent.get(`/admin/logs/issues/${FP1}`);
    expect(res.status).toBe(200);
    expect(res.text).toContain('TypeError: Cannot read');
    expect(res.text).toContain('{&#34;updateId&#34;:5}');
    const token = csrfOf(res.text);
    expect(token).toBeTruthy();

    const post = await agent.post(`/admin/logs/issues/${FP1}/status`).type('form').send({ status: 'resolved', _csrf: token });
    expect(post.status).toBe(302);
    expect(post.headers.location).toBe(`/admin/logs/issues/${FP1}`);
    expect((await LogRepo.getIssue(FP1)).status).toBe('resolved');
    expect(alerter.clear).toHaveBeenCalledWith(FP1);

    const reopen = await agent.post(`/admin/logs/issues/${FP1}/status`).type('form').send({ status: 'open', _csrf: token });
    expect(reopen.status).toBe(302);
    expect((await LogRepo.getIssue(FP1)).status).toBe('open');
  });

  it('tandai selesai tanpa CSRF: 403, status tidak berubah', async () => {
    const agent = await loggedIn();
    const res = await agent.post(`/admin/logs/issues/${FP1}/status`).type('form').send({ status: 'resolved' });
    expect(res.status).toBe(403);
    expect((await LogRepo.getIssue(FP1)).status).toBe('open');
  });

  it('filter aneh tidak 500', async () => {
    const agent = await loggedIn();
    const urls = [
      `/admin/logs?tab=all&q=${encodeURIComponent("%_'\\")}`,
      '/admin/logs?tab=all&from=bukan-tanggal&to=2026-13-45',
      '/admin/logs?tab=all&page=99999',
      '/admin/logs?tab=all&page=99999999999999999999',
      '/admin/logs?page=99999999999999999999',
      '/admin/logs?page=-3&status=ngawur&level=ngawur',
      '/admin/logs?tab=all&level=ngawur&source=%3Cx%3E',
    ];
    for (const url of urls) {
      const res = await agent.get(url);
      expect(res.status, url).toBe(200);
    }
    expect((await agent.get('/admin/logs/issues/XYZ')).status).toBe(404);
    expect((await agent.get('/admin/logs/issues/cccccccccccccccc')).status).toBe(404);
    const token = csrfOf((await agent.get(`/admin/logs/issues/${FP1}`)).text);
    expect((await agent.post('/admin/logs/issues/XYZ/status').type('form').send({ status: 'resolved', _csrf: token })).status).toBe(404);
    expect((await agent.post(`/admin/logs/issues/${FP1}/status`).type('form').send({ status: 'hapus', _csrf: token })).status).toBe(400);
  });
});

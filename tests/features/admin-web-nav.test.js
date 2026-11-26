// Panel admin web: setiap tautan /admin/... di navigasi dan dashboard harus menuju halaman yang ada (bukan 404).
import path from 'node:path';
import express from 'express';
import session from 'express-session';
import expressLayouts from 'express-ejs-layouts';
import request from 'supertest';
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import adminRouter from '../../src/routes/admin.js';
import { resetDb, closeDb, seedUser } from '../helpers/db.js';

const TABLES = ['users', 'confessions', 'reports', 'donations', 'bot_config', 'user_bans', 'dagetan'];

function app() {
  const a = express();
  a.use(expressLayouts);
  a.set('layout', 'layout');
  a.set('view engine', 'ejs');
  a.set('views', path.resolve('./views'));
  a.use(session({ secret: 't', resave: false, saveUninitialized: true }));
  // server.js mengisi res.locals.csrfToken lewat csurf; di sini cukup nilai tiruan agar form pada view dapat dirender.
  a.use((req, res, next) => { req.session.adminAuthed = true; req.session.adminUsername = 'admin'; res.locals.csrfToken = 'test-token'; next(); });
  a.use('/admin', adminRouter);
  return a;
}
const hrefs = (html) => [...new Set([...html.matchAll(/href="(\/admin[^"#?]*)"/g)].map((m) => m[1]))].filter((h) => h !== '/admin/logout');

describe('panel admin web: navigasi', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
    await seedUser({ telegram_id: 111111, username: 'u' });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  it('dashboard memuat tautan navigasi, dan tidak lagi ke halaman yang belum ada', async () => {
    const res = await request(app()).get('/admin');
    expect(res.status).toBe(200);
    const links = hrefs(res.text);
    expect(links.length).toBeGreaterThanOrEqual(6);
    for (const gone of ['/admin/broadcast', '/admin/blacklist']) expect(links).not.toContain(gone);
    expect(links).toContain('/admin/logs'); // log aktivitas (app_logs)
  });

  it('setiap tautan /admin/... di dashboard menghasilkan halaman (bukan 404)', async () => {
    const links = hrefs((await request(app()).get('/admin')).text);
    for (const href of links) {
      const res = await request(app()).get(href);
      expect(res.status, `GET ${href}`).not.toBe(404);
      expect(res.status, `GET ${href}`).toBeLessThan(500);
    }
  });
});

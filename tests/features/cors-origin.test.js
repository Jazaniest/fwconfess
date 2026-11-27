// CORS: panel admin di domainnya sendiri harus selalu bisa dipakai. Browser mengirim header Origin pada POST form
// yang sama-origin (login admin); dulu Origin dicocokkan PERSIS dengan APP_URL, sehingga APP_URL kosong atau
// berakhiran "/" membuat login dijawab 403 "Forbidden" (terjadi di hosting 2026-11-27).
import session from 'express-session';
import request from 'supertest';
import { describe, it, expect } from 'vitest';
import { createApp, isAllowedOrigin } from '../../src/app.js';
import { createTestBot } from '../helpers/bot.js';

const app = (env) => createApp({ bot: createTestBot(), env: { ...process.env, ...env }, sessionStore: new session.MemoryStore() });

describe('isAllowedOrigin', () => {
  it('origin sama dengan host request: diizinkan walau APP_URL kosong', () => {
    expect(isAllowedOrigin('https://bot.contoh.id', {}, 'bot.contoh.id')).toBe(true);
    expect(isAllowedOrigin('https://lain.contoh.id', {}, 'bot.contoh.id')).toBe(false);
  });

  it('APP_URL dengan "/" di akhir tetap cocok', () => {
    expect(isAllowedOrigin('https://app.contoh.id', { APP_URL: 'https://app.contoh.id/' })).toBe(true);
    expect(isAllowedOrigin('https://app.contoh.id', { APP_URL: 'https://app.contoh.id//' })).toBe(true);
  });

  it('origin rusak tidak melempar dan tidak lolos', () => {
    expect(isAllowedOrigin('bukan url', {}, 'bot.contoh.id')).toBe(false);
    expect(isAllowedOrigin('null', {}, 'bot.contoh.id')).toBe(false);
  });
});

describe('CORS pada request sungguhan', () => {
  it('login admin sama-origin: tidak ditolak CORS (APP_URL kosong)', async () => {
    const res = await request(app({ APP_URL: '' }))
      .post('/admin/login').set('Host', 'bot.contoh.id').set('Origin', 'https://bot.contoh.id').type('form').send({});
    // Tanpa token CSRF jawabannya "Form tampered with" (CSRF), BUKAN "Forbidden" (CORS).
    expect(res.text).not.toBe('Forbidden');
  });

  it('APP_URL berakhiran "/": origin tanpa "/" tetap diterima', async () => {
    const res = await request(app({ APP_URL: 'https://bot.contoh.id/' }))
      .get('/').set('Host', 'proxy.internal').set('Origin', 'https://bot.contoh.id');
    expect(res.status).toBe(200);
  });

  it('origin asing tetap ditolak 403', async () => {
    const res = await request(app({ APP_URL: 'https://bot.contoh.id' }))
      .get('/').set('Host', 'bot.contoh.id').set('Origin', 'https://jahat.example');
    expect(res.status).toBe(403);
    expect(res.text).toBe('Forbidden');
  });
});

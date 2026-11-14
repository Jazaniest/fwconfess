// Dijalankan sebelum setiap file test (lihat vitest.config.js).
// PENTING: env dummy di sini harus dipasang SEBELUM src/* diimpor, karena
// dotenv tidak menimpa variabel yang sudah ada -> token/ID asli di .env tidak terpakai.
import { beforeAll, afterEach, afterAll } from 'vitest';
import nock from 'nock';

process.env.NODE_ENV = 'test';
process.env.BOT_TOKEN = '123456:TEST-TOKEN';
process.env.TARGET_CHANNEL_ID = '-1001000000001';
process.env.DISCUSSION_GROUP_ID = '-1001000000002';
process.env.ADMIN_ID = '999000';
process.env.ADMIN_USERNAME = 'test_admin';
process.env.TRAKTEER_URL = 'https://trakteer.example.test/tip';
process.env.TRAKTEER_WEBHOOK_SECRET = 'test-webhook-secret';
process.env.AD_WEBSITE_URL = 'https://ads.example.test';
process.env.AD_CALLBACK_SECRET = 'test-ad-secret';
process.env.SESSION_SECRET = 'test-session-secret';
process.env.DB_NAME = 'menfess_bot_test';
process.env.MEMBERSHIP_CACHE_TTL_MS = '0'; // cache keanggotaan mati di test (test cache menyetel sendiri)
delete process.env.BOT_WEBHOOK_URL;

// Blokir semua HTTP keluar yang tidak di-mock (nock). Loopback tetap boleh
// untuk supertest. MySQL memakai TCP biasa, bukan HTTP, jadi tidak terpengaruh.
beforeAll(() => {
  nock.disableNetConnect();
  nock.enableNetConnect(/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/);
});

afterEach(() => {
  nock.cleanAll();
});

afterAll(() => {
  nock.enableNetConnect();
});

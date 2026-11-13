# FWB-CONFESS (bot menfess Telegram)

## Menjalankan
- Install: `npm install`; salin `.env` (BOT_TOKEN, DB_HOST/PORT/USER/PASSWORD/NAME, TARGET_CHANNEL_ID, DISCUSSION_GROUP_ID, TRAKTEER_URL, TRAKTEER_WEBHOOK_SECRET, SESSION_SECRET, ADMIN_USERNAME, BOT_WEBHOOK_URL).
- Jalankan: `npm start` (= `node server.js`; Express + bot Telegraf, polling via `startBot()` di `src/bot.js`; mode webhook butuh BOT_WEBHOOK_URL).
- Skema DB: `tests/schema.sql` + `migrations/*.sql` (MySQL, mysql2).

## Test
- `npm test` (= `vitest --run`); `npm run test:cov` (coverage v8, laporan di `coverage/`). Config: `vitest.config.js`.
- DB test: MySQL lokal `menfess_bot_test` (NODE_ENV=test; wajib sudah ada). Skema otomatis diterapkan sekali sebelum test (`tests/global-setup.js` -> `applySchema()`): `tests/schema.sql` + `tests/schema.missing.sql` (INFERRED dari kode, belum diverifikasi). `migrations/` TIDAK dimuat. File test berjalan berurutan.
- `tests/setup.js`: env dummy (BOT_TOKEN dll., menimpa .env) + blokir semua HTTP keluar (nock; loopback boleh).
- Helper di `tests/helpers/`: `bot.js` (`createTestBot()` -> `bot.calls`/`bot.callsTo(m)`, `sendUpdate(bot, update)`), `updates.js` (`textMessage`, `command`, `callbackQuery`), `db.js` (`applySchema`, `resetDb([tabel])`, `seedUser`, `closeDb`; menolak DB_HOST non-lokal), `http.js` (`mockApi(url)` nock).
- Contoh: `tests/features/start-rules.test.js` (sederhana), `tests/features/confess.test.js` (alur penuh + DB). Test fitur taruh di `tests/features/`.
- Lint: `npx eslint .` (hasil lama di `lint.txt`; abaikan `.claude/worktrees/**`).

## Struktur
- `server.js` entry: Express, CSRF, route `/admin` (panel web EJS di `views/`), `/payment/webhook`, `/webhook/iklan-selesai`.
- `src/bot.js` rakit bot: middleware (session, maintenance, ban, badge) -> command -> cron (node-schedule).
- `src/commands/*` registrasi command/action Telegraf; `src/handlers/*` logika per fitur (admin, chat, comment, report, showme, donasi, daget).
- `src/repositories/*` akses SQL; `src/services/*` db pool, config, referral; `src/middleware/*`; `src/jobs/*`; `src/routes/*`; `src/utils/*`.
- `docs/` spesifikasi fitur; `.claude/worktrees/` = salinan lama, JANGAN diedit.

## Library utama
telegraf 4, express 5, mysql2, node-schedule, ejs + express-ejs-layouts, express-session, csurf, bcrypt, date-fns, vitest.

## Konvensi
- ESM (`"type": "module"`), impor dengan ekstensi `.js`.
- Pola modul: `export default function xCommand(bot, ...)` yang mendaftarkan handler, dipanggil dari `src/bot.js`.
- SQL hanya di `src/repositories/`; handler memanggil repo, bukan pool langsung.
- Teks UI bahasa Indonesia; callback_data snake_case (`admin_*`, `daget_*`).
- Handler `bot.on('text')` berantai dengan `next()`; urutan registrasi penting.

## Aturan handoff
Baca STATUS.md dulu. Kerjakan satu fitur per sesi. Update STATUS.md sebelum selesai. Maks 3 percobaan perbaikan, lalu tandai blocked.

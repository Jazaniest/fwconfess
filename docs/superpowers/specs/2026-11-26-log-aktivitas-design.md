# Desain: log aktivitas bertingkat (ala Sentry, tanpa layanan luar)

Tanggal: 2026-11-26. Status: draf, menunggu persetujuan pemilik.

## 1. Maksud

Pemilik ingin tahu kapan dan di mana bot/server rusak tanpa layanan luar. Sekarang ±150 `console.error`/`console.warn`
tersebar di 40 file: tidak bertingkat, tidak tersimpan, hilang saat restart, dan tidak ada yang memberi tahu admin.
Hasil yang diinginkan: satu catatan terpusat yang tersimpan di MySQL, dilihat di panel web admin, error yang sama
dikelompokkan, dan admin diberi tahu lewat Telegram untuk kejadian gawat.

## 2. Keputusan pemilik (dari diskusi)

- **Cakupan "semua aktivitas" = opsi A**: kejadian sistem dan bisnis penting + semua error. Setiap update user TIDAK
  dicatat secara default; ada tingkat `debug` per update yang mati secara default dan dinyalakan lewat `LOG_LEVEL=debug`.
- **Tempat melihat = opsi 1**: halaman web `/admin/logs` (daftar log + pengelompokan "Masalah") dan peringatan Telegram
  ke admin hanya untuk `error`/`fatal`, dibatasi. Tidak ada tampilan log di panel admin bot.
- **Retensi**: `debug`/`info`/`warn` 14 hari, `error`/`fatal` 90 hari; pembersihan job harian.
- **`unhandledRejection`**: dicatat `error`, bot tetap berjalan. `uncaughtException` tetap mematikan proses.
- **Cara membangun = pendekatan C** (diserahkan ke builder, dipilih builder): lihat bagian 4.

## 3. Tujuan, bukan-tujuan, anti-tujuan

Tujuan:
- Logger terpusat `src/services/logger.js` dengan 5 tingkat; error yang lolos tertangkap otomatis.
- Penyimpanan di MySQL tanpa memperlambat bot dan tanpa membuat bot ikut crash bila DB log gagal.
- Halaman web untuk mencari log dan melihat masalah terkelompok; peringatan Telegram yang tidak membanjiri.
- Rahasia disamarkan di semua keluaran (DB, konsol, Telegram).

Bukan tujuan (sekarang):
- Mengganti semua `console.*` di 40 file. Panggilan lama ditangkap lewat pembungkus global; pemindahan bertahap nanti.
- Menangkap `console.log` (71 panggilan, kebanyakan pesan start). Kejadian `info` ditulis eksplisit di titik kunci.
- Tampilan log di bot Telegram, ekspor, grafik, notifikasi selain Telegram.
- Log `info` di `src/routes/payment.js` dan `src/services/referral.service.js` selama sesi lain masih memperbaikinya
  (lihat 6.6).

Anti-tujuan (gagal walau "jalan"):
- Bot terasa lebih lambat, atau satu update menunggu INSERT log.
- Bot crash / berhenti menjawab karena tabel log hilang, DB penuh, atau Telegram menolak peringatan.
- Token/secret muncul di DB, konsol, atau Telegram.
- Log yang bisa dibaca selain admin menghubungkan pengirim dengan menfess anonimnya; isi menfess tersimpan di log.
- Admin dibanjiri ratusan pesan Telegram untuk error berulang.

## 4. Pendekatan

| | Pendekatan | Untung | Rugi |
|---|---|---|---|
| A | Bungkus `console.error`/`console.warn` global saja | Nol perubahan di 40 file | Konteks hanya teks; tingkat ditebak |
| B | Ganti semua panggilan ke `logger.*` | Data paling rapi | 40 file sekaligus; bentrok dengan sesi yang mengubah `payment.js`/`referral.service.js` |
| **C (dipilih)** | Pembungkus global sebagai jaring pengaman + `logger.*` terstruktur di titik utama | Cakupan penuh hari ini, data rapi di titik penting, perubahan kecil | Panggilan lama tetap berupa teks sampai dipindah |

Penulisan DB untuk semua pendekatan: antrean di memori, dikirim berkelompok (bagian 6.3).

## 5. Tingkat log (kapan dipakai)

| Tingkat | Kapan | Contoh | Disimpan | Peringatan Telegram |
|---|---|---|---|---|
| `debug` | Detail diagnosis, hanya bila `LOG_LEVEL=debug` | satu baris per update: jenis update, durasi | hanya bila `LOG_LEVEL=debug` | tidak |
| `info` | Kejadian normal yang penting | bot start (mode), server listen, shutdown, job cron selesai (+jumlah), menfess terbit (id menfess), aksi admin web | ya | tidak |
| `warn` | Tak terduga tapi tertangani; fitur menurun | Telegram gagal kirim ke satu user, antrean user penuh, login admin gagal, semua `console.warn` lama | ya, dikelompokkan | tidak |
| `error` | Operasi untuk satu user/request gagal | handler bot melempar, error tak tertangani Express, `unhandledRejection`, semua `console.error` lama | ya, dikelompokkan | ya (dibatasi) |
| `fatal` | Proses tidak bisa lanjut / harus berhenti | `uncaughtException`, start gagal (`main()` melempar), polling berhenti | ya, dikelompokkan | ya, segera |

`LOG_LEVEL` (opsional, bawaan `info`): tingkat minimum yang diproses (konsol + DB). Nilai tak dikenal = `info` +
peringatan di `env:check`.

## 6. Rancangan

### 6.1 Modul

- `src/services/logger.js`: API `logger.debug|info|warn|error|fatal(message, context?)`. `context` boleh berisi
  `err` (Error), `source` (bawaan `app`), dan field lain. Fungsi tambahan: `configureLogger({ level, sink, alerter })`,
  `flushLogs(timeoutMs)`, `installConsoleCapture()`, `installProcessHandlers({ proc, exit })`. Tanpa konfigurasi
  (mis. di test fitur lain), logger hanya mencetak ke konsol: tidak menyentuh DB, tidak membuat timer.
- `src/services/log-redact.js` (boleh digabung ke logger): penyamaran (6.4).
- `src/services/log-writer.js`: antrean + flush berkelompok ke repo (6.3).
- `src/services/log-alert.js`: peringatan Telegram + pembatasan (6.5).
- `src/repositories/log.repo.js`: semua SQL log (aturan proyek: SQL hanya di repositories).
- `src/jobs/log-cleanup.js`: retensi.
- `src/routes/admin.js` + `views/logs.ejs`, `views/log-issue.ejs`: tampilan web.
- `installLogging({ bot, env })` (di logger.js atau file sendiri) dipanggil dari `main()` di `server.js`: memasang writer
  DB, alerter, pembungkus console, dan handler proses. Hanya `main()` yang memasangnya, jadi suite test lain tidak berubah.

### 6.2 Penyimpanan

Tabel `app_logs` (satu baris per kejadian):
- `id` BIGINT AUTO_INCREMENT PK
- `ts` BIGINT NOT NULL (epoch ms; menghindari masalah zona waktu server C1; ditampilkan dalam WIB)
- `level` VARCHAR(5) NOT NULL
- `source` VARCHAR(20) NOT NULL (`bot`, `http`, `process`, `job`, `console`, `admin`, `app`)
- `message` VARCHAR(1000) NOT NULL (dipotong)
- `context` TEXT NULL (JSON, dipotong 8 KB)
- `stack` TEXT NULL (dipotong 8 KB)
- `fingerprint` CHAR(16) NULL (hanya `warn` ke atas)
- index: `(ts)`, `(level, ts)`, `(fingerprint, ts)`

Tabel `app_log_issues` (satu baris per masalah terkelompok, `warn`/`error`/`fatal`):
- `fingerprint` CHAR(16) PK, `level` VARCHAR(5) (tingkat tertinggi yang pernah terlihat), `source`, `title` VARCHAR(255),
  `count` INT, `first_seen` BIGINT, `last_seen` BIGINT, `last_stack` TEXT NULL, `status` VARCHAR(10) bawaan `open`
  (`open`/`resolved`), `resolved_at` BIGINT NULL, `last_alert_at` BIGINT NULL (6.5).
- Upsert per flush: `count += n`, `last_seen`, `last_stack`, `level` dinaikkan bila lebih tinggi. Masalah `resolved`
  yang terjadi lagi dibuka kembali (`status='open'`, seperti "regresi" Sentry) dan dianggap baru untuk peringatan.

Tabel baru ditambahkan di tiga tempat: `src/db/schema-spec.js` (untuk `db:sync`), `tests/schema.missing.sql`, dan
`migrations/005_add_app_logs.sql`. Tanpa FK ke `users`.

Fingerprint: 16 karakter pertama SHA-1 dari `level kelompok + source + nama error + pesan dinormalisasi + frame stack
pertama milik aplikasi (path file relatif + nama fungsi, tanpa nomor baris)`. Normalisasi pesan: angka -> `N`, hex/uuid
panjang -> `X`, isi tanda kutip -> `"…"`. Akibatnya "Gagal kirim DM ke 123" dan "...ke 456" menjadi satu masalah.
`warn` dan `error`/`fatal` dari tempat yang sama adalah masalah berbeda.

### 6.3 Penulisan tanpa memperlambat bot

- `logger.*` sinkron dan murah: format, samarkan, cetak ke konsol (fungsi console ASLI), lalu masukkan ke antrean.
  Tidak pernah melempar (semua kerja dibungkus try/catch; gagal = cetak ke konsol asli).
- Writer: flush tiap 2 detik (timer `unref`) atau saat antrean mencapai 50 baris; satu INSERT multi-baris + upsert
  masalah. Hanya satu flush berjalan pada satu waktu.
- Antrean maksimal 1000 baris; bila penuh, baris paling lama dibuang dan dihitung; jumlahnya dicetak ke konsol
  (paling sering 1x per menit).
- Flush gagal (tabel hilang, DB mati): batch dibuang (sudah tercetak di konsol), peringatan ke konsol asli paling sering
  1x per menit. Kegagalan writer tidak pernah dicatat lewat logger (mencegah putaran).
- `flushLogs(2000)` dipanggil di shutdown (langkah baru di `createGracefulShutdown` sebelum DB ditutup) dan sebelum
  keluar karena `fatal`.

### 6.4 Penyamaran rahasia dan anonimitas

Penyamaran diterapkan ke `message`, `stack`, dan `context` sebelum dicetak, disimpan, atau dikirim:
- Nilai persis dari env `BOT_TOKEN`, `TRAKTEER_WEBHOOK_SECRET`, `SESSION_SECRET`, `DB_PASSWORD`, `AD_CALLBACK_SECRET`,
  `ADMIN_PASSWORD_HASH`, `ADMIN_PASSWORD` -> `[REDACTED:NAMA]` (hanya nilai sepanjang ≥ 6 karakter, agar nilai pendek
  tidak merusak teks biasa).
- Pola: token bot Telegram `\d{6,}:[A-Za-z0-9_-]{30,}` (termasuk di URL `api.telegram.org/bot<token>/`), path webhook
  `/telegraf/<hex>` -> `/telegraf/[REDACTED]`.
- Key di `context` (rekursif, kedalaman ≤ 5) yang cocok `/token|secret|password|passwd|cookie|authorization|hash|csrf/i`
  -> `[REDACTED]`.

Anonimitas:
- Log DB hanya bisa dibaca lewat `/admin/logs` (login admin web). Panel web yang sama sudah menampilkan pengirim menfess
  di halaman Confessions, jadi admin tidak mendapat akses baru.
- Isi menfess/pesan user tidak pernah dimasukkan ke log: context update hanya berisi `updateId`, jenis update
  (`message(text)`, `callback_query(<data ≤30 karakter>)`), `chatType`, dan `userId`. Teks pesan tidak disimpan.
- Log `info` "menfess terbit" hanya memuat `confessionId` dan id pesan channel, TANPA id pengirim.
- Peringatan Telegram tidak memuat context (tidak ada `userId`): hanya tingkat, source, judul (sudah disamarkan),
  jumlah kejadian, dan tautan ke detail di web.
- `userId` tetap boleh ada di context error (untuk diagnosis oleh admin), dan ikut tercetak ke konsol server.

### 6.5 Peringatan Telegram

- Tujuan: `ADMIN_ID`, teks polos (tanpa `parse_mode`), lewat `bot.telegram.sendMessage`. Tidak menunggu (fire-and-forget).
- Hanya `error` dan `fatal`. Bisa dimatikan dengan `LOG_ALERTS=0`.
- Keputusan peringatan dibuat di memori, saat `logger.*` dipanggil (tidak menunggu flush DB), sehingga tetap jalan
  ketika DB mati. Bot berjalan sebagai SATU proses (polling Telegram tidak bisa dijalankan ganda), jadi batas di memori
  berlaku untuk seluruh bot. [keputusan builder]
- Pembatasan per fingerprint: kejadian pertama dikirim segera; kejadian berikutnya dalam 10 menit tidak dikirim tetapi
  dihitung; kejadian pertama setelah 10 menit dikirim dengan "(+N kali sejak peringatan terakhir)". Tanpa timer: bila
  error berhenti terjadi, hitungan sisa hanya terlihat di web. "Kejadian" di pesan = hitungan sejak proses start.
- Bertahan saat restart (mencegah banjir pada crash berulang): kolom `app_log_issues.last_alert_at` diisi writer saat
  flush; `installLogging()` membaca `last_alert_at` masalah terbuka sekali saat start untuk mengisi jendela 10 menit.
  DB mati saat start = mulai kosong. [keputusan builder]
- Masalah dibuka kembali: menandai "selesai" di web juga menghapus jendela peringatan fingerprint itu di memori,
  sehingga kejadian berikutnya langsung diperingatkan. [keputusan builder]
- Batas global: maksimal 20 peringatan per jam; peringatan ke-21 diganti satu pesan "Peringatan dibisukan sampai
  HH.MM; lihat /admin/logs". `fatal` mengabaikan pembatasan per fingerprint tetapi tetap ikut batas global.
- Contoh:
  ```
  🔴 ERROR · bot
  Cannot read properties of undefined (reading 'id')
  Kejadian: 3 (+2 sejak peringatan terakhir)
  Detail: https://<APP_URL>/admin/logs/issues/9f2c1a7b3d4e5f60
  ```
  Bila `APP_URL` kosong, baris Detail menyebut `/admin/logs/issues/<fingerprint>` saja.
- Gagal kirim peringatan hanya dicetak ke konsol asli (tidak lewat logger).

### 6.6 Yang ditangkap dan dicatat

Otomatis:
- `bot.catch` (fungsi baru `handleBotError(err, ctx)` yang diekspor dari `src/bot.js`, dipakai `startBot()`):
  `error`, source `bot`, context update (6.4).
- Antrean per user (`update-queue.js` `onError`/`onDrop`): `error` / `warn`.
- Error handler Express (`src/app.js`): `error`, source `http`, context `{ method, path tanpa query, status }`.
  403 CSRF/CORS tidak dicatat sebagai error.
- `unhandledRejection` -> `error` (proses TETAP berjalan; perubahan perilaku: sebelumnya Node mematikan proses).
  Diputuskan pemilik 2026-11-26.
  `uncaughtException` -> `fatal`, flush ≤ 2 dtk, lalu `exit(1)` (perilaku keluar dipertahankan).
- `main()` gagal / polling berhenti -> `fatal` lalu flush, lalu keluar seperti sekarang.
- Pembungkus `console.error` -> `error`, `console.warn` -> `warn`, source `console`. Argumen digabung seperti
  `util.format`; argumen Error pertama menjadi `stack`. Pesan tetap tercetak seperti biasa.

Kejadian `info` eksplisit:
- `server.js`: server listen (port, mode bot), shutdown (sinyal).
- `src/bot.js`: job reset mingguan selesai/gagal.
- Job pembersihan (sesi, rate limit, log): jumlah baris terhapus (hanya bila > 0).
- `confession.handler.js`: menfess terbit (`confessionId`, `channelMessageId`).
- `src/routes/admin.js`: login berhasil (`info`) / gagal (`warn`, context IP), settings diubah (daftar key),
  suspend/activate user (`telegramId` target).
- `payment.js` / `referral.service.js`: TIDAK diubah sampai perbaikan sesi lain masuk `main`. Bila saat implementasi
  sudah masuk, boleh menambah `info` "webhook diproses" (jenis, `transaction_id`, nominal); bila belum, dicatat di
  STATUS.md sebagai sisa.

`debug` (hanya `LOG_LEVEL=debug`): middleware di awal `setupBot()` mencatat satu baris per update (jenis, `userId`,
durasi ms). Bila level di atas debug, middleware tidak dipasang (nol biaya).

### 6.7 Retensi

`src/jobs/log-cleanup.js`, sekali saat start + harian 03:45 (zona waktu server): hapus `app_logs` `debug|info|warn`
lebih tua dari 14 hari dan `error|fatal` lebih tua dari 90 hari; hapus `app_log_issues` dengan `last_seen` lebih tua
dari 90 hari. DELETE dengan `LIMIT 5000` diulang sampai habis (kunci tabel singkat). Tidak pernah melempar.

### 6.8 Tampilan web

Menu baru "Logs" (`/admin/logs`, ikon `document-text-outline`). Dua tab:

```
[Masalah (12 terbuka)] [Semua log]
Status: (Terbuka v)  Tingkat: (semua v)
| Tingkat | Judul                               | Sumber  | Jumlah | Pertama          | Terakhir         |
| ERROR   | Cannot read properties of undefined | bot     | 37     | 20 Nov 10.02 WIB | 26 Nov 08.15 WIB |
| WARN    | Gagal kirim DM ke hitter N:         | console | 210    | ...              | ...              |
```

- `/admin/logs` (tab Masalah, bawaan): filter status (terbuka/selesai/semua) dan tingkat; urut `last_seen` terbaru;
  50 per halaman.
- `/admin/logs/issues/:fingerprint`: ringkasan, stack terakhir, 50 kejadian terbaru (waktu, pesan, context JSON),
  tombol "Tandai selesai" / "Buka lagi" (`POST /admin/logs/issues/:fingerprint/status`, CSRF).
- `/admin/logs?tab=all`: filter tingkat minimum, source, tanggal dari/sampai (WIB), teks (LIKE pada `message`, `%`/`_`
  di-escape); urut terbaru; 50 per halaman; tiap baris bisa dibuka (`<details>`) untuk context + stack.
- Semua keluaran di-escape (`<%= %>`). Fingerprint di URL divalidasi `^[0-9a-f]{16}$`.

### 6.9 Konfigurasi

Env baru (opsional, masuk `.env.example` + validasi peringatan di `src/config/env.js`): `LOG_LEVEL`
(`debug|info|warn|error|fatal`, bawaan `info`), `LOG_ALERTS` (`0` mematikan peringatan Telegram, bawaan nyala).
`APP_URL` sudah ada; dipakai untuk tautan peringatan.

## 7. Batasan

- ESM, impor ber-ekstensi `.js`; SQL hanya di `src/repositories/`; teks UI bahasa Indonesia.
- Kompatibel MySQL 8 dan MariaDB 10.4 (tanpa tipe JSON khusus, tanpa `ADD COLUMN IF NOT EXISTS`).
- Test memblokir HTTP keluar; peringatan Telegram dites dengan stub `telegram.sendMessage`.
- Jangan ubah `src/routes/payment.js` dan `src/services/referral.service.js` (sesi lain).
- TDD: test gagal dulu, di `tests/features/` (+ `tests/repositories/` untuk repo).
- Folder kerja utama sedang dipakai sesi lain (branch `fix/payment-rank-referral`, perubahan belum di-commit). Fitur ini
  dikerjakan di git worktree terpisah dari `main` (branch `feat/app-logs`) agar tidak tercampur; tanpa commit sampai
  pemilik meminta. Nomor migrasi `005` (sesi lain tidak menambah migrasi). Kedua sesi berbagi DB test
  `menfess_bot_test` (dibuat ulang tiap run): test yang gagal aneh dijalankan ulang sebelum dicurigai. [keputusan builder]

## 8. Diserahkan ke builder

Nama fungsi internal, pembagian file kecil (redact/writer/alert boleh digabung), gaya CSS halaman (ikuti view lain:
Tailwind), urutan test, dan pesan teks UI yang persis.

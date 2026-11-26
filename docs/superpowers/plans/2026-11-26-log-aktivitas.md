# Log Aktivitas Bertingkat: Rencana Implementasi

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Logger terpusat 5 tingkat yang menyimpan ke MySQL tanpa memperlambat bot, menangkap error otomatis,
menyamarkan rahasia, memberi peringatan Telegram yang dibatasi, dan bisa dilihat di `/admin/logs`.

**Architecture:** `logger.*` sinkron: samarkan, cetak ke konsol asli, beri tahu alerter (memori), masukkan ke antrean
writer. Writer mengirim berkelompok ke `log.repo.js` (tabel `app_logs` + `app_log_issues`). `installLogging()` di
`main()` memasang writer, alerter, pembungkus `console.error/warn`, dan handler proses; tanpa itu logger hanya mencetak
ke konsol (suite test lain tidak berubah).

**Tech Stack:** Node ESM, mysql2, Telegraf 4, Express 5 + EJS, node-schedule, vitest + supertest.

**Spec:** `docs/superpowers/specs/2026-11-26-log-aktivitas-design.md`

## Global Constraints

- Tingkat: `debug` < `info` < `warn` < `error` < `fatal`; `LOG_LEVEL` bawaan `info`, nilai tak dikenal = `info`.
- Retensi: `debug|info|warn` 14 hari; `error|fatal` dan `app_log_issues` (`last_seen`) 90 hari; job harian `45 3 * * *`.
- Writer: flush tiap 2000 ms (timer `unref`) atau 50 baris; antrean maks 1000 (buang terlama); peringatan konsol
  writer paling sering 1x per 60 dtk.
- Peringatan: hanya `error|fatal`, ke `ADMIN_ID`, teks polos; jendela 10 menit per fingerprint; maks 20 per jam;
  `LOG_ALERTS=0` mematikan; tanpa `userId`/context di pesan.
- Pemotongan: `message` 1000 karakter, `title` 255, `context` dan `stack` 8192.
- Fingerprint: 16 hex pertama SHA-1; URL divalidasi `^[0-9a-f]{16}$`.
- Kunci context yang disamarkan: `/token|secret|password|passwd|cookie|authorization|hash|csrf/i`, kedalaman ≤ 5.
- Env yang nilainya disamarkan (bila ≥ 6 karakter): `BOT_TOKEN`, `TRAKTEER_WEBHOOK_SECRET`, `SESSION_SECRET`,
  `DB_PASSWORD`, `AD_CALLBACK_SECRET`, `ADMIN_PASSWORD_HASH`, `ADMIN_PASSWORD`.
- Jangan ubah `src/routes/payment.js` dan `src/services/referral.service.js`.
- ESM + impor `.js`; SQL hanya di `src/repositories/`; teks UI bahasa Indonesia; kompatibel MySQL 8 / MariaDB 10.4.
- `unhandledRejection` -> `error`, proses tetap jalan; `uncaughtException` -> `fatal`, flush ≤ 2 dtk, `exit(1)`.
- Tanpa commit sampai pemilik meminta (langkah "Commit" di bawah = cek `git status` saja).

## Review Focus

1. Context aneh (objek melingkar, `ctx` Telegraf utuh, BigInt, Error dengan `cause`) tidak boleh membuat `logger.*`
   melempar; disimpan sebagai JSON terpotong. Test: Task 3 `context melingkar/BigInt tidak melempar`.
2. DB log mati / pool sudah ditutup: tidak ada unhandledRejection, tidak ada putaran log, bot tetap menjawab.
   Test: Task 3 `flush gagal tidak melempar dan tidak memanggil logger`.
3. Badai error (1000 error sama dalam 1 detik): antrean ≤ 1000, peringatan 1 kali. Test: Task 3 `antrean dibatasi`,
   Task 4 `badai error = 1 peringatan`.
4. Token bot di dalam pesan/stack error Telegraf (`https://api.telegram.org/bot<token>/sendMessage`) tersamarkan di
   konsol, DB, dan Telegram. Test: Task 1 `token di URL`, Task 5 `console.error dengan token tersamarkan di DB`.
5. Filter web dengan `%`, `_`, `'`, tanggal tidak valid, halaman di luar jangkauan, fingerprint tidak valid: tidak 500.
   Test: Task 8 `filter aneh tidak 500`.

---

### Task 1: Penyamaran + fingerprint (`src/services/log-redact.js`)

**Files:**
- Create: `src/services/log-redact.js`
- Test: `tests/features/log-redact.test.js`

**Interfaces:**
- Produces: `redactText(text: string, env?: object) -> string`; `redactValue(value: any, env?: object) -> any`
  (salinan aman-JSON: melingkar -> `'[Circular]'`, BigInt -> string, Error -> `{name, message}`, kedalaman > 5 ->
  `'[Depth]'`, fungsi dibuang; kunci sensitif -> `'[REDACTED]'`; string melewati `redactText`);
  `normalizeMessage(msg: string) -> string`; `firstAppFrame(stack: string) -> string|null` (frame pertama di `src/`
  atau `server.js`, bentuk `src/x/y.js:fnName`, tanpa nomor baris); `fingerprint({ level, source, errName, message,
  frame }) -> string` (16 hex; `warn` dan `error|fatal` beda kelompok).

- [ ] **Step 1: Tulis test gagal** `tests/features/log-redact.test.js`:
  - `nilai env rahasia diganti`: env `{ BOT_TOKEN: '123456:ABCDEFabcdef1234567890_-xyzXYZ0987' }`,
    `redactText('token 123456:ABCDEFabcdef1234567890_-xyzXYZ0987 bocor', env)` === `'token [REDACTED:BOT_TOKEN] bocor'`.
  - `nilai env pendek (< 6) tidak disamarkan`: `SESSION_SECRET: 'abc'` -> `'abc def'` tetap.
  - `token di URL`: `redactText('GET https://api.telegram.org/bot999999:' + 'a'.repeat(35) + '/sendMessage', {})`
    tidak mengandung `'a'.repeat(35)` dan mengandung `[REDACTED:BOT_TOKEN]`.
  - `path webhook`: `'/telegraf/' + 'f'.repeat(64)` -> `'/telegraf/[REDACTED]'`.
  - `kunci sensitif`: `redactValue({ headers: { 'x-webhook-token': 'zz', Cookie: 'c' }, password: 'p', ok: 1 })`
    === `{ headers: { 'x-webhook-token': '[REDACTED]', Cookie: '[REDACTED]' }, password: '[REDACTED]', ok: 1 }`.
  - `melingkar/BigInt/Error`: `const a = {}; a.self = a;` -> `{ self: '[Circular]' }`; `{ n: 10n }` -> `{ n: '10' }`;
    `new Error('x')` -> `{ name: 'Error', message: 'x' }`.
  - `normalisasi`: `normalizeMessage('Gagal kirim DM ke 12345: "blocked"')` ===
    `normalizeMessage('Gagal kirim DM ke 678: "chat not found"')`.
  - `fingerprint stabil`: input sama -> hasil sama, panjang 16, `/^[0-9a-f]{16}$/`; `level: 'warn'` vs `'error'` beda;
    `'error'` vs `'fatal'` sama.
  - `firstAppFrame`: stack dengan baris `at sendIt (file:///C:/x/proj/src/handlers/a.js:10:5)` ->
    `'src/handlers/a.js:sendIt'`; stack tanpa frame aplikasi -> `null`.
- [ ] **Step 2: Jalankan, pastikan gagal** `npx vitest --run tests/features/log-redact.test.js` -> FAIL (modul tidak ada).
- [ ] **Step 3: Implementasi** sesuai Interfaces. Nilai env diganti sebelum pola; urutkan nilai env dari terpanjang.
- [ ] **Step 4: Jalankan, pastikan lulus** (perintah sama) -> PASS.

### Task 2: Skema + repo (`src/repositories/log.repo.js`)

**Files:**
- Modify: `src/db/schema-spec.js` (tambah `app_logs`, `app_log_issues` di `TABLES`), `tests/schema.missing.sql`,
  `tests/schema.test.js` (`REQUIRED_TABLES` + 2 nama)
- Create: `migrations/005_add_app_logs.sql`, `src/repositories/log.repo.js`
- Test: `tests/repositories/log.repo.test.js`

**Interfaces:**
- Produces (semua `ts`/waktu = epoch ms Number):
  - `insertLogs(entries: Entry[]) -> Promise<void>`; `Entry = { ts, level, source, message, context: string|null,
    stack: string|null, fingerprint: string|null, alerted?: boolean }` (context sudah JSON string).
  - `upsertIssues(groups: IssueGroup[]) -> Promise<void>`; `IssueGroup = { fingerprint, level, source, title, count,
    firstSeen, lastSeen, lastStack, lastAlertAt: number|null }`. Aturan: baru = insert `open`; ada = `count += count`,
    `last_seen = GREATEST`, `last_stack` diganti bila non-null, `level` dinaikkan bila lebih tinggi (urutan
    warn<error<fatal), `status='open'` + `resolved_at=NULL`, `last_alert_at = GREATEST(COALESCE(...))`.
  - `listLogs(f: LogFilter, limit, offset) -> Promise<Row[]>`, `countLogs(f) -> Promise<number>`;
    `LogFilter = { minLevel?, source?, from?, to?, q?, fingerprint? }` (`q` LIKE dengan `%`/`_`/`\` di-escape).
  - `listIssues({ status?: 'open'|'resolved'|'all', level? }, limit, offset)`, `countIssues(same)`,
    `getIssue(fp) -> Row|null`, `setIssueStatus(fp, status, now) -> Promise<boolean>` (true bila baris ada).
  - `getAlertSeeds(since: number) -> Promise<{fingerprint, last_alert_at}[]>` (open, `last_alert_at >= since`).
  - `deleteOldLogs({ levels: string[], before: number, limit: number }) -> Promise<number>`,
    `deleteOldIssues({ before, limit }) -> Promise<number>`.

- [ ] **Step 1: Tulis test gagal** `tests/repositories/log.repo.test.js` (`resetDb(['app_logs','app_log_issues'])`):
  - `insert lalu list terbaru dulu`, `filter minLevel warn hanya warn/error/fatal`, `filter q '50%_' tidak mencocokkan
    '50abc'`, `filter from/to`.
  - `upsert: count bertambah, level naik ke fatal, resolved dibuka lagi`.
  - `setIssueStatus resolved mengisi resolved_at; fingerprint tak dikenal -> false`.
  - `getAlertSeeds hanya open dan sejak waktu tertentu`.
  - `deleteOldLogs hanya level & umur yang diminta, menghormati limit`.
- [ ] **Step 2: Jalankan, pastikan gagal** `npx vitest --run tests/repositories/log.repo.test.js tests/schema.test.js`
  -> FAIL (tabel/modul tidak ada).
- [ ] **Step 3: Implementasi** DDL persis dari spec 6.2 di ketiga tempat (spec-schema, `schema.missing.sql`,
  migrasi `CREATE TABLE IF NOT EXISTS`), lalu repo.
- [ ] **Step 4: Jalankan, pastikan lulus** perintah sama -> PASS. Lalu `$env:TEST_SCHEMA_SOURCE='sync'; npx vitest --run tests/repositories/log.repo.test.js` -> PASS.

### Task 3: Logger + writer (`src/services/logger.js`, `src/services/log-writer.js`)

**Files:**
- Create: `src/services/logger.js`, `src/services/log-writer.js`
- Test: `tests/features/logger.test.js`

**Interfaces:**
- Consumes: Task 1 (`redactText`, `redactValue`, `normalizeMessage`, `firstAppFrame`, `fingerprint`), Task 2
  (`insertLogs`, `upsertIssues`).
- Produces:
  - `LEVELS` (array), `logger.debug|info|warn|error|fatal(message: string, context?: object) -> void` (tidak pernah
    melempar). `context.source` (bawaan `'app'`) dan `context.err` (Error) dikeluarkan dari context: `err` mengisi
    `stack`, nama error, dan pesan menjadi `"<message>: <err.message>"`.
  - `logger.capture(level, args: any[], { source, callSite?: string }) -> void`: dipakai pembungkus console (Task 5);
    tidak mencetak ulang.
  - `configureLogger({ level?, sink?, alerter?, out? }) -> void`; `resetLogger() -> void` (kembali ke konsol saja);
    `getLogLevel() -> string`; `flushLogs(timeoutMs = 2000) -> Promise<void>`.
  - `out` = `{ log, warn, error }` konsol ASLI (diambil saat modul dimuat). Format cetak:
    `[<ISO>] <LEVEL> <source>: <message>` + context JSON bila ada + stack untuk error/fatal.
  - Entry ke sink/alerter: `{ ts, level, source, message, context (string|null), stack, fingerprint, title }`;
    fingerprint hanya `warn+`. Alerter dipanggil SEBELUM sink (alerter boleh menyetel `entry.alerted = true`).
  - `createLogWriter({ repo?, intervalMs = 2000, batchSize = 50, maxQueue = 1000, out?, now? }) ->
    { push(entry), flush(): Promise<void>, stop(): Promise<void>, stats: { dropped } }`; flush mengelompokkan entry
    `warn+` per fingerprint menjadi `IssueGroup` (lastAlertAt = ts entry `alerted` terakhir).

- [ ] **Step 1: Tulis test gagal** `tests/features/logger.test.js` (sink/repo tiruan, `out` tiruan):
  - `level di bawah LOG_LEVEL dibuang`: level `warn`, `logger.info` -> sink kosong, `out` tidak dipanggil.
  - `error dengan err: stack + pesan gabungan + fingerprint 16 hex`.
  - `context melingkar/BigInt tidak melempar` (ctx dengan `self`, `10n`).
  - `rahasia disamarkan di out dan entry` (env `BOT_TOKEN` diset di test).
  - `tanpa konfigurasi: hanya konsol, tanpa timer` (`resetLogger()`, panggil `logger.error`, sink tidak ada, tidak
    melempar).
  - writer: `flush per 50 baris` (51 push -> `insertLogs` dipanggil 1x dengan 50 sebelum timer), `flush tiap interval`
    (fake timers 2000 ms), `antrean dibatasi` (1500 push dengan repo yang tertahan -> panjang ≤ 1000, `stats.dropped`
    500), `flush gagal tidak melempar dan tidak memanggil logger` (repo melempar; `out.warn` 1x walau 3 flush dalam
    60 dtk), `upsert dikelompokkan` (3 error fp sama -> 1 group count 3), `flushLogs menunggu flush berjalan`.
- [ ] **Step 2: Jalankan, pastikan gagal** `npx vitest --run tests/features/logger.test.js` -> FAIL.
- [ ] **Step 3: Implementasi** sesuai Interfaces. Hanya satu flush berjalan (flush berikutnya menunggu promise yang
  sama). `JSON.stringify(redactValue(ctx))` lalu potong 8192.
- [ ] **Step 4: Jalankan, pastikan lulus** -> PASS.

### Task 4: Peringatan Telegram (`src/services/log-alert.js`)

**Files:**
- Create: `src/services/log-alert.js`
- Test: `tests/features/log-alert.test.js`

**Interfaces:**
- Consumes: entry dari Task 3.
- Produces: `createAlerter({ telegram, adminId, appUrl?, enabled = true, now = Date.now, windowMs = 600000,
  maxPerHour = 20, out? }) -> { notify(entry): void, seed(rows: {fingerprint, last_alert_at}[]): void,
  clear(fingerprint): void }`. `notify` mengabaikan `debug|info|warn`; mengirim `telegram.sendMessage(adminId, text)`
  tanpa menunggu; menyetel `entry.alerted = true` bila dikirim; kegagalan kirim hanya `out.warn`.
  Teks persis:
  ```
  🔴 ERROR · <source>            (fatal: "🛑 FATAL · <source>")
  <title>
  Kejadian: <n sejak start>[ (+<k> sejak peringatan terakhir)]
  Detail: <appUrl tanpa / akhir>/admin/logs/issues/<fp>   (appUrl kosong: "Detail: /admin/logs/issues/<fp>")
  ```
  Pesan pembisuan (peringatan ke-21 dalam 60 menit): `🔕 Peringatan log dibisukan sampai HH.MM WIB. Lihat /admin/logs.`

- [ ] **Step 1: Tulis test gagal** (telegram tiruan, `now` tiruan):
  - `warn tidak dikirim`; `error pertama dikirim segera dengan teks di atas, tanpa userId walau context berisi userId`.
  - `badai error = 1 peringatan` (100 notify fp sama dalam 1 menit -> 1 kirim); `setelah 10 menit: "(+99 sejak
    peringatan terakhir)"`.
  - `fatal mengabaikan jendela fp` (2 fatal berturut -> 2 kirim).
  - `batas 20 per jam` (25 fp berbeda -> 20 kirim + 1 pesan pembisuan, total 21).
  - `seed: fp dengan last_alert_at 5 menit lalu tidak dikirim`; `clear(fp): kirim lagi segera`.
  - `enabled false: tidak pernah kirim`; `sendMessage menolak: tidak melempar, out.warn dipanggil`.
- [ ] **Step 2: Jalankan, pastikan gagal** `npx vitest --run tests/features/log-alert.test.js` -> FAIL.
- [ ] **Step 3: Implementasi.**
- [ ] **Step 4: Jalankan, pastikan lulus** -> PASS.

### Task 5: Penangkapan otomatis + pemasangan

**Files:**
- Create: `src/services/logging-setup.js`
- Modify: `src/bot.js` (`handleBotError`, `describeUpdateForLog`, onError/onDrop antrean, cron log cleanup dipasang di
  Task 7), `src/app.js:110-115` (error handler), `server.js` (`installLogging`, fatal saat start gagal / polling
  berhenti, `flushLogs` ke shutdown), `src/utils/shutdown.js` (dep opsional `flushLogs`, dijalankan sebelum `closeDb`),
  `src/config/env.js` (peringatan `LOG_LEVEL` tak dikenal, `LOG_ALERTS` bukan `0|1`), `.env.example`
- Test: `tests/features/log-capture.test.js`; tambah kasus di `tests/features/server.test.js` hanya bila shutdown
  dites di sana (cek dulu), `tests/features/env.test.js` (kasus LOG_LEVEL)

**Interfaces:**
- Consumes: Task 3 (`logger`, `configureLogger`, `flushLogs`, `logger.capture`), Task 4 (`createAlerter`), Task 2
  (`getAlertSeeds`).
- Produces:
  - `installConsoleCapture() -> () => void` (fungsi pelepas): `console.error` -> `logger.capture('error', args,
    { source: 'console', callSite })`, `console.warn` -> `'warn'`; cetakan asli tetap terjadi; idempoten.
    `callSite` = frame aplikasi pertama dari `new Error().stack` (untuk fingerprint, tidak disimpan sebagai stack).
  - `installProcessHandlers({ proc = process, exit = (c) => process.exit(c) }) -> void`.
  - `installLogging({ bot, env = process.env }) -> Promise<void>`: `configureLogger` dengan writer DB + alerter
    (`bot.telegram`, `env.ADMIN_ID`, `env.APP_URL`, `env.LOG_ALERTS !== '0'`), seed dari `getAlertSeeds(now-10mnt)`
    (gagal = abaikan), console capture, process handlers.
  - `getAlerter() -> alerter|null` (dari logger.js; dipakai route web untuk `clear`).
  - `src/bot.js`: `export function describeUpdateForLog(update) -> { updateId, updateType, chatType, userId }`
    (`updateType` = `message(text)`, `message(other)`, `callback_query(<data ≤30>)`, atau nama kunci); `export function
    handleBotError(err, ctx) -> void` = `logger.error('Bot handler error', { source: 'bot', err,
    ...describeUpdateForLog(ctx.update) })`.

- [ ] **Step 1: Tulis test gagal** `tests/features/log-capture.test.js`:
  - `describeUpdateForLog tidak memuat teks pesan` (update teks "rahasia menfess" -> JSON hasil tidak mengandung).
  - `handleBotError mencatat error source bot dengan updateId` (sink tiruan).
  - `antrean per user: handler yang melempar tercatat error` (bot dari `createTestBot()` + `serializeUpdatesPerUser`
    dengan onError dari startBot; atau langsung `startBot({ bot })` bila memungkinkan).
  - `Express: route melempar -> 500 + log error source http, path tanpa query; CSRF 403 tidak dicatat`
    (app dari `createApp` + router uji yang melempar dipasang via opsi test, atau `/admin` dengan repo yang dimock).
  - `console.error dengan token tersamarkan di DB` (installConsoleCapture + writer DB asli, flushLogs, baca `app_logs`).
  - `unhandledRejection: error, exit tidak dipanggil`; `uncaughtException: fatal, flush, exit(1)` (proc = EventEmitter).
  - `env: LOG_LEVEL=verbose -> warning`.
- [ ] **Step 2: Jalankan, pastikan gagal** `npx vitest --run tests/features/log-capture.test.js` -> FAIL.
- [ ] **Step 3: Implementasi.** `server.js`: `installLogging({ bot })` setelah `startBot()` di `main()` hanya bila
  `listen`; `main().catch` -> `logger.fatal('Gagal memulai server', { source: 'process', err })` + `await flushLogs()`
  sebelum `exit(1)`; polling error sama.
- [ ] **Step 4: Jalankan, pastikan lulus** + file terkait: `npx vitest --run tests/features/log-capture.test.js
  tests/features/server.test.js tests/features/server-main.test.js tests/features/env.test.js tests/features/bot-router.test.js` -> PASS.

### Task 6: Kejadian `info` + debug per update

**Files:**
- Create: `src/middleware/debug-log.js`
- Modify: `server.js` (info listen + mode, shutdown sinyal), `src/bot.js` (reset mingguan selesai/gagal; pasang
  `debugUpdateLog()` di awal `setupBot` hanya bila `getLogLevel() === 'debug'`), `src/services/session-store.js`
  (`cleanupExpiredSessions` bawaan `log` -> logger, hanya bila > 0), `src/jobs/rate-limit-cleanup.js`,
  `src/handlers/confession.handler.js` (setelah `finalizeConfession`: `logger.info('Menfess terbit', { source: 'bot',
  confessionId, channelMessageId })` TANPA id user), `src/routes/admin.js` (login berhasil `info` / gagal `warn` +
  `ip`, settings disimpan + daftar key, suspend/activate + `telegramId`; `source: 'admin'`)
- Test: `tests/features/log-events.test.js`

**Interfaces:**
- Consumes: Task 3 `logger`, `getLogLevel`.
- Produces: `debugUpdateLog() -> Telegraf middleware` (mencatat `logger.debug('Update', { source: 'bot',
  ...describeUpdateForLog(update), ms })`).

- [ ] **Step 1: Tulis test gagal** (sink tiruan via `configureLogger`):
  - `menfess terbit: info dengan confessionId, tanpa telegram_id pengirim di context/message` (alur penuh seperti
    `confess.test.js`).
  - `login admin gagal: warn source admin; berhasil: info`.
  - `suspend user: info dengan telegramId target`.
  - `debug per update hanya saat LOG_LEVEL=debug` (setupBot dua kali dengan level beda; hitung entry `debug`).
- [ ] **Step 2: Jalankan, pastikan gagal** `npx vitest --run tests/features/log-events.test.js` -> FAIL.
- [ ] **Step 3: Implementasi.** `console.log` lama di titik ini boleh diganti `logger.info` (pesan sama).
- [ ] **Step 4: Jalankan, pastikan lulus** + `tests/features/confess.test.js tests/features/admin-web-write.test.js
  tests/features/server.test.js` -> PASS.

### Task 7: Retensi (`src/jobs/log-cleanup.js`)

**Files:**
- Create: `src/jobs/log-cleanup.js`
- Modify: `src/bot.js` (`LOG_CLEANUP_CRON = '45 3 * * *'`, panggil sekali saat start + cron)
- Test: `tests/features/log-cleanup.test.js`

**Interfaces:**
- Consumes: Task 2 `deleteOldLogs`, `deleteOldIssues`.
- Produces: `LOG_RETENTION_DAYS = 14`, `ERROR_LOG_RETENTION_DAYS = 90`, `runLogCleanup({ repo?, now? }) ->
  Promise<{ logs: number, issues: number }>` (ulang DELETE `limit 5000` sampai < 5000; tidak pernah melempar; info
  bila total > 0).

- [ ] **Step 1: Tulis test gagal** (DB asli): baris info 15 hari dihapus, info 13 hari tetap, error 89 hari tetap,
  error 91 hari dihapus, issue `last_seen` 91 hari dihapus; repo melempar -> `{ logs: 0, issues: 0 }`; cron
  `LOG_CLEANUP_CRON` dijadwalkan (seperti test cron lain di `server.test.js`).
- [ ] **Step 2: Jalankan, pastikan gagal** -> FAIL.
- [ ] **Step 3: Implementasi.**
- [ ] **Step 4: Jalankan, pastikan lulus** -> PASS.

### Task 8: Halaman web `/admin/logs`

**Files:**
- Create: `views/logs.ejs`, `views/log-issue.ejs`
- Modify: `src/routes/admin.js` (NAV `{ url: '/admin/logs', label: 'Logs', icon: 'document-text-outline' }`, route di
  bawah), `tests/features/admin-web-nav.test.js` (bila menghitung jumlah menu)
- Test: `tests/features/admin-logs.test.js`

**Interfaces:**
- Consumes: Task 2 repo, `getAlerter()` (Task 5), `formatDate` dari `src/utils/formatters.js` untuk WIB.
- Produces: `GET /admin/logs` (tab Masalah; query `status`=`open|resolved|all` bawaan `open`, `level`, `page`),
  `GET /admin/logs?tab=all` (query `level` minimum, `source`, `from`, `to` `YYYY-MM-DD` WIB, `q`, `page`),
  `GET /admin/logs/issues/:fp` (404 bila tidak valid/tidak ada), `POST /admin/logs/issues/:fp/status`
  (`status`=`open|resolved`, CSRF, redirect ke detail; `resolved` memanggil `getAlerter()?.clear(fp)`). 50 per halaman.

- [ ] **Step 1: Tulis test gagal** (pola login `admin-web-write.test.js`):
  - `tanpa login redirect ke /admin/login`.
  - `tab masalah menampilkan judul, jumlah, waktu WIB; status resolved tersaring`.
  - `semua log: filter level/source/q; HTML di pesan di-escape` (`<script>` tampil sebagai `&lt;script&gt;`).
  - `detail masalah: stack + kejadian; tandai selesai mengubah status + memanggil alerter.clear; tanpa CSRF 403`.
  - `filter aneh tidak 500`: `q=%25_'`, `from=bukan-tanggal`, `page=99999`, `/admin/logs/issues/XYZ` -> 404.
- [ ] **Step 2: Jalankan, pastikan gagal** `npx vitest --run tests/features/admin-logs.test.js` -> FAIL.
- [ ] **Step 3: Implementasi** (gaya Tailwind seperti `views/reports.ejs`; `<details>` untuk context/stack).
- [ ] **Step 4: Jalankan, pastikan lulus** + `tests/features/admin-web-nav.test.js tests/features/admin-web-write.test.js` -> PASS.

### Task 9: Verifikasi akhir + STATUS.md

- [ ] **Step 1:** `npx eslint .` -> 0 error (peringatan lama 15 boleh, tidak ada peringatan baru dari file baru).
- [ ] **Step 2:** Suite penuh di background: `npm test` -> semua lulus (bandingkan dengan 48 file / 1365 test).
- [ ] **Step 3:** STATUS.md: bagian baru "Log aktivitas (app_logs)" (fitur, tingkat, cara melihat, env, retensi,
  langkah produksi: `npm run db:sync` / migrasi 005, sisa: info di payment.js setelah perbaikan sesi lain masuk);
  baris di tabel fitur; hasil suite.
- [ ] **Step 4:** `git status` (tanpa commit kecuali pemilik meminta).

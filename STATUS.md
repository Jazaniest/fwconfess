# STATUS

Peta dibuat dari grep + lint.txt, tanpa membaca isi penuh. Semua status awal `unverified` kecuali ditandai lain. Kode di `.claude/worktrees/**` diabaikan.

| Fitur | File:baris | Dependensi | Prioritas | Status | Catatan |
|---|---|---|---|---|---|
| Bootstrap server + keep-alive | server.js; src/app.js; src/bot.js startBot | Express, bot | P1 | verified | 50 test di tests/features/server.test.js + server-main.test.js. Lihat "Verifikasi bootstrap server". Belum dicoba: polling/webhook ke Telegram asli, deploy di belakang proxy |
| Middleware session/maintenance/ban/badge | src/bot.js:36-39; src/middleware/*.js | DB, config | P1 | verified | 34 test di tests/features/bot-router.test.js (6 gagal di kode lama). Lihat "Verifikasi rakitan bot" |
| /start, menu utama, cek membership | src/commands/start.js:74,107,137 | DB, Telegram API | P1 | verified | 36 test di tests/features/start.test.js. Lihat "Verifikasi /start" |
| Registrasi (/register, gender, teks) | src/commands/register.js:14,49,86 | DB | P1 | verified | 23 test di tests/features/register.test.js lulus (alur penuh, input bermasalah, kode referral dari /start). Lihat "Verifikasi registrasi". Produksi: kolom `users.referrer_id` harus ada |
| Kirim menfess (btn_confess, /menfess, /cancel) | src/commands/confess.js:37,86; start.js:94 | DB, channel Telegram | P1 | verified | Tombol -> teks -> DB -> grup diskusi -> channel -> tombol, diuji 50 test (tests/features/confess.test.js, tests/repositories/confession.repo.test.js) dengan Telegram di-stub. Belum diuji: command `/menfess` (start.js:94), pengiriman ke Telegram asli. Pertanyaan terbuka 1-5 dan 7 sudah diputuskan & diperbaiki (lihat "Keputusan menfess"); #6 (escape Markdown) dites manual oleh pemilik, belum dikonfirmasi |
| Router teks global (chat/register/confess/profil) | src/bot.js setupBot; src/utils/flow-state.js | DB | P1 | verified | bot-router.test.js + text-router.test.js (20 test, 7 gagal di kode lama). Prioritas: chat anonim > edit origin > registrasi > menfess > daget; satu alur aktif, kedaluwarsa 10 menit. Lihat "Verifikasi router teks" |
| Komentar menfess | src/handlers/comment/comment.js:156 | DB, grup diskusi | P1 | verified (sebagian) | 13 test di tests/features/comment.test.js lulus; lint `no-unreachable` (catch di stub `findConfessionAuthor`/`getCommentStats`) diperbaiki. Lihat "Verifikasi komentar". Belum diuji di Telegram asli (format URL) |
| Show me (minta/setuju/tolak) | src/handlers/showme/showme.js:112,238,298 | DB, Telegram | P2 | verified | 51 test di tests/features/showme.test.js lulus. Tombol dari menfess kini memakai channel_message_id. Lihat "Verifikasi Show Me" & "Keputusan Show Me" |
| Lapor konten | src/handlers/report/report.js | DB | P2 | verified | 23 test di tests/features/report.test.js (9 gagal di kode lama). Lihat "Verifikasi lapor konten". Sisi admin dites di admin-reports.test.js |
| Hit me / superhit (mulai chat anonim) | src/commands/hitme.js:33,72 | DB, ekonomi (koin) | P1 | verified | 51 test di tests/features/hitme.test.js lulus (46 gagal di kode lama). Lihat "Verifikasi Hit me / chat anonim". Produksi: tabel `anonymous_chats`, `hitme_requests` (README.md) harus ada |
| Persetujuan hit me | src/handlers/chat/request-manager.js:29,34 | DB | P1 | verified | Terima/tolak, antrian, Super Hit duluan, kedaluwarsa 10 menit (job). Tercakup di hitme.test.js |
| Chat anonim (endchat, end_chat, continue) | src/commands/hitme.js:289-309 | DB | P1 | verified | Relay pesan, /endchat, tombol end_chat_<id>, cleanup sesi tak aktif. Router teks di src/bot.js belum dites (butuh startBot) |
| Reveal identitas | src/handlers/chat/reveal-manager.js | DB | P2 | verified | Dipindah ke `anonymous_chats` (kolom `reveal_requested_by`, `revealed_at`); 20 test di tests/features/reveal.test.js. **Produksi perlu migrasi 004.** Lihat "Reveal identitas (dipindah)" |
| Command debug chat (chatstatus, forceend, debugchat, syncsessions, forceuser, force_cleanup) | src/commands/hitme.js:350-431 | DB | P3 | verified | Dibatasi `ADMIN_ID` (env). Tercakup di hitme.test.js |
| Profil + edit + privasi | src/commands/profile.js; src/handlers/profile.handler.js | DB | P2 | verified | 46 test di tests/features/profile.test.js (30 gagal di kode lama). Lihat "Verifikasi profil + privasi" |
| Saldo / topup | src/commands/economy.js:6,64,65,70 | DB, payment (Trakteer) | P1 | verified (belum dicoba di Trakteer asli) | 36 test di tests/features/topup.test.js. Lihat "Top up koin" |
| Webhook pembayaran Trakteer | src/routes/payment.js:35 | payment, DB | P1 | verified (secret + idempotensi) | Secret aktif lagi (fail closed), donasi & rank idempoten, 15 test di tests/features/payment.test.js. Masih: tabel `referral_payouts` & kolom `users.referrer_id` belum ada (referral di payment gagal diam-diam); `COIN_PACKAGES`, `EconomyRepo`, `LeaderboardRepo` tidak dipakai. Lihat "Perbaikan keamanan webhook" |
| Top-up koin via webhook | src/routes/payment.js handleCoinTopup | payment, ekonomi | P1 | implemented (belum diuji dengan Trakteer asli) | Format `TOPUP;{item};{userId}` di supporter_message (sama pola dengan UPGRADE). Lihat "Top up koin" |
| Rank (/rank, beli dengan koin) | src/commands/rank.js | DB, ekonomi | P2 | verified | 25 test di tests/features/rank.test.js (13 gagal di kode lama). Lihat "Verifikasi rank". Beli via Rupiah = webhook (payment.test.js) |
| Tonton iklan (/tontoniklan) | src/commands/watchAd.js; src/repositories/ad.repo.js | DB, situs iklan eksternal | P2 | verified | 41 test di tests/features/watch-ad.test.js (20 gagal di kode lama). Lihat "Verifikasi tonton iklan". Produksi: migrations/001 harus sudah dijalankan |
| Webhook iklan selesai | src/routes/adWebhook.js | DB, API eksternal | P2 | verified | Tercakup di watch-ad.test.js (secret, token, klaim ganda/paralel, batas harian saat klaim, atomik). Situs iklan asli belum dicoba |
| Leaderboard | src/commands/leaderboard.js; src/repositories/leaderboard.repo.js | DB | P2 | verified | 34 test di tests/features/leaderboard.test.js (14 gagal di kode lama). Lihat "Verifikasi leaderboard". "Top Donatur" disembunyikan (donasi tidak dicatat) |
| Cron reset mingguan | src/bot.js; src/jobs/weekly-reset.js | DB, Telegram | P2 | verified (job) | `runWeeklyReset` dites langsung (badge + pengumuman, pergantian tahun). Penjadwalan cron di `startBot()` ('1 0 * * 1') belum dites |
| Cron bersih sesi chat/request | src/commands/hitme.js setupCleanup | DB | P2 | verified (sebagian) | Cron di bot.js dihapus (memanggil method yang tidak ada); interval 5 menit di hitme.js tercakup hitme.test.js |
| Daget (undian hadiah) | src/handlers/daget.js; src/repositories/daget.repo.js | DB | P2 | verified | 60 test di tests/features/daget.test.js. Lihat "Verifikasi daget". Schema produksi `dagetan`/`daget_winners` harus punya kolom yang dipakai kode (lihat schema.missing.sql) |
| Donasi (/donasi) | src/handlers/donasi/donasi.js; src/routes/payment.js handleDonation | API/DB (Trakteer) | P3 | verified (sebagian) | 35 test di tests/features/donasi.test.js (20 gagal di kode lama). Lihat "Verifikasi donasi". `price` = total (dikonfirmasi); data lama perlu dikoreksi manual, lihat bawah |
| Cari tag (/caritagar, /tag) | src/commands/search.js; src/repositories/confession.repo.js | DB | P3 | verified | 28 test di tests/features/search-tag.test.js (24 gagal di kode lama). Lihat "Verifikasi cari tag". Fitur dimatikan secara default (`feature_tagging_enabled`) |
| /rules, /privacy, bantuan | src/commands/start.js:101,102,117 | murni logika | P3 | unverified | |
| Panel admin bot (stats, user, ban, report, broadcast, rank CRUD, ratelimit, feature flag) | src/commands/admin.js; src/handlers/admin/*.js | DB, config | P2 | partial | Alur input teks (rate limit, rank, harga, promote, referral, iklan, cari user, ban/unban) dipulihkan & dites (29 test, tests/features/admin-panel.test.js). Laporan, broadcast, statistik, dan CRUD definisi rank kini dites (admin-reports/admin-broadcast/admin-stats/admin-rank-crud.test.js). Kelola user / detail user juga dites (admin-user-detail.test.js); semua bagian panel admin bot kini punya test. Lihat "Verifikasi panel admin" |
| Admin: toggle referral | src/commands/admin.js:162 | config | P3 | verified | Tombol `admin_ref_toggle_feature` & `admin_ad_toggle_feature` kini berfungsi (import `configService`). Tercakup di start.test.js |
| Referral rewards | src/services/referral.service.js | DB | P2 | verified (sebagian) | Reward cair saat pembelian rank pertama, via webhook Rupiah ATAU koin (`triggerReferralReward` kini di referral.service.js), bukan saat daftar. Service 5/5 test; trigger dites di rank.test.js & payment.test.js. Belum: reward multi-level/co-founder lewat trigger. Tabel `referral_rewards`, `referral_payouts` & kolom `users.referrer_id`, `is_cofounder` perlu ada di produksi |
| Panel admin web (login, user, confession, report, chat, donasi, statistik, settings, suspend/activate) | src/routes/admin.js:54-208 | DB, EJS, bcrypt, session | P3 | partial | halaman user/statistik ikut terdampak kolom `users.confession_count` dan tabel `dagetan` (kolom `status` ada, aman). `ejs` dilaporkan knip tidak terpakai langsung (dipakai via view engine) |
| Middleware admin/ban/membership/private-chat | src/middleware/*.js | DB | P2 | verified | admin-auth, private-chat-only, membership: 30 test di tests/features/middleware.test.js; ban di confess.test.js; maintenance/badge/isAdmin di bot-router.test.js. Lihat "Verifikasi middleware" |
| `src/utils/keyboard.js` | src/utils/keyboard.js | - | P3 | dead | knip: file tidak dipakai |
| `test.js` (root) | test.js | - | P3 | dead | knip: file tidak dipakai, bukan test vitest |
| `src/commands/database.js` | src/commands/database.js | DB | P3 | unverified | Banyak export tak terpakai (`dbCreateDaget`, `dbGetDagetById`, dll.; knip 59 unused exports) |
| Format teks (formatters) | src/utils/formatters.js | murni logika | P3 | fixed | lint `no-useless-escape` diperbaiki (perilaku sama); `escLegacyMd` ditambah untuk parse_mode Markdown |
| Start: blok kosong | src/commands/start.js:140 | - | P3 | fixed | `no-empty` diperbaiki (deleteMessage `.catch`) |

## Temuan lintas fitur
- lint.txt: 112 masalah (18 error), sebagian besar di salinan `.claude/worktrees/` (harus dikecualikan di eslint/knip).
- `supertest` devDependency tidak dipakai; tests/features kosong, tes hanya ada untuk repo/service.
- `src/jobs/subscription-cleanup.js` diimpor di worktree tapi tidak ada di `src/` (unresolved import `../services/logger.js` hanya di worktree).
- Cakupan tes: confession, config, economy, referral; belum ada tes handler.

## Perbandingan schema vs kode
Sumber schema: `tests/schema.sql` (satu-satunya yang dimuat `applySchema()`; `migrations/*.sql` TIDAK dimuat). Tebakan untuk yang hilang ada di `tests/schema.missing.sql` (belum dimuat, belum diverifikasi; DB produksi mungkin sudah punya sebagian).

| Tabel/Kolom | Dipakai di (file:baris) | Ada di schema? | Fitur terdampak |
|---|---|---|---|
| `user_bans` (tabel) | ban.repo.js:30,44,62,109 | Tidak | Middleware ban (semua update), ban/unban admin, statistik |
| `action_rate_limits` (tabel) | confession.repo.js:82,94,107,115; user.repo.js getTopUsersByAction | Tidak | Menfess, hit me, show me, statistik admin |
| `referral_rewards` (tabel) | config.repo.js:63,69 | Tidak (hanya dipakai test lama) | Referral, admin pengaturan referral |
| `referral_payouts` (tabel) | user.repo.js:186; payment.js:101 | Tidak (hanya dipakai test lama) | Referral, webhook pembayaran |
| `ad_view_tokens`, `ad_view_history` (tabel) | watchAd.js:43,74; adWebhook.js:30,50,59 | Hanya di migrations/001 | Tonton iklan, webhook iklan |
| `users.confession_count` | user.repo.js:22,42,52; confession.repo.js:22 | Tidak | Menfess, profil, daftar user admin |
| `users.referrer_id` | register.js:112; user.repo.js:9; payment.js:112 | Tidak | Registrasi, referral, profil |
| `users.is_cofounder` | user.repo.js getCoFounders/setUserCoFounderStatus | Tidak | Co-founder admin, referral |
| `users.free_menfess_balance` | user.repo.js:9; adWebhook.js | Hanya di migrations/001 | Profil, tonton iklan |
| `confessions.status` | confession.repo.js:16,39,48,55,71,126 | Tidak | Menfess (publish/failed), statistik |
| `dagetan.title/ranks/created_by/drawn_at` | daget.repo.js:15,37 | Tidak (kolom lain berbeda) | Daget |
| `daget_winners.telegram_id/username` | daget.repo.js:55 | Tidak (schema: winner_id, amount) | Daget |
| `ranks`, `users.rank_id/rank_expires_at` | tidak dipakai query mana pun | Hanya di migrations/002 | Tidak ada (migrasi belum terhubung ke kode) |
| tabel lain (users, confessions, chat_sessions, anonymous_messages, reveal_status, reports, bot_config, donations, rank_confession_limits, achievements, user_achievements, leaderboards, user_badges, user_wallets, coin_transactions) | repositories/* | Ya | - |

Belum diperiksa: query di `src/handlers/*` dan `src/commands/*` (hanya repositories, services, routes, jobs, dan watchAd.js yang discan); `ChatRepo.getSessionStats` tidak dibaca.
Catatan: `tests/repositories/economy*.test.js` memakai tabel `economy_wallets`/`economy_transactions` yang tidak dipakai kode (kode memakai `user_wallets`/`coin_transactions`), kemungkinan test usang.

## Update schema test (applySchema)
- `applySchema()` kini memuat `tests/schema.sql` lalu `tests/schema.missing.sql` (ALTER kolom diaktifkan; error kolom-sudah-ada diabaikan). Dijalankan otomatis lewat `tests/global-setup.js`. Diverifikasi: `tests/schema.test.js` lolos, termasuk dua kali berturut-turut.
- Keputusan `dagetan`/`daget_winners`: kode dijadikan acuan, kolom lama (`message_id`, `creator_id`, `amount`, `winner_id`) dibuat NULLABLE. ASUMSI, cek DB produksi.
- `referral_*.reward_amount` memakai DOUBLE (bukan DECIMAL) karena mysql2 mengembalikan DECIMAL sebagai string dan test config mengharapkan angka.
- Status `broken` karena tabel/kolom hilang di tabel utama di atas berlaku untuk schema lama; di test DB kini sudah tersedia, jadi perlu diverifikasi ulang per fitur (tetap `broken` sampai ada test yang lolos).
- Test lama masih gagal (21 dari 37), bukan karena schema:
  - `tests/repositories/economy.repo.test.js` (9) dan `tests/services/referral.service.test.js` (5): memakai tabel `economy_wallets`/`economy_transactions` yang tidak dipakai kode (kode: `user_wallets`/`coin_transactions`). Test usang.
  - `tests/repositories/confession.repo.test.js` (7): `INSERT INTO users (..., rank)` tanpa backtick; `rank` kata cadangan di MySQL 8. Perbaikan di test (belum dilakukan, test lama tidak diubah).
- Coverage awal (`npm run test:cov`): ~7% lines.

## Perbaikan test lama
- `economy.repo.test.js`, `referral.service.test.js`: tabel `economy_*` diganti `user_wallets`/`coin_transactions`. `confession.repo.test.js`, `economy.repo.test.js`: kolom `rank` diberi backtick.
- `schema.missing.sql`: `user_wallets.balance` dan `coin_transactions.amount` jadi DOUBLE (referral memberi reward pecahan; ASUMSI, cek produksi).
- Hasil: 19 test lolos, 2 gagal, keduanya BUG KODE (bukan test): `getUserById` (src/repositories/user.repo.js:9) tidak memilih kolom `is_cofounder`, sehingga `referral.service.js:51,67` tidak pernah mendeteksi co-founder -> bonus co-founder tidak pernah diberikan. Fitur Referral: status tetap `dead`+`broken`. Test: `referral.service.test.js` "co-founder bonus" dan "record all payouts".

## Fix getUserById (is_cofounder)
- `src/repositories/user.repo.js:9`: ditambah `u.is_cofounder` ke SELECT. `referral.service.test.js`: 5/5 lolos. Fitur Referral kini berfungsi di level repo/service, tapi tetap `dead` karena pemanggilan di register.js:122 masih dikomentari.
- Konsistensi: `is_cofounder` ada di users (schema.missing.sql ALTER) dan dipakai getCoFounders/setUserCoFounderStatus. `getUserFullProfile`, `getUsersPaginated`, dll. tidak memilih `is_cofounder`/`referrer_id`, tapi tidak dipakai referral.
- Koreksi: perbaikan backtick `rank` saya sebelumnya merusak sintaks di 2 file test (backtick dalam template literal); kini di-escape. Klaim "19 lolos" sebelumnya tidak akurat.
- Suite penuh: 30 lolos, 7 gagal (test lama vs kode, bukan terkait fix ini):
  - confession.repo.test.js: `saveConfession` tidak ada (kode: nama fungsi lain); `created_at` tidak ada di `action_rate_limits` (kolom kode: `sent_at`).
  - economy.repo.test.js: FK `user_wallets` -> users gagal untuk user yang tidak ada; ekspektasi `type`/`amount` tidak cocok dengan kode ('purchase' vs 'income').

## Verifikasi: kirim menfess
Test: `tests/features/confess.test.js` (36 test, alur lewat `confessCommand` + `createBanMiddleware` asli, MySQL test, Telegram di-stub) dan `tests/repositories/confession.repo.test.js` (14 test, ditulis ulang dari `confession.repo.js`; test lama dibuang). Hasil: 50/50 lolos (percobaan perbaikan ke-1 dari 3: dua kegagalan awal adalah kesalahan harness, bukan kode).
Tercakup: happy path + isi DB (confessions, users.confession_count, action_rate_limits.sent_at, leaderboards), urutan kirim grup -> channel -> edit tombol, belum terdaftar, bukan chat pribadi, /cancel, input 4000/4001/emoji/Markdown/hashtag/kosong, rate limit (jendela, per user, per action_type, cek ulang saat teks), kirim berturut-turut, saldo gratis, gagal kirim ke channel, ban permanen/sementara/kedaluwarsa/unban/admin.
Tidak tercakup: `/menfess`, middleware maintenance & badge, `showme`/`report`/`hitme` setelah menfess terbit, Telegram asli.
Perubahan harness: `helpers/bot.js` kini menyalin payload (structuredClone) saat panggilan dicatat; `helpers/db.js`: `resetDb([tabel])` opsional (dan memakai satu koneksi untuk FOREIGN_KEY_CHECKS), `seedUser()`. Tidak ada perubahan di `src/`.

### Pertanyaan terbuka: kirim menfess
Test bertanda [KARAKTERISASI] hanya merekam perilaku sekarang; saya tidak memutuskan mana yang benar.
1. **Batas per rank diabaikan.** `getRateLimitConfig` memakai `user.max_count || 1`, tetapi `getUserById` (user.repo.js:9) tidak memilih `max_count` (hanya `getUserFullProfile` yang join `rank_confession_limits`). Akibatnya semua rank dibatasi 1 menfess/8 jam. Apakah seharusnya memakai `rank_confession_limits.max_count`?
2. **Suspend cepat admin tidak berlaku.** `banUser` / route web `/admin/users/:id/suspend` hanya set `users.is_active=0`, sedangkan ban middleware hanya membaca `user_bans`; `getActiveBan` bahkan mengembalikan `is_active=1` bila tidak ada ban aktif. User tersuspend tetap bisa menfess. Sumber kebenaran: `user_bans` atau `users.is_active`?
3. **Isi kosong lolos.** Teks hanya hashtag/spasi/kosong tersimpan `published` dengan `message_text=''` dan dikirim ke channel. Perlu ditolak?
4. **Hashtag ke-4 dst. hilang diam-diam:** tag disimpan maks 3, tetapi semua `#kata` dibuang dari isi. Disengaja?
5. **Menfess gratis gagal kirim:** saldo sudah dikurangi sebelum kirim dan tidak dikembalikan (status `failed`). Perlu refund?
6. **Escape Markdown tidak cocok parse mode:** `formatConfessionMessage` memakai `escMd` gaya MarkdownV2 (escape `. ! - ( )` dst.) tetapi dikirim `parse_mode: 'Markdown'` (legacy). Mungkin tampil backslash literal di Telegram. Perlu dicek di Telegram asli; belum bisa diverifikasi dengan stub.
7. **Batas 4000 karakter vs batas Telegram 4096:** pesan 4000 karakter + header menjadi >4096, jadi kirim ke channel akan ditolak Telegram (menfess `failed`, user dapat pesan error umum). Batas mana yang benar?
Catatan kecil: penolakan >4000 karakter menghabiskan sesi (user harus menekan tombol lagi); `saveCommentData` di comment.js hanya stub (log saja).

## Keputusan menfess (menggantikan "Pertanyaan terbuka: kirim menfess")
Semua item lolos pada percobaan ke-1. `confess.test.js` + `confession.repo.test.js`: 63/63. Suite penuh: 90 lolos, 3 gagal (semua `economy.repo.test.js`, lama dan tidak terkait; lihat di bawah). Status menfess: verified (item 6 dites manual oleh pemilik).
1. **Batas per rank:** `getUserById` (user.repo.js) kini LEFT JOIN `rank_confession_limits` dan memilih `max_count`; rank dengan max_count=3 bisa kirim 3x. Tanpa baris rank: default 1.
2. **Suspend (opsi A):** `banUser`/`unbanUser` (ban.repo.js) kini memakai `createBan`(permanent, "admin suspend")/`removeBan` -> menulis/menutup `user_bans` + cache `users.is_active`. Berlaku juga untuk panel bot (`handleAdminDoBan/DoUnban`). Route web `/admin/users/:id/suspend` dan `/activate` sebelumnya stub kosong; kini diimplementasikan (validasi id numerik, redirect `/admin/users`, `banned_by` null karena admin web bukan akun Telegram). `getActiveBan` dan broadcast 403 tidak diubah; ban middleware tetap hanya membaca `user_bans`. User yang memblokir bot tetap bisa kirim.
3. **Isi kosong / hanya hashtag/spasi:** ditolak "isi menfess tidak boleh kosong".
4. **>3 hashtag:** ditolak "maksimal 3 hashtag".
5. **Saldo gratis:** dipotong setelah `_sendConfession` sukses; gagal kirim -> saldo tidak berubah.
7. **Batas isi dinamis:** `4096 - panjang(header+footer tag) - 100` (confession.handler.js `getMaxBodyLength`), dihitung dari isi tanpa hashtag. Dites tepat di batas dan +1 (juga dengan hashtag). Catatan: panjang dihitung dari teks mentah, bukan teks setelah escape Markdown (terkait #6).
Penolakan 3/4/7 tetap menghabiskan sesi menulis (user menekan tombol lagi), sama seperti perilaku lama.

### P3: tampilan admin menyesatkan
`users.is_active=0` ditampilkan sebagai "Banned"/"Inactive" (admin-users.js:47,80,99,232; profile.js:47; hitungan "banned" di admin-broadcast.js:46-47,254-256), padahal 0 juga ditulis broadcast saat user memblokir bot (admin-broadcast.js:272). Admin bisa mengira user yang memblokir bot sedang di-ban. Belum diubah.

### Test lama masih gagal (3, di luar cakupan)
`economy.repo.test.js`: FK `user_wallets` -> users untuk user yang tidak ada, dan ekspektasi `type`/`amount` ('income', 1) tidak cocok dengan kode ('purchase').

## Perbaikan keamanan webhook (payment.js)
**Kenapa dikomentari:** commit `78fc03d` (2026-06-26, "Loosen webhook validation for Trakteer") menonaktifkan sementara karena "menyesuaikan implementasi webhook Trakteer saat ini". Kode lama membaca `x-trakteer-token` / `authorization`; dugaan (inferensi): Trakteer tidak mengirim header itu sehingga semua webhook ditolak. Tidak ada catatan perbaikan lanjutan.
**Sekarang:**
- Header `X-Webhook-Token` (nama dari sumber pihak ketiga, BUKAN dokumentasi resmi Trakteer: **mohon konfirmasi di dashboard Trakteer > Integrasi > Webhook / dengan webhook uji**). Env: `TRAKTEER_WEBHOOK_SECRET` (sudah dipakai server.js:108). Header lain (`authorization`, `x-trakteer-token`) tidak lagi diterima.
- Perbandingan `crypto.timingSafeEqual` atas hash SHA-256 (panjang sama). Secret kosong / header hilang / salah => 401 sebelum body diparse; secret tidak di-log. JSON rusak/body bukan objek => 400; error tak terduga => 500.
- Idempotensi: donasi sudah idempoten (UNIQUE `donations.transaction_id`, `saveDonation` -> null saat duplikat). Rank: BELUM idempoten (notifikasi, referral terulang) -> kini klaim `transaction_id` di tabel baru `processed_payments` sebelum efek apa pun; klaim dilepas jika gagal sebelum rank diterapkan. Rank tanpa `transaction_id` diabaikan.
- **Bug ditemukan & diperbaiki:** `UserRepo.updateUserRank` tidak ada (pembelian rank via webhook selalu error TypeError, ditelan try/catch). Ditambahkan di `user.repo.js`.
- **PRODUKSI PERLU MIGRASI:** tabel `processed_payments` (`id` INT AI PK, `transaction_id` VARCHAR(255) NOT NULL UNIQUE, `type` VARCHAR(30) NOT NULL, `created_at` TIMESTAMP DEFAULT CURRENT_TIMESTAMP). Baru ada di `tests/schema.sql`; belum ada file di `migrations/`.
- Catatan: efek rank belum atomik dengan klaim (crash di antara keduanya mengunci transaksi); rank tidak dicek ulang jika notifikasi Telegram gagal (klaim tetap, rank sudah diterapkan).
- Top-up: tidak disentuh (lihat baris "Top-up koin via webhook", not-implemented).

## Analisis economy (belum ada perubahan kode/test)
Penulis ke `user_wallets`/`coin_transactions` hanya di `src/repositories/economy.repo.js`:
| Operasi | Pemanggil | type | tanda amount |
|---|---|---|---|
| `addCoins` | referral.service.js:39 | `referral_bonus` | + |
| `addCoins` | referral.service.js:85 | `cofounder_bonus` | + |
| `spendCoins` | hitme.js:95 (Super Hit) | `spend_super_hit` | - (disimpan negatif) |
| `spendCoins` | rank.js:88 (beli rank) | `spend_rank_purchase` | - |
| `getWallet` | banyak | (tanpa baris transaksi) | INSERT wallet saldo 0 jika belum ada |
Tidak ada tipe `purchase`/`income`/`expense`/`refund`/`admin_grant`/`spend_extend_chat` yang benar-benar dipakai; JSDoc economy.repo.js (baris 23, 60) menyebut tipe yang tidak sama dengan pemakaian nyata. Test lama mengharapkan `income`/`expense`: usang.
**Ketidakkonsistenan / risiko (menunggu keputusan pemilik):**
1. **Top-up tidak pernah mengkredit koin.** `/topup` membuat link Trakteer (`type=topup`, `item=koin_10|50|100`), tetapi webhook `payment.js` hanya mengenali `UPGRADE;...` (rank) atau donasi; `COIN_PACKAGES` (payment.js:10) tidak dipakai dan tidak ada `addCoins` di jalur payment. User yang bayar tidak mendapat koin. Belum bisa diverifikasi apakah Trakteer meneruskan `type/tid/item` ke webhook.
2. ~~Verifikasi secret webhook dikomentari~~ DIPERBAIKI (lihat "Perbaikan keamanan webhook").
3. ~~Beli rank dengan koin tidak atomik~~ DIPERBAIKI (lihat "Verifikasi economy").
4. `addCoins`/`spendCoins` mengembalikan false saat error (mis. FK user tidak ada); pemanggil referral mengabaikan hasilnya.
5. ~~Super Hit tidak refund~~ DIPERBAIKI (lihat "Verifikasi economy"). Sisa: `handleRankPurchase` (idempotensi webhook rank) sudah tercakup di payment.test.js.
Dampak ke test: tipe/tanda transaksi di atas konsisten antar pemanggil (positif untuk masuk, negatif untuk keluar), jadi test repo bisa ditulis dari kode; yang butuh keputusan adalah poin 1-3.

## Verifikasi economy (selesai)
- `economy.repo.js`: `spendCoins` kini memakai `UPDATE ... SET balance = balance - ? WHERE user_id = ? AND balance >= ?` + cek `affectedRows` (saldo tak pernah negatif, aman untuk permintaan bersamaan). Baru: `spendCoinsAndRun` (potong + action dalam satu koneksi/transaksi; action gagal -> ROLLBACK, error dilempar), `purchaseRankWithCoins` (potong + `assignRank` atomik; `assignRank` kini menerima `connection` opsional), `refundCoins`.
- `rank.js` memakai `purchaseRankWithCoins` (alur lama potong lalu assign terpisah dihapus).
- Super Hit (hitme.js): sebelumnya TIDAK ada refund (processHitMeRequest menelan error/validasi gagal). Kini `processHitMeRequest` mengembalikan boolean; jika false/melempar, koin dikembalikan via tipe baru `refund_super_hit` (positif). Catatan: pesan "1 koin digunakan" sebelum proses dihapus; pesan sukses dari `createHitMeRequest` tetap. Batasan: Telegram tidak bisa di-rollback, jadi ini kompensasi (refund), bukan satu transaksi DB.
- Schema test: `user_wallets.balance` dan `coin_transactions.amount` = DECIMAL(18,4) (schema.sql + schema.missing.sql). `getWallet` mengembalikan `balance` sebagai number (mysql2 memberi string untuk DECIMAL). **DB produksi butuh migrasi terpisah** (belum dijalankan, jangan ALTER dari test): `ALTER TABLE user_wallets MODIFY balance DECIMAL(18,4) NOT NULL DEFAULT 0; ALTER TABLE coin_transactions MODIFY amount DECIMAL(18,4) NOT NULL;` -- cek tipe produksi lebih dulu. Kolom `amount` transaksi yang dibaca langsung dari SQL tetap string; konversi hanya di `getWallet`.
- Test: `tests/repositories/economy.repo.test.js` ditulis ulang (22 test: batas saldo, ditolak tanpa perubahan, assignRank gagal -> koin kembali, Promise.all hanya satu berhasil, Super Hit gagal -> refund, pecahan 0.5/0.4). `tests/repositories/economy.test.js` (usang, mengharapkan income/expense dan DROP semua tabel) DIHAPUS. Test Super Hit men-stub `ChatManager` karena tabel `anonymous_chats` belum ada di schema test.
- Hasil: file economy 22/22 lulus; seluruh suite 8 file / 117 test lulus.

## Verifikasi Show Me
Test: tests/features/showme.test.js (51 test, handler asli + MySQL test, Telegram di-stub), 51/51 lulus. Percobaan perbaikan: 1 dari 3.
Tercakup: minta (happy path, user belum terdaftar, rank lain, confession sendiri, id aneh, sedang chat, klik dobel/bersamaan), rate limit (jendela, per action_type, per user, rank system on/off, default 1, confession_window_hours), antrian per owner, gagal kirim ke owner (403/lain), setuju/tolak (klik dobel, callback silang, bukan owner, id aneh, owner tak ada di DB, getChat gagal, edit gagal -> fallback), kedaluwarsa 24 jam. DB: hanya action_rate_limits (showme) yang ditulis; dicek langsung.
Request kini disimpan di DB (lihat "Persistensi Show Me"); sebelumnya hanya di memori.

### Bug kode yang diperbaiki
1. getActionLimitByRank, getConfessionLimitByRank, getEffectiveRank hilang sejak refactor phase 2 (9ee1c7f): Database.* = undefined, jadi SETIAP klik Show Me berakhir TypeError -> "Terjadi kesalahan". Dikembalikan ke confession.repo.js persis seperti versi sebelum refactor (rank system off -> rank member; rank tak dikenal -> batas 1).
2. showme.js: gender/rank/origin tidak di-escape untuk MarkdownV2 (mis. origin "Jakarta-Selatan" atau gender "laki-laki" -> Telegram 400, Show Me gagal). Kini di-escape di notifikasi owner dan pesan data.
3. showme.js: tombol "Daftar Sekarang" mengirim reply_markup bersarang (Markup object, bukan .reply_markup) sehingga tombol tidak muncul. Diperbaiki.

### Keputusan Show Me (menggantikan pertanyaan terbuka; semua diterapkan)
Hasil: showme.test.js + confess.test.js 102/102 lulus.
1. **Tombol:** opsi (a). confession.handler.js kini membuat `show_me:<channel_message_id>` dan `report_start_<channel_message_id>` (handler Show Me & Report sama-sama mencari by channel_message_id; sama seperti sebelum refactor). Report ikut benar, tetapi alur Report belum dites (fiturnya sendiri masih unverified).
2. **Kuota:** dicatat hanya setelah notifikasi ke owner berhasil (atau saat masuk antrian). Gagal kirim -> kuota tidak terpakai. Ditolak owner -> kuota tetap terpakai (disengaja, anti-spam).
3. **Privasi hide_*:** TIDAK diterapkan. Persetujuan eksplisit owner dianggap mengalahkan flag hide (inti fitur Show Me). Ubah bila maksudmu lain.
4. **Race:** kunci per peminta (`inFlight`); klik paralel hanya diproses sekali, kuota tidak bisa dilewati.
5. **showme_max_count NULL:** `getActionLimitByRank` memakai `?? 1` (berlaku juga untuk confess/hitme).
6. **Id:** harus angka murni (maks 15 digit), selain itu "Confession tidak ditemukan".

## Persistensi Show Me
- Request & antrian per owner kini di tabel `showme_requests` (migrations/003_add_showme_requests.sql, juga di tests/schema.sql). Repo: src/repositories/showme.repo.js. Handler showme.js memakai repo (UPDATE bersyarat status='pending' -> aman klik ganda); kedaluwarsa 24 jam via `expireOld` + timer cleanup; antrian dilanjutkan setelah restart (`listPendingByOwner`).
- Test: tests/features/showme.test.js (blok "tersimpan di DB"). Suite penuh: 9 file / 185 test lulus (2026-11-13).
- **PRODUKSI PERLU MIGRASI:** jalankan migrations/003_add_showme_requests.sql (belum dijalankan).

## Verifikasi registrasi
Test: tests/features/register.test.js (23 test, `registerCommand` + `startCommand` asli, MySQL test, Telegram di-stub). Seluruh suite: 10 file / 208 test lulus. Percobaan perbaikan: 1 dari 3 (5 gagal awal = bug kode, semua diperbaiki).
Tercakup: /register & btn_register, sudah terdaftar, di grup, gender -> asal -> baris DB (trim, '-' = NULL, tanpa username), sesi per user, kode referral dari /start (valid, kosong, diri sendiri, non-angka, referrer belum terdaftar, tidak berubah untuk user lama), tanpa reward/payout saat daftar.
### Bug diperbaiki (src/commands/register.js)
1. Tombol gender basi (sesi hilang setelah restart / user sudah terdaftar) -> TypeError `ctx.session.registration` undefined. Kini membalas "Sesi pendaftaran tidak ditemukan. Ketik /register".
2. `gender_(.+)` menerima nilai apa pun (callback palsu tersimpan ke DB). Kini whitelist: male/female/other.
3. Asal > 100 karakter -> INSERT gagal (VARCHAR(100)) -> "Gagal mendaftar" tanpa penjelasan. Kini ditolak dengan pesan jelas, sesi tetap.
4. Daftar ganda/paralel (ER_DUP_ENTRY) -> "Gagal mendaftar". Kini "Kamu sudah terdaftar." dan data lama tidak ditimpa.
5. Import `processReferralRewards` dihapus dari register.js (tidak terpakai; komentar menjelaskan reward ada di payment.js).
Belum tercakup: validasi membership di /start (hanya dilewati), blok kode duplikat /register vs btn_register (tidak diubah), trigger referral lewat webhook rank.

## Verifikasi komentar
Test: tests/features/comment.test.js (13 test, tanpa DB, Telegram di-stub). Tidak ada bug perilaku; hanya 2 error lint `no-unreachable` (blok catch yang tak pernah tercapai di stub) diperbaiki dengan menyederhanakan stub.
Tercakup: kirim ke grup diskusi (Markdown, URL), group id numerik, DISCUSSION_GROUP_ID kosong, gagal kirim -> null tanpa melempar (menfess lanjut tanpa tombol Comment), keyboard dengan/tanpa URL, listener grup memanggil next(), /debug_comments hanya untuk ADMIN_ID, utilitas.
Catatan (tidak diubah): (1) URL komentar `https://t.me/c/<id>/<msg>/<msg>` belum dicek di Telegram asli; ini pesan biasa di grup, bukan thread komentar channel. (2) `handleNewComment`, `saveCommentData`, `findConfessionAuthor`, `getCommentStats` masih stub: tidak ada notifikasi komentar ke pembuat menfess. (3) `/debug_comments` memakai env `ADMIN_ID` yang tidak ada di daftar env CLAUDE.md (hanya ADMIN_USERNAME); tanpa itu perintah diam. (4) `.replace('-100','')` mengganti kemunculan pertama di mana pun, bukan hanya prefix (aman untuk id supergroup normal). Alur lengkap menfess -> grup -> channel sudah dites di confess.test.js.

## Verifikasi Hit me / chat anonim
Test: tests/features/hitme.test.js (51 test, `hitMeCommand` asli + MySQL test, Telegram di-stub). Seluruh suite: 12 file / 272 test lulus. Percobaan perbaikan: 1 dari 3.
Konteks: ChatManager/RequestManager sudah dipindah ke DB (`anonymous_chats`, `hitme_requests`; DDL ada di README.md) tetapi hitme.js, bot.js dan request-manager.js masih memakai API versi lama. Hasilnya fitur ini mati total di kode lama (46 dari 51 test gagal sebelum perbaikan).
### Bug diperbaiki
1. `chatManager.isUserInChat()` (async) dipakai tanpa `await` di hitme.js -> Promise selalu truthy -> SETIAP klik Hit Me/Super Hit dijawab "sedang dalam sesi chat lain".
2. hitme.js memanggil method yang tidak ada: `syncSessionsWithDatabase`, `forceCleanupUserSession`, `getActiveSessionCount`, `getAllActiveSessions`, `debugActiveUsers`, `requestManager.getPendingRequestCount`; validasi memakai `Database.getActiveChatSession` (tabel lama `chat_sessions`). Kini validasi memakai `anonymous_chats` lewat chatManager; method yang hilang ditambahkan ke ChatManager/RequestManager (async).
3. request-manager.js memanggil `ConfessionRepo.getEffectiveRankId/getActionLimitByRankId` (tidak ada) -> TypeError tiap request. Kini `getEffectiveRank` + `getActionLimitByRank(rank,'hitme')` (sama dengan confess/showme; rank system off -> member).
4. Tombol Hit Me di channel/grup: konfirmasi, batas rank, "sudah mengirim" dan error dibalas lewat `ctx.reply` = PESAN PUBLIK di channel/grup. Kini semua ke DM hitter; DM dicek dulu (hitter belum start bot -> alert, tanpa request).
5. Tombol "End Chat" di pesan awal sesi (`end_chat_<id>`) tidak punya handler (hanya `end_chat`). Kini regex `end_chat(_id)?`.
6. Pesan chat memakai `parse_mode: Markdown` dengan teks bebas user: `*`, `_`, backtick -> Telegram menolak -> "Gagal mengirim pesan, lawan mungkin memblokir". Kini teks polos.
7. Terima/Tolak tidak atomik: klik ganda membuat dua sesi / dua notifikasi. Kini UPDATE bersyarat `status='pending'`; hanya pembuat confession yang bisa menekan. End chat juga bersyarat (notifikasi sekali).
8. Pembuat memblokir bot: request dihapus tetapi hitter tetap diberi "terkirim", kuota terpakai, leaderboard naik. Kini hitter diberi tahu gagal; kuota/leaderboard tidak tercatat; Super Hit di-refund.
9. Leaderboard `weekly_hitme_received` dan achievement FIRST_HIT sebelumnya dicatat sebelum request dibuat (dan terhitung walau gagal); `getTotalHitsReceived` menghitung `chat_sessions` (tabel lama). Kini dicatat setelah sukses dan dihitung dari `hitme_requests`.
10. Request kedaluwarsa (10 menit) hanya ditandai expired: hitter tidak diberi tahu dan antrian pembuat macet. Kini job `requestManager.cleanupExpired()` memberi tahu hitter dan memajukan antrian (bila yang kedaluwarsa adalah yang tertua). Job di hitme.js memanggil versi instance ini.
11. src/bot.js: teks di GRUP dari user yang sedang chat anonim ikut diteruskan ke lawan chat; `/perintah` juga diteruskan. Kini hanya chat pribadi dan bukan command. (Belum ada test otomatis: butuh `startBot()`.)
### Catatan / belum
- `/syncsessions` kini hanya menjalankan cleanup sesi tak aktif (cache memori sudah tidak ada).
- Reveal identitas: sudah dipindah (lihat "Reveal identitas (dipindah)").
- Schema test: `anonymous_chats`, `hitme_requests` ditambah ke tests/schema.missing.sql dari DDL README (tanpa FK ke confessions karena tipe id beda).
- `Database.getActiveChatSession` & fungsi lain di chat.repo.js masih untuk tabel `chat_sessions` lama (dipakai reveal-manager).
- Dua pembuat/hitter bisa menembus pengecekan "sedang chat" bila menyetujui dua request bersamaan (race langka; tidak ada unique constraint).

## Reveal identitas (dipindah)
Keputusan pemilik: dipindah ke `anonymous_chats`. Hasil: seluruh suite 13 file / 292 test lulus; reveal.test.js 20 test.
- **PRODUKSI PERLU MIGRASI:** `migrations/004_add_chat_reveal.sql` (2 ALTER: `anonymous_chats.reveal_requested_by BIGINT NULL`, `revealed_at TIMESTAMP NULL`). Belum dijalankan. Jalankan SEKALI; error 1060 = sudah ada. Tabel lama `reveal_status`/`chat_sessions` tidak ada di DDL produksi (README) dan tidak dipakai lagi.
- Alur: /reveal atau tombol Reveal -> lawan dapat Setuju/Tolak -> kartu identitas (nama & username Telegram, gender, rank, origin, id) ke kedua pihak. Selalu mutual. Bila lawan sudah meminta lebih dulu, /reveal langsung reveal. Tolak menghapus permintaan (bisa diminta lagi). Setuju/tolak hanya oleh lawan peminta, atomik (klik ganda sekali).
- Diperbaiki sekaligus: semua teks tanpa parse_mode (nama Telegram bermarkdown merusak pengiriman); `getChat` gagal -> fallback data DB (dulu seluruh reveal gagal); tombol dari sesi lama ditolak; lawan memblokir bot -> permintaan dibatalkan.
- Tombol Reveal diaktifkan lagi di pesan awal sesi. Setelah reveal, pesan chat berlabel `@username` pengirim (dulu hanya dijanjikan di teks, tidak diimplementasikan); tanpa username tetap label peran.
- Sisa: fungsi reveal lama di chat.repo.js (`checkRevealStatus`, `updateRevealStatus`, `getSessionRevealStatus`) dan `Database.*` terkait tidak dipakai lagi (tabel lama); belum dihapus. `getUserDisplayName` dihapus (tidak dipakai).

## Top up koin
Test: tests/features/topup.test.js (36 test). Seluruh suite lulus.
- **Masalah lama:** tombol /topup mengarahkan user ke Trakteer dengan query `type/tid/item/price` yang tidak dikenal Trakteer, dan webhook tidak pernah menambah koin: user yang bayar TIDAK mendapat koin.
- **Sekarang:** URL /topup memakai pola yang sama dengan beli rank: `quantity = harga/1000`, `supporter_message = TOPUP;{item};{userId}`, `step=2`. Webhook mengenali awalan `TOPUP;`, memvalidasi paket (`src/utils/coin-packages.js`, satu sumber untuk menu & webhook), user terdaftar, `price >= harga paket` (bayar lebih tetap koin paket), lalu menambah koin lewat `EconomyRepo.addCoins` (type `topup`). Idempotent per `transaction_id` lewat `processed_payments` (type `coin_topup`); klaim dilepas bila koin gagal masuk atau user belum terdaftar (retry Trakteer bisa masuk). Notifikasi ke user opsional (gagal tidak membatalkan).
- `/topup` kini tidak melempar bila `TRAKTEER_URL` kosong/tidak valid ("Top up belum tersedia").
- **PERLU DICOBA DI TRAKTEER ASLI sebelum dipercaya:** (1) bahwa `supporter_message` dari query `?supporter_message=` benar-benar muncul di payload webhook (asumsi sama dengan alur rank/UPGRADE yang sudah ada), (2) `price` di payload = total bayar. Paket Rp10.000 = 10 koin; coba satu transaksi nyata dan cek `coin_transactions`.
- Harga paket: 10 koin Rp10.000, 50 koin Rp45.000, 100 koin Rp80.000 (nilai lama, tidak diubah).

## Verifikasi /start
Test: tests/features/start.test.js (36 test; 18 gagal di kode lama). Seluruh suite: 15 file / 364 test lulus.
### Bug diperbaiki
1. Tombol Bantuan: `help_menfess`, `help_chat`, `help_commands` menampilkan `undefined` (kunci `LEGAL_TEXTS` dihitung salah dengan `split('_')[1]`) -> Telegram menolak edit. Kini kunci benar.
2. Tombol "📜 Lihat Menfess" di menu utama TIDAK punya handler (tombol mati). Kini menampilkan 5 menfess published terakhir milik user (80 karakter + tanggal + link channel), teks polos.
3. `check_membership`: `setTimeout(() => showMainMenu(ctx), 1500)` tanpa catch -> bila gagal jadi unhandled rejection (proses Node bisa mati). Kini ditangkap.
4. Membership: status `restricted` selalu dianggap anggota, padahal Telegram memakai `restricted` + `is_member=false` untuk user yang sudah KELUAR. Kini cek `is_member`.
5. Kode referral: `parseInt` longgar menerima "123abc", "1e3" -> referrer salah. Kini hanya angka murni (maks 15 digit, > 0, bukan id sendiri).
6. `/start` di grup menampilkan menu (dan Admin Panel untuk admin!) di chat umum. Kini hanya chat pribadi.
7. Admin Panel: teks menampilkan literal `

` (escape ganda) dan nama admin bermarkdown (`_`, `*`) merusak pesan. Kini diperbaiki.
8. admin.js: `configService` tidak di-import -> ReferenceError saat tombol toggle referral/iklan diklik; dan `answerCbQuery` dipanggil dua kali (error Telegram setelah nilai berubah). Kini keduanya benar.
### Catatan / belum
- URL tombol Join Channel/Grup di-hardcode (`t.me/fwb_confess`, `t.me/fwb_confesschat`) di middleware/membership.js; tidak dari env. Tidak diubah.
- **Dua mekanisme config tidak sinkron:** `configService` (cache memori yang dimuat saat start) vs `Database.getConfig/setConfig` (langsung DB). `handlers/admin/admin-settings.js` menyimpan batas iklan (`ads_watch_daily_limit`) dengan `Database.setConfig`, tetapi `watchAd.js` membacanya dari `configService` -> perubahan baru berlaku setelah bot restart. Perlu dibereskan di sesi "Panel admin bot / feature flag".
- Cek membership memakai 2 panggilan `getChatMember` per /start (dan tiap /menfess); tanpa cache.

## Verifikasi panel admin (sebagian)
Test: tests/features/admin-panel.test.js (29 test). Seluruh suite: 16 file / 393 test lulus.
### Bug diperbaiki
1. **Semua alur "kirimkan angka/ID" di panel admin mati.** Handler teks untuk `set_max`, `set_hours`, `set_msg_hit/success`, `set_rank_limit`, `set_rank_price`, `promote_user_*`, `set_ref_reward_*`, `add_cofounder`, `set_ad_limit`, `search_user`, dan seluruh alur ban/unban/cek ban (`ban_user_id`, `ban_duration_custom`, `ban_reason`, `unban_user_id`, `check_ban_id`) hilang saat refactor (`d19a084` dan sebelumnya): tombol menyimpan state, tetapi balasan admin ditelan tanpa efek (tanpa pesan error). Dipulihkan dari `e5c1fc5` di `src/handlers/admin/admin-input.js` (validasi diperketat: angka murni, rentang, bukan `parseInt` longgar), disambung di `admin.js`; hanya admin; state tak dikenal diteruskan (`next`).
2. Tombol di layar Edit Rank (`admin_rank_toggle_<rank>`, `admin_rank_setlimit_<rank>_<aksi>`) tidak terdaftar -> mati. Kini terdaftar. Tombol "Batal"/"Kembali" menunjuk `admin_rank_edit_*` (milik CRUD rank) -> kini `admin_rank_limit_edit_*`.
3. Menu yang dipanggil setelah admin mengetik teks (`handleAdminAdSettings`, `handleAdminReferralSettings`, `handleAdminManageCoFounder`) memakai `answerCbQuery/editMessageText` yang gagal pada update teks -> kini edit bila dari tombol, reply bila dari teks.
4. Preview pesan rate limit dikirim dengan Markdown; teks admin berisi `_`/`*`/`[` membuat kirim gagal SETELAH nilai tersimpan ("Gagal menyimpan" padahal tersimpan). Kini teks polos.
5. **Config tidak sinkron:** `Database.setConfig` (admin-settings: batas iklan, rate limit, dll.) hanya menulis DB, sedangkan `configService` (dipakai watchAd, maintenance, leaderboard, rank, search, confession handler) membaca cache memori -> perubahan berlaku setelah restart. Kini `config.repo.setConfig` menulis-tembus (write-through) ke cache; `configService.set` menulis DB dulu baru cache (gagal DB tidak membuat cache menyimpang).
6. `UserRepo.countNewUsers` (SQL ada backtick ganda) -> error sintaks: menu "User Baru" admin selalu gagal. Diperbaiki.
### Catatan / belum
- ~~Pengaturan "Maksimal menfess per window"~~ DIHAPUS atas keputusan pemilik (tidak dibaca kode mana pun; batas sebenarnya = `rank_confession_limits.max_count`). Tombol `admin_rl_set_max`, handler `handleAdminRlSetMax`, case input `set_max` dibuang; menu Rate Limit kini hanya jam window + dua pesan, dengan keterangan bahwa jumlah ditentukan rank. Baris `confession_max_per_window` lama di `bot_config` (bila ada) tidak dipakai dan boleh dihapus manual.
- Banyak handler admin tidak menjawab callback (`answerCbQuery`) -> indikator loading di klien bertahan beberapa detik; fungsi tetap jalan.
- `admin_rank_toggle_*` hanya mengubah `is_active` (lewat `updateRankLimit` kolom confess); tidak dites efeknya pada pembelian rank.
- Belum diperiksa: broadcast, laporan, statistik (isi), CRUD definisi rank, detail user & ban dari daftar user (hanya dipastikan menu terbuka tanpa error).

## Verifikasi rakitan bot (middleware + router teks)
Test: `tests/features/bot-router.test.js` (34 test, `setupBot()` asli + MySQL test, Telegram di-stub). Suite penuh: 17 file / 427 test lulus. 6 test gagal di kode lama.
Perubahan `src/`:
- `src/bot.js`: logika rakitan dipindah ke `export function setupBot(bot)` (agar bisa dites); `startBot()` memanggilnya. `bot.catch` pindah ke `startBot`. Cron "pembersihan tiap 60 menit" dihapus: memanggil `RequestManager.cleanupExpiredRequests()` yang tidak ada (selalu TypeError); pembersihan sudah jalan tiap 5 menit lewat `setupCleanup` di hitme.js. Panggilan kedua `handleOriginText(ctx, () => {})` di router dibuang (tak berefek).
- `middleware/admin-auth.js`: `isAdmin(undefined)` melempar TypeError untuk update tanpa pengirim (channel_post dll.) bila ADMIN_ID diset; kini mengembalikan false.
- `middleware/maintenance.js`: membalas SETIAP pesan anggota di grup saat maintenance (spam); kini hanya membalas di chat pribadi, callback dijawab alert, promise di-await dan error ditelan.
- `middleware/badge-enforcer.js`: `ctx.setChatAdministratorCustomTitle(title)` salah argumen (Telegraf butuh `(userId, title)`), jadi badge tidak pernah terpasang; diperbaiki.
Tidak dites: `startBot()` (setMyCommands, setChatMenuButton, cron mingguan, SIGINT), mode webhook di server.js, perilaku badge di Telegram asli (bot harus admin yang mempromosikan user; kalau tidak API menolak 400).
Catatan: `getChatMember` + query DB berjalan untuk setiap pesan teks di grup (biaya per pesan); dibiarkan.

## Verifikasi rank (/rank, beli dengan koin)
Test: `tests/features/rank.test.js` (25 test; `rankCommand` asli + MySQL test). Suite penuh: 18 file / 452 test lulus.
Perbaikan `src/`:
- `commands/rank.js`: user belum terdaftar kini dapat ajakan /register (sebelumnya `getWallet` melempar FK -> "Terjadi kesalahan"); `TRAKTEER_URL` tidak valid tidak lagi merusak seluruh menu (tombol URL dilewati); rank tanpa harga tidak ditampilkan, rank tanpa harga koin/Rupiah hanya punya tombol yang relevan (`price_idr` null/0 tidak lagi membuat `toLocaleString` error / quantity 0); aksi `buy_rank_coin_*` kini cek flag `feature_rank_purchase_enabled` (tombol lama tetap bisa beli saat fitur dimatikan), cek user terdaftar, tolak rank tanpa harga koin (sebelumnya "Gagal" menyesatkan) dan tolak membeli rank yang sudah dimiliki (sebelumnya koin terpotong tanpa efek).
- `repositories/economy.repo.js` `purchaseRankWithCoins`: baris user dikunci (`SELECT ... FOR UPDATE`) lalu rank dicek di dalam transaksi; klik ganda cepat dengan saldo cukup dua kali sebelumnya memotong dua kali. Kini yang kedua melempar `RANK_NOT_CHANGED` -> rollback -> pesan "tidak ada koin yang dipotong lagi".
Pertanyaan terbuka (tidak diubah):
1. ~~Downgrade berbayar~~ DIPUTUSKAN: dilarang (hanya koin; webhook Rupiah tetap menerapkan karena uang sudah dibayar). Aturan `isUpgrade` (rank.js): target harus melebihi rank sekarang di minimal satu dari `max_count`/`hitme_max_count`/`showme_max_count`. Menu menyembunyikan rank yang sama/lebih rendah (pesan "rank tertinggi" bila tak ada); aksi beli menolak. Rank sekarang tanpa baris limit -> boleh beli. 7 test baru (rank.test.js 38 test).
2. ~~Reward referral untuk pembelian koin~~ DIPUTUSKAN: ikut memicu. `triggerReferralReward` dipindah dari payment.js ke `services/referral.service.js` (diekspor) dan dipanggil juga dari `buy_rank_coin_*` setelah pembelian sukses. Reward hanya sekali per user baru (cek `referral_payouts`). 6 test baru di rank.test.js (3 gagal tanpa panggilan), 2 test di payment.test.js (jalur webhook Rupiah, sebelumnya tak dites).
3. Rank tidak punya masa berlaku (permanen); migrasi 002 (`ranks`, `rank_expires_at`) tidak terhubung ke kode.
4. Nama rank dengan karakter Markdown (`_`, `*`) merusak pesan menu (parse_mode Markdown); nama rank dibuat admin.
5. Saldo kurang: pesan hanya menyuruh top up, tanpa tombol Top Up.

## Verifikasi profil + privasi
Test: `tests/features/profile.test.js` (46 test; `profileCommand` + `confessCommand` asli, MySQL test). Suite penuh: 19 file / 513 test lulus.
Bug yang diperbaiki:
- **Toggle privasi tidak pernah berfungsi:** `setPrivacyField` (user.repo.js) menulis `` `\${field}` `` sebagai nama kolom harfiah -> SQL error. Kini benar; privasi terbukti memengaruhi pesan menfess di channel (hide username/gender/origin -> `xxxxx`).
- `/profile` dan tombol Profile menampilkan dua tampilan berbeda (command tanpa limit/referral, tombol tanpa origin/gender/achievement). Disatukan di `showProfile` (superset); `/profile` memakainya.
- `/profile` dan semua aksi edit/privasi bisa dipakai di grup (data pribadi tampil di grup, mode edit origin bisa dipicu). Kini `privateChatOnly`.
- Referral dibatasi rank: perbandingan `rank !== 'Member'` (huruf besar) padahal rank di DB `member` -> member dianggap boleh refer. Kini case-insensitive.
- User belum terdaftar: `getTotalUserConfessions` melempar TypeError; `setGender`/`askOrigin`/`togglePrivacy` diam-diam "berhasil". Kini pesan "belum terdaftar".
- Edit origin: tanpa batas panjang (kini maks 100 seperti registrasi), teks "/perintah" dan teks dari grup bisa tersimpan sebagai origin, balasan memakai Markdown dengan input user (karakter `_ * [` membuat balasan gagal setelah DB berubah) -> teks polos. Teks profil kini meng-escape username/origin/gender/judul achievement.
- `set_gender_*` menerima nilai apa pun -> hanya male/female/other.
- Pengecekan membership gagal tidak menjawab callback (spinner menggantung) -> dijawab.
- Stub kosong `btn_back_to_start` dibuang.
Belum / catatan:
- `formatConfessionMessage` (formatters.js) tidak meng-escape `gender`/`origin` saat dikirim dengan parse_mode Markdown; origin berisi `_`/`*` bisa membuat kirim ke channel ditolak Telegram (tidak bisa dites dengan stub; lihat juga pertanyaan #6 menfess). Batas panjang kini 100, tapi karakter tidak dibatasi.
- `pendingOriginEdit` hanya di memori (hilang saat restart) dan tidak kedaluwarsa.
- Tombol "Menu Utama" (`back_to_main`) diuji di start.test.js, bukan di sini.

## Verifikasi leaderboard (+ job reset mingguan)
Test: `tests/features/leaderboard.test.js` (34 test; kode asli + MySQL test, hanya `Date` dipalsukan). Suite penuh: 20 file / 547 test lulus; lint 0 error.
Bug yang diperbaiki:
- **Pergantian tahun:** kunci minggu memakai `getWeek` + `getFullYear()`. 29-31 Des yang termasuk minggu 1 tahun berikutnya dicatat sebagai (minggu 1, tahun lama) -> bercampur dengan minggu 1 awal tahun lama, dan reset mingguan di awal Januari membaca baris yang salah. Kini `getWeekKey()` (leaderboard.repo.js) memakai `getWeekYear`; dipakai recordAction, /leaderboard, dan reset.
- **Privasi:** papan & pengumuman pemenang menampilkan `@username` walau user menyembunyikan username (hide_username). Kini tampil "Anonim" (badge tetap diberikan).
- **Markdown:** username berisi `_` merusak pesan; pengumuman pemenang yang gagal terkirim = pemenang tak diberi tahu padahal badge sudah dipasang. Kini di-escape (`escLegacyMd`).
- **Refresh:** `message is not modified` (isi sama) memicu `answerCbQuery` kedua yang melempar; kini callback dijawab tepat sekali ("Sudah yang terbaru" / "Gagal").
- **Seri:** `ORDER BY score DESC` tanpa pemutus -> urutan tak tentu; kini seri diurutkan siapa yang lebih dulu tercatat (`l.id`).
- Duplikasi kode (query & teks papan di 3 tempat) dirapikan: `LeaderboardRepo.getTop/getWeekKey/displayName`.
Catatan / terbuka:
1. ~~Top Donatur selalu kosong~~ DIPUTUSKAN: disembunyikan dari /leaderboard (donasi tidak dicatat; docs/01 menyebut dinonaktifkan). Job reset mingguan masih memeriksa kategori donatur, tetapi tidak pernah ada pemenang. Test: tidak tampil walau ada baris weekly_donations.
2. docs/01 baris 20 menyebut top up koin masuk leaderboard, baris 62 menyebut tidak. Kode: tidak.
3. Fitur dimatikan secara default (`feature_leaderboard_enabled`); reset mingguan tetap jalan walau fitur mati.
4. Reset tidak idempoten: job dijalankan dua kali (mis. restart tepat setelah Senin 00:01) mengumumkan dua kali.
5. Badge: satu per user (menang di dua kategori -> yang terakhir menimpa); tampil di grup hanya jika bot admin dengan hak ubah title.
6. Cron di `startBot()` belum dites.

## Verifikasi tonton iklan (+ webhook iklan selesai)
Test: `tests/features/watch-ad.test.js` (41 test; `watchAdCommand` + `createAdWebhookRouter` asli, MySQL test, supertest). Suite penuh: 21 file / 589 test lulus; lint 0 error.
Perubahan `src/`:
- Baru `repositories/ad.repo.js` (SQL tidak lagi di command/route; fungsi menerima koneksi transaksi).
- **Batas harian bisa dilewati:** batas hanya dicek saat token DIMINTA (menghitung tontonan selesai). User bisa meminta banyak token lalu menyelesaikan semuanya: tes membuktikan 6 token = 6 hadiah di kode lama. Kini batas dicek ulang saat KLAIM di dalam transaksi, setelah mengunci baris user (`FOR UPDATE`) supaya klaim paralel berjalan serial. Batas yang diubah admin berlaku untuk token yang sudah terbit.
- **Tidak atomik:** `incrementFreeMenfessBalance` memakai koneksi pool lain di luar transaksi; jika pencatatan riwayat gagal, saldo sudah bertambah tetapi token tetap `pending` -> bisa diklaim lagi. Kini token, saldo, riwayat satu transaksi.
- Secret dibandingkan dengan `!==` -> `isValidWebhookToken` (waktu-konstan, fail closed). Tanpa body JSON, `req.body` undefined membuat 500 -> 401. Token non-string (objek/array) membuat query aneh/500 -> 400 (format hex <= 64). Token tidak lagi ditulis ke log (sebelumnya token klaim tercetak di log bot).
- Fitur dimatikan admin: webhook menolak (403) walau token sudah terbit.
- `/tontoniklan`: user belum terdaftar kini ditolak; URL dibangun dengan `URL` (query yang sudah ada tidak rusak, URL tak valid -> pesan konfigurasi); config batas rusak (`abc`, `-5`) memakai default 3 (sebelumnya NaN = tanpa batas / batas negatif).
Catatan / terbuka:
1. Tidak ada waktu tonton minimal: situs iklan bisa memanggil webhook seketika; keamanan bergantung pada situs eksternal (secret dibagi).
2. `ad_view_tokens` yang kedaluwarsa tidak pernah dibersihkan (status tidak diubah ke `expired`).
3. Saldo gratis dipakai di confession.handler (tercakup confess.test.js); pengurangan setelah kirim bisa terpakai dua kali pada dua pesan bersamaan (tidak diubah).
4. Panel admin (`admin_ad_toggle_feature`, set batas harian) tercakup di start.test.js / admin-panel.test.js.

## Verifikasi daget
Test: `tests/features/daget.test.js` (60 test; `dagetCommand` asli + MySQL test; hanya `Date` dipalsukan; timer panjang dicatat). Suite penuh: 22 file / 649 test lulus (2x berturut-turut); lint 0 error.
Bug yang diperbaiki:
- **Zona waktu:** waktu undian diketik user dibaca sebagai zona waktu server, ditampilkan sebagai WIB; sekarang selalu WIB (UTC+7). Penyimpanan `draw_at` memakai `toISOString()` (UTC) ke kolom DATETIME yang dibaca mysql2 sebagai waktu lokal: terbukti bergeser -7 jam setelah dibaca ulang di server UTC+7 (restart bot -> undian jatuh 7 jam lebih awal). Kini Date dikirim langsung ke mysql2 (bolak-balik konsisten). **Baris daget lama di produksi yang dibuat dengan kode lama dan ditulis dari server non-UTC mungkin bergeser.**
- **Timer > 24,8 hari:** `setTimeout` dengan delay > 2^31-1 ms langsung berjalan -> daget jauh ke depan diundi seketika. Kini timer dipecah dan dihitung ulang.
- **Undian ganda:** pengecekan `status === 'waiting'` tidak atomik; dua pemicu (dua instance/restart) bisa menyimpan pemenang dua kali dan mengumumkan dua kali. Kini `dbDrawDaget` mengklaim status dan menyimpan pemenang dalam satu transaksi (`UPDATE ... WHERE status='waiting'`); pembatalan juga bersyarat.
- **Klik ganda "Ya, Buat":** membuat dua daget; sesi kini ditutup sebelum menulis ke DB.
- **Tanggal tak ada** (31/02 jadi 03/03) kini ditolak; input salah di setiap langkah kini dijawab pesan (sebelumnya diam); teks langkah 2-4 dan layar konfirmasi tadinya terpotong ("...") dan tanpa format waktu -> ditulis lengkap, konfirmasi memuat rank, jumlah pemenang, waktu WIB, dan jumlah peserta saat ini.
- **Rank:** pilihan rank di wizard kini dari `rank_confession_limits` (rank aktif; fallback daftar bawaan bila tabel kosong). Sebelumnya daftar tetap (bronze/gold/...) sehingga rank buatan admin (mis. `vip`) tidak bisa dipilih dan pemiliknya tak pernah menang.
- Waktu undian dicek ulang saat konfirmasi (user bisa menunggu lama). Kegagalan pengumuman ke channel tidak lagi membuat pesan "Gagal membuat daget" padahal daget sudah tersimpan. Kontak admin di pesan pemenang (`@jzxty` tertanam di kode) kini dari `ADMIN_USERNAME`. Teks di grup dari user yang sedang dalam wizard tidak lagi dianggap input. `ranks` rusak tidak melempar. Kegagalan `syncScheduler` kini ditangkap (sebelumnya unhandled rejection).
Terbuka:
1. ~~Siapa boleh membuat daget?~~ DIPUTUSKAN: hanya admin (`ADMIN_ID`). `daget_create` dan `daget_confirm_yes` memeriksa `isAdmin`; user biasa hanya melihat daftar (tombol "Buat Daget Baru" disembunyikan, klik lama dijawab alert). Tanpa `ADMIN_ID` tidak ada yang bisa membuat. 5 test baru (daget.test.js 65 test).
2. Daget tidak punya fitur batal/ubah setelah dibuat (hanya otomatis batal jika tanpa peserta); tidak ada cek peserta saat dibuat selain info jumlah.
3. Pemenang tidak dibatasi per user lintas daget; admin/pembuat bisa ikut menang.
4. Hadiah tidak ada di model data (hanya judul); pembagian dilakukan manual oleh admin.
5. Tabel produksi `dagetan`/`daget_winners` dibuat dari asumsi (schema.missing.sql); cek DB produksi.

## Catatan lingkungan test (DB dibuat ulang)
- Database `menfess_bot_test` ternyata sudah tidak ada di MySQL lokal (MariaDB 10.4.32, XAMPP) saat sesi ini; dibuat ulang kosong (`CREATE DATABASE menfess_bot_test utf8mb4`), skema diterapkan otomatis oleh `tests/global-setup.js`. Penyebab hilangnya tidak diketahui (bukan dari test: `resetDb` hanya mengosongkan tabel).
- Membangun skema dari nol menemukan satu masalah: `ad_view_tokens.expires_at TIMESTAMP NOT NULL` tanpa DEFAULT ditolak MariaDB 10.4 (NO_ZERO_DATE). `tests/schema.missing.sql` kini memberi `DEFAULT CURRENT_TIMESTAMP` (kode selalu mengisi kolom ini). DDL produksi (migrations/001) tidak diubah.
- Suite penuh dari DB bersih: 22 file / 654 test lulus.

## Verifikasi lapor konten
Test: `tests/features/report.test.js` (23 test; `reportHandler` asli + alur end-to-end via `confessCommand`, MySQL test). Suite penuh: 23 file / 677 test lulus; lint 0 error.
Bug yang diperbaiki (`handlers/report/report.js`):
- **Semua alert error tidak pernah tampil:** handler memanggil `answerCbQuery()` di awal, lalu `answerCbQuery(teks, {show_alert})` lagi untuk "belum terdaftar", "tidak ditemukan", "milik sendiri", "sudah pernah melapor". Telegram hanya menerima satu jawaban per callback, jadi user melihat tombol diam tanpa penjelasan (dan error tercatat di bot.catch). Kini tiap cabang menjawab tepat sekali.
- **DM gagal (user belum /start atau memblokir bot):** `sendMessage` melempar tak tertangkap dan sesi sudah tersimpan. Kini alert berisi petunjuk ("buka chat dengan bot, tekan /start") dan sesi hanya disimpan setelah DM terkirim.
- **Simpan gagal:** sesi sudah dihapus sehingga "coba lagi nanti" mustahil tanpa klik Report ulang dari channel. Kini sesi dikembalikan dan ada tombol "Coba lagi".
- **Balapan antar sesi:** `hasUserReported` hanya dicek saat mulai; kini dicek lagi saat menyimpan (tabel `reports` tidak punya UNIQUE).
- Perbandingan penulis vs pelapor memakai `String()` (aman untuk id BIGINT berupa string).
Terbukti: laporan tersimpan dengan `target_message_id` = `confessions.id` (nama kolom menyesatkan) dan terbaca oleh `getReportWithDetail` (dipakai panel admin).
Belum / terbuka:
1. Sisi admin: `admin-reports.js` (daftar, detail, tandai handled/rejected, tindakan atas menfess) dan route web `/admin/reports` belum dites.
2. Tidak ada tindakan otomatis (mis. N laporan berbeda -> sembunyikan/hapus menfess) dan admin tidak diberi tahu saat laporan baru masuk; harus membuka panel.
3. Tidak ada batas laporan per user (satu user bisa melaporkan semua menfess).
4. Pelapor yang sedang di-ban tidak diblokir di channel (ban middleware hanya mencakup chat pribadi dan grup diskusi).
5. Sesi laporan hanya di memori (hilang saat restart), tanpa kedaluwarsa.
6. Kolom `reports.target_message_id` sebenarnya menyimpan id menfess (bukan id pesan Telegram); `targetChannelId` tidak dipakai (lint).

## Verifikasi panel admin: laporan
Test: `tests/features/admin-reports.test.js` (34 test; panel admin lewat `startCommand`, MySQL test, plus halaman web `/admin/reports` via supertest + EJS). 13 gagal di kode lama. Suite penuh: 24 file / 711 test lulus; lint 0 error.
Bug yang diperbaiki:
- **Isi menfess tidak di-escape** pada layar detail (parse_mode Markdown): menfess berisi `* _ \` [` membuat Telegram menolak pesan -> admin tidak bisa membuka laporan itu sama sekali. Kini di-escape (`escLegacyMd`).
- **Alasan mentah** (`fake_identity`, dst.) ditampilkan di Markdown (underscore tak berpasangan merusak pesan) dan tanpa emoji; kini label dari `reportReasonLabel` (diekspor dari handlers/report/report.js) + escape.
- **Laporan hilang dari daftar** bila menfessnya sudah tidak ada di DB (INNER JOIN) tetapi tetap terhitung di ringkasan -> `LEFT JOIN` (daftar, detail, halaman web); detail menampilkan keterangan, tanpa tombol hapus.
- **Hapus dari channel:** menfess tetap `published` sehingga masih muncul di "Lihat Menfess" penulis dengan tautan ke pesan yang sudah terhapus -> kini ditandai `deleted` (`markConfessionDeleted`), dan laporan `pending` lain atas menfess yang sama otomatis `handled`. Tombol hapus disembunyikan bila menfess tak punya `channel_message_id`; konfirmasi paksa tidak memanggil deleteMessage(null). Gagal hapus dari Telegram: laporan tetap `handled` tetapi menfess/laporan lain tidak diubah.
- `updateReportStatus` kini mengembalikan false untuk id yang tidak ada ("tidak ditemukan", bukan sukses palsu). Filter status palsu (`admin_reports_filter_foo_0`) ditolak. Tombol "Sebelumnya" tidak pernah negatif. Teks "[Lihat Detail →]" yang bukan tautan dibuang. Callback tombol laporan kini dijawab (spinner berhenti).
Catatan / terbuka:
1. `confessions.status = 'deleted'` mengasumsikan kolom VARCHAR; jika di produksi berupa ENUM, update gagal diam-diam (hanya dicatat di log) dan menfess tetap `published`. Cek skema produksi.
2. Pesan salinan di grup diskusi (forward otomatis channel) tidak ikut terhapus (id-nya tidak disimpan).
3. Penulis menfess yang dihapus tidak diberi tahu; tidak ada tombol "peringatkan/ban penulis" dari layar laporan.
4. Halaman web `/admin/reports` hanya menampilkan (tanpa tindakan); `target_message_id` pada halaman menampilkan id menfess.

## Verifikasi panel admin: broadcast
Test: `tests/features/admin-broadcast.test.js` (33 test; panel admin lewat `startCommand`, MySQL test, Telegram di-stub). Suite penuh: 25 file / 744 test lulus; lint 0 error.
Bug yang diperbaiki:
- **Fitur praktis mati:** di `commands/admin.js` hanya `admin_broadcast` (menu) yang didaftarkan. Tombol Broadcast Baru, Preview Audience, Tulis Pesan Langsung, pilihan target, Kirim, dan Batal tidak punya handler sama sekali (tombol diam). Semua kini terdaftar (admin-only, callback dijawab sekali).
- **Klik ganda "Kirim"** mengirim dua kali (draf dibaca dua kali sebelum dihapus). Kini draf diambil dulu; hanya satu broadcast boleh berjalan sekaligus.
- **Pengiriman sinkron di handler update:** handler Telegraf dibatasi 90 detik dan bot tidak merespons update lain selama pengiriman. Kini berjalan di latar belakang; hasil dilaporkan lewat edit pesan (fallback pesan baru).
- **Tanpa jeda / tanpa penanganan 429:** dikirim beruntun tanpa jeda (batas Telegram ~30 pesan/detik) sehingga user terlewat ("gagal"). Kini jeda 40 ms (`BROADCAST_DELAY_MS`) dan 429 ditunggu sesuai `retry_after` (maks 3 kali ulang).
- **Markdown rusak dari admin** (mis. `_` tak berpasangan) membuat pesan konfirmasi dan SEMUA pengiriman gagal. Kini pratinjau dikirim ke admin dengan peringatan, dan tiap penerima dicoba Markdown lalu teks biasa. Konfirmasi memuat jumlah penerima + pratinjau persis; batas 4096 karakter.
- **Target tersirat "semua user":** teks yang diketik sebelum memilih target (alur "Tulis Pesan Langsung") diam-diam dikirim ke semua user. Kini diminta memilih target.
- **Draf menggantung:** teks admin berikutnya (termasuk di grup, atau saat memakai bot seperti user biasa) ditelan sebagai draf. Kini draf kedaluwarsa 10 menit dan hanya berlaku di chat pribadi.
- **Efek samping pada data:** user yang memblokir bot (403) dulu diubah `is_active = 0` ("otomatis di-suspend") -> terhitung sebagai "banned", keluar dari target "aktif" dan dari undian daget, dan tidak pernah dipulihkan saat mereka kembali. **DIPUTUSKAN pemilik:** tidak lagi mengubah data user; pemblokir dihitung terpisah ("Memblokir bot") di laporan. Mudah dikembalikan bila memang diinginkan.
- SQL dipindah ke `repositories/broadcast.repo.js` (hitungan audience satu query, penerima, riwayat, log admin). Kegagalan mencatat riwayat/log tidak lagi membatalkan laporan hasil.
Terbuka:
1. ~~Halaman web `/admin/broadcast`, `/admin/blacklist`, `/admin/logs` 404~~ DIPUTUSKAN: dihapus dari navigasi (`NAV` di routes/admin.js) dan kartu "Broadcast" di dashboard (views/index.ejs). View `broadcast.ejs`, `broadcast-history.ejs`, `blacklist.ejs`, `logs.ejs` masih ada di `views/` tetapi tidak terpakai (belum dihapus). Broadcast hanya lewat panel admin di bot. Test `tests/features/admin-web-nav.test.js` memastikan setiap tautan `/admin/...` di dashboard tidak 404 dan tidak 500.
2. User yang sudah diblokir (`user_bans`) tetap menerima broadcast "Semua"/"Aktif" selama `is_active` = 1; target "banned" = `is_active = 0` (termasuk yang disuspend manual).
3. Draf hanya di memori (hilang saat restart); riwayat menyimpan teks dengan awalan `[target]` tanpa jumlah terkirim (jumlah ada di `admin_logs`).
4. Tidak ada penjadwalan, lampiran/foto, atau tombol di pesan broadcast.

## Panel admin web: navigasi
- Menu Broadcast, Blacklist, Logs dan kartu Broadcast di dashboard dihapus (route tidak ada -> 404). `tests/features/admin-web-nav.test.js` (2 test): semua tautan `/admin/...` di dashboard menghasilkan halaman (bukan 404/500). Suite penuh: 26 file / 746 test lulus.
- Catatan test: `users.ejs` dan `settings.ejs` memakai `csrfToken` (diisi `csurf` di server.js); app test mengisi nilai tiruan. Halaman web lain (users, confessions, chat, donations, statistics, settings POST) baru dites sebatas "bisa dirender"; isi/aksinya belum.
- Belum dites: login/logout admin web (bcrypt + session), `POST /admin/settings`, kolom `users.confession_count`/tabel `dagetan` pada statistik.

## Verifikasi cari tag
Test: `tests/features/search-tag.test.js` (28 test; `searchCommand` asli + alur end-to-end via `confessCommand`, MySQL test). Suite penuh: 27 file / 774 test lulus; lint 0 error.
Bug yang diperbaiki (`commands/search.js`):
- **Pencarian tidak pernah menemukan apa pun:** menfess menyimpan tag lengkap dengan `#` (`"#cinta,#galau"`), sedangkan pencarian memakai `FIND_IN_SET('cinta', tags)` (tanpa `#`). Kini dicari `#cinta`. Terbukti end-to-end: menfess yang dikirim lewat bot ("... #Galau #cinta") ditemukan dengan `/tag galau`.
- **Menampilkan menfess yang tidak terbit** (pending/failed/deleted) lengkap dengan tautan `.../null`; kini hanya `status = 'published'` (menfess yang dihapus admin lewat laporan otomatis tersingkir).
- **Tautan channel salah:** `t.me/<id>/<pesan>` (tanpa `c/`) tidak membuka pesan di channel privat; kini `t.me/c/<id>/<pesan>`, dan dihilangkan bila id pesan tidak ada. `TARGET_CHANNEL_ID` kosong tidak lagi melempar.
- **Markdown:** isi menfess dan nama tag (mis. `kata_kunci`) tidak di-escape -> pesan ditolak Telegram. Kini di-escape.
- **Paginasi** (sebelumnya "TODO", hanya 5 teratas): kini 5 per halaman dengan tombol Sebelumnya/Selanjutnya (`tag_page_<tag>_<offset>`), offset di luar jangkauan kembali ke halaman 1, "message is not modified" dijawab tanpa error.
- **Argumen:** `/tag  cinta` (spasi ganda), `/tag@namabot cinta`, `/tag cin-ta`, nama > 40 karakter, atau `##x` diproses/ditolak dengan benar (nama tag hanya `\w`, sama dengan hashtag yang disimpan menfess).
- SQL dipindah ke `ConfessionRepo.searchPublishedByTag`; urutan terbaru dulu dengan pemutus seri `id`.
Terbuka:
1. Hashtag menfess dibatasi `#\w+` (ASCII): tag beraksara non-Latin (mis. `#cinta💔`, huruf beraksen) terpotong/tidak tersimpan utuh; tidak diubah.
2. Menfess lama yang dibuat sebelum kolom `tags` terisi tidak punya tag, jadi tidak bisa ditemukan.
3. Hasil pencarian terbuka untuk semua user (juga di grup) dan tidak memeriksa privasi/ban penulis; hanya isi dan tautan yang ditampilkan.
4. `tags` disimpan dengan huruf asli; pencarian mengandalkan collation case-insensitive pada kolom (`tags` di produksi harus bukan `_bin`).

## Verifikasi panel admin: statistik
Test: `tests/features/admin-stats.test.js` (16 test; panel admin lewat `startCommand`, MySQL test, plus halaman web `/admin/statistics` dan `/admin/chat`). 13 gagal di kode lama. Suite penuh: 28 file / 790 test lulus; lint 0 error.
Bug yang diperbaiki:
- **"Aktif Hari Ini" salah arti:** menghitung user yang BARU MENDAFTAR 24 jam terakhir. Kini = user berbeda yang beraksi (menfess/hit me/show me, tabel `action_rate_limits`) dalam 24 jam; label "Aktif 24 Jam Terakhir". User baru ada di statistik rinci.
- **"User Banned" salah sumber:** menghitung `users.is_active = 0` (cache; ban sementara yang sudah lewat tetap terhitung, dan user yang dinonaktifkan sebab lain ikut). Kini ban aktif di `user_bans` (permanen + sementara yang belum lewat), per user, read-only. `UserRepo.getBannedUsersCount` dipakai juga oleh menu Kelola User dan halaman web.
- **"Total Comments: 0" tetap** (komentar tidak disimpan) dihapus.
- **Tombol "Detail Stats" mati** (`admin_detailed_stats` tidak terdaftar). Kini terdaftar dan menampilkan: user baru 24j/7h/30h, menfess terbit 24j/7h/30h, chat anonim (aktif/selesai/total/identitas terungkap), request Hit Me menunggu, laporan per status, total donasi, top 5 pengirim menfess. `countNewUsers`/`getTopUsersByAction` yang sebelumnya tak terpakai kini dipakai.
- **Web `/admin/statistics` dan `/admin/chat` membaca tabel lama `chat_sessions`** (tidak lagi ditulis) sehingga "Chat Session Aktif" selalu 0 dan halaman Chat kosong. Kini `anonymous_chats` (`ChatRepo.getSessionStats`, `StatsRepo.listAnonymousChats`). Kartu "Pesan Anonymous" dihapus (isi pesan chat tidak disimpan, selalu 0).
- Refresh dua kali dalam menit yang sama tidak lagi dicatat sebagai error; waktu "Diperbarui" memakai WIB; callback tombol dijawab (spinner berhenti). Query baru dipisah ke `repositories/stats.repo.js`.
Terbuka:
1. "Aktif 24 jam" hanya mencakup aksi yang tercatat di `action_rate_limits` (menfess, hit me, show me); user yang hanya membaca/mengobrol tidak terhitung (tidak ada kolom `last_seen`).
2. `UserRepo.getBannedUsersPaginated` (daftar user banned di Kelola User) masih berdasarkan `is_active = 0`, bisa berbeda dari angka di statistik.
3. `chat.repo` fungsi lama berbasis `chat_sessions`/`anonymous_messages`/`reveal_status` (selain `getSessionStats`) tidak dipakai lagi tetapi belum dihapus. Tabel `donations` pada statistik web dihitung `SUM(total_amount)` (tidak dites terhadap data produksi).
4. Statistik web tidak punya grafik/rentang tanggal.

## Verifikasi panel admin: CRUD definisi rank
Test: `tests/features/admin-rank-crud.test.js` (53 test; panel admin lewat `startCommand`, MySQL test). Suite penuh: 29 file / 843 test lulus; lint 0 error.
Perubahan (`handlers/admin/admin-rank-management.js`, `commands/admin.js`, `rank_confession_limits.repo.js`, `admin-settings.js`):
- **Ubah dan Hapus hanya placeholder** ("sedang dalam pengembangan"). Kini: **Ubah** membuka layar edit yang sudah ada (aktif/nonaktif, tiga limit) ditambah tampilan harga dan tombol "Ubah Harga"; **Hapus** dengan konfirmasi, menolak rank `member` (bawaan) dan rank yang masih dipakai user (menyarankan nonaktifkan / pindahkan user), penghapusan atomik (`DELETE ... WHERE NOT EXISTS (user dengan rank itu)`) sehingga user yang baru mendapat rank itu tidak tertinggal tanpa definisi. Aksi `admin_rank_delete_confirm_*` didaftarkan SEBELUM `admin_rank_delete_*` (pola `(.+)` akan menelan "confirm_<rank>" sebagai nama rank).
- **Rank baru tidak aktif:** `createRankLimit` tidak mengisi `is_active` -> NULL (nonaktif), tidak muncul di menu /rank. Kini `is_active = 1`.
- **Daftar rank:** teks memuat `
` harfiah (string ter-escape ganda); `ctx.answerCbQuery()` dipanggil dua kali setelah buat rank (jawaban kedua gagal); status aktif/nonaktif dan harga tidak terlihat. Diperbaiki; callback dijawab satu kali lewat `ack`.
- **Wizard tambah rank (5 langkah, dipindah dari admin.js ke handler):** nama tanpa validasi -> kini huruf kecil + angka 2-20 karakter (nama dipakai di callback_data, pesan webhook `UPGRADE;rank;user` yang dipisah `;`, dan Markdown), unik tanpa peduli huruf besar/kecil; angka harus bilangan bulat murni (`12abc`/`1.5` sebelumnya lolos lewat parseInt) dan dalam batas (limit <= 10000, harga <= 100000 koin); langkah "Emoji" dibuang (nilainya tidak pernah disimpan, tidak ada kolom); tombol Batal membersihkan state wizard (sebelumnya teks admin berikutnya tetap tertelan); klik ganda Simpan tidak menyimpan dua kali; nama yang direbut saat konfirmasi (ER_DUP_ENTRY) ditangani.
Terbuka:
1. Rank yang dinonaktifkan/dihapus tidak mengubah rank user yang sudah memilikinya (rank tetap tersimpan di `users.rank`); limit untuk rank yang tidak punya definisi aktif ditangani oleh logika limit (default).
2. Nama rank yang sudah ada dengan huruf besar/spasi/simbol (dibuat sebelum validasi ini) tidak diubah; tombol Ubah/Hapus tetap bekerja selama nama muat di callback_data (<= 64 byte).
3. Harga rupiah selalu koin x 1000 (tidak bisa diatur terpisah); `ALL_RANKS` statis di formatters.js (emoji rank, label) tidak mengenal rank buatan admin.
4. Penghapusan tidak membersihkan `daget` lama yang menyebut rank itu di kolom `ranks` (daget mendatang yang memilih rank terhapus tidak punya peserta).

## Verifikasi panel admin: kelola user / detail user
Test: `tests/features/admin-user-detail.test.js` (34 test; panel admin lewat `startCommand`, MySQL test). 20 gagal di kode lama. Suite penuh: 30 file / 877 test lulus; lint 0 error.
Bug yang diperbaiki:
- **Regresi saya sendiri (CRUD rank):** handler teks admin memanggil `state.action.startsWith(...)`, padahal state hasil pencarian user berbentuk `{ searchQuery }` tanpa `action` -> TypeError -> "Gagal memproses input" dan state dihapus pada teks admin berikutnya setelah mencari. Kini `state.action?.startsWith`; ada test regresinya.
- **Detail user dapat rusak oleh data user:** `origin` (teks bebas) dan username tidak di-escape pada parse_mode Markdown -> Telegram menolak pesan -> admin tidak bisa membuka (apalagi mem-ban) user itu. Di-escape juga pada daftar, hasil cari, daftar banned, User Stats, dan kueri pencarian yang di-echo.
- **Status ban dari cache:** detail memakai `users.is_active`. Kini `user_bans` lewat `BanRepo.getActiveBan` (sumber kebenaran middleware): menampilkan permanen/sementara + batas waktu (WIB) + alasan; tombol Ban/Unban mengikuti ban aktif. Daftar "User Banned" (`getBannedUsersPaginated`) kini juga dari `user_bans` sehingga konsisten dengan angka di statistik.
- **Detail diperkaya** (`UserRepo.getAdminUserDetail`, satu query, read-only): saldo koin, saldo menfess gratis, referrer, jumlah yang diundang, co-founder, jumlah laporan atas menfess user itu.
- **Ban:** `Database.banUser(target)` tidak mencatat siapa yang mem-ban; kini `banned_by`/`unbanned_by` = admin. Admin tidak bisa di-ban; user tak dikenal tidak dibuatkan baris ban. `createBan` tidak atomik: klik ganda meninggalkan dua ban aktif -> kini satu transaksi dengan kunci baris user.
- **Pencarian:** awalan `@` dibuang; `%` dan `_` pada username dicari apa adanya (sebelumnya jadi wildcard: `a_c` ikut menemukan `abc`); hasil username diurutkan.
- Semua tombol Kelola User dibungkus `ack` (spinner berhenti; `handleAdminSearchUser` tidak menjawab dua kali).
Terbuka:
1. Tidak ada tindakan dari layar detail selain Ban/Unban permanen (tanpa ban sementara/alasan, ubah rank, tambah koin, kirim pesan). Ban sementara dengan alasan ada di menu "Ban/Unban User" terpisah.
2. Daftar user memakai `is_active` (cache) untuk ikon ✅/🚫; konsisten selama ban lewat `createBan/removeBan`.
3. State pencarian tersimpan di map input admin tanpa kedaluwarsa dan tetap ada setelah pencarian (teks admin berikutnya tidak lagi menimbulkan error, tetapi state hanya hilang lewat /cancel atau pencarian baru).
4. Penghapusan data pribadi user (hak hapus akun) tidak ada.

## Verifikasi donasi
Test: `tests/features/donasi.test.js` (35 test; `donasiCommand` + `createPaymentRouter` asli, MySQL test). Suite penuh: 31 file / 912 test lulus; lint 0 error.
Bug yang diperbaiki:
- **Terdaftar dua kali** (`src/bot.js` dan `server.js`): handler kedua tak pernah jalan tetapi menyesatkan; dihapus dari server.js (ada test statis).
- **Markdown:** nama donatur, unit, dan pesan donatur (teks bebas di Trakteer) tidak di-escape di menu /donasi, notifikasi channel, dan notifikasi admin -> Telegram menolak pesan; karena pengiriman ke channel dan admin berurutan dalam satu try, kegagalan channel juga membuat admin tidak diberi tahu. Kini di-escape dan dikirim terpisah (gagal satu tidak menggagalkan yang lain).
- **Webhook tanpa validasi angka:** `quantity: "abc"` (NaN), negatif, pecahan, atau raksasa lolos sampai query/total; kini bilangan bulat wajar atau diabaikan (200, tanpa simpan/notifikasi). Nama dipotong 100, pesan 500, unit 50 karakter (sebelumnya error kolom/pesan terlalu panjang).
- **Tombol Donasi:** `${trakteerUrl}?step=2` merusak URL yang sudah punya query dan URL kosong/tidak valid membuat Telegram menolak seluruh menu; kini `URL` API (`buildDonationUrl`), tombol dilewati bila URL tidak valid.
- **Refresh:** kode menu disalin dua kali; kini satu `buildDonasiView`; callback dijawab satu kali ("message is not modified" tidak lagi melempar). Query `totalAmount`/`totalCount` yang tidak dipakai dibuang.
**DIPUTUSKAN pemilik (price = TOTAL pembayaran):** `saveDonation` kini `total_amount = price` (sebelumnya `quantity x price`, menggelembungkan donasi > 1 unit di menu, notifikasi, total, dan statistik admin). Alur rank/top up sudah benar. `views/donations.ejs` fallback ikut diperbaiki. **DATA PRODUKSI: baris `donations` lama dengan `quantity > 1` tersimpan dengan `total_amount` terlalu besar.** Perbaikan (jalankan manual setelah cek, tidak dijalankan otomatis): `UPDATE donations SET total_amount = price WHERE quantity > 1;` (`price` pada baris lama = nilai `price` webhook, yakni total).
Terbuka lainnya:
1. "Top Donator" digabung per `supporter_name`: semua donatur tanpa nama tergabung menjadi satu "Anonim"; dua orang yang memakai nama sama dianggap satu.
2. Donasi tidak dikaitkan ke akun Telegram (`user_id` selalu NULL), jadi tidak masuk leaderboard donatur (sesuai docs/01).
3. Notifikasi donasi bergantung pada `ADMIN_ID` dan `TARGET_CHANNEL_ID`; tidak ada antrean ulang bila Telegram sedang gagal.

## Verifikasi bootstrap server
Test: `tests/features/server.test.js` (42 test: `createApp`, login admin web, CSRF, CORS, `startBot`, penutupan bertahap, pembatas) dan `tests/features/server-main.test.js` (8 test: `main()` polling/webhook/port terpakai; `startBot` di-mock, server HTTP sungguhan di port acak). Suite penuh: 33 file / 963 test lulus; lint 0 error.
Struktur baru: `src/app.js` (`createApp`, tanpa efek samping saat di-import), `server.js` (`main()`, hanya berjalan otomatis bila dijalankan langsung / `npm start`), `src/utils/shutdown.js`, `src/utils/rate-limiter.js`. `startBot({ bot })` menerima bot injeksi untuk test.
Bug yang diperbaiki:
- **Tidak bisa dites / efek samping saat import:** `server.js` langsung menjalankan `main()` (termasuk `startBot`, `process.exit(1)` bila token hilang) begitu di-import. Kini `main()` hanya jalan saat dieksekusi langsung; `startBot` melempar Error (bukan `process.exit`).
- **Tombol menu bot tidak pernah diatur:** `setChatMenuButton({ menu_button })` memakai nama opsi yang salah (Telegraf: `menuButton`), sehingga `menu_button` terkirim kosong.
- **`app.listen` Express 5:** callback menerima error (mis. `EADDRINUSE`); port terpakai dulu dianggap sukses. Kini ditolak dengan error jelas.
- **Handler SIGINT ganda:** `bot.js` dan `server.js` masing-masing memasang handler; `bot.stop()` melempar "Bot is not running" di mode webhook sebelum server sempat ditutup, dan `server.close()` menggantung karena koneksi keep-alive. Kini satu `createGracefulShutdown`: stop bot (toleran), tutup server (+ `closeAllConnections`), tutup pool DB, batas waktu 10 detik, sinyal kedua diabaikan.
- **Kegagalan kosmetik menggagalkan startup:** error `setMyCommands`/menu kini hanya peringatan.
- **Sesi memori bocor:** `saveUninitialized: true` membuat sesi baru di MemoryStore untuk setiap request tanpa cookie, termasuk ping keep-alive berkala. Kini `false`; `GET /` dipasang sebelum session; cookie `httpOnly`, `sameSite=lax`, umur 8 jam.
- **`SESSION_SECRET` default tertanam di kode** (`'a-very-strong-secret'`): kini secret acak per proses + peringatan bila env tidak diset.
- **Login admin web:** tanpa pembatas (brute force), `bcrypt.compare` melempar 500 bila password hilang/bukan string, dan sesi tidak diganti setelah login. Kini 5 kegagalan/15 menit per IP -> 429 + `Retry-After` (`TRUST_PROXY` agar `req.ip` benar di belakang proxy), form rusak -> 401, `session.regenerate` saat sukses.
- **Webhook Express:** router `/payment` dan `/webhook` kini dipasang SEBELUM body parser global (token diverifikasi sebelum parse; JSON rusak dijawab 400 oleh router, bukan 500). Origin CORS asing dijawab 403 bersih, bukan 500 dengan stack. `X-Powered-By` dimatikan. `setWebhook` ganda dibuang (`createWebhook` sudah memanggilnya).
Terbuka:
1. **Zona waktu:** cron reset mingguan `1 0 * * 1` dan batas minggu leaderboard mengikuti zona waktu SERVER; di server UTC "Senin 00:01" jatuh 07:01 WIB. Pertimbangkan `TZ=Asia/Jakarta` (hati-hati: mengubah cara mysql2 membaca DATETIME lama, mis. `dagetan.draw_at`).
2. Sesi admin memakai MemoryStore (hilang saat restart, tidak cocok bila memakai banyak instance); pembatas login juga di memori.
3. Mode webhook: `createWebhook` memanggil `setWebhook` sebelum server mendengarkan; tidak memakai `secret_token` Telegram (hanya path rahasia).
4. `.env.example` tidak ada; variabel baru/opsional: `TRUST_PROXY`, `BROADCAST_DELAY_MS`, `AD_*`, `ADMIN_PASSWORD_HASH`, `APP_URL`.
5. Logout via GET (rentan CSRF logout, dampak rendah).

## Verifikasi middleware
Test: `tests/features/middleware.test.js` (30 test: `privateChatOnly`, `adminMiddleware`, `checkMembership`, tampilan join). Middleware lain sudah dites sebelumnya: ban (confess.test.js), maintenance + badge + `isAdmin` (bot-router.test.js). Suite penuh: 34 file / 993 test lulus; lint 0 error.
Perubahan:
- **`checkMembership`:** satu `getChatMember` yang gagal (mis. bot bukan admin channel, chat tidak ditemukan, 429, timeout) membuat KEDUA chat dianggap "belum bergabung" (satu try/catch) dan user dituduh belum bergabung walau sudah. Kini channel dan grup diperiksa terpisah; hasil memuat `error` (pengecekan gagal). Tetap fail closed (tidak ada yang lolos), tetapi pesan netral: "Bot belum bisa memastikan keanggotaan kamu saat ini" + kedua tautan. "user not found" dari Telegram = bukan anggota (bukan error).
- **Tautan join tertanam di kode** (`t.me/fwb_confess`, `t.me/fwb_confesschat`): kini dapat diatur lewat env `CHANNEL_URL` / `GROUP_URL` (mis. tautan undangan channel privat); bawaan tetap tautan lama. Tombol "Cek Lagi" pada `check_membership` tadinya mengganti pesan sehingga tautan join hilang; kini pesan yang sama (`buildJoinRequirement`) ditampilkan ulang.
- **`adminMiddleware`:** memanggil `answerCbQuery` tanpa memeriksa jenis update -> error bila dipakai pada perintah; `ctx.from.id` melempar untuk update tanpa pengirim. Kini perintah dibalas pesan biasa, update tanpa pengirim ditolak diam-diam, kegagalan membalas tidak menjadi error.
- **`privateChatOnly`:** gagal membalas di grup (bot dibisukan/dikeluarkan) atau update tanpa chat (inline query) menjadi error handler; kini ditangkap/diabaikan.
Terbuka:
1. Tidak ada cache keanggotaan: tiap perintah/tombol terproteksi memanggil `getChatMember` dua kali (rentan batas laju Telegram pada lonjakan).
2. `src/utils/keyboard.js` (dead) masih memuat tautan channel/grup tertanam.
3. Keanggotaan hanya diperiksa pada /start, /menfess, dan edit profil; fitur lain (hit me, show me, daget, rank, top up) tidak mewajibkan keanggotaan.
4. Urutan middleware global (`maintenance -> ban -> badge`) tidak mengecek keanggotaan; pengecekan dilakukan per perintah.

## Verifikasi router teks (alur input teks)
Test: `tests/features/text-router.test.js` (20 test; `setupBot()` asli + MySQL test) dan `bot-router.test.js` (sebelumnya). Suite penuh: 35 file / 1013 test lulus; lint 0 error.
Bug yang diperbaiki (modul baru `src/utils/flow-state.js`):
- **Menfess "menggantung" terbit sendiri:** `ctx.session.isWritingConfession` tidak pernah kedaluwarsa (sesi di memori). User yang menekan "Kirim Menfess" lalu pergi: teks APA PUN yang ia ketik berikutnya (berjam-jam/berhari-hari kemudian: judul daget, balasan, obrolan) diterbitkan sebagai menfess publik di channel. Kini semua alur teks kedaluwarsa setelah 10 menit.
- **Beberapa alur aktif sekaligus:** menekan "Kirim Menfess" lalu "Ubah Origin" (atau "Buat Daget"), teks masuk ke alur yang kebetulan lebih dulu dalam urutan handler (menfess menang atas daget -> judul daget terbit publik). Kini "yang terakhir menang": memulai alur (menfess, edit origin, registrasi, daget) membatalkan alur lain.
- **Perintah tidak membatalkan alur:** `/profile`, `/start`, dst. kini membatalkan alur yang tertinggal (middleware `flowGuard`); `/cancel` membatalkan SEMUA alur (sebelumnya hanya menfess, jawabannya "tidak ada proses" walau sedang edit origin).
- **Edit origin mendahului chat anonim:** handler edit origin dipasang sebelum router sehingga pesan pribadi untuk lawan chat bisa tersimpan sebagai `origin` (tampil publik di menfess berikutnya) bila tombol "Ubah Origin" pernah ditekan. Kini chat anonim aktif selalu didahulukan; urutan prioritas dipusatkan di satu router.
- `pendingOriginEdit` pindah ke `flow-state.js` (diekspor ulang dari profile.handler.js).
Terbuka:
1. Alur admin lain (`adminInputState` di panel admin, draf broadcast) memiliki mekanisme sendiri (broadcast kedaluwarsa 10 menit; `adminInputState` belum) dan tidak ikut dibatalkan oleh `flowGuard`.
2. Sesi Telegraf berada di memori: restart bot menghapus semua alur yang sedang berjalan (user harus menekan tombol lagi).
3. Teks yang diketik saat TIDAK ada alur apa pun diabaikan tanpa balasan (tidak ada petunjuk "ketik /start").

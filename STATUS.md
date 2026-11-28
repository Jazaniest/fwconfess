# STATUS

Diperbarui setelah audit menyeluruh; 2026-11-26 ditambah log aktivitas (A12), panduan hosting, dan perbaikan pembayaran (semua di `main`; hasil suite gabungan di bagian "Penggabungan 2026-11-26" paling bawah). Suite saat audit: **45 file / 1276 test lulus** (`npm test`; juga lulus dalam mode `TEST_SCHEMA_SOURCE=sync`, lihat "Sinkronisasi skema"), lint 0 error. Test memakai MySQL lokal `menfess_bot_test` dengan Telegram di-stub dan HTTP keluar diblokir; **belum ada yang diuji ke Telegram, Trakteer, atau situs iklan asli**. Kode di `.claude/worktrees/**` diabaikan. Detail per fitur ada di bagian "Verifikasi ..." di bawah tabel.

Arti status: `verified` = punya test otomatis dan bug yang ditemukan sudah diperbaiki; `verified (sebagian)` = ada bagian yang belum dites (disebut di Catatan); `partial` = sebagian besar dites, sisa disebut; `dead` = tidak dipakai.

## 1. Ringkasan tindakan

### A. Perlu difinalkan / diperbaiki (pekerjaan kode, belum dikerjakan)
| # | Pekerjaan | Mengapa | Prioritas |
|---|---|---|---|
| A1 | ~~Migrasi produksi resmi~~ **SELESAI (belum dijalankan di produksi)**: `npm run db:check` membandingkan DB dengan yang dibutuhkan kode dan `npm run db:sync` menambahkan yang kurang (aditif, idempoten, tanpa DROP/DELETE). Spesifikasi di `src/db/schema-spec.js`. Lihat "Sinkronisasi skema". | Yang tersisa adalah menjalankannya di produksi (D2) setelah backup. | **Jalankan** |
| A2 | ~~`.env.example` + validasi env saat start~~ **SELESAI**: `.env.example` (semua variabel yang dibaca kode, dijaga test), `src/config/env.js` (validasi), `npm run env:check`, dan `main()` menolak start bila ada variabel WAJIB yang kosong/salah. Lihat "Konfigurasi .env". | Sisa: **perbaiki `.env` Anda sendiri** (lihat hasil `npm run env:check`). | **Jalankan** |
| A3 | ~~Sesi di MySQL~~ **SELESAI (kode + tabel `bot_sessions` sudah ada di DB asli)**: sesi Telegraf (alur menfess/registrasi/edit origin/daget) dan sesi login admin web disimpan di MySQL, bertahan saat restart. Lihat "Sesi di MySQL (A3)". | Yang tersisa: isi `SESSION_SECRET` di `.env` (agar login admin web bertahan setelah restart) lalu restart bot. | **Jalankan** |
| A4 | ~~State input teks panel admin bot~~ **SELESAI**: `adminInputState` (Map global) dan draf broadcast dipindah ke sesi (`ctx.session.adminInput` / `adminBroadcast`): kedaluwarsa 10 menit, dibatalkan perintah "/..." dan alur teks lain, bertahan saat restart. State pencarian user ikut (tidak tersimpan selamanya). Lihat "State input admin di sesi (A4)". | - | Selesai |
| A5 | ~~Aksi tulis panel admin web~~ **SELESAI**: `POST /admin/settings` dan suspend/activate dites end-to-end (login bcrypt + CSRF + sesi MySQL); 3 bug diperbaiki; halaman Users/Confessions/Donations dites dengan data (paginasi, escape HTML). Lihat "Panel admin web: aksi tulis (A5)". | - | Selesai |
| A6 | ~~Pembersihan kode mati~~ **SELESAI**: 6 file dihapus (`src/utils/keyboard.js`, `test.js`, view `broadcast`/`broadcast-history`/`blacklist`/`logs`), 14 fungsi lama `chat.repo.js`, 32 alias `Database.*` tak terpakai, dan 9 fungsi repo tak terpakai. Lihat "Pembersihan kode mati (A6)". | - | Selesai |
| A7 | ~~Rank buatan admin di formatter~~ **SELESAI (kode)**: kolom `rank_confession_limits.emoji`, tombol "Ubah Emoji" di panel, cache di formatter, fallback 🏅; label rank sudah memakai nama apa adanya. Menonaktifkan rank tidak memindahkan pemegangnya (keputusan, dites). Lihat "Emoji rank buatan admin (A7)". | Kolom `emoji` sudah ada di DB asli (sync dijalankan). Tinggal restart bot. | **Restart bot** |
| A8 | ~~Daget: batal + hadiah~~ **SELESAI**: admin bisa membatalkan daget aktif (konfirmasi, diumumkan ke channel); kolom `dagetan.prize` + langkah hadiah di wizard (5 langkah). "Ubah" sengaja tidak dibuat (batal + buat ulang). Lihat "Daget: batal + hadiah (A8)". | Kolom `prize` sudah ada di DB asli (sync dijalankan). Tinggal restart bot. | **Restart bot** |
| A9 | ~~Donasi: agregasi donatur~~ **SELESAI**: donatur anonim tidak lagi diranking di Top Donator (ringkasan terpisah "Donasi anonim"), nama digabung tanpa peduli spasi tepi/huruf besar. Donasi sengaja TIDAK dikaitkan ke akun (ID dari teks Trakteer bisa dipalsukan). Lihat "Donasi: agregasi donatur (A9)". | Tanpa perubahan skema; cukup restart bot. | **Restart bot** |
| A10 | ~~Cache keanggotaan~~ **SELESAI**: hasil "anggota" di-cache 60 dtk per (chat, user) + permintaan bersamaan digabung; "bukan anggota"/gagal tidak di-cache. Lihat "Cache keanggotaan channel/grup (A10)". | Tanpa perubahan skema; restart bot. `.env` boleh kosong (opsional `MEMBERSHIP_CACHE_TTL_MS`). | **Restart bot** |
| A12 | ~~Log aktivitas bertingkat~~ **SELESAI (kode, di `main`)**: logger `debug/info/warn/error/fatal`, tabel `app_logs` + `app_log_issues`, halaman `/admin/logs`, peringatan Telegram error/fatal ke `ADMIN_ID` (dibatasi), retensi 14/90 hari. Lihat "Log aktivitas (A12)". | Produksi: `npm run db:sync` (atau `migrations/005_add_app_logs.sql`), restart bot. Sisa: log `info` webhook pembayaran (perbaikan `payment.js` sudah di `main`; belum ditambahkan). | **Jalankan** |
| A11 | ~~Balapan dua chat aktif~~ **SELESAI**: terbukti dengan test konkuren, lalu `createChatSession` dibuat atomik (transaksi + kunci baris user); yang kalah balapan ditolak rapi. `handlerTimeout` ditelaah: tidak perlu kode. Lihat "Hit Me: balapan persetujuan (A11)". | Tanpa perubahan skema; restart bot. | **Restart bot** |

### B. Perlu Anda uji sendiri (butuh dunia nyata; test otomatis tidak bisa)
| # | Uji | Yang diperiksa |
|---|---|---|
| B1 | **Bot di Telegram asli**: jadikan bot admin channel + grup diskusi (hak: kirim/hapus pesan, ubah info/title anggota). Jalankan `/register` -> `/start` -> Kirim Menfess dengan dua akun | Menfess terbit di channel + grup diskusi + tombol (Komentar, Report, Hit Me, Show Me); **render Markdown di klien Telegram** (nama/asal berisi `_` `*`, hashtag, titik dan tanda hubung — `escMd` bergaya MarkdownV2 dipakai pada parse_mode Markdown biasa, masih "dites manual pemilik, belum dikonfirmasi"); tautan `t.me/c/...` dan "Lihat Menfess" membuka pesan yang benar |
| B2 | **Hit Me / chat anonim / Reveal** dengan dua akun nyata | Permintaan -> setuju -> relay dua arah -> End Chat -> Reveal (mutual); batas harian per rank |
| B3 | **Trakteer asli**: kirim uji webhook dari dashboard (Integrasi > Webhook), lalu bayar nominal kecil | Header `X-Webhook-Token` cocok dengan `TRAKTEER_WEBHOOK_SECRET`; bentuk payload (`supporter_message`, `quantity`, `price` = total); pembelian rank `UPGRADE;rank;userId`, top up `TOPUP;item;userId` (quantity = harga/1000), donasi biasa; kirim ulang `transaction_id` tidak menggandakan |
| B4 | **Situs iklan asli**: `AD_WEBSITE_URL`, `AD_CALLBACK_SECRET` | `/tontoniklan` -> buka tautan -> situs memanggil `POST /webhook/iklan-selesai` -> menfess gratis bertambah; batas harian |
| B5 | **Mode deploy**: polling vs webhook (`BOT_MODE`, `BOT_WEBHOOK_URL` HTTPS), reverse proxy (`TRUST_PROXY`), `npm start`, Ctrl+C (penutupan bersih). Shared hosting DirectAdmin/CloudLinux: ikuti `docs/PANDUAN-HOSTING.md` (startup file `app.cjs`, webhook, cron keep-alive) | Bot menjawab; port terpakai ditolak dengan pesan jelas; di hosting: `getWebhookInfo` tanpa `last_error_message`, `/admin/logs` memuat "Bot running in WEBHOOK mode" |
| B6 | **Panel admin web**: buat hash dengan `npm run hash-password`, isi `ADMIN_USERNAME`/`ADMIN_PASSWORD_HASH`, login lewat HTTPS | Login, 5 salah = terkunci 15 menit, Users/Reports/Chat/Statistik tampil, suspend/aktifkan user, ubah Settings |
| B7 | **Cron reset mingguan** (Senin 00:01) | Pengumuman pemenang dan badge muncul; **cek zona waktu server** (lihat C1) |
| B8 | **Panel admin bot** di akun admin: laporan -> hapus menfess dari channel, broadcast ke 1-2 akun uji, ban/unban, CRUD rank, daget (buat -> undi) | Hasilnya sama dengan yang diharapkan di klien Telegram |
| B9 | **Migrasi pada salinan DB produksi** (ada `backup_sebelum_003.sql`) sebelum menjalankannya di produksi | Tidak ada kolom/tabel yang bentrok |

### C. Keputusan yang masih Anda pegang
| # | Keputusan | Pilihan / catatan |
|---|---|---|
| C1 | **Zona waktu server** | Cron mingguan dan batas minggu leaderboard mengikuti zona waktu SERVER (UTC = Senin 07:01 WIB). `TZ=Asia/Jakarta` menyelesaikannya tetapi mengubah cara DATETIME lama dibaca (mis. `dagetan.draw_at`); uji di salinan dulu. |
| C2 | Wajib anggota channel/grup di fitur selain /start, /menfess, edit profil | Sekarang Hit Me, Show Me, daget, rank, top up tidak mewajibkan keanggotaan. |
| C3 | Tindakan atas laporan | Belum ada auto-hide setelah N laporan, notifikasi ke admin saat laporan masuk, atau batas laporan per user. Penulis menfess yang dihapus tidak diberi tahu. |
| C4 | ~~Hapus file mati (A6)~~ Dikerjakan bersama A6 (permintaan "Kerjakan A6"). | - |
| C5 | Sinkronkan data lama | Lihat D2 (koreksi donasi) dan nasib daget lama yang `draw_at`-nya mungkin bergeser. |

### D. Urutan di produksi (belum dijalankan)
1. Backup DB. 2. `npm run db:check` (hanya menampilkan selisih), baca hasilnya, lalu `npm run db:sync`. Ini sudah mencakup isi `migrations/003` (`showme_requests`) dan `004` (kolom reveal) serta semua tabel/kolom lain yang kurang; `migrations/001-004` tidak perlu dijalankan terpisah. 3. Koreksi donasi lama: `SELECT id, quantity, price, total_amount FROM donations WHERE quantity > 1;` lalu `UPDATE donations SET total_amount = price WHERE quantity > 1;` (karena `price` Trakteer = total). 4. Cek tipe `confessions.status` (bila ENUM, penandaan `deleted` oleh laporan gagal diam-diam). 5. Isi env: salin `.env.example`, isi, lalu `npm run env:check` (harus tanpa masalah WAJIB). 6. Deploy, lalu jalankan daftar B.

### E. Temuan audit 2026-11-16 (E1-E8 dan E11 SUDAH diperbaiki; E9, E10 belum disentuh)
Suite saat audit: 45 file / 1276 test lulus (609 dtk di mesin ini), lint 0 error / 15 peringatan `no-unused-vars`.

**Perbaikan 2026-11-16 (sudah di `main`: commit `2747dec`, `e19c2ed`; belum dicek di Telegram asli):**
- **E1 Show Me**: `src/handlers/showme/showme.js` sekarang `await chatManager.isUserInChat(...)`, dan pengecekan itu dipindah SEBELUM jawaban callback kosong, sehingga alert "sedang dalam sesi chat" menjadi satu-satunya jawaban (`{ show_alert: true }`; sebelumnya argumen `true` diabaikan Telegraf dan jawaban kedua tidak pernah tampil). Stub `chatManager` di `tests/features/showme.test.js` dibuat async seperti aslinya: dengan stub itu 67 dari 68 test gagal sebelum perbaikan, 68 lulus sesudahnya. Terukur lewat `setupBot()`: klik Show Me kini menyimpan 1 baris `showme_requests`.
- **E2 lag tombol**: middleware baru `src/middleware/fast-callback-answer.js`, dipasang paling awal di `setupBot()`. Jawaban callback tanpa opsi (`ctx.answerCbQuery()` dan toast teks polos) tidak lagi ditunggu handler: permintaannya tetap dikirim dan berjalan bersamaan dengan kerja handler; update baru dianggap selesai setelah jawaban itu tuntas (antrean per user dan `BOT_TRACE` tetap akurat). Jawaban ber-opsi (`{ show_alert: true }`) tetap ditunggu. Perubahan perilaku yang disengaja: jawaban tanpa opsi yang gagal (mis. klik lama saat bot mati, "query is too old") hanya dicatat `console.warn`, handler tetap memproses kliknya (dulu melempar ke `catch` handler). Test: `tests/features/fast-callback-answer.test.js` (9 test).
- Hasil ukur ulang (Telegram tiruan 220 ms, sebelum -> sesudah): Profile 486 -> 272 ms, Bantuan 473 -> 242, Lihat Menfess 464 -> 248, Kirim Menfess 485 -> 268, Menu Utama 687 -> 462, Hit Me 987 -> 751, Terima Hit Me 942 -> 719. Tidak berubah (bukan klik tombol / belum disentuh): teks menfess ±750 ms, `/endchat` ±470 ms, pesan grup ±240 ms (E3).
- Suite penuh setelah perbaikan: 46 file / 1285 test lulus (342 dtk); lint file yang diubah bersih.

**Perbaikan lag lanjutan 2026-11-16 (belum dicek di Telegram asli):**
- **Menu Utama** (`src/commands/start.js`, `back_to_main`): penghapusan pesan lama dan menu baru dikirim bersamaan.
- **Terima Hit Me** (`request-manager.js approveHitMeRequest`, `chat-manager.js`): pemberitahuan ke kedua pihak dan edit pesan persetujuan dikirim bersamaan (dulu 3 berurutan). `createChatSession` punya opsi `{ notify: false }`. `notifySessionStart` mengirim ke dua pihak bersamaan, dan gagal ke satu pihak tidak lagi membatalkan pihak lain (dulu gagal ke pembuat confession berarti hitter tidak diberi tahu).
- **`/endchat`** (`chat-manager.js endChatSession`): kedua pihak diberi tahu bersamaan.
- **Hit Me / Super Hit** (`src/commands/hitme.js`, `request-manager.js createHitMeRequest`): pesan uji terpisah "🔄 Memproses permintaan kamu..." dihapus. DM pertama ke hitter (tanda terima atau pesan penolakan) sekaligus menjadi uji bahwa bot boleh mengirim DM. Tanda terima dikirim SEBELUM pembuat confession dihubungi; bila gagal, permintaan dihapus, pembuat tidak menerima apa pun, koin Super Hit dikembalikan, dan hitter mendapat alert "start chat dengan bot". Perubahan yang terlihat user: (1) toast di channel sekarang "📩 Cek chat pribadi dengan bot." (dulu "🔄 Memproses Hit Me..."); (2) bila pembuat confession memblokir bot, hitter melihat "Terkirim" lalu "gagal dikirim" (dulu hanya "gagal dikirim").
- **Menfess** (`confession.handler.js _sendConfession`): grup diskusi dan channel dikirim bersamaan (dulu berurutan). Akibatnya pesan channel terbit dengan tombol Hit Me saja; tombol Comment (butuh id pesan grup) dipasang lewat `editMessageReplyMarkup` bersama Show Me & Report, sekitar satu round-trip kemudian. Bila edit itu gagal, pesan channel tidak punya tombol Comment (dulu hanya kehilangan Show Me/Report).
- **E3 badge grup** (`src/middleware/badge-enforcer.js`): pemeriksaan badge paling sering sekali per user per chat tiap 10 menit (cache di memori, per instance middleware; pemeriksaan yang gagal juga di-cache). Badge baru/kedaluwarsa diterapkan paling lambat 10 menit setelah pesan user berikutnya.
- Hasil ukur (Telegram tiruan 220 ms, sebelum -> sesudah): Menu Utama 462 -> 240 ms, teks menfess 756 -> 524, Hit Me 751 -> 503, Terima Hit Me 719 -> 264, `/endchat` 473 -> 235, pesan grup kedua dari user yang sama 229 -> 5 (pesan pertama tetap ±240).
- Yang masih 2 kiriman berurutan karena saling bergantung: menfess (channel -> tombol/balasan), Hit Me (tanda terima -> pembuat confession), Show Me (konfirmasi -> pemilik), `/start` saat cache keanggotaan dingin (cek keanggotaan -> menu).
- Test baru (18): `start.test.js` 2, `hitme.test.js` 10, `bot-router.test.js` 4, `confess.test.js` 2. Helper `deferred()` di `tests/helpers/bot.js` untuk menguji kiriman bersamaan.
- Suite penuh setelah perbaikan lanjutan: 46 file / 1303 test lulus (380 dtk); lint 0 error / 15 peringatan lama.

**Perbaikan E4-E8, 2026-11-16/17 (belum dicek di Telegram asli):**
- **E6 escape Markdown**: `escMd` (gaya MarkdownV2) dihapus dari `src/utils/formatters.js`. Menfess (`formatConfessionMessage`) dan semua pesan `src/handlers/daget.js` sekarang memakai `escLegacyMd` untuk teks di luar entitas dan `inBoldLegacyMd` (baru) untuk teks di dalam `*tebal*`. Tanda baca biasa tidak lagi diberi backslash; origin/judul/hadiah berisi `*` tidak lagi merusak pesan. Tampilan diuji lewat tiruan parser Markdown lama di `tests/helpers/telegram-markdown.js` (model dari aturan tertulis Bot API, bukan pengganti cek di Telegram asli). Test: `tests/features/formatters.test.js` (26, baru), `confess.test.js`, `daget.test.js` (4 test lama yang merekam perilaku salah diubah). Hasil: 161 lulus untuk tiga file itu.
- **E7 webhook rank Rupiah** (`src/routes/payment.js handleRankPurchase`): menolak rank nonaktif, rank tanpa harga Rupiah (`price_idr` 0/NULL), harga bukan angka, dan user id yang tidak terdaftar/bukan angka; transaksi yang ditolak tidak diklaim. Test baru di `payment.test.js` (8); payment + topup + rank: 99 lulus.
- Temuan baru **E11** (diperbaiki 2026-11-25, lihat blok "Perbaikan E11" di bawah): modul lain menulis `*${escLegacyMd(x)}*` (escape di dalam tebal): `_` tampil dengan backslash dan `*` merusak pesan. Lokasi: `donasi.js`, `routes/payment.js` (notifikasi donasi), `admin-rank-management.js`, `commands/rank.js`. Perbaikan: ganti ke `inBoldLegacyMd`.
- **E8 waktu WIB**: pesan batas menfess (`confession.handler.js`), pesan ban (`middleware/ban.js`), dan batas Show Me (`showme.js`) sekarang memakai `formatDate` (selalu WIB, contoh "01 Januari 2026 pukul 07.00 WIB"), tidak lagi mengikuti zona waktu server. Masih memakai jam server (hanya tampil ke admin): `admin-reports.js:116`, `admin-input.js:18`, `admin-ban.js:155,215`.
- **E5 teks tanpa alur aktif** (`src/bot.js`, router teks global): teks di chat pribadi yang tidak ditunggu alur mana pun sekarang dibalas `NO_FLOW_HINT` ("Tidak ada yang sedang menunggu pesan ini. Ketik /start ..."); perintah yang tidak dikenal dibalas `UNKNOWN_COMMAND_HINT`. Grup tetap tidak dibalas; wizard daget di langkah tombol tetap diam. Ini juga menutup kasus "Kirim Menfess ditekan lalu ditinggal > 10 menit" (alur kedaluwarsa diam-diam). 4 test lama yang menegaskan "bot diam" diubah.
- **E4 query per update** (`ban.repo.js getActiveBan`): jalur umum (tidak di-ban) sekarang 1 query, bukan 3 (2 di antaranya UPDATE); jalur lengkap hanya berjalan bila ada ban aktif atau `users.is_active` perlu dirapikan. Tanpa cache, jadi ban baru langsung berlaku. Terukur: `/start` 5 -> 3 query, tombol Bantuan 4 -> 2, teks pribadi 5 -> 3. Sengaja TIDAK dikerjakan: membaca sesi dari cache memori (hemat 1 query ±1 ms, tetapi DB berhenti menjadi sumber kebenaran sesi). Test: `tests/repositories/ban.repo.test.js` (8, baru).
- Suite penuh setelah E4-E8: 48 file / 1354 test lulus (350 dtk); lint 0 error / 15 peringatan lama. Run sebelumnya, saat mesin sibuk (952 dtk), gagal 2 test di `tests/features/admin-stats.test.js` dengan `Hook timed out in 10000ms` di `beforeEach` (reset tabel + isi user); file itu lulus 16/16 saat dijalankan sendiri dan run ulang penuh bersih. Bila muncul lagi: jalankan ulang file-nya sendiri sebelum mencurigai kode.
- Belum dikerjakan: E9, E10, E11.

**Perbaikan E11, 2026-11-25 (belum dicek di Telegram asli):**
- Aturan yang sekarang dipakai di semua pesan `parse_mode: 'Markdown'`: teks di luar entitas -> `escLegacyMd`, di dalam `*tebal*` -> `inBoldLegacyMd`, di dalam `_miring_` -> `inItalicLegacyMd` (baru di `src/utils/formatters.js`; tiap `_` ditulis `_\__`, cara resmi Telegram).
- Bug yang terlihat user: (1) menu `/donasi` dan notifikasi donasi ke channel + admin (`donasi.js`, `routes/payment.js handleDonation`): nama donatur atau unit berisi `*` merusak pesan: Telegram menolaknya (400 "Can't find end of the entity"; menu donasi diganti "Gagal memuat", notifikasi tidak terkirim) atau format sisa pesan kacau; `_` tampil dengan backslash; pesan donatur di dalam `_miring_` berisi `_` juga ditolak. (2) Cari user di panel admin (`admin-users.js showSearchResults`): kueri berisi `*` membuat hasil gagal tampil, `_` tampil `\_`.
- Rank di dalam tebal (`admin-rank-management.js`, `admin-users.js`, `profile.handler.js`) ikut diganti ke `inBoldLegacyMd` agar aturannya seragam. Tidak mengubah tampilan untuk rank yang dibuat lewat panel (nama dibatasi `^[a-z0-9]{2,20}$`); hanya rank lama di DB yang berisi `_` atau `*` yang tampil berbeda (benar). `commands/rank.js` tidak diubah: nama rank ditulis tanpa escape di dalam tebal, dan itu aman dengan format nama tersebut.
- Test: `formatters.test.js` +10 (`inItalicLegacyMd`), `donasi.test.js` 2 test lama yang merekam backslash diubah ke pengecekan tampilan lewat `renderLegacyMarkdown`, `admin-user-detail.test.js` 1 diubah + 1 baru. Sebelum perbaikan 4 test tampilan gagal (3 dengan "Can't find end of the entity"); sesudahnya 9 file terkait (347 test) lulus, lint 0 error / 15 peringatan lama.
- Suite penuh setelah E11: 48 file / 1365 test lulus (473 dtk).

**Perbaikan pembayaran 2026-11-26 (dua bug yang tercatat saat E7; belum dicek di Telegram/Trakteer asli):**
- **Rank turun lewat link lama** (`routes/payment.js handleRankPurchase`): webhook Rupiah dulu selalu menimpa rank. User yang sudah `gold` lalu membayar link `vip` lama turun ke `vip`; membayar rank yang sama dua kali mendapat "Upgrade Berhasil" lagi. Sekarang rank hanya NAIK: `UserRepo.applyRankUpgrade` mengunci baris user (FOR UPDATE) dan memakai aturan `isUpgrade` yang sama dengan jalur koin (dipindah ke `src/utils/rank-upgrade.js`, tetap di-ekspor ulang dari `commands/rank.js`). Bila tidak naik: transaksi tetap diklaim di `processed_payments` (retry Trakteer tidak mengulang), user menerima "Pembayaran Diterima, Rank Tidak Diubah" + ID transaksi, admin (`ADMIN_ID`) menerima rincian untuk refund/kompensasi MANUAL. Tidak ada refund otomatis atau konversi ke koin: itu keputusan pemilik. Jalur koin (`EconomyRepo.purchaseRankWithCoins`) memakai pengecekan yang sama di dalam kuncinya, jadi rank yang baru naik lewat webhook juga tidak bisa diturunkan oleh pembelian koin yang bersamaan (koin di-rollback).
- **Referral tidak atomik** (`services/referral.service.js`): dulu cek "sudah dibayar" terpisah dari pembayaran, dan tiap level = `addCoins` lalu `recordReferralPayout` terpisah (`addCoins` menelan error). Akibatnya: pemicu bersamaan (webhook + beli koin, retry) membayar dobel (terukur 3 pemicu = 3x reward), gagal di tengah rantai meninggalkan koin tanpa catatan (dibayar lagi nanti) atau catatan tanpa koin. Sekarang reward dikumpulkan dulu lalu dibayar sekaligus oleh `ReferralRepo.payReferralRewards` (repo baru `src/repositories/referral.repo.js`): satu transaksi, baris user baru dikunci sebelum cek final, semua level + co-founder masuk atau tidak sama sekali. `EconomyRepo.creditOnConnection` (baru) dipakai bersama `addCoins`.
- Test baru di `payment.test.js` (5): rank gold + link vip lama, rank sama dua kali, vip -> gold tetap naik, 3 pemicu referral bersamaan, gagal mencatat payout level 2 (tidak ada koin masuk; pemicu berikutnya membayar dua level tepat sekali). Sebelum perbaikan 4 gagal. Sesudahnya payment/rank/register/topup/admin-panel/admin-user-detail: 191 lulus; lint 0 error / 15 peringatan lama.
- `tests/repositories/economy.repo.test.js`: blok `purchaseRankWithCoins` sekarang mengisi `rank_confession_limits` (member/vip/gold), karena pengecekan "hanya naik" butuh batas rank seperti di produksi (run suite pertama: 4 test di sana gagal tanpa fixture ini). +1 test: rank lebih rendah dari rank sekarang ditolak, koin kembali. `UserRepo.lockAndCheckRankUpgrade` hanya mengunci + mengecek; `assignRank` tetap dipanggil terpisah (suntikan kegagalan `assignRank` di test itu tetap berlaku).
- Suite penuh setelah perbaikan pembayaran: 48 file / 1371 test lulus (360 dtk).

**Lag (diukur dengan `setupBot()` asli + Telegram tiruan 220 ms; tanpa latensi bot hanya butuh 8-67 ms per update, DB lokal ±1 ms/query).** Lag = jumlah panggilan Telegram BERURUTAN: tombol biasa 2 (±470 ms), Menu Utama 3 (±690 ms), menfess 3 (±740 ms), Hit Me 4 (±990 ms), Terima Hit Me 4 (±940 ms).

| # | Temuan | Bukti / lokasi | Saran |
|---|---|---|---|
| E1 | **SELESAI 2026-11-16.** Show Me mati di bot asli: `isUserInChat` (async) dipanggil tanpa `await`, selalu dianggap "sedang chat" | `src/handlers/showme/showme.js`; terukur sebelum perbaikan: klik -> 2x `answerCallbackQuery`, 0 baris `showme_requests`. Test dulu lolos karena stub `chatManager` sinkron | Lihat "Perbaikan 2026-11-16" di atas |
| E2 | **SELESAI 2026-11-16.** `await ctx.answerCbQuery()` sebelum kerja di 65 tempat: tiap klik tombol membayar 1 RTT ekstra | hasil ukur di atas | Lihat "Perbaikan 2026-11-16" di atas |
| E3 | **SELESAI 2026-11-16.** `badgeEnforcer`: tiap pesan teks di grup = 1 `getChatMember` + 4 query, tanpa cache | `src/middleware/badge-enforcer.js`; terukur 2 pesan berturut = 2 panggilan | Cache per user ±10 menit (risiko 429 di grup ramai memperlambat seluruh bot) |
| E4 | **SELESAI 2026-11-17 (bagian ban; cache sesi sengaja tidak dikerjakan).** Tiap update privat = 5 query sebelum handler (sesi 1, ban 3 termasuk 2 UPDATE, cek chat 1) | `ban.repo.js getActiveBan`, `session-store.js get` | Cache "tidak di-ban" 30 dtk; baca sesi dari cache `known` |
| E5 | **SELESAI 2026-11-17.** Teks privat tanpa alur aktif tidak dibalas sama sekali (bot tampak macet) | terukur: 0 panggilan Telegram | Balas petunjuk singkat (/start) |
| E6 | **SELESAI 2026-11-16.** Menfess memakai `escMd` (gaya MarkdownV2) pada `parse_mode: 'Markdown'`: `\.` `\!` `\(` tampil apa adanya; origin berisi `*` menggagalkan kirim. Daget sama | `src/utils/formatters.js:18-43,141`; menurut aturan parser Telegram, belum dicek di Telegram asli (B1) | Ganti ke `escLegacyMd` (isi, username, gender, origin, daget) |
| E7 | **SELESAI 2026-11-16.** Webhook rank Rupiah tidak memeriksa `is_active`, harga > 0, atau user terdaftar: rank tanpa harga bisa didapat dengan bayar minimum | `src/routes/payment.js:113-123` (jalur koin `rank.js:124` sudah memeriksa) | Samakan validasi dengan jalur koin |
| E8 | **SELESAI 2026-11-17.** Waktu ke user tanpa zona waktu (di server UTC meleset 7 jam) | `confession.handler.js:203`, `middleware/ban.js:40`, `showme.js:135` | Pakai `formatDate` (WIB) |
| E9 | STATUS.md ±59 ribu token: melebihi batas baca sekali, bagian riwayat lama bertentangan dengan kondisi sekarang; bagian Test di CLAUDE.md basi (tidak menyebut `db:check`/`db:sync`/`env:check`) | - | STATUS ringkas (<=100 baris) + pindahkan riwayat ke `docs/` |
| E10 | `.claude-flow/` ter-track git dan berubah terus; `lint.txt` basi; 5 `backup_*.sql` (data user) berada di folder OneDrive (ikut tersinkron ke cloud); `ADMIN_USERNAME` dobel di `.env` dan dipakai sekaligus sebagai handle publik + username login web | - | gitignore, pindahkan backup, pisahkan username login |
| E11 | **SELESAI 2026-11-25.** Escape gaya "di luar entitas" dipakai di dalam `*tebal*`/`_miring_`: nama/pesan donatur dan kueri cari user admin berisi `*` atau `_` menggagalkan pesan atau tampil dengan backslash | `donasi.js`, `routes/payment.js`, `admin-users.js` | Lihat "Perbaikan E11" di atas |

Tidak bisa diperbaiki dari kode: RTT ±220 ms ke Telegram dari jaringan ini (terukur ulang: 212-242 ms keep-alive, 700-930 ms koneksi baru).

## 2. Tabel fitur

| Fitur | Berkas utama | Prioritas | Status | Catatan |
|---|---|---|---|---|
| Bootstrap server + keep-alive | server.js, src/app.js, src/bot.js | P1 | verified | server.test.js + server-main.test.js (50). Belum: Telegram asli, deploy di proxy (B5) |
| Middleware (session, maintenance, ban, badge, admin, private-chat, membership) | src/middleware/*.js | P1 | verified | bot-router.test.js, confess.test.js (ban), middleware.test.js (30). Cache keanggotaan: A10 (selesai) |
| /start, menu utama, cek membership | src/commands/start.js | P1 | verified | start.test.js (36+) |
| /rules, /privacy, bantuan | src/commands/start.js | P3 | verified | start.test.js (help_* dan /rules, /privacy) |
| Registrasi | src/commands/register.js | P1 | verified | register.test.js (23). Reward referral TIDAK saat daftar |
| Kirim menfess | src/commands/confess.js, src/handlers/confession.handler.js | P1 | verified | confess.test.js (+repo). Render Markdown asli: B1 |
| Router teks global | src/bot.js, src/utils/flow-state.js | P1 | verified | text-router.test.js (20) + bot-router.test.js. Prioritas: chat anonim > edit origin > registrasi > menfess > daget; satu alur aktif, kedaluwarsa 10 menit |
| Komentar menfess | src/handlers/comment/comment.js | P1 | verified (sebagian) | comment.test.js (13). Format URL di Telegram asli belum dicoba; `saveCommentData` hanya stub |
| Show Me | src/handlers/showme/showme.js | P2 | verified | showme.test.js (51). Produksi: migrasi 003 |
| Hit Me / Super Hit / persetujuan / chat anonim / debug | src/commands/hitme.js, src/handlers/chat/* | P1 | verified | hitme.test.js (51). Produksi: `anonymous_chats`, `hitme_requests` |
| Reveal identitas | src/handlers/chat/reveal-manager.js | P2 | verified | reveal.test.js (20). Produksi: migrasi 004 |
| Lapor konten | src/handlers/report/report.js | P2 | verified | report.test.js (23) + admin-reports.test.js |
| Profil + edit + privasi | src/commands/profile.js, src/handlers/profile.handler.js | P2 | verified | profile.test.js (46) |
| Saldo, top up (menu + webhook TOPUP) | src/commands/economy.js, src/routes/payment.js | P1 | verified (tanpa Trakteer asli) | topup.test.js (36). B3 |
| Webhook pembayaran Trakteer (rank, donasi, top up) | src/routes/payment.js | P1 | verified (tanpa Trakteer asli) | payment.test.js, topup.test.js, donasi.test.js. Secret fail-closed, idempoten. `price` = total pembayaran |
| Rank (/rank, beli koin) | src/commands/rank.js | P2 | verified | rank.test.js (38). Hanya peningkatan; memicu referral |
| Referral rewards | src/services/referral.service.js, src/commands/referral.js | P2 | verified (sebagian) | Cair saat pembelian rank pertama (Rupiah atau koin). Link di /profile dulu TIDAK PERNAH tampil (kunci saklar salah), diperbaiki 2026-11-27; halaman /ajakteman baru. Belum: reward multi-level/co-founder lewat trigger; belum diuji di Telegram asli |
| Tonton iklan + webhook iklan selesai | src/commands/watchAd.js, src/routes/adWebhook.js | P2 | verified (tanpa situs asli) | watch-ad.test.js (41). B4 |
| Leaderboard + reset mingguan | src/commands/leaderboard.js, src/jobs/weekly-reset.js | P2 | verified | leaderboard.test.js (35), server.test.js (penjadwalan). Zona waktu: C1; "Top Donatur" disembunyikan |
| Pembersihan sesi chat/request | src/commands/hitme.js (setupCleanup) | P2 | verified (sebagian) | Interval 5 menit tercakup hitme.test.js |
| Daget | src/handlers/daget.js | P2 | verified | daget.test.js (82). Hanya admin yang membuat. Schema produksi: A1 |
| Donasi | src/handlers/donasi/donasi.js | P3 | verified | donasi.test.js (35). Data lama perlu dikoreksi (D3) |
| Cari tag | src/commands/search.js | P3 | verified | search-tag.test.js (28). Mati secara default (`feature_tagging_enabled`) |
| Panel admin bot (laporan, broadcast, statistik, user, ban, rank CRUD, rate limit, feature flag, referral, iklan) | src/commands/admin.js, src/handlers/admin/* | P2 | verified | admin-panel/reports/broadcast/stats/rank-crud/user-detail.test.js. Perlu uji nyata: B8; A4 |
| Log aktivitas (A12) | src/services/logger.js, log-*.js, logging-setup.js, src/repositories/log.repo.js, src/jobs/log-cleanup.js, views/logs.ejs, views/log-issue.ejs | P2 | verified (tanpa Telegram asli) | log-redact/logger/log-alert/log-capture/log-events/log-cleanup/admin-logs.test.js + log.repo.test.js. Belum: peringatan di Telegram asli, tampilan di browser |
| Panel admin web | src/routes/admin.js, views/* | P3 | verified | server.test.js (login/sesi/CSRF/pembatas), admin-web-nav.test.js, admin-web-write.test.js (24: settings, suspend/activate, Users/Confessions/Donations). Perlu uji nyata: B6 |
| `src/commands/database.js` (fasad `Database.*`) | src/commands/database.js | P3 | verified (tidak langsung) | Dipakai luas dan tercakup test fitur; kini hanya memuat alias yang dipakai (A6) |
| ~~`src/utils/keyboard.js`, `test.js`~~ | - | P3 | dihapus | A6 |

## 3. Riwayat verifikasi
Bagian di bawah ini adalah catatan kerja per fitur (urut kronologis). Bagian "Temuan lintas fitur" lama yang sudah usang (lint 112 masalah, "tests/features kosong") dihapus; kondisi saat ini ada di ringkasan di atas.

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
- (Basi, dihapus di A6) fungsi lama `chat.repo.js` untuk tabel `chat_sessions` sudah dihapus.
- ~~Dua pembuat/hitter bisa menembus pengecekan "sedang chat" bila menyetujui dua request bersamaan~~ diperbaiki di A11.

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
2. ~~Daget tidak punya fitur batal/ubah~~ batal dikerjakan di A8 (ubah = batal + buat ulang); tidak ada cek peserta saat dibuat selain info jumlah.
3. Pemenang tidak dibatasi per user lintas daget; admin/pembuat bisa ikut menang.
4. ~~Hadiah tidak ada di model data~~ kolom `prize` ditambah di A8 (teks bebas); pembagian tetap manual oleh admin.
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
3. `chat.repo` fungsi lama berbasis `chat_sessions`/`anonymous_messages`/`reveal_status` (selain `getSessionStats`) tidak dipakai lagi; dihapus di A6. Tabel `donations` pada statistik web dihitung `SUM(total_amount)` (tidak dites terhadap data produksi).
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
3. Harga rupiah selalu koin x 1000 (tidak bisa diatur terpisah). ~~`ALL_RANKS` statis tidak mengenal rank buatan admin~~ emoji diatasi di A7.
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
1. ~~"Top Donator" digabung per nama; anonim jadi satu~~ diperbaiki di A9 (anonim tidak diranking). Dua orang bernama sama tetap dianggap satu (donasi tidak terhubung ke akun).
2. Donasi tidak dikaitkan ke akun Telegram (`user_id` selalu NULL), jadi tidak masuk leaderboard mingguan (sesuai docs/01); sengaja, lihat A9.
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
1. ~~Tidak ada cache keanggotaan~~ ditambahkan di A10.
2. `src/utils/keyboard.js` (dead, memuat tautan channel/grup tertanam) sudah dihapus di A6.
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

## Sinkronisasi skema (A1)
Dibuat: `src/db/schema-spec.js` (spesifikasi skema yang dibutuhkan kode: 26 tabel), `src/db/schema-sync.js` (rencana + penerapan), `scripts/db-sync.js`, perintah `npm run db:check` dan `npm run db:sync`. Test: `tests/features/schema-sync.test.js` (15 test, memakai database sementara `menfess_bot_sync_test`).
Cara pakai (di mesin yang `.env`-nya menunjuk DB produksi/target; **backup dulu**):
- `npm run db:check` — menampilkan rencana beserta SQL-nya, TIDAK mengubah apa pun; kode keluar 1 bila ada selisih.
- `npm run db:sync` — menerapkan rencana lalu memverifikasi ulang (rencana kedua harus kosong).
Yang dilakukan (hanya menambah / melonggarkan, tidak pernah menghapus):
- **Membuat tabel yang belum ada** (`IF NOT EXISTS`, tanpa collation eksplisit agar jalan di MySQL 8 maupun MariaDB), dengan FK ke `users.telegram_id` untuk tabel baru yang punya FK di DB bergaya README.
- **Menambah kolom yang hilang** pada tabel yang sudah ada (mis. `users.rank`, `free_menfess_balance`, `referrer_id`, `is_cofounder`, `confession_count`, kolom daget baru, kolom reveal `anonymous_chats`).
- **Melonggarkan 7 kolom yang menghalangi kode** bila ditemukan: `user_bans.banned_by` NOT NULL -> NULL (suspend lewat panel web tidak punya akun Telegram; di DB bergaya README INSERT-nya GAGAL), `confessions.status` ENUM tanpa `'deleted'` (penandaan oleh laporan admin gagal diam-diam), dan kolom lama `dagetan.message_id/creator_id/amount` serta `daget_winners.winner_id/amount` yang NOT NULL tanpa default (INSERT daget gagal).
- **Menyalin rank lama:** bila `users.rank` baru ditambahkan dan ada `users.rank_id` + tabel `ranks`, nilai `users.rank` diisi dari `LOWER(ranks.name)` (agar user tidak turun ke 'member' diam-diam). Rank yang dipakai harus punya baris di `rank_confession_limits` (tambah lewat panel admin > Kelola Definisi Rank).
- **Mengisi baris wajib** (`INSERT IGNORE`): rank `member` di `rank_confession_limits` dan 5 baris level di `referral_rewards` (reward 0; admin hanya bisa UPDATE, tidak ada INSERT).
Tidak disentuh: tabel lama yang tak dipakai kode (`chat_sessions`, `anonymous_messages`, `reveal_status`, `ranks`), tipe `DECIMAL(10,2)` pada dompet/transaksi bila itu yang ada (pecahan reward 2 desimal tetap muat), data apa pun.
Verifikasi:
- Test menjalankan sinkronisasi pada (a) DB kosong -> 26 tabel + seed, rencana kedua kosong, dijalankan dua kali aman; (b) DB bergaya README lama (tanpa `users.rank`, enum lama, `banned_by` NOT NULL, daget bentuk lama) -> semua selisih diperbaiki, data lama utuh, rank 'Gold' -> 'gold', dan INSERT yang tadinya gagal kini berhasil; (c) rencana tidak berisi DROP/DELETE/TRUNCATE/RENAME.
- **Seluruh suite (1026 test + 2 dilewati) lulus pada DB test yang dibangun HANYA dari spesifikasi ini**: `TEST_SCHEMA_SOURCE=sync npm test`. Artinya spesifikasi mencakup semua tabel/kolom yang dibutuhkan kode. (`tests/schema.test.js` yang menguji skema test lama dilewati pada mode ini.)
- `tests/global-setup.js` kini SELALU membuat ulang `menfess_bot_test` kosong sebelum test (hanya host lokal), sehingga tidak ada sisa dari mode lain.
Belum diverifikasi: dijalankan terhadap DB produksi sungguhan (bentuknya tidak diketahui; README memuat DDL bergaya lama yang tidak memuat `rank_confession_limits`, `donations`, `dagetan`, dst.). Jalankan `npm run db:check` di salinan produksi dulu; bila hasilnya tidak sesuai harapan, kirimkan outputnya.
Catatan: `migrations/001-004` tetap ada sebagai riwayat; `db:sync` tidak mencatat versi (idempoten berdasarkan isi skema, bukan nomor migrasi).

## Konfigurasi .env (A2)
Dibuat: `.env.example`, `src/config/env.js` (`validateEnv`/`assertEnv`), `scripts/check-env.js`, perintah `npm run env:check`. `server.js` `main()` memanggil `assertEnv` paling awal (sebelum DB/Telegram). Test: `tests/features/env.test.js` (48) + 2 di `server-main.test.js`. Suite penuh 37 file / 1078 test lulus.
- **WAJIB** (start dibatalkan dengan daftar SEMUA masalah sekaligus): `BOT_TOKEN`, `ADMIN_ID`, `TARGET_CHANNEL_ID` (format `-100...`), `DISCUSSION_GROUP_ID`, `DB_HOST`, `DB_USER`, `DB_NAME` (kecuali NODE_ENV=test); format `PORT`, `BOT_MODE` (polling/webhook), dan `BOT_WEBHOOK_URL` https pada mode webhook.
- **Peringatan** (bot jalan, fitur mati/berisiko): `TRAKTEER_WEBHOOK_SECRET` kosong (semua webhook ditolak), `TRAKTEER_URL` kosong/tidak valid (tombol bayar hilang), `SESSION_SECRET` kosong/pendek, login admin web (`ADMIN_USERNAME`/`ADMIN_PASSWORD_HASH` kosong atau hash bukan bcrypt), pasangan `AD_WEBSITE_URL`/`AD_CALLBACK_SECRET`, `CHANNEL_URL`/`GROUP_URL`/`BROADCAST_DELAY_MS` salah format.
- Nilai variabel TIDAK pernah dicetak (token/secret aman di log).
- Test penjaga: setiap variabel yang dibaca kode HARUS ada di `.env.example` dan sebaliknya; `.env.example` tidak boleh berisi rahasia sungguhan.
**Temuan pada `.env` pemilik (hasil `npm run env:check`, tanpa mencetak nilai):**
1. `SESSION_SECRET` belum diisi -> secret acak sementara, sesi admin web hilang tiap restart.
2. `ADMIN_PASSWORD_HASH` belum diisi dan `.env` masih memakai `ADMIN_PASSWORD` (teks biasa) yang TIDAK dipakai kode -> login panel admin web saat ini selalu "Server configuration error". Perbaikan: `npm run hash-password -- "kata-sandi"`, isi `ADMIN_PASSWORD_HASH='$2b$10$...'` (tanda petik tunggal), lalu hapus `ADMIN_PASSWORD` dari `.env`.
3. `.env` memuat komentar lama bertema `SUPABASE_*` (tidak dipakai kode); aman dihapus.
Terbuka (ditemukan saat A2): `processReferralRewards` mengkredit koin (`addCoins`, transaksinya sendiri) lalu mencatat `referral_payouts` sebagai langkah terpisah. Bila proses mati di antara keduanya, pemeriksaan "pembelian pertama" (`referral_payouts`) menganggap reward belum cair dan koin bisa dikredit dua kali pada percobaan berikutnya. Perbaikan yang disarankan: kredit + catat payout dalam satu transaksi DB.

## Hasil `npm run db:check` pada DB asli (MySQL 8.4.3 Laragon, database `menfess_bot`)
Semua tabel/kolom utama sudah sesuai (termasuk `users.rank`, `rank_confession_limits`, `user_bans`, `referral_*`, `ad_*`, `dagetan`/`daget_winners` bentuk baru). Hanya **6 perbedaan**, belum diterapkan (menunggu backup + `npm run db:sync`):
1. Tabel `processed_payments` BELUM ADA -> selama ini idempotensi webhook Trakteer (rank, top up, donasi) tidak bisa mencatat transaksi; pembelian rank/top up lewat webhook di DB ini kemungkinan gagal diproses.
2. Tabel `showme_requests` belum ada (migrations/003) -> Show Me gagal.
3. Kolom `anonymous_chats.reveal_requested_by`, `revealed_at` belum ada (migrations/004) -> Reveal identitas gagal.
4. `user_bans.banned_by` NOT NULL -> suspend dari panel web admin gagal.
5. `confessions.status` ENUM tanpa `'deleted'` -> penandaan menfess terhapus oleh laporan admin gagal diam-diam.
Kolom `daget_winners.win_at` dikeluarkan dari spesifikasi (tidak dipakai kode).
Catatan lingkungan: sebelumnya sempat tersambung ke MariaDB bawaan Ianseo (salah server); semua perintah `db:*` ditolak di sana karena `menfess_bot` tidak ada, tidak ada data yang berubah.

## `db:sync` DITERAPKAN pada DB asli (2026-11-14)
Database `menfess_bot` di MySQL 8.4.3 (Laragon). Urutan: backup (`mysqldump --single-transaction`, 29 tabel, file `backup_sebelum_sync_20261114_1309.sql`, di-gitignore, simpan di tempat aman) -> hitung baris -> `npm run db:sync` (6 tindakan, semua sukses) -> `npm run db:check` (kosong: skema sesuai).
Diterapkan: tabel `processed_payments` dan `showme_requests` dibuat; kolom `anonymous_chats.reveal_requested_by`/`revealed_at` ditambah; `user_bans.banned_by` dan `confessions.status` (+`'deleted'`) dilonggarkan.
Data utuh: jumlah baris SEMUA tabel lama sama sebelum dan sesudah (88 baris total); dua tabel baru kosong. Dengan ini pembayaran via webhook (idempotensi), Show Me, Reveal, suspend web, dan penandaan menfess terhapus tidak lagi terhalang skema. Belum diuji end-to-end di Telegram/Trakteer asli (daftar B).

## Sesi di MySQL (A3)

- **Tabel `bot_sessions`** (di `src/db/schema-spec.js`, dibuat oleh `npm run db:sync`): kunci (`scope`, `session_key`), `data` JSON, `expires_at` (epoch ms). Nama sengaja bukan `sessions`: DB asli sudah punya tabel lama `sessions` berbentuk lain (kosong, tidak disentuh).
- **Kode**: `src/services/session-store.js` (`MysqlSessionStore`, adaptor `ExpressMysqlStore`, `cleanupExpiredSessions`), `src/repositories/session.repo.js`. Dipasang di `setupBot()` (`session({ store })` Telegraf, scope `tg`, TTL 7 hari) dan `createApp()` (express-session, scope `web`, TTL 8 jam sesuai cookie).
- **Perilaku**: hanya chat privat yang disimpan (kunci `id:id`); sesi grup hanya di memori terbatas (tidak ada query per pesan grup). Tulis tanpa perubahan dilewati; sesi kosong tidak disimpan dan barisnya dihapus (`flowGuard` membuang sisa alur selesai lewat `pruneFinishedFlows`). Baris kedaluwarsa dibersihkan saat start dan tiap 30 menit (`SESSION_CLEANUP_CRON`).
- **Bila DB/tabel bermasalah**: store jatuh ke memori dan mencetak peringatan (maks 1x/menit, menyebut `db:sync`); bot tetap jalan tanpa ketahanan restart.
- **Perubahan terkait**: `pendingOriginEdit` (Map global) dipindah ke sesi (`ctx.session.originEdit`, helper `isEditingOrigin/setEditingOrigin/clearOriginEdit`); `daget.drawAt` kembali menjadi `Date` setelah dimuat dari JSON; sesi daget dibersihkan dengan `delete` (bukan `null`).
- **Sengaja TIDAK dipindah**: pembatas login (`FailureLimiter`, memori: restart mengosongkan hitungan gagal), `adminInputState`/state pencarian (A4), cache config. Tidak aman untuk lebih dari satu instance bot (satu proses polling saja tetap aturannya).
- **Admin web**: login bertahan setelah restart HANYA bila `SESSION_SECRET` di `.env` tetap (tanpa itu secret acak per proses membuat cookie lama tidak sah).
- **Test**: `tests/features/session-store.test.js` (25: store, kedaluwarsa, lewati-tulis, grup, DB gagal, adaptor express, restart menfess/origin/daget/login admin). Suite lulus di mode biasa dan `TEST_SCHEMA_SOURCE=sync`, lint 0 error.
- **Di DB asli (2026-11-14)**: DITERAPKAN. Backup `backup_sebelum_bot_sessions_20261114_1401.sql` (31 tabel, di-gitignore) -> `db:check` (hanya `bot_sessions` baru) -> `db:sync` (1 tindakan sukses) -> `db:check` kosong. Tabel lama `sessions` tidak disentuh.

## State input admin di sesi (A4)

- **Masalah**: `adminInputState` adalah `Map` global per proses tanpa kedaluwarsa dan tidak disentuh `flowGuard`. Tombol admin yang ditinggalkan (mis. "Ban User") menelan teks admin berikutnya berhari-hari kemudian sebagai ID ban/nilai setelan; perintah "/..." dan alur menfess/daget tidak membatalkannya; restart menghapusnya. Draf broadcast (`pendingBroadcasts`) punya TTL sendiri tetapi tidak ikut `flowGuard` dan juga hanya di memori.
- **Perbaikan**: `adminInput(ctx)` di `src/utils/flow-state.js` (antarmuka mirip Map: `get/has/set/delete`, sehingga handler `src/handlers/admin/*` tidak berubah) menyimpan `ctx.session.adminInput = { state, at }`; draf broadcast di `ctx.session.adminBroadcast`. Keduanya adalah alur `admin` pada sistem alur teks: `set` memanggil `startFlow(ctx, 'admin')` (membatalkan menfess/origin/registrasi/daget), `clearTextFlows`/`/cancel`/perintah "/..." membuangnya, kedaluwarsa `FLOW_TTL_MS` (10 menit tanpa aktivitas, juga dicek saat tombol ditekan), dan ikut tersimpan di MySQL (A3). Satu alur per user: input admin dan draf broadcast saling membuang.
- **Perilaku baru yang perlu diketahui**: admin yang sedang menulis menfess lalu menekan tombol admin kehilangan draf menfess (dan sebaliknya) — sama seperti user biasa.
- **Test**: `tests/features/admin-input-state.test.js` (17; 11 di antaranya gagal pada kode lama: kedaluwarsa, pembatalan oleh perintah, tabrakan dengan menfess, restart, pencarian, draf broadcast). Suite lulus di mode biasa dan `TEST_SCHEMA_SOURCE=sync`.
- **Masih di memori (disengaja)**: `pendingReport` (hanya data antar-klik tombol, tanpa teks), cache `showme`, `scheduledTimers` daget, `FailureLimiter` login.

## Panel admin web: aksi tulis (A5)

- **Dites** (`tests/features/admin-web-write.test.js`, 24 test; 6 gagal pada kode lama): memakai `createApp` asli dengan login bcrypt, token CSRF, dan sesi MySQL.
  - `POST /admin/settings`: ditolak tanpa login (redirect) dan tanpa CSRF (403); menyimpan mode pemeliharaan, pesan, dan saklar ke DB **dan** cache `configService` (efek langsung ke bot); halaman menampilkan nilai tersimpan dan meng-escape pesan; saklar dicentang lalu dilepas menjadi `0`; saklar yang tidak ada di form tidak disentuh; kegagalan DB menghasilkan 500 bersih tanpa mengubah cache.
  - Suspend/activate: ban permanen tercatat (`banned_by` NULL), `users.is_active` ikut berubah, klik ganda tetap satu ban aktif, activate menutup ban, status di halaman Users ikut berubah, id bukan angka 400, tanpa login/CSRF ditolak.
  - Users/Confessions/Donations: data tampil, paginasi 20 per halaman, `?page` tidak valid jatuh ke halaman pertama, teks berisi HTML di-escape.
- **Bug ditemukan dan diperbaiki** (`src/routes/admin.js`):
  1. `POST /settings` menulis **key `bot_config` apa pun** yang dikirim lewat `all_features[]` (mis. key lain atau `maintenance_mode_message`). Sekarang hanya `WEB_FEATURE_KEYS` (daftar tetap).
  2. Field `maintenance_mode_message` hilang atau bukan teks menyebabkan 500 (`undefined` ke MySQL) dan array/objek ikut tertulis. Sekarang diabaikan (pesan lama bertahan); pesan dipotong 500 karakter dan di-trim.
  3. Suspend/activate user yang tidak ada membuat baris `user_bans` yatim. Sekarang 404.
- **Tambahan kecil**: halaman Settings sekarang menampilkan semua saklar walau belum ada barisnya di `bot_config` (bisa dinyalakan dari web) dan menambah `feature_watch_ad_enabled` yang sebelumnya hanya ada di panel bot.
- **Belum**: tidak ada tombol hapus/ubah rank dari web (tidak pernah ada); uji nyata di HTTPS: B6.

## Pembersihan kode mati (A6)

- **Cara menentukan "mati"**: setiap kandidat dicari pemakaiannya di `src/`, `tests/`, `server.js`, `package.json` (nama persis, `Database.x`, impor destrukturisasi, akses dinamis). Hanya yang tidak dipakai produksi **dan** tidak punya test yang dihapus. Fungsi repo yang tidak dipakai produksi tetapi punya test sengaja dibiarkan (lihat bawah).
- **File dihapus** (dengan `git rm`, riwayat tetap ada): `src/utils/keyboard.js`, `test.js` (bot uji Telegraf di root, tidak ada di `package.json`), `views/broadcast.ejs`, `views/broadcast-history.ejs`, `views/blacklist.ejs`, `views/logs.ejs` (route-nya tidak pernah ada; broadcast dijalankan dari panel bot).
- **`chat.repo.js`**: 14 fungsi sistem chat lama (`chat_sessions`, `anonymous_messages`, `reveal_status`) dihapus. Tersisa `getSessionStats` (statistik `anonymous_chats`) dan `getTotalHitsReceived`. Chat anonim hanya memakai `anonymous_chats` + `chat-manager.js`.
- **`Database.*` (`src/commands/database.js`)**: 32 alias tak terpakai dan seluruh ekspor daget dihapus (`handlers/daget.js` sudah mengimpor `daget.repo.js` langsung).
- **Fungsi repo tak terpakai dihapus**: `getActiveBansCount`, `getRecentReports`, `getConfessionLimitByRank`, `getTotalDonationCountByUserId`, `incrementFreeMenfessBalance`, `deleteRankLimit` (versi tanpa pengecekan; yang dipakai `deleteRankLimitIfUnused`), `dbMarkDagetDrawn` dan `dbSaveDagetWinners` (tidak atomik; yang dipakai `dbDrawDaget`).
- **Sengaja dibiarkan**:
  - `cleanupOldRateLimits`, `getLastConfessionTime`, `recordConfessionSent` (ada test, tidak dipanggil produksi). **Catatan**: `cleanupOldRateLimits` tidak dijadwalkan di mana pun, jadi `action_rate_limits` hanya bertambah. **Sudah dijadwalkan** (lihat "Pangkas `action_rate_limits`").
  - `dbGetDagetWinners`, `spendCoinsAndRun`, `REQUEST_EXPIRY_HOURS`.
  - Tabel lama di DB (`chat_sessions`, `anonymous_messages`, `reveal_status`, `sessions`): **tidak disentuh**, hanya kodenya yang dihapus.
  - Fasad `Database` tetap ada (25 pemanggil); menghapusnya butuh mengubah impor di file-file itu.

## Daget: batal + hadiah (A8)

- **Hadiah**: kolom baru `dagetan.prize` (VARCHAR(255) NULL, di `src/db/schema-spec.js`). Wizard kini 5 langkah: judul -> **hadiah (2-200 karakter)** -> rank -> jumlah pemenang -> waktu. Hadiah tampil di layar konfirmasi, pengumuman channel (dibuat dan pemenang), DM pemenang, dan daftar daget; di-escape Markdown. Daget lama (kolom `prize` NULL) tampil seperti sebelumnya tanpa baris hadiah. Hadiah hanya teks bebas: tidak ada saldo/pembayaran otomatis, pembagian tetap manual oleh admin.
- **Batal**: di daftar `/daget` admin melihat tombol "Batalkan #N" per daget aktif -> layar konfirmasi -> "Ya, Batalkan" (`daget_stop_<id>` / `daget_stopyes_<id>`). Yang terjadi: `dbMarkDagetCancelled` (bersyarat `status='waiting'`, jadi klik ganda atau undian yang bersamaan hanya satu yang menang), timer dihapus, pembatalan diumumkan ke channel, admin diberi konfirmasi. Gagal mengumumkan ke channel tidak membatalkan pembatalan. Hanya admin (`isAdmin`); daget yang sudah `drawn`/`cancelled` atau id tak ada dijawab alert.
- **Ubah (edit) sengaja tidak dibuat**: batalkan lalu buat ulang cukup untuk daget yang belum diundi, dan tidak menimbulkan keadaan setengah jadi (peserta sudah melihat pengumuman lama).
- **Test**: `daget.test.js` 65 -> 82 test (hadiah: wizard, validasi, escape, NULL lama, undian; batal: tombol per peran, alur penuh sampai lewat waktu undian, klik ganda, status tidak sah, non-admin, id tak ada, channel gagal). Test lain yang memakai wizard (`text-router`, `session-store`) disesuaikan ke 5 langkah.
- **Diterapkan pada DB asli (2026-11-14)**: backup `backup_sebelum_prize_20261114_1800.sql` (32 tabel, di-gitignore) -> `npm run db:sync` (1 tindakan: `ALTER TABLE dagetan ADD COLUMN prize VARCHAR(255) NULL`) -> `npm run db:check` kosong. Jumlah baris sama sebelum/sesudah (32 tabel, 88 baris; `dagetan` 7, `daget_winners` 10). Restart bot agar kode baru dipakai.

## Emoji rank buatan admin (A7)

- **Masalah nyata**: `getRankEmoji` memakai peta statis, jadi rank buatan admin (mis. `vip2`) selalu tampil 👤 di menfess channel dan Show Me. (`ALL_RANKS` hanya cadangan wizard daget saat tabel rank kosong; label rank memang memakai nama rank apa adanya, jadi tidak ada yang perlu diubah di sana.)
- **Perbaikan**: kolom baru `rank_confession_limits.emoji` (VARCHAR(16) NULL, di `src/db/schema-spec.js`). `formatters.js` menyimpan cache override (`setRankEmojiOverrides`/`setRankEmojiOverride`) sehingga formatter tetap sinkron tanpa DB. `src/services/rank-emoji.js`: `loadRankEmojis()` dipanggil di `startBot` (tidak pernah melempar; bila kolom belum ada karena belum `db:sync`, bot memakai emoji bawaan), `saveRankEmoji` (DB lalu cache), `forgetRankEmoji` (saat rank dihapus), `parseRankEmoji` (tepat satu grapheme emoji, bendera diterima). Urutan emoji: buatan admin > bawaan > 🏅 untuk rank asing (tanpa rank = 👤).
- **Panel admin**: layar Edit Rank menampilkan emoji dan tombol "🎨 Ubah Emoji" (`admin_rank_emoji_<rank>`); kirim satu emoji, `-` menghapus, `/cancel` membatalkan. Daftar "Kelola Definisi Rank" menampilkan emoji di depan nama. Wizard tambah rank tetap 5 langkah (emoji diatur sesudah rank dibuat).
- **Keputusan: rank nonaktif**. Menonaktifkan rank hanya menyembunyikannya dari menu /rank dan pilihan rank daget; user yang sudah memilikinya TIDAK dipindahkan dan tetap memakai limit rank itu (pencarian limit tidak menyaring `is_active`). Menghapus sudah ditolak selama masih ada pemegangnya. Dipaku oleh 2 test.
- **Test**: `tests/features/rank-emoji.test.js` (37 test: formatter, validasi, repo, cache, load saat start termasuk DB gagal, alur panel, bukan admin, hapus rank, keputusan rank nonaktif). `admin-rank-crud.test.js` disesuaikan (tombol baru).
- **Diterapkan pada DB asli (2026-11-14)**: backup `backup_sebelum_emoji_20261114_1841.sql` (32 tabel, di-gitignore) -> `npm run db:sync` (1 tindakan: `ADD COLUMN emoji VARCHAR(16) NULL`) -> `npm run db:check` kosong. Baris sama sebelum/sesudah (32 tabel, 88 baris). Restart bot agar emoji dimuat.
- **Catatan**: satu kali `schema-sync.test.js > setelah terapkan, kode bisa menulis hal yang sebelumnya gagal` gagal pada satu run mode sync, lalu lulus 3x berturut-turut (sendiri dan di suite penuh). **Penyebab ditemukan (2026-11-15)**: tes memakan 4-7 dtk (DDL ~30 tabel InnoDB) dan melewati batas waktu bawaan 5 dtk; batas file itu dinaikkan ke 60 dtk.

## Donasi: agregasi donatur (A9)

- **Masalah**: Top Donator digabung per `supporter_name`, sehingga semua donasi tanpa nama (disimpan sebagai "Anonim") tergabung menjadi satu "donatur" palsu yang bisa memegang peringkat 1. Spesifikasi (`docs/01`): donatur masuk leaderboard "jika nama diberikan".
- **Perbaikan** (`config.repo.js`, `donasi.js`): `getTopDonators` hanya menghitung donatur bernama. Anonim = nama kosong/NULL, atau `anonim`/`anonymous` (tanpa peduli huruf besar/kecil dan spasi tepi). Nama dengan spasi tepi atau beda huruf besar/kecil digabung menjadi satu (`TRIM`, collation). Fungsi baru `getAnonymousDonationStats` ({jumlah, total}); menu /donasi menampilkan satu baris "🕶️ Donasi anonim: Nx — Rp..." terpisah dari ranking. Donasi anonim tetap terhitung di total keseluruhan dan di "Donasi Terbaru". Nama yang hanya mirip ("Anonimus") tetap donatur bernama.
- **Keputusan: donasi tidak dikaitkan ke akun Telegram** (`user_id` tetap NULL). Webhook Trakteer hanya membawa nama dan pesan bebas yang diketik donatur; mengambil ID Telegram dari situ bisa dipalsukan (siapa pun bisa menulis ID orang lain) dan akan memberi lencana/peringkat ke akun yang salah. Konsekuensi yang diterima: dua orang yang memakai nama sama dihitung satu, dan donasi tidak masuk leaderboard mingguan (sesuai `docs/01`). Bila kelak dibutuhkan, rancangannya harus berupa tautan yang diverifikasi (mis. kode tautan sekali pakai dari bot).
- **Test**: `donasi.test.js` 35 -> 48 test (9 di antaranya gagal pada kode lama): anonim tidak diranking walau totalnya terbesar, hanya-anonim, variasi nama anonim, nama mirip, penggabungan spasi/huruf besar, statistik nol, anonim tetap di Donasi Terbaru dan total.
- Tidak ada perubahan skema; tidak perlu `db:sync`.

## Cache keanggotaan channel/grup (A10)

- **Masalah**: `checkMembership` memanggil `getChatMember` dua kali (channel + grup) pada setiap /start, /menfess, edit profil, dan tombol "Cek Keanggotaan", tanpa cache. Saat ramai, ini mendekati batas laju Telegram, dan 429 membuat user dianggap belum bergabung.
- **Perbaikan** (`src/middleware/membership.js`): cache di memori per (chat, user).
  - **Hanya hasil "anggota" yang disimpan**, TTL bawaan 60 dtk (`MEMBERSHIP_CACHE_TTL_MS`, `0` = mati, nilai tak valid = bawaan). Hasil "bukan anggota" dan kegagalan pengecekan tidak pernah di-cache, jadi user yang baru bergabung lalu menekan "Cek Keanggotaan" langsung lolos, dan 429 tidak "menempel".
  - **Permintaan bersamaan** untuk kunci yang sama digabung (klik beruntun = satu panggilan per chat).
  - **Batas ukuran** 5000 entri (kedaluwarsa dibuang dulu, lalu yang tertua).
  - `clearMembershipCache()` diekspor (test / paksa cek ulang).
- **Konsekuensi yang diterima**: user yang baru keluar dari channel/grup masih lolos paling lama 60 dtk. Cache di memori: satu instance bot (sama seperti cache config); beberapa instance masing-masing punya cache sendiri.
- **Tidak diubah**: `badge-enforcer.js` memanggil `getChatMember` per pesan teks di grup untuk membaca custom title; itu bukan cek keanggotaan dan bukan bagian A10.
- **Test**: `middleware.test.js` 30 -> 39 (cache hit, kedaluwarsa, "bukan anggota"/error tidak di-cache, per user dan per chat, permintaan bersamaan, TTL 0/tak valid, clear, batas ukuran). `tests/setup.js` mematikan cache secara bawaan (`MEMBERSHIP_CACHE_TTL_MS=0`) agar test lain tidak saling bocor. `.env.example` diperbarui.
- Tanpa perubahan skema; tidak perlu `db:sync`. `.env` boleh dibiarkan kosong (bawaan 60 dtk).

## Hit Me: balapan persetujuan (A11)

- **Terbukti** (bukan lagi dugaan): dua persetujuan yang bersamaan sama-sama lolos pengecekan "sedang chat" lalu sama-sama membuat sesi, sehingga satu user punya dua chat aktif. Dua skenario: (1) satu hitter di-approve dua pemilik bersamaan; (2) satu pemilik meng-approve dua hitter bersamaan. Test balapan (loop 8x) gagal pada kode lama.
- **Penyebab**: `approveHitMeRequest` memeriksa `isUserInChat` untuk kedua pihak, lalu mengklaim request, lalu `createChatSession` melakukan INSERT, tanpa kunci apa pun di antaranya; MySQL tidak punya indeks UNIQUE parsial untuk "satu chat aktif per user".
- **Perbaikan** (`chat-manager.js`, `request-manager.js`): `createChatSession` kini atomik. Satu transaksi mengunci baris `users` kedua pihak (urut menurut id, tanpa deadlock), memeriksa chat aktif dengan `FOR UPDATE`, lalu INSERT; mengembalikan `null` bila salah satu pihak sudah punya chat aktif. Notifikasi Telegram dikirim setelah commit (jaringan tidak menahan kunci). Di `approveHitMeRequest`, bila `createChatSession` mengembalikan `null`: klaim `approved` dikembalikan menjadi `declined` (tidak tersangkut tanpa chat), hitter diberi tahu, pemilik melihat pesan penolakan, dan antrian maju.
- **`handlerTimeout` Telegraf (90 dtk)**: ditelaah, tidak perlu kode. Broadcast sudah berjalan di latar belakang; undian daget dan reset mingguan berjalan dari timer/cron, bukan handler update. Tidak ada handler update lain yang mendekati 90 dtk. Jika kelak ada, `bot.catch` hanya mencatat galatnya; handler tetap berjalan sampai selesai.
- **Test**: `hitme.test.js` 51 -> 56 test (balapan kedua arah, yang kalah balapan, `createChatSession` menolak pihak yang sibuk, klik ganda approve). Stabil 3x berturut-turut.
- Tanpa perubahan skema; tidak perlu `db:sync`. Bila sebelumnya sudah ada user dengan dua chat aktif di DB asli, keduanya tetap ada sampai berakhir/kedaluwarsa (job 1 jam); perbaikan ini mencegah kejadian baru.

## Pangkas `action_rate_limits` (tindak lanjut A6)

- **Masalah**: satu baris per menfess/Hit Me/Show Me, tidak pernah dihapus (`cleanupOldRateLimits` ada tetapi tidak dijadwalkan).
- **Perbaikan**: `src/jobs/rate-limit-cleanup.js` (`runRateLimitCleanup`, tidak pernah melempar) dijadwalkan di `startBot`: sekali saat start lalu harian pukul 03:30 menurut zona waktu server (`RATE_LIMIT_CLEANUP_CRON = '30 3 * * *'`).
- **Masa simpan 30 hari** (`max(30 hari, 2x confession_window_hours)`). SENGAJA bukan 8 jam bawaan `cleanupOldRateLimits`: tabel ini juga dibaca untuk (a) jendela rate limit yang bisa diubah admin, (b) statistik "user aktif 24 jam", (c) "Top pengirim" di panel admin. Memangkas 8 jam akan merusak (b) dan (c) serta jendela yang lebih panjang dari 8 jam.
- **Efek samping yang perlu diketahui**: "Top pengirim menfess / Hit Me / Show Me" di panel admin sebelumnya menghitung SEMUA baris (sejak awal); kini berarti **30 hari terakhir** (baris lama dipangkas). Counter all-time tetap ada di `users.confession_count`. Bila ingin top all-time, simpan agregat terpisah (belum dibuat).
- **Test**: `tests/features/rate-limit-cleanup.test.js` (batas masa simpan, jendela besar tidak terpotong, statistik 24 jam/top/jendela 8 jam utuh, DB gagal tidak melempar); `server.test.js` memeriksa jadwal ketiga.
- Tanpa perubahan skema; cukup restart bot. Pemangkasan pertama terjadi saat start.

## Menfess lambat + batas harian tembus (laporan uji manual 2026-11-15)

**Gejala**: menfess terasa lambat; kirim 2x, menunggu lama, lalu mengetik /start, menfess tetap terkirim padahal batas tercapai.

**Bukti (diukur, bukan dugaan)**
- Jaringan dari mesin ini ke `api.telegram.org`: 1 RTT ≈ 210-250 ms (koneksi keep-alive), koneksi baru 600-800 ms, sesekali lonjakan 1-2,6 dtk (sekali 21 dtk). Keep-alive Telegraf bekerja (tetap 218 ms setelah idle 25 dtk). IPv6 tidak tersedia tetapi tidak bermasalah.
- Sisi bot sehat: satu menfess = 11 query DB ≈ 100 ms total, handler ≈ 66 ms tanpa Telegram. Yang mahal adalah **5 panggilan Telegram BERURUTAN** (⏳, grup diskusi, channel, edit tombol, balasan sukses) ≈ 1,1 dtk pada kondisi normal, jauh lebih saat jaringan melonjak.
- **Polling Telegraf menunggu SELURUH batch update selesai** (`await Promise.all(updates.map(handleUpdate))` di `telegraf/lib/core/network/polling.js`) sebelum `getUpdates` berikutnya. Satu menfess lambat menahan update semua user, dan update user yang sama dalam satu batch berjalan bersamaan.

**Akar masalah batas tembus** (direproduksi: batas 1, Telegram 220 ms -> 2 menfess terbit, 2 baris rate-limit): batas dicek di AWAL, tetapi baris rate-limit baru ditulis di AKHIR (sesudah ±5 panggilan Telegram). Selama itu pengecekan berikutnya (tombol "Kirim Menfess" lagi, atau teks kedua) masih melihat hitungan 0. Saldo menfess gratis punya pola sama (dibaca dari snapshot sesi, dipotong di akhir). /start tidak bisa membatalkan menfess yang sudah mulai diproses.

**Perbaikan**
1. **Jatah diambil atomik SEBELUM mengirim** (`confession.repo.js` `reserveActionSlot`/`releaseActionSlot`; `user.repo.js` `claimFreeMenfess`/`refundFreeMenfess`): transaksi + kunci baris user; gagal kirim = jatah dikembalikan; sesudah terbit, tidak ada lagi yang boleh melempar (menfess yang sudah publik tidak lagi ditandai `failed` dan jatah tetap terpakai). Saldo gratis dan rank dibaca TERBARU saat teks dikirim (bukan snapshot sesi).
2. **Rantai Telegram dipendekkan** (`confession.handler.js`): ⏳ berjalan bersamaan dengan kerja lain; tombol Show Me/Report dan balasan sukses dikirim bersamaan; leaderboard/achievement sesudah balasan. Kritis 5 -> 3 panggilan berurutan (tes: selesai < 5x latensi).
3. **Antrean update per user** (`src/utils/update-queue.js`, dipasang di `startBot` untuk bot asli): berurutan untuk user yang sama (sesi tidak saling menimpa), bersamaan antar user, dan polling tidak lagi tertahan handler lambat. Batas 30 update menunggu per user (kelebihan dibuang + dicatat). Webhook: respons HTTP segera. Shutdown menunggu update berjalan (maks 5 dtk) sebelum menutup server/DB.
4. **Alat ukur** `BOT_TRACE=1` (`src/utils/trace.js`): satu baris log per update berisi total ms, jumlah + rincian tiap panggilan Telegram, dan "lainnya" (DB + logika bot). Dipakai untuk melihat lag nyata di mesinmu.

**Perilaku baru yang perlu diketahui**: dua teks menfess yang dikirim bersamaan -> yang kedua diabaikan diam-diam (alur sudah ditutup oleh yang pertama); menekan "Kirim Menfess" lagi saat yang pertama masih terkirim -> bila batas sudah terpakai, user mendapat pesan batas.

**Yang TIDAK bisa diperbaiki dari kode**: 1 RTT ≈ 220 ms ke Telegram adalah jarak jaringan. Menjalankan bot di server dekat Telegram (VPS Eropa/Amsterdam, perkiraan dari RTT; verifikasi dengan `curl -w "%{time_connect}" https://api.telegram.org/` dari server itu) akan memangkas tiap panggilan menjadi puluhan ms.

**Test**: `confess-concurrency.test.js` (13: skenario laporan persis, bersamaan, atomik, rilis saat gagal, saldo gratis, latensi), `update-queue.test.js` (17), `trace.test.js` (7), `server.test.js` (+2 shutdown). Tanpa perubahan skema; restart bot.
- Catatan tes: `.env.example` memuat `BOT_TRACE` (dipaksa oleh `env.test.js`).

## Hosting: shared hosting DirectAdmin + CloudLinux Node.js Selector (2026-11-26)

Panduan langkah demi langkah: `docs/PANDUAN-HOSTING.md`, ditulis ulang untuk setup nyata pemilik: akun `albagani`, subdomain `bot.albagani.com`, folder aplikasi `domains/bot.albagani.com/fwb-confess` (di samping `public_html`, BUKAN di dalamnya), kode disalin lewat zip + File Manager (tanpa `git clone`). Mencakup pindah dari `public_html`, `npm install --omit=dev` di virtual env, isian `.env` hosting, `db:sync`, cron keep-alive, cek webhook, update, masalah umum. Belum dicoba sampai bot jalan di hosting.

- **Kejadian di hosting 2026-11-26**: kode awalnya di-upload ke `domains/bot.albagani.com/public_html/fwb-confess` (bisa diunduh lewat web, termasuk `.env`), dan `npm install --omit=dev` gagal `Cannot read properties of null (reading 'edgesOut')`. Penyebab sebenarnya (direproduksi lokal dengan `npx npm@10.9.9`, tanpa `node_modules` dan tanpa lockfile): bug npm 10.9.9 (bawaan Node 22 CloudLinux) saat menghitung peer dependency `vitest` walau `--omit=dev`. Solusi teruji: `npm pkg delete devDependencies` di server lalu `npm install --omit=dev` (140 paket, semua modul produksi bisa di-`require`). Panduan langkah 5, 11, dan 12. Isi `.env` produksi juga pernah ditempel di chat: semua rahasia perlu diganti (panduan "Mengganti rahasia").
- **Lanjutan di hosting 2026-11-26**: bot start dan menjawab `GET /` setelah `index.html` bawaan DirectAdmin dipindah dari `public_html` (LiteSpeed menyajikannya lebih dulu). `getWebhookInfo` menunjukkan webhook terdaftar tetapi `allowed_updates` = `message, edited_message, channel_post, edited_channel_post` (sisa pengaturan lama), **tanpa `callback_query`**: semua klik tombol tidak dikirim Telegram. Penyebab di kode: `createWebhook`/`launch` tidak mengirim `allowed_updates`, dan Telegram menyimpan daftar lama bila tidak dikirim. Perbaikan: `server.js` `BOT_ALLOWED_UPDATES = ['message','edited_message','callback_query']` dikirim di webhook (`allowed_updates`) dan polling (`allowedUpdates`); test `server-main.test.js` (2 diubah, RED lalu GREEN). Panduan langkah 4 (hapus `index.html`), 8.3 (cek + perintah `setWebhook` sekali), 12.
- **Bug mode webhook (ada sejak mode webhook dibuat; ditemukan di hosting 2026-11-26)**: bot diam total, `getWebhookInfo` = `Wrong response from the webhook: 404 Not Found`, 3 update tertahan. Penyebab: `src/app.js` memasang middleware Telegraf dengan `app.use('/telegraf/<rahasia>', mw)`; Express membuang path mount dari `req.url`, sedangkan Telegraf (`webhookFilter`) mencocokkan path PENUH dengan `req.url`, jadi setiap update diteruskan ke 404. Test lama lolos karena memakai webhook tiruan yang menjawab path apa pun. Perbaikan: `app.use(telegramWebhook)` tanpa path (Telegraf menyaring sendiri; request lain `next()`), parameter `telegramWebhookPath` di `createApp` dihapus. Test baru `tests/features/webhook-mount.test.js` (middleware Telegraf ASLI: 404 sebelum perbaikan, 200 + handler terpanggil sesudahnya); tiruan di `server.test.js` dan `server-main.test.js` kini memeriksa path seperti Telegraf.
- **Bug mode webhook kedua (ditemukan bersamaan)**: `serializeUpdatesPerUser` (`src/utils/update-queue.js`) membuang `webhookResponse` dan tidak pernah menutupnya; fungsi asli Telegraf yang biasanya menutup respons tidak menerimanya. Akibatnya setiap request webhook menggantung sampai timeout (terlihat di hosting: `curl -X POST` ke URL webhook tidak selesai) dan Telegram mengirim ulang update terus. Catatan lama "Webhook: respons HTTP segera" di bagian "Menfess lambat" SALAH sampai perbaikan ini. Perbaikan: wrapper menutup respons segera (200) bila objeknya punya `end()`, handler tetap di antrean. Test: `webhook-mount.test.js` +2 (dengan antrean asli: sebelum perbaikan `Timeout of 2000ms exceeded`, sesudahnya 200 + handler terpanggil; update tanpa pengirim juga 200), `update-queue.test.js` 1 diubah (dulu merekam perilaku salah: respons tiruan tanpa `end()`; kini memastikan `end()` dipanggil sebelum handler selesai).
- **Pembelian rank Rupiah tidak terdeteksi (2026-11-27)**: uang masuk di Trakteer, bot diam. Bukti: tidak ada log `[PAYMENT]`/`[RANK]` dan `processed_payments`/`donations` kosong = webhook tidak pernah sampai. Penyebab: URL webhook di dashboard Trakteer belum diganti ke `https://bot.albagani.com/payment/webhook` (bukan bug kode). Webhook tiruan dari shell server (`curl` dengan header `X-Webhook-Token`, `supporter_message` `UPGRADE;bronze;<id>`) dijawab 200. Pemilik sudah memperbaiki URL di Trakteer. Pembayaran yang terlewat bisa diproses ulang dengan `curl` yang sama memakai `transaction_id`, pesan, dan nominal asli dari dashboard Trakteer (idempoten per `transaction_id`).
- **Test lokal**: `.env` lokal kini berisi kredensial DB produksi, sehingga DB test lokal (`menfess_bot_test`) tidak bisa diakses (`ER_ACCESS_DENIED_ERROR` di `tests/global-setup.js`). Perbaikan `allowed_updates` dan webhook diuji dengan test tanpa DB (`webhook-mount`, `update-queue`, `server-main`, `server-run`: 35 lulus); `server.test.js` (butuh DB, tiruannya ikut diubah) dan suite penuh belum dijalankan ulang.
- **Jebakan `APP_URL` (DIPERBAIKI 2026-11-27, terjadi di hosting: login admin -> "Forbidden")**: `isAllowedOrigin` (`src/app.js`) dulu membandingkan header `Origin` PERSIS dengan `APP_URL`, dan browser mengirim `Origin` pada POST form sama-origin, jadi `APP_URL` kosong atau berakhiran `/` membuat login panel admin ditolak 403 oleh CORS. Sekarang: origin yang host-nya sama dengan header `Host` request selalu diizinkan (CORS memakai delegasi per request), `/` di akhir `APP_URL` diabaikan, origin rusak/`null` ditolak tanpa melempar. Origin asing tetap 403. Test: `tests/features/cors-origin.test.js` (6; 4 gagal sebelum perbaikan). `APP_URL` kini hanya untuk origin lain + tautan peringatan log.

- **Perubahan kode**: `server.js` mengekspor `run()` (pasang log -> `main()` -> `attachBot`, SIGINT/SIGTERM -> penutupan bertahap, gagal start -> `fatal` + `exit(1)`); `npm start` tetap memanggilnya lewat deteksi "dijalankan langsung". File baru `app.cjs` (CommonJS) = startup file Passenger: `import('./server.js').then((m) => m.run())`, karena Passenger memuat startup file dengan `require()` dan proyek ini ES module (di bawah Passenger `server.js` tidak "dijalankan langsung", jadi tanpa `run()` bot tidak pernah start). Test: `tests/features/server-run.test.js` (4).
- **Keputusan deploy (dari dokumentasi Passenger)**: wajib `BOT_MODE=webhook` (proses dinyalakan/dimatikan Passenger; idle 300 dtk diatur server, `PassengerMinInstances 1` menjaga 1 proses setelah request pertama) + cron DirectAdmin `curl` tiap 5 menit agar job terjadwal (reset mingguan, pembersihan) tetap jalan. `PORT` diabaikan (reverse port binding Passenger). `PassengerMaxInstancesPerApp` tidak bisa diatur dari `.htaccess`: bila Passenger menyalakan > 1 proses, job cron berjalan ganda (tercatat di panduan sebagai hal yang perlu dicek).
- **Belum pasti** (dokumen CloudLinux tidak terbaca saat riset): path persis virtual env (`~/nodevenv/...`) dan lokasi log Passenger di akun ini; panduan menyuruh menyalin perintah dari panel.
- `package-lock.json` ada di `.gitignore`, jadi deploy memakai `npm install --omit=dev` (bukan `npm ci`; versi paket bisa berbeda dari lokal).

## Log aktivitas (A12), 2026-11-26

Desain: `docs/superpowers/specs/2026-11-26-log-aktivitas-design.md`; rencana: `docs/superpowers/plans/2026-11-26-log-aktivitas.md`. Dikerjakan di branch `feat/app-logs` (commit `8a3c307`), sudah di `main`. Belum dicek di Telegram asli atau browser.

**Keputusan pemilik**: cakupan = kejadian sistem/bisnis penting + semua error (bukan setiap update); tempat melihat = web `/admin/logs` + peringatan Telegram error/fatal; `unhandledRejection` dicatat `error` dan bot tetap jalan (sebelumnya Node mematikan proses); `uncaughtException` tetap mematikan proses.

**Tingkat**
| Tingkat | Kapan | Disimpan | Peringatan |
|---|---|---|---|
| `debug` | satu baris per update (jenis, pengirim, ms) | hanya bila `LOG_LEVEL=debug` | - |
| `info` | start/stop, job selesai, menfess terbit (id menfess saja), login/aksi admin web | ya | - |
| `warn` | tertangani tapi tak terduga: semua `console.warn` lama, login admin gagal, antrean user penuh | ya, dikelompokkan | - |
| `error` | operasi gagal: `bot.catch`, antrean per user, error Express (500), `unhandledRejection`, semua `console.error` lama | ya, dikelompokkan | ya |
| `fatal` | `uncaughtException`, start gagal, polling berhenti | ya, dikelompokkan | ya, segera |

**Cara kerja**
- `src/services/logger.js` (`logger.info(msg, { source, err, ...context })`): sinkron, tidak pernah melempar. Samarkan rahasia (`log-redact.js`: nilai env `BOT_TOKEN`, `TRAKTEER_WEBHOOK_SECRET`, `SESSION_SECRET`, `DB_PASSWORD`, `AD_CALLBACK_SECRET`, `ADMIN_PASSWORD(_HASH)`; pola token bot, path `/telegraf/<secret>`; kunci context `token|secret|password|cookie|authorization|hash|csrf`), cetak ke konsol, beri tahu alerter, masukkan antrean.
- `log-writer.js`: kirim berkelompok tiap 2 dtk / 50 baris, antrean maks 1000 (terlama dibuang). DB gagal = batch dibuang (sudah tercetak di konsol) + 1 peringatan konsol per menit; tidak pernah lewat logger.
- `log-alert.js`: ke `ADMIN_ID`, teks polos, tanpa id user/context. Per masalah paling sering 1x per 10 menit (berikutnya menyebut "+N sejak peringatan terakhir"), maks 20 per jam lalu satu pesan "dibisukan". Waktu peringatan terakhir disimpan di `app_log_issues.last_alert_at` dan dibaca saat start (crash berulang tidak membanjiri). "Tandai selesai" di web membuka jendela lagi. `LOG_ALERTS=0` mematikan.
- `logging-setup.js` (`installLogging`, dipanggil HANYA saat `node server.js` dijalankan langsung): writer DB, pembungkus `console.error/warn` lama (tetap tercetak; `source = console`), handler proses, alerter setelah bot dibuat. Test fitur lain tidak memasangnya (logger = konsol saja).
- Pengelompokan "Masalah" per fingerprint (SHA-1 16 hex dari tingkat kelompok + source + nama error + pesan dinormalisasi (angka/hex/kutipan) + frame `src/...` pertama tanpa nomor baris). Masalah selesai yang terjadi lagi dibuka kembali.
- Anonimitas: teks pesan tidak pernah masuk context (`src/utils/describe-update.js` hanya `updateId`, jenis update, jenis chat, `userId`); log "Menfess terbit" hanya `confessionId` + `channelMessageId`. `userId` ada di context error (hanya admin yang bisa membaca `/admin/logs`; halaman Confessions sudah menampilkan pengirim ke admin).
- Retensi `src/jobs/log-cleanup.js`: `debug|info|warn` 14 hari, `error|fatal` dan masalah 90 hari; saat start + harian 03:45 (`LOG_CLEANUP_CRON`), DELETE per 5000.
- Web: menu "Logs". Tab **Masalah** (status, tingkat; jumlah, pertama/terakhir terlihat WIB), detail `/admin/logs/issues/<fp>` (stack terakhir, 50 kejadian, tombol Tandai selesai/Buka lagi dengan CSRF), tab **Semua log** (tingkat minimum, sumber, tanggal WIB, cari teks; context/stack di `<details>`). 50 per halaman.

**Skema**: tabel `app_logs`, `app_log_issues` di `src/db/schema-spec.js`, `tests/schema.missing.sql`, `migrations/005_add_app_logs.sql`. Env baru (opsional): `LOG_LEVEL`, `LOG_ALERTS` (+ `APP_URL` dipakai untuk tautan peringatan).

**Perubahan perilaku yang terlihat**: konsol kini bercap waktu untuk `logger.*` (`[ISO] ERROR bot: ...` + stack); mode webhook tidak lagi mencetak path `/telegraf/<secret>`; `bot.catch` mencatat stack lengkap (dulu hanya pesan).

**Sengaja belum**: `console.*` lama di 40 file tidak dipindah satu per satu (ditangkap pembungkus); `console.log` tidak ditangkap; log `info` webhook pembayaran (dulu ditunda karena `payment.js`/`referral.service.js` sedang diperbaiki; perbaikan itu kini di `main`, log-nya belum ditambahkan; `console.error` di sana tetap tertangkap pembungkus).

**Langkah produksi**: backup -> `npm run db:check` -> `npm run db:sync` (membuat 2 tabel) -> isi `APP_URL` bila ingin tautan lengkap -> restart -> buka `/admin/logs`. Uji: picu error (mis. matikan DB sebentar) dan pastikan admin menerima satu peringatan.

**Perbaikan dari tinjauan akhir** (masing-masing dengan test yang gagal dulu): cetakan `console.error/warn` lama ikut disamarkan (dulu hanya salinan DB); `?page=` raksasa tidak lagi 500 (dibatasi 100000); peringatan `fatal` saat start gagal / sebelum keluar kini terkirim (alerter dibuat dari `BOT_TOKEN` sebelum `main()`, `flushLogs` menunggu kiriman Telegram maks 2 dtk); kegagalan menfess = satu log error (dulu 3 `console.error`, salah satunya "👤 User: <id>" menjadi judul peringatan); angka ≥ 5 digit di judul peringatan diganti `<id>`; error klien 4xx (JSON rusak, body terlalu besar) dijawab dengan statusnya dan dicatat `warn` (dulu 500 + peringatan error yang bisa dipicu siapa pun).

**Ditunda (minor, keputusan pemilik)**: alasan `unhandledRejection` berupa objek aneh (`Object.create(null)`) hilang tanpa jejak / objek biasa tercatat `[object Object]`; rantai `Error.cause` tidak disimpan; `redactValue` tanpa batas lebar (array/Buffer besar disalin penuh sebelum dipotong 8 KB); `getAlertSeeds` saat start tanpa batas waktu pendek; `await installLogging()` di luar `try` di `server.js` (saat ini tidak bisa gagal); `callback_data` seperti `hitme_<id pengirim>` ikut di context error/debug (hanya admin); `VALUES()` di upsert usang di MySQL 8.0.20+ (dibutuhkan MariaDB 10.4); satu baris rusak membuang satu batch 500 baris.

**Hasil 2026-11-26**: suite penuh 56 file / 1472 test lulus (373 dtk), lint 0 error / 15 peringatan lama. Run penuh sebelumnya (836 dtk, mesin sibuk) gagal 2 test `bot-router.test.js` dengan `Hook timed out in 10000ms` di `beforeEach` (pola yang sama dengan catatan E4-E8); run ulang bersih.

**Test**: `log-redact` (21), `logger` (22, termasuk writer), `log-alert` (14), `log-capture` (22), `log-events` (6), `log-cleanup` (5), `admin-logs` (8), `tests/repositories/log.repo.test.js` (12) = 110 test baru; test lama yang disesuaikan: `schema.test.js` (+2 tabel), `server.test.js` (+jadwal log), `admin-web-nav.test.js` (Logs kini ada di menu). Mode `TEST_SCHEMA_SOURCE=sync`: `log.repo.test.js` lulus.

## Penggabungan 2026-11-26

- Folder utama kini di branch `main`: log aktivitas (`8a3c307`), panduan hosting + `app.cjs` (`006f79c`), perbaikan pembayaran (`648da2b`, branch `fix/payment-rank-referral`), merge `c6cb41d`. Tanpa konflik.
- Suite penuh setelah merge: **57 file / 1482 test lulus** (373 dtk). Lint `npx eslint . --ignore-pattern ".claude/**"`: 0 error / 15 peringatan lama (`npx eslint .` tanpa pola itu ikut memeriksa salinan lama di `.claude/worktrees/**` dan melaporkan 10 error di sana).
- Deploy dengan menyalin folder (tanpa git clone): ikuti `docs/PANDUAN-HOSTING.md` langkah 3B; JANGAN ikut menyalin `node_modules/`, `.env`, `.claude/`, `.claude-flow/`, `coverage/`, `backup_*.sql`, `old_src/`, `old-src`, `file.zip`.

## Referral di profil + menu mengikuti saklar fitur (2026-11-27)

**Bug referral (ditemukan saat audit referral)**: `profile.handler.js` memanggil `configService.isFeatureEnabled('referral_enabled')`, yang membaca kunci `feature_referral_enabled_enabled`; panel admin (bot & web) menulis `feature_referral_enabled`. Akibatnya bagian "🤝 Referral" berisi link undangan tidak pernah tampil, walau admin sudah menyalakan referral: user tidak punya cara mendapatkan link. Saklar "pembatasan rank" (`feature_referral_rank_restriction_enabled`) juga tidak pernah berlaku. Test lama tidak menangkapnya karena `setFlag` di `profile.test.js` ikut menulis kunci yang salah. Hitungan reward (`referral.service.js`) memakai kunci yang benar.
- Diperbaiki: kunci benar (`'referral'`, `'referral_rank_restriction'`), aturan dipindah ke `src/utils/referral-link.js` (`buildReferralLink`, `canUseReferral`) dan dipakai profil + halaman baru. Link di profil di-escape (`escLegacyMd`): username bot berisi `_`, tanpa escape Telegram menolak seluruh pesan profil ("Can't find end of the entity").
- `handleAdminReferralToggle` (admin-settings.js) kini lewat `configService.set` (dulu `Database.setConfig`: DB berubah, cache tidak, sehingga profil/menu baru berubah setelah restart).

**Menu mengikuti saklar** (`src/services/feature-menu.js`, dibaca dari cache `configService` + `rank_system_enabled` dari DB):
- Menu utama /start: tombol tetap + "🪙 Saldo Koin" (selalu) + tombol opsional dua per baris: "🏆 Upgrade Rank" (`rank_system_enabled`), "🏅 Peringkat" (`feature_leaderboard_enabled`), "🤝 Ajak Teman" (`feature_referral_enabled`), "🎬 Menfess Gratis" (`feature_watch_ad_enabled`). Callback baru: `btn_saldo` (= /saldo, kini dengan tombol Menu Utama), `btn_leaderboard` (= /leaderboard), `btn_watch_ad` (= /tontoniklan), `btn_referral`. Tombol dari menu lama saat fitur sudah dimatikan: alert "tidak aktif", tanpa pesan.
- Halaman "Ajak Teman" (`/ajakteman`, `src/commands/referral.js` + `src/handlers/referral.handler.js`, teks polos): link, cara kerja (cair saat teman membeli rank pertama, hanya pengguna baru), hadiah per tingkat dari `referral_rewards` (hanya yang > 0; semua 0 = "belum diatur admin"), jumlah teman yang mendaftar lewat link, total koin referral (`ReferralRepo.getReferralStats`), tombol "📤 Bagikan Link" (t.me/share) dan Menu Utama. Belum terdaftar: ajakan daftar. Pembatasan rank + member: ajakan upgrade.
- Daftar perintah Telegram (`setMyCommands`) hanya berisi perintah fitur aktif (`buildBotCommands`), disinkronkan saat start dan 1 dtk setelah saklar fitur / `rank_system_enabled` diubah lewat `configService.set` (pendengar baru `configService.onChange`; form web yang mengubah beberapa saklar = satu sinkronisasi). Perintah baru di daftar: `/saldo`, `/ajakteman`. Gagal ke Telegram hanya `logger.warn`.
- Bantuan: "Fitur Chat" menyebut Super Hit hanya bila aktif; "Daftar Perintah" dirakit dari daftar yang sama.

**Test**: baru `feature-menu.test.js` (17) dan `referral-text.test.js` (4), keduanya tanpa DB, lulus. Baru `referral-page.test.js` (8). Diubah/ditambah: `profile.test.js` (kunci benar + link lolos parser Markdown + saklar berlaku tanpa restart), `start.test.js` (menu dasar kini dengan `btn_saldo`, tombol opsional, bantuan perintah), `topup.test.js`, `leaderboard.test.js`, `watch-ad.test.js` (tombol menu), `server.test.js` (perintah sesuai saklar, sinkron setelah saklar berubah). Test profil dicek gagal (4) dengan kunci lama, lulus dengan kunci baru. File yang diubah: 9 file / 276 test lulus. **Suite penuh 2026-11-28: 62 file / 1528 test, 1526 lulus**; 2 gagal di `bot-router.test.js` (`Hook timed out in 10000ms` lalu `Duplicate entry '111111'`) karena komputer tertidur di tengah run (durasi tercatat 53.754 dtk); file itu dijalankan ulang: 38/38 lulus. Lint 0 error (peringatan lama saja).

**Langkah produksi**: unggah file yang berubah/baru (`src/bot.js`, `src/commands/{economy,leaderboard,referral,start,watchAd}.js`, `src/handlers/{profile,referral,start}.handler.js`, `src/handlers/admin/admin-settings.js`, `src/services/{config.service,feature-menu}.js`, `src/repositories/referral.repo.js`, `src/utils/referral-link.js`) -> restart. Tanpa perubahan skema. Cek: nyalakan referral di panel, isi hadiah per level, buka /start (tombol Ajak Teman muncul) dan ketik "/" (perintah `/ajakteman` muncul).

## Referral: rank minimum (2026-11-28)

Aturan pemilik: hanya rank **gold ke atas** yang boleh mengajak teman. Dibuat bisa diatur admin.
- `bot_config.referral_min_rank` (bawaan `gold` bila belum ada baris; `member` = semua boleh). Tingkat rank = `price_idr` (urutan menu Upgrade Rank), jadi platinum/diamond/rank buatan admin yang lebih mahal tetap boleh. Rank minimum yang tidak ada di tabel = tidak ada yang boleh + peringatan di panel bot & web. Aturan di `src/utils/referral-link.js` (`isRankAtLeast`, `canUseReferral`, `getRanksByTier`).
- Dipakai di `/profile` (pesan "khusus rank gold ke atas"), halaman `/ajakteman`, dan **registrasi** (`register.js eligibleReferrer`): kode dari pengundang di bawah minimum atau belum terdaftar diabaikan, pendaftaran tetap sukses (link bisa dibuat sendiri dari id siapa pun). Upline tingkat 2-5 tidak diperiksa saat reward dibayar (`referral.service.js` tidak berubah).
- Panel bot: Pengaturan Referral -> "🎖 Ubah Rank Minimum" (daftar rank urut harga, ✅ = aktif; rank tidak dikenal ditolak). Panel web Settings: pilihan "Referral: Rank Minimum"; saklar lama `feature_referral_rank_restriction_enabled` dihapus dari web dan tidak dibaca kode lagi (baris lamanya di DB tidak berpengaruh).
- Konsekuensi yang perlu diketahui: mengubah harga rank ikut mengubah siapa yang boleh mengajak.
- Test: baru `referral-min-rank.test.js` (12, murni); `register.test.js` (+3, 1 diubah: referrer belum terdaftar kini diabaikan), `profile.test.js`, `referral-page.test.js` (+3), `admin-panel.test.js` (+3), `admin-web-write.test.js` (+2). Gagal dulu sebelum kode ditulis (isRankAtLeast, registrasi, web). 10 file terkait: 266 test lulus. Lint 0 error.
- Produksi: tanpa perubahan skema. Unggah `src/utils/referral-link.js`, `src/commands/{admin,register}.js`, `src/handlers/{profile,referral}.handler.js`, `src/handlers/admin/admin-settings.js`, `src/routes/admin.js`, `views/settings.ejs` -> restart. Pastikan rank `gold` punya `price_idr` yang benar (lebih tinggi dari rank di bawahnya).

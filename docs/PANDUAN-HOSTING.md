# Panduan hosting: shared hosting DirectAdmin + CloudLinux (Node.js runner)

Untuk hosting dengan: CloudLinux 9 / AlmaLinux 9, DirectAdmin, CageFS (shell non-root), menu **Setup Node.js App**
(CloudLinux Node.js Selector, menjalankan aplikasi lewat Phusion Passenger).

Contoh di panduan ini (ganti dengan milik Anda):

| Contoh | Arti |
|---|---|
| `bot.domainanda.com` | subdomain khusus bot (disarankan; jangan sub-folder seperti `domainanda.com/bot`) |
| `~/fwb-confess` | folder aplikasi di HOME, **di luar** `public_html` |
| `USER_menfess` | nama database & user MySQL (DirectAdmin memberi awalan nama akun) |

## 0. Yang perlu dipahami dulu (penting)

1. **Aplikasi dijalankan Passenger, bukan oleh Anda.** Proses `node` dinyalakan saat ada request HTTP dan bisa mati
   saat web server hosting di-restart. `pm2`, `nohup`, atau `screen` biasanya dimatikan CageFS, jadi jangan dipakai.
2. **Karena itu bot WAJIB mode webhook** (`BOT_MODE=webhook`): Telegram mengirim update lewat HTTPS ke server Anda,
   dan request itu sendiri yang membangunkan bot. Mode polling akan diam setiap kali proses dimatikan.
3. **Job terjadwal hanya jalan saat proses hidup** (reset mingguan Senin 00:01, pembersihan sesi/rate-limit/log).
   Karena itu dipasang **cron keep-alive** (langkah 9) yang memanggil bot tiap 5 menit.
4. **Startup file = `app.cjs`**, bukan `server.js`. Proyek ini ES module; `app.cjs` (CommonJS) memuat `server.js`
   dan memanggil `run()`. `npm start` di komputer lokal tetap seperti biasa.
5. **Port diatur Passenger.** Nilai `PORT` di `.env` diabaikan di hosting; tidak masalah.
6. **Jangan jalankan bot yang sama di komputer Anda** (token sama) selama versi hosting aktif. Polling lokal akan
   ditolak Telegram (`409 Conflict`) atau, bila lokal memanggil webhook, merebut webhook dari hosting.

## 1. Siapkan subdomain + SSL

1. DirectAdmin → **Subdomain Management** → buat `bot`.
2. DirectAdmin → **SSL Certificates** → Let's Encrypt untuk `bot.domainanda.com` (Telegram hanya mau webhook HTTPS
   dengan sertifikat sah).
3. Cek di browser: `https://bot.domainanda.com` terbuka tanpa peringatan sertifikat.

## 2. Siapkan database MySQL

1. DirectAdmin → **MySQL Management** → **Create new Database**: database `USER_menfess`, user `USER_menfess`,
   password acak panjang. Catat ketiganya.
2. Host database: `localhost`.
3. **Bila memindahkan data lama**: impor dump lama lewat phpMyAdmin (atau `mysql -u USER_menfess -p USER_menfess < dump.sql`
   di terminal). Simpan file dump di luar `public_html`, lalu hapus setelah selesai.

## 3. Upload kode ke `~/fwb-confess`

Pilih salah satu. **Jangan pernah meng-upload folder `node_modules` atau file `.env` dari komputer Windows**:
modul native (`bcrypt`) hasil Windows tidak jalan di Linux.

**A. Lewat git (disarankan, memudahkan update)**, di terminal hosting:
```bash
cd ~
git clone https://github.com/Jazaniest/fwconfess.git fwb-confess
```
Repo privat: buat *fine-grained personal access token* (read-only, hanya repo ini) di GitHub dan masukkan sebagai
password saat diminta, atau pasang *deploy key* SSH. Jangan menyimpan token di dalam URL remote.

**B. Lewat File Manager**: buat zip berisi semua file KECUALI `node_modules/`, `.env`, `coverage/`, `.claude/`,
`backup_*.sql`; upload ke HOME, ekstrak menjadi `~/fwb-confess`.

Pastikan ada `~/fwb-confess/app.cjs`, `server.js`, dan `package.json`.

## 4. Buat aplikasi Node.js di panel

DirectAdmin → **Setup Node.js App** → **Create Application**:

| Isian | Nilai |
|---|---|
| Node.js version | 22.x (atau 20.x) LTS. Hindari < 20 |
| Application mode | Production |
| Application root | `fwb-confess` |
| Application URL | `bot.domainanda.com` (kosongkan path) |
| Application startup file | `app.cjs` |
| Environment variables | kosongkan (pakai `.env`, langkah 6). Bila diisi, nilai di panel MENANG atas `.env` |

Klik **Create**. Di bagian atas halaman aplikasi, panel menampilkan perintah untuk **masuk ke virtual environment**,
kira-kira berbentuk:
```bash
source /home/USERANDA/nodevenv/fwb-confess/22/bin/activate && cd /home/USERANDA/fwb-confess
```
**Salin perintah persis dari panel Anda** (path berbeda per akun/versi). Semua perintah `npm` di bawah dijalankan
SETELAH perintah ini, di terminal hosting.

## 5. Pasang dependensi

1. Selector menyimpan `node_modules` di dalam virtual environment dan membuat `node_modules` di folder aplikasi
   sebagai symlink. Bila sudah ada folder `node_modules` sungguhan di `~/fwb-confess` (mis. terbawa upload), hapus dulu:
   `rm -rf ~/fwb-confess/node_modules`.
2. Masuk virtual environment (perintah dari langkah 4), lalu:
   ```bash
   npm install --omit=dev
   ```
   (`npm ci` tidak bisa dipakai: `package-lock.json` tidak ikut di repo, lihat `.gitignore`.) Tombol
   **Run NPM Install** di panel juga bisa, tetapi ikut memasang paket test (lebih besar).
3. Cek bcrypt terpasang: `node -e "require('bcrypt')" && echo OK`.

## 6. Isi `.env`

```bash
cd ~/fwb-confess
cp .env.example .env
chmod 600 .env
nano .env        # atau edit lewat File Manager
```
Nilai yang berbeda dari komputer lokal:

| Variabel | Isi di hosting |
|---|---|
| `BOT_MODE` | `webhook` |
| `BOT_WEBHOOK_URL` | `https://bot.domainanda.com` |
| `APP_URL` | `https://bot.domainanda.com` (dipakai tautan "Detail" di peringatan log Telegram) |
| `DB_HOST` / `DB_USER` / `DB_PASSWORD` / `DB_NAME` | dari langkah 2 (`localhost`, `USER_menfess`, ...) |
| `TRUST_PROXY` | `1` (aplikasi di belakang web server hosting; pembatas login admin memakai IP asli) |
| `SESSION_SECRET` | string acak ≥ 32 karakter, mis. hasil `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `ADMIN_PASSWORD_HASH` | hasil `npm run hash-password -- "kata-sandi"`; tulis dengan petik tunggal: `ADMIN_PASSWORD_HASH='$2b$10$...'` |
| `LOG_LEVEL` | kosong (= `info`). `debug` hanya sementara untuk diagnosis |
| `PORT` | biarkan; diabaikan Passenger |

Variabel lain (token bot, ID admin/channel/grup, Trakteer, iklan) sama seperti lokal; penjelasan tiap variabel ada di
`.env.example`. Lalu cek:
```bash
npm run env:check
```
Harus tanpa masalah **WAJIB**. Peringatan boleh ada bila memang fitur itu tidak dipakai.

## 7. Skema database

**Backup dulu** bila database sudah berisi data:
```bash
mysqldump -u USER_menfess -p USER_menfess > ~/backup_$(date +%Y%m%d).sql
```
(Simpan di HOME, bukan `public_html`.) Lalu:
```bash
npm run db:check     # hanya menampilkan perbedaan, tidak mengubah apa pun
npm run db:sync      # menambah tabel/kolom yang kurang (aditif, tanpa DROP/DELETE)
```
`db:sync` mencakup semua isi `migrations/001-005`, termasuk tabel log `app_logs` dan `app_log_issues`.
Untuk data lama, jalankan juga langkah koreksi di STATUS.md bagian **D** (koreksi `donations.total_amount`).

## 8. Jalankan

1. Panel → aplikasi `fwb-confess` → **Restart** (atau **Start**).
2. Buka `https://bot.domainanda.com/` → harus tampil `✅ Bot server is alive!`. Request ini juga yang menyalakan bot
   dan mendaftarkan webhook ke Telegram (`setWebhook` dipanggil setiap kali proses start).
3. Cek webhook (token tidak tersimpan di riwayat shell):
   ```bash
   read -rs T; curl -s "https://api.telegram.org/bot$T/getWebhookInfo"; unset T; echo
   ```
   Tempel token lalu Enter. Yang benar: `"url":"https://bot.domainanda.com/telegraf/..."`, `pending_update_count`
   kecil, dan tidak ada `last_error_message`.
4. Kirim `/start` ke bot dari Telegram.

## 9. Cron keep-alive (wajib)

DirectAdmin → **Cron Jobs** → tambah:

| Menit | Jam | Hari | Bulan | Hari-minggu | Perintah |
|---|---|---|---|---|---|
| `*/5` | `*` | `*` | `*` | `*` | `curl -fsS -o /dev/null https://bot.domainanda.com/` |

Ini menjaga proses tetap hidup sehingga job terjadwal berjalan, dan menyalakan bot lagi dalam ≤ 5 menit setelah
web server hosting di-restart.

## 10. Cek setelah jalan

- **Panel admin web**: `https://bot.domainanda.com/admin` → login → menu **Logs**. Tab "Semua log" harus memuat
  `🌐 Server running ...` dan `🤖 Bot running in WEBHOOK mode.`
- **Peringatan error**: admin (`ADMIN_ID`) harus sudah pernah `/start` bot agar bisa menerima pesan peringatan.
- **Zona waktu**: jalankan `date` di terminal. Cron reset mingguan memakai zona waktu SERVER (UTC = Senin 07:01 WIB).
  Mengubahnya (`TZ=Asia/Jakarta`) masih keputusan terbuka (STATUS.md C1), jangan diubah tanpa uji.
- **Checklist uji nyata**: STATUS.md bagian **B** (B1-B8) dan `docs/PANDUAN-TES-MANUAL.md`.
- **Webhook Trakteer**: arahkan ke `https://bot.domainanda.com/payment/webhook`. Situs iklan:
  `https://bot.domainanda.com/webhook/iklan-selesai`.

## 11. Update ke versi baru

```bash
# masuk virtual environment (perintah dari panel), lalu:
cd ~/fwb-confess
git pull                     # atau upload ulang file (tanpa node_modules/.env)
npm install --omit=dev
npm run env:check            # variabel baru di .env.example?
mysqldump -u USER_menfess -p USER_menfess > ~/backup_$(date +%Y%m%d).sql
npm run db:check && npm run db:sync
```
Lalu **Restart** di panel (atau `mkdir -p tmp && touch tmp/restart.txt`; Passenger memeriksanya paling lama
±10 detik kemudian, saat request berikutnya).

## 12. Masalah umum

| Gejala | Penyebab / solusi |
|---|---|
| Halaman 503 / "Web application could not be started" | Lihat log aplikasi di panel (atau file log yang disebut panel). Paling sering: `.env` bermasalah (`npm run env:check`), DB salah, atau startup file bukan `app.cjs` |
| `ERR_REQUIRE_ESM` / `Cannot use import statement outside a module` | Startup file masih `server.js`. Ganti ke `app.cjs` |
| `invalid ELF header` / error `bcrypt` | `node_modules` terbawa dari Windows. Hapus `~/fwb-confess/node_modules`, ulangi langkah 5 |
| Bot tidak menjawab | `getWebhookInfo` (langkah 8.3): `last_error_message` menjelaskan (SSL, 5xx, timeout). Pastikan `BOT_MODE=webhook` dan URL https benar. Buka `https://bot.domainanda.com/` sekali untuk menyalakan proses |
| `409 Conflict: can't use getUpdates method while webhook is active` di komputer lokal | Normal: bot lokal (polling) bentrok dengan webhook hosting. Jangan jalankan keduanya dengan token yang sama |
| Reset mingguan tidak terjadi / terjadi dua kali | Tidak terjadi: cron keep-alive belum dipasang. Dua kali: Passenger menyalakan lebih dari satu proses (jarang untuk bot kecil; batas proses per aplikasi hanya bisa diatur hosting). Tanyakan ke hosting bila berulang |
| "Resource limit is reached" | Batas RAM/proses (LVE) akun tercapai. Cek pemakaian di panel; naikkan paket bila sering |
| Login admin selalu "Terlalu banyak percobaan" untuk semua orang | `TRUST_PROXY` belum diisi: semua request terlihat dari satu IP |
| Peringatan log tidak sampai ke Telegram | `ADMIN_ID` salah / admin belum `/start` bot, atau `LOG_ALERTS=0` |

## Ringkasan keamanan

- Folder aplikasi di luar `public_html`; `.env` `chmod 600`; backup `.sql` tidak di `public_html` dan dihapus setelah
  tidak perlu.
- Token bot, secret Trakteer, `SESSION_SECRET`, password DB tidak pernah ditulis ke log (disamarkan otomatis), tetapi
  tetap jangan ditempel di chat/tiket support.
- Ganti token bot (@BotFather → `/revoke`) bila pernah bocor, lalu perbarui `.env` dan restart.

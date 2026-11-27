# Panduan hosting: bot.albagani.com (DirectAdmin + CloudLinux Node.js Selector)

Untuk akun hosting `albagani` (CloudLinux 9 / AlmaLinux 9, DirectAdmin, CageFS: shell tanpa root) dengan menu
**Setup Node.js App** (CloudLinux Node.js Selector; aplikasi dijalankan Phusion Passenger). Bot menumpang di
subdomain `bot.albagani.com`. Kode disalin dari folder lokal (tanpa `git clone`).

## Peta folder (yang benar)

```
/home/albagani/domains/bot.albagani.com/
├── public_html/        ← JANGAN taruh kode di sini. Hanya berisi .htaccess yang ditulis panel.
└── fwb-confess/        ← kode bot + .env (tidak bisa diakses lewat web)
```

Subdomain hanya menentukan alamat URL. Di panel, **Application URL** (`bot.albagani.com`) dan **Application root**
(`domains/bot.albagani.com/fwb-confess`) diisi terpisah; panel yang menghubungkan keduanya. Semua isi `public_html`
bisa diunduh siapa pun, termasuk `.env`, jadi kode tidak boleh ada di sana.

Singkatan di panduan ini: `APP=~/domains/bot.albagani.com/fwb-confess`. Ketik sekali di setiap sesi terminal:
```bash
APP=~/domains/bot.albagani.com/fwb-confess
```

## 0. Yang perlu dipahami dulu

1. **Aplikasi dijalankan Passenger, bukan oleh Anda.** Proses `node` dinyalakan saat ada request HTTP dan bisa mati
   saat web server hosting di-restart. Jangan memakai `pm2`, `nohup`, atau `screen` (dimatikan CageFS).
2. **Bot WAJIB mode webhook** (`BOT_MODE=webhook`). Telegram mengirim update lewat HTTPS, dan request itu yang
   membangunkan bot. Mode polling akan diam setiap kali proses dimatikan.
3. **Job terjadwal hanya jalan saat proses hidup** (reset mingguan Senin 00:01, pembersihan sesi/rate-limit/log).
   Karena itu dipasang **cron keep-alive** (langkah 9).
4. **Startup file = `app.cjs`**, bukan `server.js` (proyek ini ES module; `app.cjs` memuat `server.js` dan memanggil
   `run()`). Di komputer lokal tetap `npm start`.
5. **`PORT` diabaikan** di hosting (diatur Passenger).
6. **Matikan bot di komputer lokal** selama versi hosting aktif (token sama). Polling lokal akan ditolak Telegram
   (`409 Conflict`).
7. **Anda menumpang di akun `albagani`.** Pemilik akun (dan siapa pun yang punya aksesnya) bisa membaca semua file,
   termasuk `.env`. Pastikan Anda memercayai mereka.

## 1. Bila kode sudah terlanjur ada di `public_html/fwb-confess`

Lakukan bagian ini sekali, lalu lanjut ke langkah 2.

1. Cek apakah `.env` bisa diunduh dari internet:
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" https://bot.albagani.com/fwb-confess/.env
   ```
   `200` = terbuka untuk umum: ganti SEMUA rahasia di `.env` (lihat "Mengganti rahasia" di bawah).
2. Simpan salinan `.env`:
   ```bash
   cp ~/domains/bot.albagani.com/public_html/fwb-confess/.env ~/env-fwb-backup && chmod 600 ~/env-fwb-backup
   ```
3. Panel **Setup Node.js App** → aplikasi lama → **Stop**, lalu hapus aplikasinya (file biasanya tidak ikut terhapus;
   salinan `.env` tetap aman).
4. Pindahkan folder dan bersihkan sisa dari komputer lokal:
   ```bash
   mv ~/domains/bot.albagani.com/public_html/fwb-confess ~/domains/bot.albagani.com/fwb-confess
   APP=~/domains/bot.albagani.com/fwb-confess
   cd $APP && rm -rf node_modules package-lock.json && npm cache verify
   ```
5. Pastikan `public_html` tidak lagi berisi kode: `ls -la ~/domains/bot.albagani.com/public_html`.
   Lanjut ke langkah 4 (buat aplikasi), lalu 5 dan seterusnya.

## 2. Subdomain + SSL

1. DirectAdmin → **Subdomain Management**: `bot.albagani.com` sudah ada.
2. DirectAdmin → **SSL Certificates** → Let's Encrypt untuk `bot.albagani.com` (Telegram hanya mau webhook HTTPS
   dengan sertifikat sah).
3. Cek di browser: `https://bot.albagani.com` terbuka tanpa peringatan sertifikat.

Database MySQL: DirectAdmin → **MySQL Management**. Nama database dan user diberi awalan akun (`albagani_...`),
host `localhost`. Bila memindahkan data lama, impor dump lewat phpMyAdmin; simpan file dump di luar `public_html` dan
hapus setelah selesai.

## 3. Salin kode dari komputer lokal

1. Di komputer Anda, buka folder proyek (`FWB-CONFESS`, branch `main`) dan buat **zip** berisi semua isinya
   **KECUALI**:
   `node_modules/`, `package-lock.json`, `.env`, `.claude/`, `.claude-flow/`, `coverage/`, `backup_*.sql`,
   `old_src/`, `old-src`, `file.zip`, `lint.txt`.
   (`node_modules` dan `package-lock.json` dari Windows membuat `npm install` gagal dengan
   `Cannot read properties of null (reading 'edgesOut')` atau bcrypt `invalid ELF header`.)
2. DirectAdmin → **File Manager** → buka `domains/bot.albagani.com/` (BUKAN `public_html`) → buat folder
   `fwb-confess` → upload zip ke dalamnya → **Extract**.
3. Hapus zip setelah diekstrak, lalu cek di terminal:
   ```bash
   ls $APP/app.cjs $APP/server.js $APP/package.json
   ```

## 4. Buat aplikasi Node.js di panel

DirectAdmin → **Setup Node.js App** → **Create Application**:

| Isian | Nilai |
|---|---|
| Node.js version | 22.x |
| Application mode | Production |
| Application root | `domains/bot.albagani.com/fwb-confess` |
| Application URL | `bot.albagani.com` (path dikosongkan) |
| Application startup file | `app.cjs` |
| Environment variables | kosongkan (pakai `.env`). Bila diisi, nilai di panel MENANG atas `.env` |

Klik **Create**. Lalu **hapus `index.html` bawaan DirectAdmin** dari `public_html` (LiteSpeed menampilkan file statis
lebih dulu, sehingga request tidak pernah sampai ke bot):
```bash
mv ~/domains/bot.albagani.com/public_html/index.html ~/index-bot-lama.html
ls -la ~/domains/bot.albagani.com/public_html     # sisa: .htaccess (tulisan panel) dan cgi-bin
```

Di bagian atas halaman aplikasi, panel menampilkan perintah untuk **masuk ke virtual environment**,
kira-kira:
```bash
source /home/albagani/nodevenv/domains/bot.albagani.com/fwb-confess/22/bin/activate && cd /home/albagani/domains/bot.albagani.com/fwb-confess
```
**Salin persis dari panel** (path bisa sedikit berbeda). Semua perintah `npm` di bawah dijalankan SETELAH perintah ini.

## 5. Pasang dependensi

1. Panel membuat `node_modules` di folder aplikasi sebagai **symlink** ke virtual environment. Cek:
   ```bash
   ls -la $APP | grep node_modules
   ```
   Harus berupa `node_modules -> /home/albagani/nodevenv/...`. Bila folder biasa (terbawa upload), hapus
   (`rm -rf $APP/node_modules`), hapus aplikasi di panel, lalu buat ulang (langkah 4) agar symlink dibuat lagi.
2. Masuk virtual environment (perintah dari langkah 4), lalu:
   ```bash
   cd $APP
   npm pkg delete devDependencies
   npm install --omit=dev
   ```
   Baris `npm pkg delete devDependencies` **wajib** di hosting: npm 10.9.9 (bawaan Node 22 di CloudLinux) tetap
   menghitung paket test (vitest) walau `--omit=dev`, lalu crash dengan
   `Cannot read properties of null (reading 'edgesOut')`. Baris itu hanya mengubah `package.json` DI SERVER
   (paket test memang tidak dipakai di produksi); ulangi setiap kali `package.json` baru di-upload.
   Abaikan saran `npm install -g npm@...` di notice npm. (`npm ci` tidak bisa: `package-lock.json` tidak dipakai.)
3. Cek bcrypt: `node -e "require('bcrypt')" && echo OK`.

## 6. Isi `.env`

Bila datang dari langkah 1, pulihkan salinan lalu ubah isinya; bila baru, salin dari contoh:
```bash
cd $APP
cp ~/env-fwb-backup .env      # atau: cp .env.example .env
chmod 600 .env
nano .env                     # atau edit lewat File Manager
```

Nilai yang **harus** seperti ini di hosting:

| Variabel | Isi | Kenapa |
|---|---|---|
| `BOT_MODE` | `webhook` | polling mati setiap proses dimatikan Passenger |
| `BOT_WEBHOOK_URL` | `https://bot.albagani.com` | alamat webhook Telegram |
| `APP_URL` | `https://bot.albagani.com` | dipakai untuk tautan "Detail" di peringatan log Telegram. (Versi sebelum 2026-11-27 juga mencocokkannya PERSIS dengan header `Origin`: dengan `/` di akhir, login admin ditolak "Forbidden") |
| `TRUST_PROXY` | `1` | bot di belakang web server hosting; pembatas login admin memakai IP asli |
| `BOT_TRACE` | kosong | hanya untuk diagnosis lag |
| `LOG_LEVEL` | kosong (= `info`) | `debug` hanya sementara |
| `DB_HOST` / `DB_PORT` | `localhost` / `3306` | |
| `DB_USER` / `DB_PASSWORD` / `DB_NAME` | dari MySQL Management | |
| `CHANNEL_URL` / `GROUP_URL` | `https://t.me/<nama>` | perhatikan `/` setelah `t.me`; `env:check` tidak menangkap salah ketik |
| `SESSION_SECRET` | acak ≥ 32 karakter: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` | |
| `ADMIN_PASSWORD_HASH` | `'$2b$10$...'` dengan **petik tunggal**, hasil `npm run hash-password -- "kata-sandi-panjang"` | |
| `PORT` | biarkan | diabaikan Passenger |

Variabel lain (token bot, ID admin/channel/grup, Trakteer, iklan): penjelasan di `.env.example`. Lalu:
```bash
npm run env:check
```
Harus tanpa masalah **WAJIB**.

### Mengganti rahasia

Lakukan bila `.env` pernah terbuka (langkah 1.1 = `200`) atau isinya pernah ditempel di chat/tiket:
- `BOT_TOKEN`: @BotFather → `/mybots` → bot → *API Token* → *Revoke current token*.
- `DB_PASSWORD`: ganti password user di MySQL Management.
- `TRAKTEER_WEBHOOK_SECRET`: buat ulang di dashboard Trakteer (Integrasi > Webhook).
- `AD_CALLBACK_SECRET`: buat baru, samakan di situs iklan.
- `SESSION_SECRET`: buat baru (admin harus login ulang).
- `ADMIN_PASSWORD_HASH`: kata sandi baru yang panjang, hash ulang.

## 7. Skema database

**Backup dulu** bila database sudah berisi data:
```bash
mysqldump -u <DB_USER> -p <DB_NAME> > ~/backup_$(date +%Y%m%d).sql
```
(Simpan di HOME, bukan `public_html`.) Lalu, di virtual environment:
```bash
cd $APP
npm run db:check     # hanya menampilkan perbedaan
npm run db:sync      # menambah tabel/kolom yang kurang (aditif, tanpa DROP/DELETE)
```
`db:sync` mencakup `migrations/001-005` (termasuk tabel log `app_logs`, `app_log_issues`). Untuk data lama, jalankan
juga koreksi di STATUS.md bagian **D** (`donations.total_amount`).

## 8. Jalankan

1. Panel → aplikasi → **Restart** (atau **Start**).
2. Buka `https://bot.albagani.com/` → harus tampil `✅ Bot server is alive!`. Request ini menyalakan bot dan
   mendaftarkan webhook ke Telegram.
3. Cek webhook (token diambil dari `.env`, tidak tampil dan tidak tersimpan di riwayat shell):
   ```bash
   cd $APP
   T=$(grep '^BOT_TOKEN=' .env | cut -d= -f2- | tr -d "\"' "); curl -s "https://api.telegram.org/bot$T/getWebhookInfo"; unset T; echo
   ```
   Benar bila:
   - `"url":"https://bot.albagani.com/telegraf/..."`
   - `"allowed_updates"` memuat **`"callback_query"`** (tanpa itu semua klik tombol tidak sampai ke bot)
   - `pending_update_count` kecil, dan tidak ada `last_error_message`

   Bila `callback_query` tidak ada (daftar lama yang tersimpan di Telegram), perbaiki sekali dengan:
   ```bash
   cd $APP
   T=$(grep '^BOT_TOKEN=' .env | cut -d= -f2- | tr -d "\"' "); U=$(curl -s "https://api.telegram.org/bot$T/getWebhookInfo" | grep -o '"url":"[^"]*"' | cut -d'"' -f4); curl -s "https://api.telegram.org/bot$T/setWebhook" --data-urlencode "url=$U" --data-urlencode 'allowed_updates=["message","edited_message","callback_query"]'; unset T U; echo
   ```
   Harus menjawab `{"ok":true,...}`. Kode versi terbaru mengirim daftar ini sendiri setiap start (`BOT_ALLOWED_UPDATES`
   di `server.js`).
4. Kirim `/start` ke bot.

## 9. Cron keep-alive (wajib)

DirectAdmin → **Cron Jobs** → tambah:

| Menit | Jam | Hari | Bulan | Hari-minggu | Perintah |
|---|---|---|---|---|---|
| `*/5` | `*` | `*` | `*` | `*` | `curl -fsS -o /dev/null https://bot.albagani.com/` |

Menjaga proses tetap hidup (job terjadwal berjalan) dan menyalakan bot lagi dalam ≤ 5 menit setelah web server
hosting di-restart.

## 10. Cek setelah jalan

- **Panel admin web**: `https://bot.albagani.com/admin` → login → menu **Logs**. Tab "Semua log" harus memuat
  `🌐 Server running ...` dan `🤖 Bot running in WEBHOOK mode.`
- **Peringatan error**: akun `ADMIN_ID` harus sudah pernah `/start` bot agar bisa menerima peringatan.
- **Webhook Trakteer**: `https://bot.albagani.com/payment/webhook`. Situs iklan memanggil
  `https://bot.albagani.com/webhook/iklan-selesai`.
- **Zona waktu**: `date` di terminal. Cron reset mingguan memakai zona waktu SERVER (UTC = Senin 07:01 WIB).
  Mengubahnya (`TZ=Asia/Jakarta`) masih keputusan terbuka (STATUS.md C1).
- **Uji nyata**: STATUS.md bagian **B** dan `docs/PANDUAN-TES-MANUAL.md`.

## 11. Update ke versi baru

1. Di komputer lokal: buat zip baru dengan daftar pengecualian yang sama (langkah 3.1).
2. File Manager → `domains/bot.albagani.com/fwb-confess` → upload → **Extract** (timpa file lama). `.env` di server
   tidak tertimpa karena tidak ada di zip.
3. Terminal, di virtual environment:
   ```bash
   cd $APP
   npm pkg delete devDependencies                               # package.json baru ter-upload: wajib lagi
   npm install --omit=dev
   npm run env:check                                            # variabel baru di .env.example?
   mysqldump -u <DB_USER> -p <DB_NAME> > ~/backup_$(date +%Y%m%d).sql
   npm run db:check && npm run db:sync
   ```
4. Panel → **Restart** (atau `mkdir -p $APP/tmp && touch $APP/tmp/restart.txt`; berlaku ±10 detik kemudian, saat
   request berikutnya).

File yang dihapus di versi baru tidak ikut terhapus oleh Extract; hapus manual bila perlu.

## 12. Masalah umum

| Gejala | Penyebab / solusi |
|---|---|
| `npm error Cannot read properties of null (reading 'edgesOut')` (log menyebut `idealTree:node_modules/vitest`) | bug npm 10.9.9 pada peer dependency paket test. `cd $APP && npm pkg delete devDependencies && npm install --omit=dev` (langkah 5). Bila `node_modules` di folder aplikasi BUKAN symlink (terbawa upload): hapus juga `node_modules` dan `package-lock.json`, hapus & buat ulang aplikasi di panel |
| `invalid ELF header` / error `bcrypt` | sama: `node_modules` dari Windows. Seperti baris di atas |
| Halaman 503 / "Web application could not be started" | lihat log aplikasi di panel. Paling sering: `.env` bermasalah (`npm run env:check`), DB salah, atau startup file bukan `app.cjs` |
| `ERR_REQUIRE_ESM` / `Cannot use import statement outside a module` | startup file masih `server.js`; ganti ke `app.cjs` |
| Login admin web: "Forbidden" | `src/app.js` versi lama (CORS mencocokkan `Origin` persis dengan `APP_URL`). Upload `src/app.js` terbaru + Restart; sementara itu isi `APP_URL=https://bot.albagani.com` tanpa `/` |
| Login admin web: "Form tampered with" | token CSRF kedaluwarsa (halaman login dibuka terlalu lama / cookie diblokir). Muat ulang halaman login lalu coba lagi |
| Login admin: "Terlalu banyak percobaan" untuk semua orang | `TRUST_PROXY` belum `1` |
| `https://bot.albagani.com/` kosong / halaman HTML "bot.albagani.com", bukan "Bot server is alive" | `index.html` bawaan DirectAdmin masih di `public_html` (langkah 4) |
| Bot diam total; `getWebhookInfo`: `"last_error_message":"Wrong response from the webhook: 404 Not Found"` | versi lama `src/app.js` memasang webhook dengan path mount (Express membuang path, Telegraf tidak menemukan path rahasianya). Upload `src/app.js` + `server.js` terbaru, Restart, buka `https://bot.albagani.com/` sekali; update yang tertahan dikirim ulang Telegram |
| `getWebhookInfo`: `Read timeout expired` / `curl -X POST` ke URL webhook menggantung | versi lama `src/utils/update-queue.js` tidak menutup respons webhook. Upload versi terbaru, Restart |
| Uang masuk di Trakteer, bot tidak membalas / rank tidak berubah | cek `app_logs`: tanpa log `[PAYMENT]`/`[RANK]` sama sekali = Trakteer tidak mengirim ke server ini. Dashboard Trakteer → Integrasi → Webhook: URL `https://bot.albagani.com/payment/webhook`, token = `TRAKTEER_WEBHOOK_SECRET`. Pembayaran yang terlewat diproses ulang dengan `curl` tiruan memakai `transaction_id`/pesan/nominal asli (lihat STATUS.md "Hosting") |
| `/start` dijawab tetapi tombol tidak merespons | `allowed_updates` webhook tidak memuat `callback_query` (langkah 8.3) |
| Bot tidak menjawab | `getWebhookInfo` (langkah 8.3): `last_error_message` menjelaskan. Pastikan `BOT_MODE=webhook`. Buka `https://bot.albagani.com/` sekali untuk menyalakan proses |
| `409 Conflict ... webhook is active` di komputer lokal | bot lokal (polling) bentrok dengan hosting; jangan jalankan keduanya |
| Reset mingguan tidak terjadi / terjadi dua kali | tidak terjadi: cron keep-alive belum dipasang. Dua kali: Passenger menyalakan > 1 proses (jarang untuk bot kecil; batasnya hanya bisa diatur hosting) |
| "Resource limit is reached" | batas RAM/proses akun (LVE) tercapai; cek pemakaian di panel |
| Peringatan log tidak sampai ke Telegram | `ADMIN_ID` salah, admin belum `/start` bot, atau `LOG_ALERTS=0` |

## Ringkasan keamanan

- Kode dan `.env` di `domains/bot.albagani.com/fwb-confess`, tidak pernah di `public_html`; `.env` `chmod 600`.
- Backup `.sql` dan `~/env-fwb-backup` di HOME; hapus bila sudah tidak perlu.
- Rahasia tidak pernah ditulis ke log bot (disamarkan otomatis), tetapi jangan ditempel di chat/tiket support.
- Rahasia pernah bocor = ganti (lihat "Mengganti rahasia").

# Panduan tes manual (FWB-CONFESS)

Tes otomatis sudah memverifikasi logika dengan MySQL asli dan Telegram yang di-stub. Panduan ini untuk hal yang hanya bisa dilihat di dunia nyata: klien Telegram, Trakteer, situs iklan, HTTPS. Kode butir (B1, A5, dst.) merujuk ke `STATUS.md`.

## 0. Persiapan (sekali, urut)

1. **Siapkan dua akun Telegram**: akun admin (ID = `ADMIN_ID`) dan satu akun biasa. Idealnya tiga (untuk Hit Me dan daget).
2. **Isi `.env`** yang masih kurang, lalu cek:
   ```bash
   npm run hash-password -- "PASSWORD_BARUMU"
   npm run env:check
   ```
   - `SESSION_SECRET`: teks tetap, minimal 16 karakter (tanpa ini login admin web hilang tiap restart).
   - `ADMIN_PASSWORD_HASH`: hasil `npm run hash-password -- "PASSWORD_BARUMU"` (hash dicetak ke layar; salin ke `.env`); hapus `ADMIN_PASSWORD` polos.
   - `env:check` harus tanpa masalah WAJIB.
3. **Skema DB**: harus sudah tanpa selisih.
   ```bash
   npm run db:check
   ```
   Harus berbunyi "Skema sudah sesuai". Bila ada selisih: backup dulu, lalu `npm run db:sync`.
4. **Jalankan bot**:
   ```bash
   npm start
   ```
   Di log harus terlihat: `Job reset mingguan telah dijadwalkan`, `daget ... disinkronisasi ke scheduler`, dan tidak ada baris `❌` saat start.
5. **Jadikan bot admin** di channel dan grup diskusi (hak: kirim dan hapus pesan, ubah title anggota).

Bila satu langkah gagal: catat teks pesan di Telegram dan baris `❌`/`⚠️` di log, lalu kirimkan.

## 1. Menfess dasar (B1)

| Langkah | Harus terlihat |
|---|---|
| Akun biasa: `/register`, isi gender dan origin | Pendaftaran selesai, ada menu utama |
| `/start` | Menu utama; bila belum gabung channel/grup muncul tombol Join + "Cek Keanggotaan" |
| Gabung channel + grup, tekan "Cek Keanggotaan" | **Langsung lolos** (hasil "bukan anggota" tidak di-cache, A10) |
| Kirim Menfess dengan teks biasa | Terbit di channel **dan** grup diskusi, dengan tombol Komentar, Report, Hit Me, Show Me |
| Kirim menfess dengan teks berisi `_ * [ ]`, hashtag, titik, tanda hubung | Teks tampil benar, tidak ada karakter `\` nyasar (ini yang paling perlu dilihat mata: render Markdown di klien) |
| Atur origin/nama berisi `_` atau `*` lalu kirim menfess | Baris By/Gender/Rank/Origin tampil benar |
| Klik "Lihat Menfess" / tautan komentar | Membuka pesan yang benar |
| Menfess melebihi batas harian | Pesan batas + jam boleh kirim lagi |

## 2. Hit Me, chat anonim, Reveal (B2, A11)

Butuh dua akun: A (pemilik menfess) dan B (hitter).

1. B menekan **Hit Me** di menfess milik A. A menerima permintaan dengan tombol Terima/Tolak.
2. A **Terima**. Keduanya mendapat pesan "chat dimulai". Kirim pesan bolak-balik: harus sampai dua arah dengan label Confessor/Hitter.
3. Teks berisi `* _ \`` harus tetap sampai (dikirim tanpa Markdown).
4. **Reveal**: A menekan Reveal, B menyetujui. Setelah itu label berubah jadi `@username`.
5. **End Chat** oleh salah satu: kedua pihak diberi tahu, pesan baru tidak lagi diteruskan.
6. **Tolak** satu request: hitter diberi tahu, antrian maju ke hitter berikutnya.
7. **A11 (sulit diuji manual)**: B menekan Hit Me ke dua pemilik berbeda (A dan C). Minta A dan C menekan Terima **hampir bersamaan**. Hanya satu yang boleh jadi chat; yang lain harus mendapat pesan "salah satu dari kalian sudah berada dalam chat". Tes otomatis sudah membuktikan ini; ini hanya konfirmasi di dunia nyata.
8. Batas Hit Me harian per rank terpenuhi (coba lewati batasnya).

## 3. Show Me dan Report

- Show Me: peminta mengajukan, pemilik menyetujui, data tampil dengan emoji rank yang benar.
- Report: klik Report di menfess, pilih alasan. Di panel admin bot, laporan muncul; hapus menfess dari channel harus benar-benar menghapus pesan di channel.

## 4. Rank dan emoji rank (A7)

Akun admin: `/admin` > Pengaturan > Kelola Definisi Rank.

| Langkah | Harus terlihat |
|---|---|
| Tambah rank baru (mis. `vip2`) lewat wizard 5 langkah | Rank tampil aktif di daftar |
| Edit rank > **🎨 Ubah Emoji** > kirim `🔥` | Konfirmasi; emoji tampil di daftar rank |
| Jadikan akun biasa rank itu (Promote User), kirim menfess | Baris rank di channel: `🔥 Rank: vip2` |
| Kirim teks biasa (bukan emoji) saat diminta emoji | Ditolak, minta satu emoji |
| Kirim `-` | Emoji buatan dihapus (kembali ke 🏅) |
| Nonaktifkan rank yang dipakai user | Rank hilang dari menu `/rank` dan pilihan daget, **user tidak dipindahkan** dan limitnya tetap |
| Hapus rank yang masih dipakai user | Ditolak dengan saran nonaktifkan atau pindahkan user |

## 5. Daget (A8)

Akun admin: `/daget` > Buat Daget Baru.

| Langkah | Harus terlihat |
|---|---|
| Buat daget: judul, **hadiah** (langkah 2 dari 5), rank, jumlah pemenang, waktu (WIB, mis. 3 menit ke depan) | Konfirmasi memuat hadiah, rank, peserta saat ini, waktu WIB |
| "Ya, Buat!" | Pengumuman di channel memuat hadiah; `/daget` menampilkannya |
| Di `/daget`, tekan **🛑 Batalkan #N** > "Ya, Batalkan" | Channel mendapat pengumuman pembatalan; daget hilang dari daftar; **tidak diundi** saat waktunya lewat |
| Buat daget lain, biarkan waktu undian tiba | Channel: pengumuman pemenang memuat hadiah; pemenang menerima DM berisi hadiah dan kontak admin (`ADMIN_USERNAME`) |
| Akun biasa buka `/daget` | Hanya melihat daftar, tanpa tombol Buat/Batalkan |
| Cek jam di pesan | Waktu yang kamu ketik (WIB) sama dengan yang tampil; **jika tidak, catat selisihnya** (terkait C1 zona waktu) |

## 6. Donasi dan Trakteer (B3, A9)

1. Di dashboard Trakteer: Integrasi > Webhook, isi URL `https://domainmu/payment/webhook` dan token yang sama dengan `TRAKTEER_WEBHOOK_SECRET`. Kirim **uji webhook**.
2. Bayar nominal kecil sungguhan, lalu periksa:
   - **Donasi biasa**: notifikasi di channel dan ke admin; `/donasi` menampilkan Top Donator dan Donasi Terbaru. Nominal = total bayar (bukan dikali unit).
   - **Donasi tanpa nama**: **tidak masuk peringkat** Top Donator; muncul sebagai baris "🕶️ Donasi anonim: Nx — Rp..." dan di Donasi Terbaru.
   - **Beli rank**: pesan `UPGRADE;rank;userId`; rank user berubah.
   - **Top up**: pesan `TOPUP;item;userId`; saldo koin bertambah sesuai paket.
   - Kirim ulang webhook dengan `transaction_id` yang sama: **tidak menggandakan**.
3. Bila uji webhook gagal: catat kode HTTP dan baris log `[DONATION]`/`[PAYMENT]`.

## 7. Tonton iklan (B4)

Butuh `AD_WEBSITE_URL` dan `AD_CALLBACK_SECRET` yang cocok dengan situs iklan.
`/tontoniklan` > buka tautan > selesaikan iklan. Situs memanggil `POST /webhook/iklan-selesai`; saldo menfess gratis bertambah. Coba sampai batas harian.

## 8. Panel admin web (B6, A5)

Wajib lewat **HTTPS** (cookie sesi aman).

| Langkah | Harus terlihat |
|---|---|
| Buka `/admin`, login | Masuk; dashboard tampil |
| Salah password 5x | Terkunci 15 menit |
| Users / Reports / Chat / Statistik / Donations | Halaman tampil dengan data; paginasi Users 20 per halaman |
| Suspend user dari Users | Status berubah; user itu **ditolak** bot saat memakai menu |
| Aktifkan lagi | Bot bisa dipakai lagi |
| Settings: ubah pesan maintenance atau saklar fitur, Simpan | Tersimpan; nyalakan maintenance lalu coba bot dari akun biasa (harus melihat pesannya), matikan lagi |
| **Restart bot**, buka `/admin` lagi | **Masih login** (sesi di MySQL, A3; butuh `SESSION_SECRET` tetap) |

## 9. Ketahanan restart (A3, A4)

Uji bahwa alur setengah jalan tidak hilang:
1. Akun biasa tekan Kirim Menfess (jangan kirim teks), akun admin mulai wizard daget sampai konfirmasi.
2. Restart bot (Ctrl+C lalu `npm start`; harus berhenti bersih dalam beberapa detik).
3. Lanjutkan: menfess terkirim, daget bisa dikonfirmasi tanpa mengulang.
4. Diamkan alur 10 menit lalu ketik teks: tidak boleh terbit sebagai menfess publik.

## 10. Panel admin bot lainnya (B8)

Broadcast ke 1-2 akun uji (pratinjau, target, konfirmasi, laporan terkirim/diblokir), Ban/Unban (user yang di-ban ditolak dan diberi tahu), Promote User, Statistik (tombol Detail Stats hidup).

## 11. Mode deploy (B5)

- Polling vs webhook (`BOT_MODE`, `BOT_WEBHOOK_URL` HTTPS), di belakang reverse proxy (`TRUST_PROXY`).
- Port sudah terpakai: bot menolak jalan dengan pesan jelas.
- Ctrl+C / SIGTERM: berhenti bersih, tidak menggantung.

## 12. Cron mingguan (B7) dan pembersihan

- **Reset mingguan** (Senin 00:01 menurut zona waktu server): pengumuman pemenang leaderboard dan badge. **Periksa zona waktu server**: bila UTC, jatuh Senin 07:01 WIB (keputusan C1).
- **Pembersihan rate limit** berjalan saat start dan harian 03:30; tidak ada yang perlu diamati kecuali log `🧹` saat ada baris > 30 hari.

## Yang masih keputusanmu (bukan tes)

C1 zona waktu server (`TZ=Asia/Jakarta` mengubah cara DATETIME lama dibaca, uji di salinan dulu), C2 keanggotaan wajib untuk fitur selain /start, /menfess, edit profil, C3 kebijakan laporan, C5 sinkronisasi data lama (koreksi donasi: lihat bagian D di `STATUS.md`).

## Cara melapor

Untuk tiap butir yang gagal kirim: nomor butir, langkah yang dilakukan, teks pesan yang muncul (atau tangkapan layar), dan baris log di sekitar waktunya.

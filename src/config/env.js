/**
 * Validasi variabel lingkungan saat start. `errors` = bot tidak bisa berjalan benar (start dibatalkan dengan
 * pesan yang menyebut SEMUA masalah sekaligus); `warnings` = bot jalan tetapi sebagian fitur mati / tidak aman.
 * Nilai variabel tidak pernah dicetak (mengandung token dan secret).
 */

const INT = /^\d+$/;
const SIGNED_INT = /^-?\d+$/;
const BCRYPT = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;

const isUrl = (value, protocols = ['http:', 'https:']) => {
  try {
    return protocols.includes(new URL(value).protocol);
  } catch {
    return false;
  }
};
const blank = (v) => v === undefined || v === null || String(v).trim() === '';

/**
 * @param {Record<string, string|undefined>} [env]
 * @returns {{errors: string[], warnings: string[]}}
 */
export function validateEnv(env = process.env) {
  const errors = [];
  const warnings = [];
  const isTest = env.NODE_ENV === 'test';

  const required = (key, hint, valid) => {
    if (blank(env[key])) errors.push(`${key} belum diisi. ${hint}`);
    else if (valid && !valid(String(env[key]).trim())) errors.push(`${key} formatnya salah. ${hint}`);
  };
  const optional = (key, hint, valid) => {
    if (!blank(env[key]) && !valid(String(env[key]).trim())) warnings.push(`${key} formatnya salah, diabaikan/berisiko. ${hint}`);
  };

  // ── Wajib: tanpa ini bot tidak bisa berfungsi ──────────────────────────────
  required('BOT_TOKEN', 'Ambil dari @BotFather.', (v) => /^\d+:[\w-]+$/.test(v));
  required('ADMIN_ID', 'ID Telegram numerik admin (mis. dari @userinfobot).', (v) => INT.test(v));
  required('TARGET_CHANNEL_ID', 'ID numerik channel tujuan menfess, diawali -100 (mis. -1001234567890).', (v) => /^-100\d+$/.test(v));
  required('DISCUSSION_GROUP_ID', 'ID numerik grup diskusi (mis. -1001234567890); dipakai untuk komentar dan cek keanggotaan.', (v) => SIGNED_INT.test(v));
  required('DB_HOST', 'Host MySQL (mis. localhost).');
  required('DB_USER', 'User MySQL.');
  if (!isTest) required('DB_NAME', 'Nama database MySQL.'); // mode test selalu memakai menfess_bot_test
  optional('DB_PORT', 'Harus bilangan bulat (bawaan 3306).', (v) => INT.test(v));

  if (!blank(env.PORT) && (!INT.test(String(env.PORT).trim()) || Number(env.PORT) > 65535)) {
    errors.push('PORT formatnya salah. Harus bilangan bulat 0-65535.');
  }

  const mode = blank(env.BOT_MODE) ? 'polling' : String(env.BOT_MODE).trim();
  if (!['polling', 'webhook'].includes(mode)) {
    errors.push(`BOT_MODE "${mode}" tidak dikenal. Pilih "polling" atau "webhook".`);
  } else if (mode === 'webhook') {
    if (blank(env.BOT_WEBHOOK_URL)) errors.push('BOT_WEBHOOK_URL belum diisi. Mode webhook butuh URL https publik (mis. https://bot.contoh.id).');
    else if (!isUrl(String(env.BOT_WEBHOOK_URL).trim(), ['https:'])) errors.push('BOT_WEBHOOK_URL harus berupa URL https.');
  }

  // ── Peringatan: bot jalan, sebagian fitur mati ─────────────────────────────
  if (blank(env.TRAKTEER_WEBHOOK_SECRET)) {
    warnings.push('TRAKTEER_WEBHOOK_SECRET belum diisi: webhook Trakteer menolak SEMUA request (pembelian rank, top up, dan donasi tidak diproses).');
  }
  if (blank(env.TRAKTEER_URL)) {
    warnings.push('TRAKTEER_URL belum diisi: tombol bayar (donasi, top up, beli rank dengan Rupiah) tidak muncul.');
  } else if (!isUrl(String(env.TRAKTEER_URL).trim())) {
    warnings.push('TRAKTEER_URL bukan URL yang valid: tombol bayar tidak akan muncul.');
  }

  if (blank(env.SESSION_SECRET)) {
    warnings.push('SESSION_SECRET belum diisi: dipakai secret acak sementara (sesi admin web hilang setiap restart). Isi string acak panjang.');
  } else if (String(env.SESSION_SECRET).length < 16) {
    warnings.push('SESSION_SECRET terlalu pendek (minimal 16 karakter).');
  }

  // Panel admin web
  if (blank(env.ADMIN_USERNAME) || blank(env.ADMIN_PASSWORD_HASH)) {
    let msg = 'ADMIN_USERNAME / ADMIN_PASSWORD_HASH belum lengkap: login panel admin web akan menjawab "Server configuration error".';
    if (!blank(env.ADMIN_PASSWORD) && blank(env.ADMIN_PASSWORD_HASH)) {
      msg += ' ADMIN_PASSWORD (teks biasa) TIDAK dipakai kode; buat hash dengan `npm run hash-password -- "kata-sandi"` lalu isi ADMIN_PASSWORD_HASH dan hapus ADMIN_PASSWORD dari .env.';
    }
    warnings.push(msg);
  } else if (!BCRYPT.test(String(env.ADMIN_PASSWORD_HASH).trim())) {
    warnings.push('ADMIN_PASSWORD_HASH bukan hash bcrypt yang valid (harus diawali $2b$...): login admin web tidak akan pernah berhasil. Tanda "$" bisa rusak bila nilai tidak dikutip.');
  } else if (!blank(env.ADMIN_PASSWORD)) {
    warnings.push('ADMIN_PASSWORD (teks biasa) masih ada di .env dan tidak dipakai kode: hapus agar kata sandi tidak tersimpan polos.');
  }

  // Fitur tonton iklan
  if (blank(env.AD_WEBSITE_URL) !== blank(env.AD_CALLBACK_SECRET)) {
    warnings.push('AD_WEBSITE_URL dan AD_CALLBACK_SECRET harus diisi berpasangan: salah satunya kosong membuat fitur tonton iklan gagal.');
  } else if (!blank(env.AD_WEBSITE_URL) && !isUrl(String(env.AD_WEBSITE_URL).trim())) {
    warnings.push('AD_WEBSITE_URL bukan URL yang valid: tombol tonton iklan akan ditolak.');
  }

  optional('CHANNEL_URL', 'Harus URL (mis. https://t.me/namachannel atau tautan undangan).', (v) => isUrl(v));
  optional('GROUP_URL', 'Harus URL (mis. https://t.me/namagrup atau tautan undangan).', (v) => isUrl(v));
  optional('BROADCAST_DELAY_MS', 'Harus bilangan bulat >= 0 (bawaan 40).', (v) => INT.test(v));
  optional('TRUST_PROXY', 'Harus angka (jumlah proxy) atau nama/alamat seperti "loopback".', (v) => v.length > 0);

  // Log aktivitas (src/services/logger.js)
  optional('LOG_LEVEL', 'Pilih debug, info, warn, error, atau fatal (bawaan info; nilai salah = info).', (v) => ['debug', 'info', 'warn', 'error', 'fatal'].includes(v));
  optional('LOG_ALERTS', 'Isi 0 untuk mematikan peringatan log ke Telegram admin, 1 atau kosong = nyala.', (v) => v === '0' || v === '1');

  return { errors, warnings };
}

/**
 * Hentikan start bila ada error; cetak peringatan. Melempar Error berisi semua masalah (tanpa nilai variabel).
 * @returns {string[]} peringatan
 */
export function assertEnv(env = process.env, log = console) {
  const { errors, warnings } = validateEnv(env);
  for (const w of warnings) log.warn(`⚠️ [env] ${w}`);
  if (errors.length > 0) {
    throw new Error(
      `Konfigurasi .env tidak valid (${errors.length} masalah):\n` + errors.map((e) => `  - ${e}`).join('\n') +
      '\nLihat .env.example untuk daftar lengkap variabel.'
    );
  }
  return warnings;
}

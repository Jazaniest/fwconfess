/**
 * Tiruan parser `parse_mode: 'Markdown'` (gaya lama) milik Telegram, untuk memeriksa bahwa pesan yang dirakit
 * bot (a) bisa di-parse dan (b) TAMPIL ke user persis seperti yang dimaksud.
 *
 * Aturan yang ditiru (dokumentasi Bot API, bagian "Markdown style"):
 *  - di LUAR entitas, `\` hanya meng-escape `_ * \` [`; backslash di depan karakter lain tampil apa adanya
 *  - di DALAM entitas tidak ada escape: isi disalin apa adanya sampai karakter penutup
 *    (contoh resmi: `*2*\**2=4*` untuk menebalkan "2*2=4")
 *  - entitas tanpa penutup ditolak: 400 "Can't find end of the entity"
 *
 * Ini model dari aturan tertulis, bukan pengganti pengecekan di Telegram asli.
 *
 * @param {string} text teks mentah yang dikirim ke Bot API
 * @returns {string} teks yang tampil ke user (penanda format dibuang)
 */
export function renderLegacyMarkdown(text) {
  const special = (ch) => ch === '_' || ch === '*' || ch === '`' || ch === '[';
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\\' && special(text[i + 1])) {
      out += text[++i];
      continue;
    }
    if (!special(c)) {
      out += c;
      continue;
    }

    // Awal entitas: salin isinya apa adanya sampai karakter penutup.
    const begin = i;
    const end = c === '[' ? ']' : c;
    i++;
    const isPre = c === '`' && text[i] === '`' && text[i + 1] === '`';
    if (isPre) i += 2;
    while (i < text.length && (text[i] !== end || (isPre && !(text[i + 1] === '`' && text[i + 2] === '`')))) {
      out += text[i++];
    }
    if (i >= text.length) {
      throw new Error(`Bad Request: can't parse entities: Can't find end of the entity starting at byte offset ${begin}`);
    }
    if (isPre) i += 2;
    if (c === '[' && text[i + 1] === '(') {
      // tautan [teks](url): url tidak ditampilkan
      i += 2;
      while (i < text.length && text[i] !== ')') i++;
    }
  }
  return out;
}

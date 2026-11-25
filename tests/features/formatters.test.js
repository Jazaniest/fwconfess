// Escape untuk parse_mode 'Markdown' (gaya lama Telegram) pada pesan menfess.
// Fungsi murni, tanpa DB. Tampilan diperiksa lewat tiruan parser di tests/helpers/telegram-markdown.js.
import { describe, it, expect } from 'vitest';
import { escLegacyMd, inBoldLegacyMd, inItalicLegacyMd, formatConfessionMessage, formatDate } from '../../src/utils/formatters.js';
import { renderLegacyMarkdown } from '../helpers/telegram-markdown.js';

const USER = { username: 'alice', gender: 'perempuan', origin: 'Bandung', rank: 'member' };
// Isi menfess yang "nakal": tanda baca biasa + semua karakter khusus Markdown lama + backslash.
const NASTY = 'Halo. (tes) - oke! #1 a_b *c* `d` [e](f) 100% ~x~ >y |z| {q} + = \\ \\_ \\* akhir';

describe('tiruan parser Markdown lama (alat uji)', () => {
  it('backslash hanya meng-escape _ * ` [ ; di depan karakter lain tampil apa adanya', () => {
    expect(renderLegacyMarkdown('a\\_b \\*c\\* \\`d\\` \\[e')).toBe('a_b *c* `d` [e');
    expect(renderLegacyMarkdown('Halo\\. oke\\! \\(x\\)')).toBe('Halo\\. oke\\! \\(x\\)');
  });

  it('di dalam entitas tidak ada escape; contoh resmi *2*\\**2=4* tampil "2*2=4"', () => {
    expect(renderLegacyMarkdown('*2*\\**2=4*')).toBe('2*2=4');
    expect(renderLegacyMarkdown('*a\\_b*')).toBe('a\\_b');
    expect(renderLegacyMarkdown('*a_b*')).toBe('a_b');
  });

  it('entitas tanpa penutup ditolak', () => {
    expect(() => renderLegacyMarkdown('*A*B*')).toThrow(/Can't find end of the entity/);
    expect(() => renderLegacyMarkdown('snake_case')).toThrow(/Can't find end of the entity/);
  });
});

describe('escLegacyMd (teks di luar entitas)', () => {
  it('hanya _ * ` [ yang diberi backslash; tanda baca biasa tidak disentuh', () => {
    expect(escLegacyMd('Halo. (tes) - oke! #1')).toBe('Halo. (tes) - oke! #1');
    expect(escLegacyMd('a_b *c* `d` [e](f)')).toBe('a\\_b \\*c\\* \\`d\\` \\[e](f)');
  });

  it('teks apa pun tampil persis seperti aslinya', () => {
    expect(renderLegacyMarkdown(escLegacyMd(NASTY))).toBe(NASTY);
  });

  it('null/undefined menjadi string kosong', () => {
    expect(escLegacyMd(null)).toBe('');
    expect(escLegacyMd(undefined)).toBe('');
  });
});

describe('inBoldLegacyMd (teks di dalam *tebal*)', () => {
  it('teks tanpa bintang tidak diubah (_ ` [ aman di dalam tebal)', () => {
    expect(inBoldLegacyMd('Pulsa_50rb')).toBe('Pulsa_50rb');
    expect(inBoldLegacyMd('Give-away. (hebat)!')).toBe('Give-away. (hebat)!');
  });

  it('bintang ditulis dengan menutup tebal, \\*, lalu membuka lagi (cara resmi Telegram)', () => {
    expect(`*${inBoldLegacyMd('2*2=4')}*`).toBe('*2*\\**2=4*');
  });

  it.each([['2*2=4'], ['*awal'], ['akhir*'], ['a**b'], ['*'], ['a_b [c] `d` e.f!'], ['']])(
    'di dalam tebal, %j tampil persis seperti aslinya',
    (raw) => {
      expect(renderLegacyMarkdown(`*${inBoldLegacyMd(raw)}*`)).toBe(raw);
      expect(renderLegacyMarkdown(`*Daget "${inBoldLegacyMd(raw)}" Dibatalkan*`)).toBe(`Daget "${raw}" Dibatalkan`);
    }
  );

  it('null/undefined menjadi string kosong', () => {
    expect(inBoldLegacyMd(null)).toBe('');
  });
});

describe('inItalicLegacyMd (teks di dalam _miring_)', () => {
  it('teks tanpa garis bawah tidak diubah (* ` [ aman di dalam miring)', () => {
    expect(inItalicLegacyMd('*banyak* [ya] `x`')).toBe('*banyak* [ya] `x`');
  });

  it('garis bawah ditulis dengan menutup miring, \\_, lalu membuka lagi (cara resmi Telegram)', () => {
    expect(`_${inItalicLegacyMd('snake_case')}_`).toBe('_snake_\\__case_');
  });

  it.each([['terima_kasih'], ['_awal'], ['akhir_'], ['a__b'], ['_'], ['a*b [c] `d` e.f!'], ['']])(
    'di dalam miring, %j tampil persis seperti aslinya',
    (raw) => {
      expect(renderLegacyMarkdown(`_"${inItalicLegacyMd(raw)}"_`)).toBe(`"${raw}"`);
    }
  );

  it('null/undefined menjadi string kosong', () => {
    expect(inItalicLegacyMd(undefined)).toBe('');
  });
});

describe('formatDate (waktu untuk user)', () => {
  it('selalu WIB, tidak bergantung zona waktu mesin', () => {
    expect(formatDate(new Date('2026-01-01T00:00:00Z'))).toBe('01 Januari 2026 pukul 07.00 WIB');
    expect(formatDate(new Date('2026-06-30T17:30:00Z'))).toBe('01 Juli 2026 pukul 00.30 WIB');
  });
});

describe('formatConfessionMessage', () => {
  it('tanda baca biasa di isi menfess tidak diberi backslash', () => {
    const msg = formatConfessionMessage('Halo. Aku suka dia! (serius) - beneran', USER);
    expect(msg).toContain('Halo. Aku suka dia! (serius) - beneran');
    expect(msg).not.toContain('\\');
  });

  it('isi menfess apa pun tampil persis seperti yang diketik', () => {
    const shown = renderLegacyMarkdown(formatConfessionMessage(NASTY, USER));
    expect(shown).toContain(`ANONYMOUS CONFESSION\n\n${NASTY}\n\n`);
  });

  it('username dengan garis bawah tampil utuh', () => {
    const shown = renderLegacyMarkdown(formatConfessionMessage('x', { ...USER, username: 'nama_user_2' }));
    expect(shown).toContain('By: @nama_user_2');
  });

  it.each([['A*B'], ['*bintang*'], ['Jakarta_Selatan'], ['Kota (Baru). [x]'], ['50% `kode`']])(
    'origin %j: pesan tetap bisa di-parse dan origin tampil utuh',
    (origin) => {
      const shown = renderLegacyMarkdown(formatConfessionMessage('x', { ...USER, origin }));
      expect(shown).toContain(`Origin: ${origin}`);
    }
  );

  it('gender dan rank berisi karakter khusus juga tampil utuh', () => {
    const shown = renderLegacyMarkdown(formatConfessionMessage('x', { ...USER, gender: 'non*biner', rank: 'vip_plus*' }));
    expect(shown).toContain('Gender: non*biner');
    expect(shown).toContain('Rank: vip_plus*');
  });

  it('data yang disembunyikan tampil sebagai xxxxx', () => {
    const shown = renderLegacyMarkdown(
      formatConfessionMessage('x', { ...USER, hide_username: 1, hide_gender: 1, hide_origin: 1 })
    );
    expect(shown).toContain('By: xxxxx');
    expect(shown).toContain('Gender: xxxxx');
    expect(shown).toContain('Origin: xxxxx');
    expect(shown).not.toContain('alice');
    expect(shown).not.toContain('Bandung');
  });
});

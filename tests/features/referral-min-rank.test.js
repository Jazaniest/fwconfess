// Aturan "rank minimum untuk referral" (fungsi murni, tanpa DB). Tingkat rank = harga Rupiah (price_idr),
// sama dengan urutan di menu Upgrade Rank; rank di atas rank minimum tetap boleh.
import { describe, it, expect } from 'vitest';
import { isRankAtLeast } from '../../src/utils/referral-link.js';

const RANKS = [
  { rank: 'member', price_idr: 0 },
  { rank: 'bronze', price_idr: 5000 },
  { rank: 'silver', price_idr: 10000 },
  { rank: 'gold', price_idr: 25000 },
  { rank: 'platinum', price_idr: 50000 },
  { rank: 'diamond', price_idr: 100000 },
  { rank: 'promo', price_idr: 25000 }, // harga sama dengan gold
];

describe('isRankAtLeast', () => {
  it.each([
    ['member', false], ['bronze', false], ['silver', false],
    ['gold', true], ['platinum', true], ['diamond', true], ['promo', true],
  ])('minimum gold: %s -> %s', (rank, expected) => {
    expect(isRankAtLeast(RANKS, rank, 'gold')).toBe(expected);
  });

  it('nama tidak peka huruf besar/kecil dan spasi tepi', () => {
    expect(isRankAtLeast(RANKS, ' Platinum ', 'GOLD')).toBe(true);
  });

  it('minimum member = semua rank boleh, termasuk rank yang tidak ada di tabel', () => {
    expect(isRankAtLeast(RANKS, 'member', 'member')).toBe(true);
    expect(isRankAtLeast(RANKS, 'hilang', 'member')).toBe(true);
  });

  it('rank user tidak ada di tabel (sudah dihapus): tidak boleh', () => {
    expect(isRankAtLeast(RANKS, 'hilang', 'gold')).toBe(false);
  });

  it('rank minimum tidak ada di tabel: tidak ada yang boleh (aman, tidak membuka untuk semua)', () => {
    expect(isRankAtLeast(RANKS, 'diamond', 'hilang')).toBe(false);
  });

  it('price_idr dari DB berupa string / NULL tetap terbaca', () => {
    const rows = [{ rank: 'gold', price_idr: '25000' }, { rank: 'vip', price_idr: '30000' }, { rank: 'aneh', price_idr: null }];
    expect(isRankAtLeast(rows, 'vip', 'gold')).toBe(true);
    expect(isRankAtLeast(rows, 'aneh', 'gold')).toBe(false);
  });
});

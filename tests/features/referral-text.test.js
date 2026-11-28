// Teks halaman "Ajak Teman" (fungsi murni, tanpa DB). Alur lengkap dengan DB: referral-page.test.js.
import { describe, it, expect } from 'vitest';
import { buildReferralPageText, rewardLines } from '../../src/handlers/referral.handler.js';

const LINK = 'https://t.me/fwb_confess_bot?start=111111';
const rewards = (...amounts) => amounts.map((reward_amount, i) => ({ level: i + 1, reward_amount }));

describe('rewardLines', () => {
  it('hanya tingkat dengan hadiah > 0, urut tingkat, pecahan gaya Indonesia', () => {
    const lines = rewardLines([{ level: 3, reward_amount: 0.25 }, { level: 1, reward_amount: 2 }, { level: 2, reward_amount: 0 }]);
    expect(lines).toEqual([
      '• Teman yang kamu undang langsung: 2 koin',
      '• Tingkat 3 (diundang oleh teman tingkat 2): 0,25 koin',
    ]);
  });

  it('nilai dari DB berupa string tetap terbaca; tingkat di luar 1-5 diabaikan', () => {
    expect(rewardLines([{ level: '1', reward_amount: '1.5' }, { level: 6, reward_amount: 9 }])).toEqual([
      '• Teman yang kamu undang langsung: 1,5 koin',
    ]);
  });
});

describe('buildReferralPageText', () => {
  it('memuat link utuh, cara kerja, hadiah, dan ringkasan', () => {
    const text = buildReferralPageText({ link: LINK, rewards: rewards(1, 0.5), stats: { invited: 3, earned: 2.5 } });
    expect(text).toContain(LINK); // teks polos: "_" di username bot tidak di-escape
    expect(text).toMatch(/membeli rank untuk pertama kali/);
    expect(text).toContain('• Teman yang kamu undang langsung: 1 koin');
    expect(text).toContain('Tingkat 2');
    expect(text).toContain('Teman yang mendaftar lewat link kamu: 3');
    expect(text).toContain('Total koin dari ajak teman: 2,5');
  });

  it('semua hadiah 0: jujur bahwa hadiah belum diatur', () => {
    const text = buildReferralPageText({ link: LINK, rewards: rewards(0, 0, 0, 0, 0), stats: { invited: 0, earned: 0 } });
    expect(text).toMatch(/belum diatur admin/);
    expect(text).not.toMatch(/Hadiah yang kamu dapat/);
  });
});

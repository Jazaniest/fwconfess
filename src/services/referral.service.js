import { Database } from '../commands/database.js';
import * as ReferralRepo from '../repositories/referral.repo.js';
import * as UserRepo from '../repositories/user.repo.js';

/**
 * Memproses dan memberikan reward referral setelah pengguna baru mendaftar.
 * @param {object} newUser - Objek pengguna yang baru mendaftar. Harus berisi `telegram_id` dan `referrer_id`.
 */
export async function processReferralRewards(newUser) {
  if (!newUser || !newUser.referrer_id) {
    console.log(`[REFERRAL] Pengguna baru ${newUser.telegram_id} tidak memiliki referrer. Skipping.`);
    return;
  }

  const featureEnabled = await Database.getConfig('feature_referral_enabled', '0');
  if (featureEnabled !== '1') {
    console.log('[REFERRAL] Fitur referral sedang nonaktif. Skipping.');
    return;
  }

  console.log(`[REFERRAL] Memproses reward untuk pendaftaran ${newUser.telegram_id} dengan referrer ${newUser.referrer_id}`);

  try {
    const rewardsConfig = await Database.getAllReferralRewards(); // Perlu dibuat
    const cofounderReward = parseFloat(await Database.getConfig('referral_cofounder_reward', '1'));

    let currentReferrerId = newUser.referrer_id;
    let cofounderFound = null;
    // Kumpulkan dulu semua reward, lalu bayar sekaligus dalam satu transaksi (ReferralRepo.payReferralRewards):
    // gagal di tengah rantai tidak boleh meninggalkan koin yang sudah masuk tanpa catatan payout (atau sebaliknya).
    const payouts = [];

    // 1. Reward publik (5 level)
    for (let level = 1; level <= 5; level++) {
      if (!currentReferrerId) break;

      const referrer = await Database.getUserById(currentReferrerId);
      if (!referrer) break; // Berhenti jika referrer tidak ditemukan

      const rewardConfig = rewardsConfig.find(r => r.level === level);
      if (rewardConfig && rewardConfig.reward_amount > 0) {
        payouts.push({
          recipientId: referrer.telegram_id,
          level,
          amount: parseFloat(rewardConfig.reward_amount),
          type: 'referral_bonus',
          description: `Bonus referral level ${level} dari user ${newUser.telegram_id}`,
        });
      }

      // Cek apakah referrer ini adalah co-founder
      if (referrer.is_cofounder) {
        cofounderFound = referrer;
      }

      currentReferrerId = referrer.referrer_id;
    }

    // 2. Reward co-founder: yang ditemukan dalam 5 level pertama, atau co-founder pertama lebih ke atas
    while (!cofounderFound && currentReferrerId) {
      const upline = await Database.getUserById(currentReferrerId);
      if (!upline) break;
      if (upline.is_cofounder) cofounderFound = upline;
      currentReferrerId = upline.referrer_id;
    }
    if (cofounderFound && cofounderReward > 0) {
      payouts.push({
        recipientId: cofounderFound.telegram_id,
        level: -1, // Level -1 untuk co-founder
        amount: cofounderReward,
        type: 'cofounder_bonus',
        description: `Bonus co-founder dari pendaftaran user ${newUser.telegram_id}`,
      });
    }

    const paid = await ReferralRepo.payReferralRewards(newUser.telegram_id, payouts);
    if (paid) {
      for (const p of payouts) {
        console.log(`[REFERRAL] Memberikan ${p.amount} koin ke ${p.recipientId} (${p.level === -1 ? 'co-founder' : `Level ${p.level}`})`);
      }
    } else if (payouts.length > 0) {
      console.log(`[REFERRAL] Reward untuk user ${newUser.telegram_id} sudah dibayar oleh pemicu lain. Skipping.`);
    }

  } catch (error) {
    console.error(`❌ [REFERRAL] Gagal memproses reward untuk user ${newUser.telegram_id} (tidak ada koin yang dikreditkan):`, error);
  }
}

/**
 * Memicu proses reward referral jika ini adalah pembelian rank pertama (lewat webhook Rupiah atau koin).
 * @param {number} userId - ID Telegram pengguna yang membeli rank.
 */
export async function triggerReferralReward(userId) {
    try {
        // 1. Cek cepat apakah reward sudah pernah diberikan untuk user ini (cek final ada di dalam
        //    transaksi payReferralRewards, karena dua pemicu bersamaan bisa sama-sama lolos cek ini)
        if (await ReferralRepo.hasReferralPayout(userId)) {
            console.log(`[REFERRAL_TRIGGER] Reward untuk user ${userId} sudah pernah diproses. Skipping.`);
            return;
        }

        // 2. Ambil data pengguna, terutama referrer_id
        const user = await UserRepo.getUserById(userId);
        if (!user || !user.referrer_id) {
            console.log(`[REFERRAL_TRIGGER] User ${userId} tidak ditemukan atau tidak memiliki referrer. Skipping.`);
            return;
        }

        console.log(`[REFERRAL_TRIGGER] Memicu reward referral untuk user ${userId} dengan referrer ${user.referrer_id}.`);

        // 3. Panggil proses reward
        // Kita membuat objek `newUser` yang kompatibel dengan `processReferralRewards`
        const newUserPayload = {
            telegram_id: user.telegram_id,
            referrer_id: user.referrer_id
        };
        await processReferralRewards(newUserPayload);

    } catch (error) {
        console.error(`❌ [REFERRAL_TRIGGER] Error saat memicu referral reward untuk user ${userId}:`, error);
    }
}

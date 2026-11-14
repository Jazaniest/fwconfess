/**
 * Admin text input — balasan teks admin untuk alur yang diawali tombol (state di adminInputState).
 * Dipulihkan dari src/commands/admin.js versi e5c1fc5 (handler ini hilang saat refactor sehingga semua
 * alur "kirimkan angka/ID" di panel admin mati: pesan admin ditelan tanpa efek).
 *
 * @returns {Promise<boolean>} true bila action dikenali & ditangani, false bila tidak (diteruskan ke handler lain)
 */
import { Database } from '../../commands/database.js';
import { showBanConfirmation } from './admin-ban.js';
import { showSearchResults } from './admin-users.js';
import { parseRankEmoji, saveRankEmoji } from '../../services/rank-emoji.js';
import {
  handleAdminRefRewardsPublic, handleAdminReferralSettings,
  handleAdminManageCoFounder, handleAdminAdSettings,
} from './admin-settings.js';

const back = (text, data) => ({ inline_keyboard: [[{ text, callback_data: data }]] });
const fmtDate = (d) => new Date(d).toLocaleString('id-ID');

// Preview teks bebas (pesan rate limit mengandung placeholder/markdown): kirim polos agar tidak gagal parse
// SETELAH nilai tersimpan.
const plainReply = (ctx, text, extra = {}) => ctx.reply(text, extra);

export async function handleAdminInputText(ctx, state, adminInputState) {
  const text = ctx.message.text.trim();
  const userId = ctx.from.id;

  switch (state.action) {
    // ── Rate limit ───────────────────────────────────────────────────────────
    case 'set_hours': {
      const val = Number(text);
      if (!/^\d+(\.\d+)?$/.test(text) || val < 0.1 || val > 720) { await ctx.reply('❌ Masukkan angka jam antara 0.1 sampai 720.'); return true; }
      await Database.setConfig('confession_window_hours', String(val));
      adminInputState.delete(userId);
      await ctx.reply(`✅ Jangka waktu diperbarui: ${val} jam`, { reply_markup: back('🔙 Kembali ke Rate Limit', 'admin_set_ratelimit') });
      return true;
    }
    case 'set_msg_hit':
    case 'set_msg_success': {
      if (text.length < 10 || text.length > 500) { await ctx.reply('❌ Pesan harus antara 10 sampai 500 karakter.'); return true; }
      const key = state.action === 'set_msg_hit' ? 'ratelimit_msg_hit' : 'ratelimit_msg_success';
      await Database.setConfig(key, text);
      adminInputState.delete(userId);
      await plainReply(ctx, `✅ Pesan ${state.action === 'set_msg_hit' ? 'rate limit' : 'sukses'} diperbarui!\n\nPreview:\n${text}`, { reply_markup: back('🔙 Kembali ke Rate Limit', 'admin_set_ratelimit') });
      return true;
    }

    // ── Rank ─────────────────────────────────────────────────────────────────
    case 'set_rank_limit': {
      const val = parseInt(text, 10);
      if (!/^\d+$/.test(text) || val < 1 || val > 100) { await ctx.reply('❌ Masukkan angka antara 1 sampai 100.'); return true; }
      const ranks = await Database.getAllRankLimits();
      const rankData = ranks.find((r) => r.rank.trim() === state.rank);
      if (!rankData) { adminInputState.delete(userId); await ctx.reply('❌ Rank tidak ditemukan.'); return true; }
      const label = { confess: 'Confess', hitme: 'Hit Me', showme: 'Show Me' }[state.actionType];
      await Database.updateRankLimit(rankData.rank, state.actionType, val, rankData.is_active);
      adminInputState.delete(userId);
      await ctx.reply(`✅ Limit ${label} rank ${state.rank} diperbarui: ${val}x per window`, { reply_markup: back('🔙 Kembali ke Rank', `admin_rank_limit_edit_${state.rank}`) });
      return true;
    }
    case 'set_rank_emoji': {
      const remove = text === '-';
      const emoji = remove ? null : parseRankEmoji(text);
      if (!remove && !emoji) { await ctx.reply('❌ Kirim tepat satu emoji (contoh: 🔥), atau ketik - untuk menghapus emoji.'); return true; }
      adminInputState.delete(userId);
      const saved = await saveRankEmoji(state.rank, emoji);
      await ctx.reply(
        saved ? (emoji ? `✅ Emoji rank ${state.rank} diatur: ${emoji}` : `✅ Emoji rank ${state.rank} dihapus (memakai emoji bawaan).`) : '❌ Rank tidak ditemukan.',
        { reply_markup: back('🔙 Kembali ke Rank', `admin_rank_limit_edit_${state.rank}`) }
      );
      return true;
    }
    case 'set_rank_price': {
      const priceCoins = parseInt(text, 10);
      if (!/^\d+$/.test(text) || priceCoins < 0) { await ctx.reply('❌ Masukkan angka koin yang valid.'); return true; }
      await Database.updateRankPrices(state.rank, priceCoins, priceCoins * 1000);
      adminInputState.delete(userId);
      await ctx.reply('✅ Harga rank diperbarui', { reply_markup: back('🔙 Kembali', 'admin_rank_prices') });
      return true;
    }
    case 'promote_user_step1': {
      const targetId = Number(text);
      if (!/^\d{1,15}$/.test(text)) { await ctx.reply('❌ ID tidak valid.'); return true; }
      const user = await Database.getUserById(targetId);
      if (!user) { await ctx.reply('❌ User tidak ditemukan.'); return true; }
      adminInputState.set(userId, { action: 'promote_user_step2', targetId });
      const ranks = await Database.getAllRankLimits();
      const buttons = ranks.filter((r) => r.rank !== 'member').map((r) => [{ text: r.rank, callback_data: `admin_do_promote_${targetId}_${r.rank}` }]);
      buttons.push([{ text: '❌ Batal', callback_data: 'admin_rank_settings' }]);
      await ctx.reply(`👤 User ditemukan: ${targetId} (rank: ${user.rank})\n\nPilih rank tujuan:`, { reply_markup: { inline_keyboard: buttons } });
      return true;
    }

    // ── Referral & iklan ─────────────────────────────────────────────────────
    case 'set_ref_reward_public': {
      const amount = Number(text);
      if (!/^\d+(\.\d+)?$/.test(text) || !(amount >= 0)) { await ctx.reply('❌ Masukkan angka koin yang valid.'); return true; }
      await Database.updateReferralReward(state.level, amount);
      adminInputState.delete(userId);
      await ctx.reply('✅ Reward referral diperbarui.');
      await handleAdminRefRewardsPublic(ctx);
      return true;
    }
    case 'set_ref_reward_cofounder': {
      const amount = Number(text);
      if (!/^\d+(\.\d+)?$/.test(text) || !(amount >= 0)) { await ctx.reply('❌ Masukkan angka koin yang valid.'); return true; }
      await Database.setConfig('referral_cofounder_reward', String(amount));
      adminInputState.delete(userId);
      await ctx.reply('✅ Reward co-founder diperbarui.');
      await handleAdminReferralSettings(ctx);
      return true;
    }
    case 'add_cofounder': {
      if (!/^\d{1,15}$/.test(text)) { await ctx.reply('❌ ID tidak valid.'); return true; }
      const targetId = Number(text);
      const user = await Database.getUserById(targetId);
      if (!user) { await ctx.reply('❌ User tidak ditemukan.'); return true; }
      await Database.setUserCoFounderStatus(targetId, true);
      adminInputState.delete(userId);
      await ctx.reply(`✅ User ${targetId} telah dijadikan co-founder.`);
      await handleAdminManageCoFounder(ctx);
      return true;
    }
    case 'set_ad_limit': {
      const val = parseInt(text, 10);
      if (!/^\d+$/.test(text) || val > 100) { await ctx.reply('❌ Masukkan angka antara 0 sampai 100.'); return true; }
      await Database.setConfig('ads_watch_daily_limit', String(val));
      adminInputState.delete(userId);
      await ctx.reply(`✅ Batas harian tonton iklan diperbarui: ${val} kali`);
      await handleAdminAdSettings(ctx);
      return true;
    }

    // ── Cari user ────────────────────────────────────────────────────────────
    case 'search_user': {
      if (text.length < 1 || text.length > 50) { await ctx.reply('❌ Query terlalu panjang atau kosong.'); return true; }
      adminInputState.set(userId, { action: 'search_user_result', searchQuery: text });
      await showSearchResults(ctx, adminInputState, text, 0);
      return true;
    }

    // ── Ban / unban ──────────────────────────────────────────────────────────
    case 'ban_user_id': {
      if (!/^\d{1,15}$/.test(text)) { await ctx.reply('❌ ID tidak valid.'); return true; }
      const targetId = Number(text);
      const user = await Database.getUserById(targetId);
      if (!user) { await ctx.reply('❌ User tidak ditemukan.'); return true; }
      const activeBan = await Database.getActiveBan(targetId);
      const banStatus = activeBan ? `🚫 Sedang di-ban (${activeBan.ban_type})` : '✅ Tidak di-ban';
      const info = `👤 Info User\n\n🆔 ID: ${targetId}\n📊 Rank: ${user.rank}\n🔰 Status Ban: ${banStatus}\n\n`;

      if (state.banType === 'temporary') {
        adminInputState.set(userId, { action: 'ban_duration_select', banType: 'temporary', targetId });
        const d = (label, h) => ({ text: label, callback_data: `admin_tempban_duration_${targetId}_${h}` });
        await ctx.reply(`${info}Lanjut pilih durasi:`, {
          reply_markup: {
            inline_keyboard: [
              [d('1 Jam', 1), d('6 Jam', 6), d('12 Jam', 12)],
              [d('1 Hari', 24), d('3 Hari', 72), d('7 Hari', 168)],
              [d('30 Hari', 720), { text: '✏️ Custom', callback_data: `admin_tempban_custom_${targetId}` }],
              [{ text: '❌ Batal', callback_data: 'admin_ban' }],
            ],
          },
        });
      } else {
        adminInputState.set(userId, { action: 'ban_reason', banType: 'permanent', targetId });
        await ctx.reply(`${info}Kirimkan alasan ban, atau ketik - untuk skip.\n\nKetik /cancel untuk membatalkan`, {
          reply_markup: {
            inline_keyboard: [
              [{ text: '⏭️ Skip Alasan', callback_data: `admin_ban_skip_reason_${targetId}_permanent` }],
              [{ text: '❌ Batal', callback_data: 'admin_ban' }],
            ],
          },
        });
      }
      return true;
    }
    case 'ban_duration_custom': {
      const hours = Number(text);
      if (!/^\d+(\.\d+)?$/.test(text) || hours < 0.5 || hours > 8760) { await ctx.reply('❌ Masukkan angka jam antara 0.5 sampai 8760.'); return true; }
      const targetId = state.targetId;
      adminInputState.set(userId, { action: 'ban_reason', banType: 'temporary', targetId, hours });
      await ctx.reply(`⏰ Durasi: ${hours} jam\n\nKirimkan alasan ban, atau ketik - untuk skip.\n\nKetik /cancel untuk membatalkan`, {
        reply_markup: {
          inline_keyboard: [
            [{ text: '⏭️ Skip Alasan', callback_data: `admin_ban_skip_reason_${targetId}_temporary_${hours}` }],
            [{ text: '❌ Batal', callback_data: 'admin_ban' }],
          ],
        },
      });
      return true;
    }
    case 'ban_reason': {
      const reason = text === '-' ? null : text;
      const { banType, targetId, hours } = state;
      adminInputState.set(userId, { ...state, action: 'ban_pending', pendingReason: reason });
      await showBanConfirmation(ctx, targetId, banType, reason, hours || null);
      return true;
    }
    case 'unban_user_id': {
      if (!/^\d{1,15}$/.test(text)) { await ctx.reply('❌ ID tidak valid.'); return true; }
      const targetId = Number(text);
      const user = await Database.getUserById(targetId);
      if (!user) { await ctx.reply('❌ User tidak ditemukan.'); return true; }
      const activeBan = await Database.getActiveBan(targetId);
      adminInputState.delete(userId);
      if (!activeBan) {
        await ctx.reply(`ℹ️ User ${targetId} tidak sedang dalam status ban.`, { reply_markup: back('🔙 Kembali', 'admin_ban') });
        return true;
      }
      const until = activeBan.expires_at ? `Sampai: ${fmtDate(activeBan.expires_at)}` : 'Permanent';
      await ctx.reply(
        `🔍 Status Ban User\n\n🆔 ID: ${targetId}\n⛔ Tipe: ${activeBan.ban_type}\n⏱️ ${until}\n📝 Alasan: ${activeBan.reason || '-'}\n📅 Di-ban: ${fmtDate(activeBan.banned_at)}\n\nLanjutkan unban?`,
        { reply_markup: { inline_keyboard: [[{ text: '✅ Ya, Unban', callback_data: `admin_unban_exec_${targetId}` }, { text: '❌ Batal', callback_data: 'admin_ban' }]] } }
      );
      return true;
    }
    case 'check_ban_id': {
      if (!/^\d{1,15}$/.test(text)) { await ctx.reply('❌ ID tidak valid.'); return true; }
      const targetId = Number(text);
      const activeBan = await Database.getActiveBan(targetId);
      const history = await Database.getBanHistory(targetId, 3);
      adminInputState.delete(userId);
      const status = activeBan
        ? `🚫 Sedang di-ban\n⛔ Tipe: ${activeBan.ban_type}\n⏱️ ${activeBan.expires_at ? `Sampai: ${fmtDate(activeBan.expires_at)}` : 'Permanent'}\n📝 Alasan: ${activeBan.reason || '-'}\n📅 Sejak: ${fmtDate(activeBan.banned_at)}`
        : '✅ Tidak di-ban';
      const historyText = history.length > 0
        ? '\n\n📋 Riwayat Ban:\n' + history.map((b, i) => `${i + 1}. ${b.ban_type === 'permanent' ? '♾️' : '⏰'} ${b.ban_type} — ${new Date(b.banned_at).toLocaleDateString('id-ID')} — ${b.is_active ? 'aktif' : 'selesai'}\n`).join('')
        : '';
      const buttons = activeBan ? [[{ text: '✅ Unban Sekarang', callback_data: `admin_unban_exec_${targetId}` }]] : [];
      buttons.push([{ text: '🔙 Kembali ke Ban Menu', callback_data: 'admin_ban' }]);
      await ctx.reply(`🔍 Status Ban — ${targetId}\n\n${status}${historyText}`, { reply_markup: { inline_keyboard: buttons } });
      return true;
    }
    default:
      return false;
  }
}

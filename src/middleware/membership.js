/**
 * Membership middleware — cek keanggotaan user di channel dan grup wajib.
 * Extracted from start.js.
 */
import { Markup } from 'telegraf';

const DEFAULT_CHANNEL_URL = 'https://t.me/fwb_confess';
const DEFAULT_GROUP_URL = 'https://t.me/fwb_confesschat';

/** Tautan bergabung. Dapat diatur lewat env CHANNEL_URL / GROUP_URL (mis. tautan undangan channel privat). */
export function getJoinLinks(env = process.env) {
  return {
    channel: env.CHANNEL_URL || DEFAULT_CHANNEL_URL,
    group: env.GROUP_URL || DEFAULT_GROUP_URL,
  };
}

// 'restricted' dipakai Telegram juga untuk user yang SUDAH KELUAR tapi masih dibatasi (is_member=false).
function isActiveMember(chatMember) {
  if (['member', 'administrator', 'creator'].includes(chatMember.status)) return true;
  return chatMember.status === 'restricted' && chatMember.is_member !== false;
}

/**
 * Cek satu chat. Mengembalikan { member, error }:
 *  - error=false, member=false: user memang bukan anggota (termasuk "user not found" dari Telegram)
 *  - error=true: pengecekan GAGAL (jaringan, 429, bot bukan admin / chat tidak ditemukan, env kosong, dst.)
 */
async function checkOne(ctx, chatId, userId) {
  try {
    const chatMember = await ctx.telegram.getChatMember(chatId, userId);
    return { member: isActiveMember(chatMember), error: false };
  } catch (error) {
    const description = error?.description || error?.response?.description || error?.message || '';
    if (/user not found|PARTICIPANT_ID_INVALID/i.test(description)) return { member: false, error: false };
    console.error(`Error checking membership di ${chatId}:`, description);
    return { member: false, error: true };
  }
}

/**
 * Periksa apakah user sudah bergabung di channel dan grup diskusi wajib.
 * Kedua chat diperiksa terpisah: gagal di satu chat tidak membuat chat lain tampak "belum bergabung".
 * @param {import('telegraf').Context} ctx
 * @param {number|string} userId
 * @returns {Promise<{isChannelMember: boolean, isGroupMember: boolean, channelId: string, groupId: string, error: boolean}>}
 *   `error` = true bila ada pengecekan yang gagal (status tidak dapat dipastikan); anggota dianggap belum bergabung (fail closed).
 */
export async function checkMembership(ctx, userId) {
  const channelId = process.env.TARGET_CHANNEL_ID;
  const groupId = process.env.DISCUSSION_GROUP_ID;

  const [channel, group] = await Promise.all([
    checkOne(ctx, channelId, userId),
    checkOne(ctx, groupId, userId),
  ]);
  return {
    isChannelMember: channel.member,
    isGroupMember: group.member,
    channelId,
    groupId,
    error: channel.error || group.error,
  };
}

/** Teks + keyboard "wajib bergabung" untuk status keanggotaan tertentu. */
export function buildJoinRequirement(membershipStatus) {
  const { isChannelMember, isGroupMember, error } = membershipStatus;
  const links = getJoinLinks();

  let message;
  const buttons = [];

  if (error) {
    // Pengecekan gagal: jangan menuduh user "belum bergabung".
    message = '⚠️ Bot belum bisa memastikan keanggotaan kamu saat ini. Pastikan kamu sudah bergabung di channel dan grup di bawah, lalu coba cek lagi sebentar lagi.\n';
    buttons.push([Markup.button.url('📣 Channel', links.channel)]);
    buttons.push([Markup.button.url('💬 Grup Diskusi', links.group)]);
  } else {
    message = '⚠️ Untuk menggunakan bot ini, Anda harus bergabung terlebih dahulu:\n\n';
    if (!isChannelMember) {
      message += '📣 Channel: Belum bergabung\n';
      buttons.push([Markup.button.url('📣 Join Channel', links.channel)]);
    } else {
      message += '📣 Channel: ✅ Sudah bergabung\n';
    }

    if (!isGroupMember) {
      message += '💬 Grup Diskusi: Belum bergabung\n';
      buttons.push([Markup.button.url('💬 Join Grup', links.group)]);
    } else {
      message += '💬 Grup Diskusi: ✅ Sudah bergabung\n';
    }
  }

  message += "\nSetelah bergabung, klik tombol 'Cek Keanggotaan' di bawah ini:";
  buttons.push([Markup.button.callback('🔄 Cek Keanggotaan', 'check_membership')]);
  return { message, keyboard: Markup.inlineKeyboard(buttons) };
}

/**
 * Tampilkan pesan join requirement dengan tombol channel/grup + cek.
 * @param {import('telegraf').Context} ctx
 * @param {{isChannelMember: boolean, isGroupMember: boolean, channelId: string, groupId: string, error?: boolean}} membershipStatus
 */
export async function showJoinRequirement(ctx, membershipStatus) {
  const { message, keyboard } = buildJoinRequirement(membershipStatus);
  await ctx.reply(message, keyboard);
}

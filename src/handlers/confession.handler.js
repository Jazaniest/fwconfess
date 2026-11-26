/**
 * Confession handler — business logic untuk menfess.
 * Factory function: menerima dependencies dan mengembalikan handler functions.
 */
import { Database } from '../commands/database.js'; // This seems old, let's use Repos
import * as ConfessionRepo from '../repositories/confession.repo.js';
import { formatConfessionMessage, renderMsg, formatDate } from '../utils/formatters.js';
import * as LeaderboardRepo from '../repositories/leaderboard.repo.js';
import * as AchievementRepo from '../repositories/achievement.repo.js';
import { configService } from '../services/config.service.js';
import * as UserRepo from '../repositories/user.repo.js';
import { logger } from '../services/logger.js';

/**
 * Buat confession handler.
 * @param {string|number} targetChannelId
 * @param {object} commentSystem
 * @param {object} showMeSystem
 * @param {object} reportSystem
 */
export function createConfessionHandler(targetChannelId, commentSystem, showMeSystem, reportSystem) {

  /**
   * Ambil config rate limit dari database.
   */
  async function getRateLimitConfig(user) {
    const maxCount = user.max_count || 1; // Fallback to 1 if not defined

    // This can be simplified if configService is used consistently
    const windowHours = parseFloat(await configService.get('confession_window_hours', '8'));
    const msgHit = await configService.get('ratelimit_msg_hit', '⏰ Kamu sudah menfess {count}x dalam {hours} jam terakhir.\n\nCoba lagi setelah: *{next_time}*');
    const msgSuccess = await configService.get('ratelimit_msg_success', '🎉 *Menfess berhasil dipublish!*\n\n⏰ Kamu bisa menfess lagi dalam {hours} jam');

    return {
      maxCount,
      windowMs: windowHours * 60 * 60 * 1000,
      windowHours,
      msgHit,
      msgSuccess,
    };
  }

  /**
   * Batas panjang isi: 4096 (batas Telegram) - panjang header/footer pesan - margin 100.
   */
  function getMaxBodyLength(user, hashtags) {
    const header = `${formatConfessionMessage('', user)}\n\n${hashtags.slice(0, 3).join(' ')}`;
    return 4096 - header.length - 100;
  }

  /**
   * Kirim menfess. Alur dibuat PENDEK karena tiap panggilan Telegram ≈ 1 RTT (±220 ms dari server ini):
   *   simpan pending (DB) -> [grup diskusi ‖ channel] -> [tombol Comment/Show Me/Report ‖ balasan sukses ke user]
   * Yang tidak perlu ditunggu user (leaderboard, achievement) dijalankan sesudah balasan sukses.
   *
   * Sebelum channel menerima pesan, kegagalan melempar error (pemanggil melepas slot/saldo). Sesudah pesan
   * terbit, TIDAK ada lagi yang boleh melempar: menfess sudah publik, jadi jatah harian harus tetap terpakai.
   *
   * @param {() => Promise<void>} onPublished dipanggil begitu menfess terbit (balasan sukses ke user)
   * @private
   */
  async function _sendConfession(ctx, user, confessionText, onPublished = async () => {}) {
    let confessionId;
    let result;
    let inlineKeyboard;
    try {
        const tags = (confessionText.match(/#\w+/g) || []).slice(0, 3);
        const finalMessageBody = confessionText.replace(/#\w+/g, '').trim();

        // 1. Simpan menfess sebagai 'pending' dan dapatkan ID-nya
        confessionId = await ConfessionRepo.createPendingConfession(user.telegram_id, finalMessageBody, tags.join(','));

        const finalMessage = `${formatConfessionMessage(finalMessageBody, user)}\n\n${tags.join(' ')}`;

        // 2. Grup diskusi dan channel dikirim BERSAMAAN (dulu berurutan = satu round-trip Telegram ekstra).
        //    Tombol Comment butuh id pesan grup, jadi channel terbit dengan tombol Hit Me saja dan tombol
        //    Comment dipasang lewat edit di bawah, bersama Show Me & Report.
        const groupSend = commentSystem.sendToDiscussionGroup(ctx, finalMessage); // tidak pernah melempar (null bila gagal)
        let commentUrl = null;
        try {
            result = await ctx.telegram.sendMessage(targetChannelId, finalMessage, {
                parse_mode: 'Markdown',
                reply_markup: { inline_keyboard: commentSystem.createInlineKeyboard(null, user.telegram_id, confessionId) }
            });
        } finally {
            commentUrl = await groupSend;
        }
        inlineKeyboard = commentSystem.createInlineKeyboard(commentUrl, user.telegram_id, confessionId);
    } catch (error) {
        // Belum terbit: tandai gagal dan lempar agar pemanggil melepas slot/saldo.
        if (confessionId) {
            await ConfessionRepo.failConfession(confessionId).catch(() => {});
        }
        throw error;
    }

    // ── Menfess SUDAH TERBIT. Mulai dari sini tidak ada yang boleh melempar. ──
    // Hanya id menfess & id pesan channel: id pengirim TIDAK dicatat (anonimitas).
    logger.info('Menfess terbit', { source: 'bot', confessionId: Number(confessionId), channelMessageId: result.message_id });
    try {
        await ConfessionRepo.finalizeConfession(confessionId, result.message_id);
    } catch (err) {
        console.error('⚠️ Gagal memfinalisasi menfess (sudah terbit di channel):', err.message);
    }

    // Tombol Comment (butuh id pesan grup), Show Me & Report (butuh message_id channel) dan balasan sukses
    // ke user dikirim BERSAMAAN.
    const addButtons = async () => {
        try {
            const buttons = [
                [
                    // Handler Show Me & Report mencari confession lewat channel_message_id
                    showMeSystem.createShowMeButton(result.message_id)[0],
                    reportSystem.createReportButton(result.message_id)
                ]
            ];
            if (configService.isFeatureEnabled('superhit')) {
                buttons.push([{ text: '🌟 Super Hit (1 Koin)', callback_data: `superhit_${user.telegram_id}` }]);
            }
            inlineKeyboard.push(...buttons);

            await ctx.telegram.editMessageReplyMarkup(
                targetChannelId,
                result.message_id,
                null,
                { inline_keyboard: inlineKeyboard }
            );
        } catch (editErr) {
            console.error('⚠️ Gagal menambahkan/mengupdate tombol:', editErr.message);
        }
    };
    await Promise.all([
        addButtons(),
        Promise.resolve().then(onPublished).catch((err) => console.error('⚠️ Gagal mengirim balasan sukses:', err.message)),
    ]);

    // Pencatatan sampingan (tidak menahan user, tidak membatalkan menfess yang sudah terbit)
    try {
        await LeaderboardRepo.recordAction(user.telegram_id, 'weekly_confessions');
        const totalConfessions = await UserRepo.getTotalUserConfessions(user.telegram_id);
        if (totalConfessions === 1) {
            const ach = await AchievementRepo.unlockAchievement(user.telegram_id, 'FIRST_CONFESSION');
            if (ach) await ctx.reply(`🎉 Selamat! Kamu mendapatkan achievement *${ach.title}*! Lihat di /profile.`);
        } else if (totalConfessions === 10) {
            const ach = await AchievementRepo.unlockAchievement(user.telegram_id, 'TEN_CONFESSIONS');
            if (ach) await ctx.reply(`🎉 Hebat! Kamu mendapatkan achievement *${ach.title}*! Lihat di /profile.`);
        }
    } catch (err) {
        console.error('⚠️ Gagal mencatat leaderboard/achievement menfess:', err.message);
    }
  }

  /**
   * Handle input teks confession dari user.
   */
  async function handleConfessText(ctx, next) {
    if (!ctx.session.isWritingConfession) {
      return next();
    }

    const userId = ctx.from.id;
    const text = ctx.message.text;

    if (text.startsWith('/')) return;

    // Hapus sesi setelah diproses
    const sessionUser = ctx.session.confessionUser;
    delete ctx.session.isWritingConfession;
    delete ctx.session.confessionUser;

    if (!sessionUser) {
        return ctx.reply('❌ Terjadi kesalahan, data user tidak ditemukan. Silakan mulai lagi dari /start.');
    }

    const hashtags = text.match(/#\w+/g) || [];
    const body = text.replace(/#\w+/g, '').trim();

    if (!body) {
      return ctx.reply('❌ Gagal mengirim: isi menfess tidak boleh kosong.');
    }
    if (hashtags.length > 3) {
      return ctx.reply('❌ Gagal mengirim: maksimal 3 hashtag.');
    }
    const maxBody = getMaxBodyLength(sessionUser, hashtags);
    if (body.length > maxBody) {
      return ctx.reply(`❌ Confession terlalu panjang! Maksimal ${maxBody} karakter.`);
    }

    // Notifikasi "mengirim" berjalan BERSAMAAN dengan kerja lain (tidak menambah 1 RTT ke jalur utama).
    const pendingNotice = ctx.reply('⏳ Mengirim menfess kamu...').catch(() => null);
    let claimedFree = false;
    let slotId = null;

    try {
      // Data TERBARU (bukan snapshot sesi saat tombol ditekan): saldo gratis / rank bisa berubah sejak itu.
      const user = (await UserRepo.getUserById(userId)) || sessionUser;

      // Ambil jatah SEBELUM mengirim, secara atomik: pengiriman yang bersamaan / yang masih berjalan
      // (Telegram lambat) tidak bisa menembus batas harian.
      const freeLeft = await UserRepo.claimFreeMenfess(userId);
      let rlCfg = null;
      if (freeLeft !== null) {
        claimedFree = true;
        console.log(`✨ [FREE_MENFESS] User ${userId} menggunakan 1 saldo menfess gratis.`);
      } else {
        rlCfg = await getRateLimitConfig(user);
        const slot = await ConfessionRepo.reserveActionSlot(userId, 'confess', rlCfg.maxCount, rlCfg.windowMs);
        if (!slot.ok) {
          const nextTime = await ConfessionRepo.getOldestActionTime(userId, 'confess', rlCfg.windowMs);
          const msg = renderMsg(rlCfg.msgHit, {
            count: slot.count,
            hours: rlCfg.windowHours,
            next_time: formatDate(new Date(nextTime.getTime() + rlCfg.windowMs)), // WIB, bukan zona waktu server
          });
          await pendingNotice;
          return ctx.reply(msg, { parse_mode: 'Markdown' });
        }
        slotId = slot.id;
      }

      await _sendConfession(ctx, user, text, async () => {
        await pendingNotice; // jaga urutan: "mengirim" selalu tiba sebelum "berhasil"
        if (claimedFree) {
          await ctx.reply(`✅ Menfess gratis berhasil terkirim! Sisa saldo: *${freeLeft}*`, { parse_mode: 'Markdown' });
        } else {
          await ctx.reply(renderMsg(rlCfg.msgSuccess, { hours: rlCfg.windowHours }), { parse_mode: 'Markdown' });
        }
      });

    } catch (err) {
      // Belum terbit: kembalikan jatah yang sudah diambil.
      if (slotId) await ConfessionRepo.releaseActionSlot(slotId).catch(() => {});
      if (claimedFree) await UserRepo.refundFreeMenfess(userId).catch(() => {});
      // Satu log error (bukan tiga baris console): satu masalah per kegagalan, id user hanya di context (tidak masuk
      // judul peringatan Telegram).
      logger.error('Gagal memproses menfess', { source: 'bot', err, userId });
      await pendingNotice;
      await ctx.reply('❌ Terjadi kesalahan saat memproses menfess kamu. Silakan coba lagi atau hubungi admin.');
    }
  }

  return {
    handleConfessText,
    getRateLimitConfig,
  };
}

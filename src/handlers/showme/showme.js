import { Markup } from 'telegraf';
import { Database } from '../../commands/database.js';
import * as ShowMeRepo from '../../repositories/showme.repo.js';
import { getGenderEmoji, getRankEmoji, formatDate } from '../../utils/formatters.js';

/**
 * Handler untuk fitur Show Me.
 * Permintaan & antrian disimpan di tabel showme_requests (tahan restart bot).
 * @param {Telegraf} bot
 */
export default function showMeHandler(bot, chatManager) {
  // Kunci per peminta: klik paralel diproses satu per satu (cegah duplikat & kuota ganda)
  const inFlight = new Set();
  // Kunci per owner saat memajukan antrian (cegah notifikasi ganda)
  const promoting = new Set();

  // ─── Rate limit helper ───────────────────────────────────────────────────────

  async function getRLConfig(userId) {
    const windowHours = parseFloat(
      await Database.getConfig('confession_window_hours', '8')
    );
    const effectiveRank = await Database.getEffectiveRank(userId);
    const maxCount      = await Database.getActionLimitByRank(effectiveRank, 'showme');
    return {
      maxCount,
      windowMs  : windowHours * 60 * 60 * 1000,
      windowHours,
    };
  }

  // Escape semua karakter reserved MarkdownV2
  function escapeMarkdownV2(text) {
    return text.replace(/[_*[\]()~`>#+\-=|{}.!\\]/g, '\\$&');
  }

  function generateRequestId() {
    return `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  }

  // ─── Helper: kirim notif Show Me ke owner ───────────────────────────────────
  async function sendShowMeNotifToOwner(telegram, request) {
    const requesterData = (await Database.getUserById(request.from_user_id)) || {};

    const notificationMessage =
      `👁️ *PERMINTAAN SHOW ME*\n\n` +
      `Seseorang ingin melihat data diri kamu dari confession yang kamu kirim\\.\n\n` +
      `👤 *Data Peminta:*\n` +
      `• Gender: ${getGenderEmoji(requesterData.gender)} ${escapeMarkdownV2(requesterData.gender || 'Unknown')}\n` +
      `• Rank: ${getRankEmoji(requesterData.rank)} ${escapeMarkdownV2(requesterData.rank || 'Member')}\n` +
      `• Origin: 📍 ${escapeMarkdownV2(requesterData.origin || 'Unknown')}\n\n` +
      `🕐 Permintaan kedaluwarsa dalam 24 jam\\.`;

    await telegram.sendMessage(request.to_user_id, notificationMessage, {
      parse_mode: 'MarkdownV2',
      reply_markup: {
        inline_keyboard: [[
          Markup.button.callback('✅ Setuju', `approve_show:${request.request_id}`),
          Markup.button.callback('❌ Tolak', `reject_show:${request.request_id}`)
        ]]
      }
    });
  }

  // ─── Helper: edit pesan "menunggu" milik peminta, fallback kirim pesan baru ──
  async function updateRequesterMessage(telegram, request, text, extra = {}) {
    const options = { parse_mode: 'MarkdownV2', ...extra };
    return telegram.editMessageText(
      request.from_user_id, request.pending_msg_id, undefined, text, options
    ).catch(() => telegram.sendMessage(request.from_user_id, text, options));
  }

  // ─── Helper: majukan antrian owner (request aktif berikutnya diberi notifikasi) ──
  async function promoteNext(telegram, ownerId) {
    if (promoting.has(ownerId)) return;
    promoting.add(ownerId);
    try {
      for (;;) {
        const next = await ShowMeRepo.getActiveForOwner(ownerId);
        if (!next || next.notified_at) return;

        try {
          // Beritahu peminta berikutnya bahwa giliran mereka sedang diproses
          await telegram.sendMessage(
            next.from_user_id,
            '⏳ *Permintaan kamu sedang diproses\\!*\n\nPengirim menfess sedang mereview permintaan Show Me kamu\\.',
            { parse_mode: 'MarkdownV2' }
          );
          await sendShowMeNotifToOwner(telegram, next);
          await ShowMeRepo.markNotified(next.request_id);
          return;
        } catch (err) {
          console.error('❌ Error sending next queued request:', err);
          // Gagal kirim: tandai gagal dan coba request berikutnya
          await ShowMeRepo.resolve(next.request_id, 'failed');
        }
      }
    } finally {
      promoting.delete(ownerId);
    }
  }

  // ─── Handler: user klik Show Me ────────────────────────────────────────────
  bot.action(/^show_me:(.+)$/, async (ctx) => {
    const requesterId = ctx.from.id;
    if (inFlight.has(requesterId)) return ctx.answerCbQuery().catch(() => {});
    inFlight.add(requesterId);
    try {
      // Cek sesi chat DULU: Telegram hanya menampilkan jawaban pertama sebuah callback,
      // jadi alert penolakan harus dikirim sebelum jawaban kosong. isUserInChat async: wajib di-await.
      if (await chatManager.isUserInChat(requesterId)) {
        return await ctx.answerCbQuery('❌ Kamu sedang dalam sesi chat lain. Selesaikan dulu!', { show_alert: true });
      }
      await ctx.answerCbQuery();

      const messageId = ctx.match[1];

      const requesterUser = await Database.getUserById(requesterId);
      if (!requesterUser) {
        return ctx.telegram.sendMessage(requesterId,
          '❌ Kamu belum terdaftar\\!\n\nSilakan daftar terlebih dahulu\\.',
          {
            parse_mode: 'MarkdownV2',
            reply_markup: Markup.inlineKeyboard([[Markup.button.callback('📝 Daftar Sekarang', 'btn_register')]]).reply_markup
          }
        );
      }

      // ─── Rate limit check ─────────────────────────────────────────────────
      const rlCfg       = await getRLConfig(requesterId);
      const recentCount = await Database.countRecentActions(requesterId, 'showme', rlCfg.windowMs);

      if (recentCount >= rlCfg.maxCount) {
        const oldest      = await Database.getOldestActionTime(requesterId, 'showme', rlCfg.windowMs);
        const nextAllowed = new Date(oldest.getTime() + rlCfg.windowMs);
        const nextTimeStr = escapeMarkdownV2(formatDate(nextAllowed)); // WIB, bukan zona waktu server
        return ctx.telegram.sendMessage(
          requesterId,
          `⏰ *Kamu sudah melakukan Show Me ${rlCfg.maxCount}x dalam ${rlCfg.windowHours} jam terakhir\\.*\n\nCoba lagi setelah: ${nextTimeStr}`,
          { parse_mode: 'MarkdownV2' }
        );
      }

      const confession = /^\d{1,15}$/.test(messageId)
        ? await Database.getConfessionByChannelMessageId(messageId)
        : null;
      if (!confession) {
        return ctx.telegram.sendMessage(requesterId, '❌ Confession tidak ditemukan\\.', { parse_mode: 'MarkdownV2' });
      }

      const confessionOwnerId = confession.telegram_id;

      if (requesterId === confessionOwnerId) {
        return ctx.telegram.sendMessage(requesterId,
          '❌ Kamu tidak bisa melakukan Show Me pada confession sendiri\\.',
          { parse_mode: 'MarkdownV2' }
        );
      }

      // Cek duplikat: peminta yang sama ke confession yang sama
      if (await ShowMeRepo.hasPendingDuplicate(requesterId, confessionOwnerId, messageId)) {
        return ctx.telegram.sendMessage(requesterId,
          '⏳ Kamu sudah mengirim permintaan Show Me untuk confession ini\\.',
          { parse_mode: 'MarkdownV2' }
        );
      }

      const requestId = generateRequestId();

      // Kirim pesan "menunggu" ke private peminta, simpan messageId-nya
      const sentMsg = await ctx.telegram.sendMessage(requesterId,
        '📤 *Permintaan Show Me terkirim\\!*\n\n' +
        '⏳ Menunggu persetujuan dari pengirim menfess\\.\n' +
        '🕐 Permintaan akan kedaluwarsa dalam 24 jam\\.',
        { parse_mode: 'MarkdownV2' }
      );

      // Masuk antrian owner (tersimpan di DB)
      await ShowMeRepo.createRequest({
        requestId,
        fromUserId: requesterId,
        toUserId: confessionOwnerId,
        messageId,
        pendingMsgId: sentMsg.message_id
      });

      // Aktif = request pertama di antrian owner. Notifikasi dikirim HANYA untuk yang aktif.
      const active = await ShowMeRepo.getActiveForOwner(confessionOwnerId);
      console.log(`📋 Queue owner ${confessionOwnerId}: ${await ShowMeRepo.countPending(confessionOwnerId)} request(s)`);

      if (active && active.request_id === requestId) {
        try {
          await sendShowMeNotifToOwner(ctx.telegram, active);
          await ShowMeRepo.markNotified(requestId);
          // Kuota hanya terpakai bila permintaan benar-benar sampai ke owner
          await Database.recordActionSent(requesterId, 'showme');
        } catch (error) {
          await ShowMeRepo.resolve(requestId, 'failed');

          const errMsg = error.code === 403
            ? '❌ Pengirim confession telah memblokir bot\\. Show Me tidak dapat dilakukan\\.'
            : '❌ Gagal mengirim permintaan Show Me\\. Silakan coba lagi nanti\\.';

          await ctx.telegram.editMessageText(
            requesterId, sentMsg.message_id, undefined, errMsg, { parse_mode: 'MarkdownV2' }
          ).catch(() => ctx.telegram.sendMessage(requesterId, errMsg, { parse_mode: 'MarkdownV2' }));

          // Peminta lain yang sempat mengantre di belakangnya tidak boleh macet
          await promoteNext(ctx.telegram, confessionOwnerId);
        }
      } else {
        await Database.recordActionSent(requesterId, 'showme');
        // Ada yang sedang aktif, beritahu peminta bahwa mereka sedang antre
        await ctx.telegram.editMessageText(
          requesterId, sentMsg.message_id, undefined,
          '📤 *Permintaan Show Me terkirim\\!*\n\n' +
          '⏳ Menunggu persetujuan dari pengirim menfess\\.\n' +
          '🕐 Permintaan akan kedaluwarsa dalam 24 jam\\.',
          { parse_mode: 'MarkdownV2' }
        ).catch(() => {});
      }

    } catch (error) {
      console.error('❌ Error in show me handler:', error);
      await ctx.telegram.sendMessage(ctx.from.id, '❌ Terjadi kesalahan\\. Silakan coba lagi nanti\\.', { parse_mode: 'MarkdownV2' }).catch(() => {});
    } finally {
      inFlight.delete(requesterId);
    }
  });

  // ─── Handler: owner setuju ──────────────────────────────────────────────────
  bot.action(/^approve_show:(.+)$/, async (ctx) => {
    try {
      await ctx.answerCbQuery();

      const requestId = ctx.match[1];
      const approverId = ctx.from.id;

      const request = await ShowMeRepo.getPendingRequest(requestId);
      if (!request) {
        return ctx.reply('❌ Permintaan Show Me tidak ditemukan atau sudah kedaluwarsa\\.');
      }
      if (Number(request.to_user_id) !== approverId) {
        return ctx.reply('❌ Kamu tidak memiliki otoritas untuk menyetujui permintaan ini\\.');
      }

      const approverDbData = await Database.getUserById(approverId);
      if (!approverDbData) return ctx.reply('❌ Data kamu tidak ditemukan di database\\.');

      let approverTelegramInfo;
      try {
        approverTelegramInfo = await ctx.telegram.getChat(approverId);
      } catch {
        return ctx.reply('❌ Gagal mengambil data Telegram kamu\\. Silakan coba lagi\\.');
      }

      const username = approverTelegramInfo.username;
      const approverDataMessage =
        `✅ *PERMINTAAN SHOW ME DISETUJUI\\!*\n\n` +
        `👤 *Data Pengirim Menfess:*\n` +
        `• Username: ${username ? '@' + escapeMarkdownV2(username) : 'Tidak tersedia'}\n` +
        `• Gender: ${getGenderEmoji(approverDbData.gender)} ${escapeMarkdownV2(approverDbData.gender || 'Unknown')}\n` +
        `• Rank: ${getRankEmoji(approverDbData.rank)} ${escapeMarkdownV2(approverDbData.rank || 'Member')}\n` +
        `• Origin: 📍 ${escapeMarkdownV2(approverDbData.origin || 'Unknown')}\n\n` +
        `🎉 Kamu sekarang bisa menghubungi mereka\\!`;

      const replyMarkup = username
        ? { inline_keyboard: [[Markup.button.url('💌 Kirim Pesan Langsung', `https://t.me/${username}`)]] }
        : { inline_keyboard: [[Markup.button.url('💌 Kirim Pesan via ID', `tg://user?id=${approverDbData.telegram_id}`)]] };

      // Klaim atomik: hanya satu klik (atau cron kedaluwarsa) yang menang
      if (!(await ShowMeRepo.resolve(requestId, 'approved', approverId))) {
        return ctx.reply('❌ Permintaan Show Me tidak ditemukan atau sudah kedaluwarsa\\.');
      }

      try {
        // Edit pesan "menunggu" di private peminta → tampilkan data
        await updateRequesterMessage(ctx.telegram, request, approverDataMessage, { reply_markup: replyMarkup });
      } catch (sendErr) {
        await ShowMeRepo.reopen(requestId, 'approved'); // data belum terkirim: owner boleh coba lagi
        throw sendErr;
      }

      await ctx.reply('✅ Data kamu berhasil dibagikan\\!', { parse_mode: 'MarkdownV2' });

      await promoteNext(ctx.telegram, approverId);

    } catch (error) {
      console.error('❌ Error in approve show me:', error);
      await ctx.reply('❌ Terjadi kesalahan\\. Silakan coba lagi nanti\\.', { parse_mode: 'MarkdownV2' });
    }
  });

  // ─── Handler: owner tolak ───────────────────────────────────────────────────
  bot.action(/^reject_show:(.+)$/, async (ctx) => {
    try {
      await ctx.answerCbQuery();

      const requestId = ctx.match[1];
      const rejecterId = ctx.from.id;

      const request = await ShowMeRepo.getPendingRequest(requestId);
      if (!request) {
        return ctx.reply('❌ Permintaan Show Me tidak ditemukan atau sudah kedaluwarsa\\.');
      }
      if (Number(request.to_user_id) !== rejecterId) {
        return ctx.reply('❌ Kamu tidak memiliki otoritas untuk menolak permintaan ini\\.');
      }

      if (!(await ShowMeRepo.resolve(requestId, 'rejected', rejecterId))) {
        return ctx.reply('❌ Permintaan Show Me tidak ditemukan atau sudah kedaluwarsa\\.');
      }

      const rejectionMsg =
        '❌ *Permintaan Show Me Ditolak*\n\n' +
        'Pengirim menfess menolak permintaan Show Me kamu\\.\n\n' +
        '💡 Kamu masih bisa menggunakan fitur "Hit Me" untuk chat anonymous\\.';

      try {
        await updateRequesterMessage(ctx.telegram, request, rejectionMsg);
      } catch (sendErr) {
        await ShowMeRepo.reopen(requestId, 'rejected');
        throw sendErr;
      }

      await ctx.reply('❌ Permintaan Show Me berhasil ditolak\\.\n\n🔒 Data diri kamu tetap aman\\.', { parse_mode: 'MarkdownV2' });

      await promoteNext(ctx.telegram, rejecterId);

    } catch (error) {
      console.error('❌ Error in reject show me:', error);
      await ctx.reply('❌ Terjadi kesalahan\\. Silakan coba lagi nanti\\.', { parse_mode: 'MarkdownV2' });
    }
  });

  // ─── Cleanup request kedaluwarsa (setiap 1 jam) ─────────────────────────────
  async function cleanupExpired(telegram = bot.telegram) {
    const expired = await ShowMeRepo.expireOld();
    const owners = new Set();

    for (const request of expired) {
      owners.add(Number(request.to_user_id));
      try {
        await updateRequesterMessage(
          telegram, request,
          '⌛ *Permintaan Show Me kedaluwarsa*\n\n' +
          'Pengirim menfess tidak merespons dalam 24 jam\\.\n\n' +
          '💡 Kamu bisa mencoba Show Me lagi atau memakai fitur "Hit Me"\\.'
        );
      } catch (err) {
        console.error('⚠️ Gagal memberi tahu peminta (kedaluwarsa):', err.message);
      }
    }

    // Jika yang kedaluwarsa adalah request aktif, majukan antrian owner
    for (const ownerId of owners) {
      await promoteNext(telegram, ownerId);
    }

    if (expired.length > 0) console.log(`🧹 Cleaned up ${expired.length} expired Show Me requests`);
    return expired.length;
  }

  const cleanupTimer = setInterval(() => {
    cleanupExpired().catch((err) => console.error('❌ Error cleanup Show Me:', err));
  }, 60 * 60 * 1000);
  cleanupTimer.unref?.();

  // ─── Debug command ──────────────────────────────────────────────────────────
  bot.command('debug_showme', async (ctx) => {
    if (ctx.from.id === parseInt(process.env.ADMIN_ID)) {
      const rows = await ShowMeRepo.listPendingByOwner();
      const queues = new Map();
      for (const r of rows) {
        const list = queues.get(r.to_user_id) || [];
        list.push(r.request_id);
        queues.set(r.to_user_id, list);
      }
      const lines = Array.from(queues.entries()).map(([ownerId, queue]) =>
        `Owner ${ownerId}: [${queue.join(', ')}]`
      );
      await ctx.reply(
        `Pending requests: ${rows.length}\n` +
        `Owner queues:\n${lines.join('\n') || 'None'}`
      );
    }
  });

  return {
    createShowMeButton: (messageId) => [Markup.button.callback('👁️ Show Me', `show_me:${messageId}`)],
    getPendingRequestsCount: () => ShowMeRepo.countPending(),
    getOwnerQueueCount: (ownerId) => ShowMeRepo.countPending(ownerId),
    cleanupExpired
  };
}

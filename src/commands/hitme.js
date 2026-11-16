import { Markup } from 'telegraf';
import { Database } from './database.js';
import { ChatManager } from '../handlers/chat/chat-manager.js';
import { RevealManager } from '../handlers/chat/reveal-manager.js';
import { RequestManager } from '../handlers/chat/request-manager.js';
import { isAdmin as isAdminUser } from '../middleware/admin-auth.js';
import * as LeaderboardRepo from '../repositories/leaderboard.repo.js';
import * as AchievementRepo from '../repositories/achievement.repo.js';
import * as EconomyRepo from '../repositories/economy.repo.js';




/**
 * Handler untuk fitur Hit Me dan Anonymous Chat
 * @param {Telegraf} bot
 */
export default function hitMeCommand(bot) {
  console.log('=== Hit Me command initializing ===');

  const chatManager = new ChatManager(bot);
  const revealManager = new RevealManager(bot, chatManager);
  const requestManager = new RequestManager(bot, chatManager);

  console.log('Managers created, setting up handlers...');

  requestManager.setupHandlers();
  revealManager.setupHandlers();
  setupChatManagementHandlers(bot, chatManager);
  setupAdminHandlers(bot, chatManager, requestManager);

  // Tombol Hit Me/Super Hit bisa diklik di channel/grup. Semua balasan harus ke DM hitter (bukan ke chat umum).
  const isPrivate = (ctx) => ctx.chat?.type === 'private';

  /**
   * Pengirim pesan ke DM hitter untuk SATU klik tombol.
   *
   * DM pertama sekaligus menjadi uji "bot boleh mengirim DM ke hitter" (dulu ada pesan uji terpisah
   * "Memproses permintaan kamu..." = satu round-trip Telegram ekstra di setiap klik). Setelah DM pertama,
   * callback dijawab SEKALI: berhasil -> toast/jawaban kosong; gagal -> alert minta start bot. Alert harus
   * menjadi jawaban pertama karena Telegram hanya menampilkan jawaban pertama sebuah callback.
   *
   * `dm` tidak pernah melempar: mengembalikan pesan terkirim, atau null bila gagal.
   */
  function hitterMessenger(ctx) {
    let answered = false;
    const answerOnce = async (text, extra) => {
      if (answered) return;
      answered = true;
      await ctx.answerCbQuery(text, extra).catch(() => {});
    };
    const dm = async (text, extra) => {
      try {
        const sent = isPrivate(ctx)
          ? await ctx.reply(text, extra)
          : await ctx.telegram.sendMessage(ctx.from.id, text, extra);
        await answerOnce(isPrivate(ctx) ? undefined : '📩 Cek chat pribadi dengan bot.');
        return sent;
      } catch (error) {
        console.error(`Gagal mengirim DM ke hitter ${ctx.from.id}:`, error.message);
        await answerOnce(
          isPrivate(ctx)
            ? '❌ Terjadi kesalahan. Silakan coba lagi nanti.'
            : '⚠️ Mohon start chat dengan bot terlebih dahulu untuk menggunakan Hit Me!',
          { show_alert: true }
        );
        return null;
      }
    };
    // Jaring pengaman: bila suatu jalur selesai tanpa DM sama sekali, ikon loading tombol tetap dimatikan.
    return { dm, ensureAnswered: () => answerOnce() };
  }

  // Handler untuk tombol Hit Me
  bot.action(/^hitme_(\d+)$/, async (ctx) => {
    try {
      const confessionAuthorId = parseInt(ctx.match[1]);
      const hitterId = ctx.from.id;

      if (await chatManager.isUserInChat(hitterId)) {
        return ctx.answerCbQuery('❌ Kamu sedang dalam sesi chat lain. Selesaikan dulu!', { show_alert: true });
      }

      const { dm, ensureAnswered } = hitterMessenger(ctx);
      await processHitMeRequest(ctx, dm, confessionAuthorId, hitterId, requestManager);
      await ensureAnswered();
    } catch (error) {
      console.error('Error in hit me handler:', error);
      await ctx.answerCbQuery('❌ Terjadi kesalahan. Silakan coba lagi nanti.', { show_alert: true }).catch(() => {});
    }
  });

  // Handler untuk tombol Super Hit
  bot.action(/^superhit_(\d+)$/, async (ctx) => {
    const hitterId = ctx.from.id;
    if (await chatManager.isUserInChat(hitterId)) {
      return ctx.answerCbQuery('❌ Kamu sedang dalam sesi chat lain. Selesaikan dulu!', { show_alert: true });
    }
    const { dm, ensureAnswered } = hitterMessenger(ctx);

    try {
        const SUPER_HIT_COST = 1;
        const wallet = await EconomyRepo.getWallet(hitterId);

        if (wallet.balance < SUPER_HIT_COST) {
            return await dm(
                `⚠️ Koin tidak cukup!\n\nKamu butuh *${SUPER_HIT_COST} koin* untuk Super Hit, tapi saldo kamu hanya *${wallet.balance} koin*.\n\nSilakan top up terlebih dahulu.`,
                {
                    parse_mode: 'Markdown',
                    reply_markup: Markup.inlineKeyboard([
                        [Markup.button.callback('➕ Top Up Sekarang', 'topup')]
                    ]).reply_markup
                }
            );
        }

        const success = await EconomyRepo.spendCoins(
            hitterId,
            SUPER_HIT_COST,
            'spend_super_hit',
            `Super Hit untuk user ${ctx.match[1]}`
        );

        if (!success) {
            return await dm('❌ Gagal menggunakan koin. Saldo mungkin tidak mencukupi. Coba lagi.');
        }

        // Jika berhasil, proses seperti Hit Me biasa tapi dengan prioritas
        const confessionAuthorId = parseInt(ctx.match[1]);
        let processed = false;
        try {
            processed = await processHitMeRequest(ctx, dm, confessionAuthorId, hitterId, requestManager, true); // true untuk isSuperHit
        } catch (e) {
            console.error('Super hit processing threw:', e);
        }

        if (!processed) {
            // Koin sudah dipotong tapi permintaan gagal -> kembalikan
            const refunded = await EconomyRepo.refundCoins(
                hitterId,
                SUPER_HIT_COST,
                'refund_super_hit',
                `Refund Super Hit gagal untuk user ${ctx.match[1]}`
            );
            if (!refunded) console.error(`❌ REFUND SUPER HIT GAGAL: user ${hitterId}, ${SUPER_HIT_COST} koin`);
            await dm('↩️ Super Hit gagal diproses. Koin kamu sudah dikembalikan.');
        }

    } catch (error) {
        console.error('Error in super hit handler:', error);
        await dm('❌ Terjadi kesalahan saat mengirim Super Hit.');
    } finally {
        await ensureAnswered();
    }
  });

  /**
   * Process Hit Me request
   * @param {(text: string, extra?: object) => Promise<object|null>} dm pengirim DM hitter (lihat hitterMessenger)
   */
  async function processHitMeRequest(ctx, dm, confessionAuthorId, hitterId, requestManager, isSuperHit = false) {
    try {
      console.log(`=== PROCESSING HIT ME REQUEST (Super: ${isSuperHit}) ===`);

      const validationResult = await validateHitMeRequest(confessionAuthorId, hitterId);
      console.log('Validation result:', validationResult.valid ? 'PASSED' : 'FAILED');

      if (!validationResult.valid) {
        const message = validationResult.message;
        const keyboard = validationResult.keyboard;

        await dm(message, keyboard?.reply_markup ? { reply_markup: keyboard.reply_markup } : {});
        return false;
      }

      const success = await requestManager.createHitMeRequest(
        ctx,
        confessionAuthorId,
        hitterId,
        validationResult.confession,
        isSuperHit,
        dm
      );
      if (success !== true) return false;

      // Papan peringkat & achievement hanya untuk request yang benar-benar terkirim
      await LeaderboardRepo.recordAction(confessionAuthorId, 'weekly_hitme_received');
      const totalHits = await Database.getTotalHitsReceived(confessionAuthorId);
      if (totalHits === 1) {
        const newAchievement = await AchievementRepo.unlockAchievement(confessionAuthorId, 'FIRST_HIT');
        if (newAchievement) {
          await bot.telegram.sendMessage(confessionAuthorId, `🎉 *Achievement Unlocked: ${newAchievement.icon} ${newAchievement.title}!*\n_${newAchievement.description}_`, { parse_mode: 'Markdown' })
            .catch((e) => console.error('Gagal kirim achievement:', e.message));
        }
      }

      return true;

    } catch (error) {
      console.error('Error processing hit me request:', error);
      const errorMessage = '❌ Terjadi kesalahan. Silakan coba lagi nanti.';

      await dm(errorMessage);
      return false;
    }
  }

  /**
   * Validate hit me request
   */
  async function validateHitMeRequest(confessionAuthorId, hitterId) {
    try {
      console.log('=== VALIDATING HIT ME REQUEST ===');

      const hitter = await Database.getUserById(hitterId);
      if (!hitter) {
        return {
          valid: false,
          message: '❌ Kamu belum terdaftar!\n\nSilakan daftar terlebih dahulu untuk bisa menggunakan fitur Hit Me.',
          keyboard: Markup.inlineKeyboard([
            [Markup.button.callback('📝 Daftar Sekarang', 'btn_register')]
          ])
        };
      }

      if (confessionAuthorId === hitterId) {
        return { valid: false, message: '❌ Kamu tidak bisa hit confession sendiri!' };
      }

      const confessor = await Database.getUserById(confessionAuthorId);
      if (!confessor) {
        return { valid: false, message: '❌ Pembuat confession tidak ditemukan atau belum terdaftar.' };
      }

      // Sumber kebenaran: tabel anonymous_chats (via chatManager)
      if (await chatManager.isUserInChat(hitterId)) {
        return {
          valid: false,
          message: '⚠️ Kamu sudah memiliki chat session yang aktif!\n\nSelesaikan chat yang sedang berlangsung terlebih dahulu.',
          keyboard: Markup.inlineKeyboard([
            [Markup.button.callback('💬 Lanjut Chat', 'continue_chat')],
            [Markup.button.callback('❌ End Chat', 'end_chat')]
          ])
        };
      }

      if (await chatManager.isUserInChat(confessionAuthorId)) {
        return { valid: false, message: '❌ Pembuat confession sedang dalam chat dengan user lain. Coba lagi nanti.' };
      }

      const confession = await Database.getLatestConfessionByUserId(confessionAuthorId);
      if (!confession) {
        return { valid: false, message: '❌ Data confession tidak ditemukan.' };
      }

      return { valid: true, confession };

    } catch (error) {
      console.error('Error in validation:', error);
      return { valid: false, message: '❌ Terjadi kesalahan saat validasi. Silakan coba lagi.' };
    }
  }

  setupCleanup(requestManager);
  console.log('=== Hit Me command initialization complete ===');

  return {
    chatManager,
    revealManager,
    requestManager,
    getActiveChatUsers: () => chatManager.getActiveUsers(),
    getPendingRequests: () => requestManager.getPendingRequests(),
    getActiveSessionCount: () => chatManager.getActiveSessionCount(),
    getPendingRequestCount: () => requestManager.getPendingRequestCount(),
    forceEndSession: async (userId) => await chatManager.forceEndSession(userId),
    clearPendingRequest: (requestId) => requestManager.clearPendingRequest(requestId),
    isUserInChat: (userId) => chatManager.isUserInChat(userId),
    getUserChatInfo: (userId) => chatManager.getUserChatInfo(userId),
    getAllActiveSessions: () => chatManager.getAllActiveSessions(),
    debugActiveUsers: () => chatManager.debugActiveUsers()
  };
}

// ─── Chat Management Handlers ────────────────────────────────────────────────

function setupChatManagementHandlers(bot, chatManager) {
  console.log('Setting up chat management handlers...');

  bot.command('endchat', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    await chatManager.endChatSession(ctx, ctx.from.id);
  });

  bot.action(/^end_chat(?:_\d+)?$/, async (ctx) => {
    await ctx.answerCbQuery();
    await chatManager.endChatSession(ctx, ctx.from.id);
  });

  bot.action('continue_chat', async (ctx) => {
    await ctx.answerCbQuery();
    await ctx.reply(
      '💬 *Chat Anonymous Berlanjut*\n\n' +
      'Ketik pesan untuk melanjutkan percakapan dengan lawan chat kamu.\n\n' +
      '💡 *Perintah yang tersedia:*\n' +
      '• `/reveal` - Minta reveal identitas\n' +
      '• `/endchat` - Akhiri percakapan',
      { parse_mode: 'Markdown' }
    );
  });

  bot.action(/^force_cleanup_(\d+)$/, async (ctx) => {
    try {
      await ctx.answerCbQuery();
      const targetUserId = parseInt(ctx.match[1]);
      const currentUserId = ctx.from.id;

      if (targetUserId !== currentUserId) {
        return ctx.reply('❌ Kamu hanya bisa cleanup session sendiri.');
      }

      const success = await chatManager.forceCleanupUserSession(targetUserId);
      if (success) {
        await ctx.reply(
          '✅ *Session Berhasil Di-cleanup!*\n\n' +
          '🧹 Data chat yang bermasalah telah dibersihkan\n' +
          '💡 Sekarang kamu bisa mencoba hit confession lagi',
          { parse_mode: 'Markdown' }
        );
      } else {
        await ctx.reply('❌ Gagal cleanup session. Silakan coba lagi atau hubungi admin.');
      }
    } catch (error) {
      console.error('Error in force cleanup handler:', error);
      await ctx.reply('❌ Terjadi kesalahan saat cleanup session.');
    }
  });

  console.log('Chat management handlers set up successfully');
}

// ─── Admin Handlers ───────────────────────────────────────────────────────────

function setupAdminHandlers(bot, chatManager, requestManager) {
  console.log('Setting up admin handlers...');

  // ✅ FIX BUG #6: Semua pengecekan admin diganti dari `user.rank !== 'Admin'`
  // (yang selalu gagal karena DB simpan lowercase 'admin') menjadi isAdminUser()
  // yang cek ADMIN_ID dari env — konsisten, tidak bergantung kolom rank di DB.

  bot.command('chatstatus', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    if (!isAdminUser(ctx.from.id)) return ctx.reply('❌ Command ini hanya untuk admin.');

    const activeCount = await chatManager.getActiveSessionCount();
    const pendingCount = await requestManager.getPendingRequestCount();

    let statusMessage = `📊 *Status Anonymous Chat*\n\n`;
    statusMessage += `👥 Active Chat Users: ${activeCount}\n`;
    statusMessage += `⏳ Pending Requests: ${pendingCount}\n\n`;

    if (activeCount > 0) {
      statusMessage += `*Active Sessions:*\n`;
      const activeSessions = await chatManager.getAllActiveSessions();
      activeSessions.forEach(session => {
        statusMessage += `• Session ${session.sessionId}: `;
        session.users.forEach((user, index) => {
          statusMessage += `${user.userId} (${user.role})`;
          if (index < session.users.length - 1) statusMessage += ', ';
        });
        statusMessage += '\n';
      });
    }

    await ctx.reply(statusMessage, { parse_mode: 'Markdown' });
  });

  bot.command('forceend', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    if (!isAdminUser(ctx.from.id)) return ctx.reply('❌ Command ini hanya untuk admin.');

    const args = ctx.message.text.split(' ');
    if (args.length < 2) return ctx.reply('❌ Gunakan: /forceend <user_id>');

    const targetUserId = parseInt(args[1]);
    if (isNaN(targetUserId)) return ctx.reply('❌ User ID harus berupa angka.');

    const success = await chatManager.forceEndSession(targetUserId);
    await ctx.reply(
      success
        ? `✅ Session untuk user ${targetUserId} berhasil diakhiri.`
        : `❌ User ${targetUserId} tidak sedang dalam chat session.`
    );
  });

  bot.command('debugchat', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    if (!isAdminUser(ctx.from.id)) return ctx.reply('❌ Command ini hanya untuk admin.');

    await chatManager.debugActiveUsers();
    await ctx.reply('🔍 Debug info printed to console. Check server logs.');
  });

  bot.command('syncsessions', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    if (!isAdminUser(ctx.from.id)) return ctx.reply('❌ Command ini hanya untuk admin.');

    // Sesi sekarang hanya ada di DB (tidak ada cache memori): cukup tandai sesi tak aktif > 1 jam
    await ctx.reply('🔄 Membersihkan sesi tidak aktif...');
    await ChatManager.cleanupInactiveSessions();
    await ctx.reply('✅ Selesai.');
  });

  bot.command('forceuser', async (ctx) => {
    if (ctx.chat.type !== 'private') return;
    if (!isAdminUser(ctx.from.id)) return ctx.reply('❌ Command ini hanya untuk admin.');

    const args = ctx.message.text.split(' ');
    if (args.length < 2) return ctx.reply('❌ Gunakan: /forceuser <user_id>');

    const targetUserId = parseInt(args[1]);
    if (isNaN(targetUserId)) return ctx.reply('❌ User ID harus berupa angka.');

    const success = await chatManager.forceCleanupUserSession(targetUserId);
    await ctx.reply(
      success
        ? `✅ Force cleanup untuk user ${targetUserId} berhasil.`
        : `❌ Gagal force cleanup untuk user ${targetUserId}.`
    );
  });

  console.log('Admin handlers set up successfully');
}

// ─── Cleanup Interval ─────────────────────────────────────────────────────────

function setupCleanup(requestManager) {
  setInterval(async () => {
    try {
      await requestManager.cleanupExpired();
      await ChatManager.cleanupInactiveSessions();
      console.log('Cleanup job completed successfully.');
    } catch (error) {
      console.error('Error in cleanup job:', error);
    }
  }, 5 * 60 * 1000); // Setiap 5 menit
}

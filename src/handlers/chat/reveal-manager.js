import { Markup } from 'telegraf';
import * as UserRepo from '../../repositories/user.repo.js';

/**
 * Reveal Manager - reveal identitas dua pihak di chat anonim (selalu mutual).
 * Status disimpan di anonymous_chats (reveal_requested_by, revealed_at; migrations/004_add_chat_reveal.sql).
 * Semua teks dikirim tanpa parse_mode: nama/username Telegram bebas karakter Markdown.
 */
export class RevealManager {
  constructor(bot, chatManager) {
    this.bot = bot;
    this.chatManager = chatManager;
  }

  setupHandlers() {
    this.bot.command('reveal', async (ctx) => {
      if (ctx.chat.type !== 'private') return;
      await this.handleRevealRequest(ctx, ctx.from.id);
    });

    this.bot.action(/^reveal_request_(\d+)$/, async (ctx) => {
      await ctx.answerCbQuery();
      await this.handleRevealRequest(ctx, ctx.from.id, parseInt(ctx.match[1]));
    });

    this.bot.action(/^reveal_accept_(\d+)$/, async (ctx) => {
      try {
        await ctx.answerCbQuery();
        await this.acceptRevealRequest(ctx, parseInt(ctx.match[1]));
      } catch (error) {
        console.error('Error in reveal accept:', error);
        await ctx.reply('❌ Terjadi kesalahan saat reveal identitas.').catch(() => {});
      }
    });

    this.bot.action(/^reveal_decline_(\d+)$/, async (ctx) => {
      try {
        await ctx.answerCbQuery();
        await this.declineRevealRequest(ctx, parseInt(ctx.match[1]));
      } catch (error) {
        console.error('Error in reveal decline:', error);
        await ctx.reply('❌ Terjadi kesalahan.').catch(() => {});
      }
    });
  }

  /**
   * Minta reveal. Bila lawan sudah lebih dulu meminta, langsung reveal mutual.
   * @param {number|null} sessionId id dari tombol (null untuk /reveal); harus cocok dengan sesi aktif user
   */
  async handleRevealRequest(ctx, userId, sessionId = null) {
    try {
      const session = await this.chatManager.getActiveSession(userId);
      if (!session) {
        return ctx.reply('❌ Kamu tidak sedang dalam chat anonymous.');
      }
      if (sessionId !== null && Number(session.id) !== Number(sessionId)) {
        return ctx.reply('❌ Chat session tidak aktif.'); // tombol dari sesi lama
      }

      const partnerId = String(session.confessor_id) === String(userId) ? session.hitter_id : session.confessor_id;
      const senderLabel = String(session.confessor_id) === String(userId) ? '👤 Confessor' : '💝 Hitter';

      if (session.revealed_at) {
        return ctx.reply('🎭 Identitas kalian sudah di-reveal sebelumnya.');
      }
      if (session.reveal_requested_by) {
        if (String(session.reveal_requested_by) === String(userId)) {
          return ctx.reply('⏳ Permintaan reveal kamu masih menunggu respon lawan chat.');
        }
        // Lawan sudah meminta lebih dulu: permintaan saling bertemu -> langsung reveal
        return this.acceptRevealRequest(ctx, session.id);
      }

      if (!(await this.chatManager.setRevealRequest(session.id, userId))) {
        return ctx.reply('⏳ Permintaan reveal sedang diproses.');
      }

      try {
        await ctx.telegram.sendMessage(
          partnerId,
          `🎭 Reveal Identity Request\n\n` +
          `${senderLabel} ingin reveal identitas!\n\n` +
          `🤔 Apakah kamu setuju untuk saling reveal identitas?\n\n` +
          `⚠️ Perhatian: setelah reveal, identitas kalian akan terlihat dan chat tetap berlanjut!`,
          Markup.inlineKeyboard([[
            Markup.button.callback('✅ Setuju Reveal', `reveal_accept_${session.id}`),
            Markup.button.callback('❌ Tolak', `reveal_decline_${session.id}`),
          ]])
        );
      } catch (e) {
        console.error('Could not send reveal request:', e.message);
        await this.chatManager.clearRevealRequest(session.id);
        return ctx.reply('❌ Permintaan reveal gagal dikirim ke lawan chat. Coba lagi nanti.');
      }

      await ctx.reply(
        '🎭 Permintaan Reveal Terkirim\n\n' +
        '⏳ Permintaan reveal identitas telah dikirim ke lawan chat.\n' +
        '🔔 Tunggu respon dari mereka.\n\n' +
        '💡 Jika mereka setuju, identitas kalian akan terbuka dan chat berlanjut.'
      );
    } catch (error) {
      console.error('Error in reveal request:', error);
      await ctx.reply('❌ Terjadi kesalahan. Silakan coba lagi.').catch(() => {});
    }
  }

  /** Setujui reveal. Hanya peserta sesi yang BUKAN peminta; klik ganda hanya sekali. */
  async acceptRevealRequest(ctx, sessionId) {
    const reply = (text) => (ctx.callbackQuery ? ctx.editMessageText(text) : ctx.reply(text));
    try {
      const session = await this.chatManager.getSessionById(sessionId);
      if (!session || session.status !== 'active') {
        return reply('❌ Session tidak ditemukan atau tidak aktif.');
      }
      const uid = String(ctx.from.id);
      if (uid !== String(session.confessor_id) && uid !== String(session.hitter_id)) return;

      if (!(await this.chatManager.completeReveal(session.id, ctx.from.id))) {
        return reply(session.revealed_at
          ? '🎭 Identitas sudah di-reveal sebelumnya.'
          : '❌ Permintaan reveal sudah tidak berlaku.');
      }
      await this.performMutualReveal(ctx, session);
    } catch (error) {
      console.error('Error in accept reveal request:', error);
      await reply('❌ Terjadi kesalahan saat memproses reveal.').catch(() => {});
    }
  }

  /** Tolak reveal: permintaan dihapus supaya bisa diminta lagi nanti. */
  async declineRevealRequest(ctx, sessionId) {
    try {
      const session = await this.chatManager.getSessionById(sessionId);
      if (!session || session.status !== 'active') {
        return ctx.editMessageText('❌ Session tidak ditemukan atau tidak aktif.');
      }
      const uid = String(ctx.from.id);
      const isConfessor = uid === String(session.confessor_id);
      if (!isConfessor && uid !== String(session.hitter_id)) return;
      if (!session.reveal_requested_by || session.revealed_at || String(session.reveal_requested_by) === uid) {
        return ctx.editMessageText('❌ Permintaan reveal sudah tidak berlaku.');
      }

      await this.chatManager.clearRevealRequest(session.id);
      const requesterId = session.reveal_requested_by;

      await ctx.telegram.sendMessage(
        requesterId,
        '❌ Reveal Ditolak\n\n' +
        'Permintaan reveal identitas ditolak oleh lawan chat.\n\n' +
        '💬 Chat anonymous akan dilanjutkan tanpa reveal identitas.\n' +
        '🤖 Bot tetap menjadi perantara pesan kalian.\n\n' +
        '💡 Kamu bisa mencoba request reveal lagi nanti.'
      ).catch((e) => console.error('Could not notify requester of decline:', e.message));

      await ctx.editMessageText(
        '❌ Permintaan Reveal Ditolak\n\n' +
        '👋 Kamu telah menolak permintaan reveal identitas.\n' +
        '💬 Chat anonymous akan dilanjutkan tanpa reveal.'
      );
    } catch (error) {
      console.error('Error in decline reveal request:', error);
      await ctx.editMessageText('❌ Terjadi kesalahan.').catch(() => {});
    }
  }

  /** Kirim identitas kedua pihak (status sudah diset di DB oleh completeReveal). */
  async performMutualReveal(ctx, session) {
    try {
      const confessor = (await UserRepo.getUserById(session.confessor_id)) || {};
      const hitter = (await UserRepo.getUserById(session.hitter_id)) || {};

      // Nama dari Telegram; gagal (mis. user menghapus akun) -> pakai data DB
      const nameOf = async (id, dbUser) => {
        try {
          const chat = await ctx.telegram.getChat(id);
          return {
            name: `${chat.first_name || ''}${chat.last_name ? ' ' + chat.last_name : ''}`.trim() || 'Tidak diketahui',
            username: chat.username || dbUser.username || null,
          };
        } catch {
          return { name: 'Tidak diketahui', username: dbUser.username || null };
        }
      };
      const confessorInfo = await nameOf(session.confessor_id, confessor);
      const hitterInfo = await nameOf(session.hitter_id, hitter);

      const card = (title, info, id, u) =>
        `🎭 IDENTITAS REVEALED!\n\n` +
        `${title}:\n` +
        `• Nama: ${info.name}\n` +
        `• Username: ${info.username ? '@' + info.username : 'Tidak ada'}\n` +
        `• ID: ${id}\n` +
        `• Gender: ${u.gender || 'Unknown'}\n` +
        `• Rank: ${u.rank || 'Member'}\n` +
        `• Origin: ${u.origin || 'Unknown'}\n\n` +
        `💬 Chat akan dilanjutkan dengan identitas terbuka!\n` +
        `🤖 Bot tetap menjadi perantara pesan kalian.\n\n` +
        `✉️ Sekarang pesan akan menampilkan username pengirim.`;

      const endChat = Markup.inlineKeyboard([[Markup.button.callback('❌ End Chat', 'end_chat')]]);
      const send = (to, text) =>
        ctx.telegram.sendMessage(to, text, endChat).catch((e) => console.error(`Could not send reveal to ${to}:`, e.message));

      await send(session.confessor_id, card('💝 Hitter Identity', hitterInfo, session.hitter_id, hitter));
      await send(session.hitter_id, card('👤 Confessor Identity', confessorInfo, session.confessor_id, confessor));

      if (ctx.callbackQuery) {
        await ctx.editMessageText(
          '✅ Identitas Berhasil Di-reveal!\n\n' +
          '🎭 Identitas kedua belah pihak telah terbuka\n' +
          '💬 Chat akan dilanjutkan dengan identitas terbuka\n' +
          '🤖 Bot tetap menjadi perantara pesan'
        ).catch(() => {});
      }
      console.log(`Identities revealed for session ${session.id}: ${session.confessor_id} <-> ${session.hitter_id}`);
    } catch (error) {
      console.error('Error in perform mutual reveal:', error);
    }
  }

  /** Status reveal sesi dari anonymous_chats. */
  async checkMutualRevealStatus(sessionId) {
    const session = await this.chatManager.getSessionById(sessionId);
    const revealed = !!session?.revealed_at;
    return { confessorRevealed: revealed, hitterRevealed: revealed, bothRevealed: revealed };
  }
}

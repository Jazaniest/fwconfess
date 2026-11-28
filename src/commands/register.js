import { db } from '../services/db.js'
import { Markup } from 'telegraf'
import { privateChatOnly } from '../middleware/private-chat-only.js';
import { startFlow } from '../utils/flow-state.js';
import * as UserRepo from '../repositories/user.repo.js';
import { canUseReferral, getReferralMinRank, ALL_RANKS_ALLOWED } from '../utils/referral-link.js';

const VALID_GENDERS = ['male', 'female', 'other'];
const MAX_ORIGIN_LENGTH = 100; // = users.origin VARCHAR(100)

/**
 * Pengundang hanya dicatat bila boleh mengajak (rank minimum referral, utils/referral-link.js): link bisa dibuat
 * sendiri dari id siapa pun, jadi pemeriksaan tampilan link saja tidak cukup. Rank minimum "member" = semua
 * boleh, termasuk id yang belum terdaftar (perilaku lama). Gagal membaca DB = kode diabaikan, daftar tetap jalan.
 */
async function eligibleReferrer(referrerId) {
  if (!referrerId) return null;
  if (getReferralMinRank() === ALL_RANKS_ALLOWED) return referrerId;
  try {
    const referrer = await UserRepo.getUserById(referrerId);
    return referrer && (await canUseReferral(referrer.rank)) ? referrerId : null;
  } catch (err) {
    console.error('Gagal memeriksa pengundang referral (kode diabaikan):', err.message);
    return null;
  }
}



/**
 * Handler untuk perintah /register: mendaftarkan user ke DB MySQL
 * @param {Telegraf} bot
 */

export default function registerCommand(bot) {
  bot.command('register', privateChatOnly('Untuk mendaftar, silakan mulai chat pribadi dengan saya.'), async (ctx) => {
    const telegramId = ctx.from.id

    try {
      // Cek apakah user sudah terdaftar
      const [existing] = await db.query(
        'SELECT `telegram_id` FROM `users` WHERE `telegram_id` = ? LIMIT 1',
        [telegramId]
      )

      if (existing.length > 0) {
        return ctx.reply('Kamu sudah terdaftar.')
      }

      // Simpan status sementara di session
      ctx.session ??= {}
      startFlow(ctx, 'register') // membatalkan alur lain (menfess, edit origin, daget)
      ctx.session.registration = {
        telegram_id: telegramId,
      }

      // Kirim pilihan gender
      return ctx.reply(
        'Pilih gender kamu:',
        Markup.inlineKeyboard([
          [Markup.button.callback('Laki-laki', 'gender_male')],
          [Markup.button.callback('Perempuan', 'gender_female')],
          [Markup.button.callback('Lainnya', 'gender_other')],
        ])
      )
    } catch (error) {
      console.error('Error fetching user:', error)
      return ctx.reply('Terjadi kesalahan saat memeriksa data. Coba lagi nanti.')
    }
  })

  bot.action('btn_register', privateChatOnly('Proses registrasi hanya bisa dilakukan di chat pribadi.'), async (ctx) => {
    await ctx.answerCbQuery()
    const telegramId = ctx.from.id

    try {
      // Cek apakah user sudah terdaftar
      const [existing] = await db.query(
        'SELECT `telegram_id` FROM `users` WHERE `telegram_id` = ? LIMIT 1',
        [telegramId]
      )

      if (existing.length > 0) {
        return ctx.reply('Kamu sudah terdaftar.')
      }

      // Simpan status sementara di session
      ctx.session ??= {}
      startFlow(ctx, 'register') // membatalkan alur lain (menfess, edit origin, daget)
      ctx.session.registration = {
        telegram_id: telegramId,
      }

      // Kirim pilihan gender
      return ctx.reply(
        'Pilih gender kamu:',
        Markup.inlineKeyboard([
          [Markup.button.callback('Laki-laki', 'gender_male')],
          [Markup.button.callback('Perempuan', 'gender_female')],
          [Markup.button.callback('Lainnya', 'gender_other')],
        ])
      )
    } catch (error) {
      console.error('Error fetching user:', error)
      return ctx.reply('Terjadi kesalahan saat memeriksa data. Coba lagi nanti.')
    }
  })

  // Handler gender
  bot.action(/^gender_(.+)$/, async (ctx) => {
    const gender = ctx.match[1] // male / female / other

    // Sesi registrasi hilang (bot restart / tombol lama / user sudah terdaftar) atau nilai tak dikenal
    if (!ctx.session?.registration || !VALID_GENDERS.includes(gender)) {
      await ctx.answerCbQuery()
      return ctx.reply('Sesi pendaftaran tidak ditemukan. Ketik /register untuk memulai.')
    }
    ctx.session.registration.gender = gender

    await ctx.answerCbQuery()
    await ctx.editMessageText(`Gender kamu: ${gender}.`)

    // Minta asal
    await ctx.reply('Masukkan kota asal kamu (opsional). Bisa dikosongkan atau ketik `-` jika tidak ingin isi.')
  })

  async function handleRegisterText(ctx, next) {
    if (!ctx.session?.registration?.gender || ctx.session?.registration?.done) {
      return next()
    }

    const originInput = ctx.message.text.trim()
    const origin = originInput === '-' ? null : originInput

    if (origin && origin.length > MAX_ORIGIN_LENGTH) {
      return ctx.reply(`Kota asal terlalu panjang (maksimal ${MAX_ORIGIN_LENGTH} karakter). Coba lagi atau ketik \`-\` untuk dikosongkan.`)
    }

    const { telegram_id, gender } = ctx.session.registration

    try {
      const username = ctx.from.username || null;
      const referrerId = await eligibleReferrer(ctx.session.referrerId); // kode dari /start (session)

      await db.query(
        'INSERT INTO `users` (`telegram_id`, `username`, `gender`, `origin`, `rank`, `referrer_id`, `registered_at`) VALUES (?, ?, ?, ?, ?, ?, NOW())',
        [telegram_id, username, gender, origin, 'member', referrerId]
      );

      ctx.session.registration.done = true;
      delete ctx.session.referrerId; // dipakai sekali (juga bila diabaikan)

      // Reward referral SENGAJA tidak diberikan di sini: baru cair saat pembelian rank pertama
      // (src/routes/payment.js triggerReferralReward -> processReferralRewards).

      return ctx.reply('Pendaftaran berhasil! Kamu dapat mengirim menfess di /start.');
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') {
        // Sudah terdaftar (jalur lain / klik paralel): jangan timpa data lama
        ctx.session.registration.done = true;
        return ctx.reply('Kamu sudah terdaftar.');
      }
      console.error('Error inserting user:', error);
      return ctx.reply('Gagal mendaftar. Silakan coba lagi nanti.');
    }
  }

  return {
    handleRegisterText
  }
}
// A7: emoji rank buatan admin (kolom rank_confession_limits.emoji): formatter, validasi, cache, panel admin.
// Memakai startCommand (panel admin) asli + MySQL test; hanya Telegram yang di-stub.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import startCommand from '../../src/commands/start.js';
import { getRankEmoji, setRankEmojiOverrides, setRankEmojiOverride, formatConfessionMessage } from '../../src/utils/formatters.js';
import { parseRankEmoji, loadRankEmojis, saveRankEmoji } from '../../src/services/rank-emoji.js';
import * as RankLimitRepo from '../../src/repositories/rank_confession_limits.repo.js';
import { getActionLimitByRank } from '../../src/repositories/confession.repo.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { textMessage, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const ADMIN = Number(process.env.ADMIN_ID);
const USER = 4242;
const TABLES = ['users', 'rank_confession_limits', 'bot_config'];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const emojiOf = async (rank) => (await q('SELECT emoji FROM rank_confession_limits WHERE `rank` = ?', [rank]))[0]?.emoji;

function buildBot() {
  const bot = createTestBot();
  startCommand(bot);
  return bot;
}
const click = (bot, data, userId = ADMIN) => sendUpdate(bot, callbackQuery(data, { userId }));
const say = (bot, text, userId = ADMIN) => sendUpdate(bot, textMessage(text, { userId }));
const lastEdit = (bot) => bot.callsTo('editMessageText').at(-1)?.payload;
const lastSent = (bot) => bot.callsTo('sendMessage').at(-1)?.payload;
const datas = (p) => (p?.reply_markup?.inline_keyboard ?? []).flat().map((b) => b.callback_data);

describe('emoji rank', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    setRankEmojiOverrides(new Map());
    await resetDb(TABLES);
    await db.query(
      `INSERT INTO rank_confession_limits (\`rank\`, max_count, is_active, hitme_max_count, showme_max_count, price_coins, price_idr) VALUES
       ('member', 1, 1, 1, 1, 0, 0), ('vip', 5, 1, 5, 5, 20, 20000), ('lama', 9, 0, 9, 9, 10, 10000), ('zeta', 2, 1, 2, 2, 5, 5000)`
    );
    await seedUser({ telegram_id: ADMIN, username: 'admin', rank: 'member' });
    await seedUser({ telegram_id: 201, username: 'pemegang_lama', rank: 'lama' });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    setRankEmojiOverrides(new Map());
    await closeDb();
  });

  describe('getRankEmoji', () => {
    it('rank bawaan memakai emoji bawaan', () => {
      expect(getRankEmoji('gold')).toBe('🥇');
      expect(getRankEmoji('Diamond')).toBe('💎');
    });
    it('tanpa rank -> 👤; rank asing (buatan admin) -> 🏅, bukan 👤', () => {
      expect(getRankEmoji(null)).toBe('👤');
      expect(getRankEmoji(undefined)).toBe('👤');
      expect(getRankEmoji('')).toBe('👤');
      expect(getRankEmoji('member')).toBe('👤');
      expect(getRankEmoji('zeta')).toBe('🏅');
    });
    it('emoji buatan admin menang atas bawaan; tidak peka huruf besar/kecil', () => {
      setRankEmojiOverrides(new Map([['zeta', '🔥'], ['gold', '👑']]));
      expect(getRankEmoji('zeta')).toBe('🔥');
      expect(getRankEmoji('ZETA')).toBe('🔥');
      expect(getRankEmoji('gold')).toBe('👑');
    });
    it('setRankEmojiOverride: setel lalu hapus mengembalikan ke bawaan', () => {
      setRankEmojiOverride('zeta', '🔥');
      expect(getRankEmoji('zeta')).toBe('🔥');
      setRankEmojiOverride('zeta', null);
      expect(getRankEmoji('zeta')).toBe('🏅');
    });
    it('pesan menfess di channel memakai emoji rank buatan admin', () => {
      const user = { rank: 'zeta', username: 'a', gender: 'male', origin: 'Bandung' };
      expect(formatConfessionMessage('halo', user)).toContain('🏅 Rank: *zeta*');
      setRankEmojiOverride('zeta', '🔥');
      expect(formatConfessionMessage('halo', user)).toContain('🔥 Rank: *zeta*');
    });
  });

  describe('parseRankEmoji', () => {
    it.each([['🔥'], ['  🔥 '], ['❤️'], ['👍🏽'], ['👨‍👩‍👧'], ['🇮🇩']])('menerima %j', (i) => {
      expect(parseRankEmoji(i)).not.toBeNull();
    });
    it.each([[''], ['   '], ['a'], ['ab'], ['1'], ['*'], ['🔥🔥'], ['🔥 x'], ['x🔥'], [null], [undefined]])('menolak %j', (i) => {
      expect(parseRankEmoji(i)).toBeNull();
    });
  });

  describe('repo + cache', () => {
    it('setRankEmoji/getRankEmojis: simpan, baca, hapus (NULL)', async () => {
      expect(await RankLimitRepo.setRankEmoji('vip', '⭐')).toBe(true);
      expect((await RankLimitRepo.getRankEmojis()).get('vip')).toBe('⭐');
      expect(await RankLimitRepo.setRankEmoji('vip', null)).toBe(true);
      expect((await RankLimitRepo.getRankEmojis()).has('vip')).toBe(false);
    });
    it('rank tidak ada -> false', async () => {
      expect(await RankLimitRepo.setRankEmoji('tidakada', '⭐')).toBe(false);
      expect(await saveRankEmoji('tidakada', '⭐')).toBe(false);
      expect(getRankEmoji('tidakada')).toBe('🏅');
    });
    it('saveRankEmoji menulis DB dan cache', async () => {
      expect(await saveRankEmoji('zeta', '🔥')).toBe(true);
      expect(await emojiOf('zeta')).toBe('🔥');
      expect(getRankEmoji('zeta')).toBe('🔥');
    });
    it('loadRankEmojis (saat bot start) memuat emoji dari DB; baris kosong diabaikan', async () => {
      await db.query("UPDATE rank_confession_limits SET emoji = '🔥' WHERE `rank` = 'zeta'");
      await db.query("UPDATE rank_confession_limits SET emoji = '' WHERE `rank` = 'vip'");
      await loadRankEmojis();
      expect(getRankEmoji('zeta')).toBe('🔥');
      expect(getRankEmoji('vip')).toBe('⭐'); // bawaan
    });
    it('loadRankEmojis tidak melempar bila DB gagal (mis. kolom belum ada): memakai bawaan', async () => {
      const spy = vi.spyOn(db, 'query').mockRejectedValueOnce(new Error("Unknown column 'emoji'"));
      await expect(loadRankEmojis()).resolves.toBeUndefined();
      spy.mockRestore();
      expect(getRankEmoji('gold')).toBe('🥇');
    });
  });

  describe('panel admin', () => {
    it('layar edit rank menampilkan emoji sekarang dan tombol Ubah Emoji', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_limit_edit_zeta');
      expect(lastEdit(bot).text).toContain('Emoji: 🏅');
      expect(datas(lastEdit(bot))).toContain('admin_rank_emoji_zeta');
    });

    it('alur: Ubah Emoji -> kirim emoji -> tersimpan di DB + cache, tampil di daftar rank', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_emoji_zeta');
      expect(lastEdit(bot).text).toMatch(/Ubah Emoji/);
      await say(bot, '🔥');
      expect(await emojiOf('zeta')).toBe('🔥');
      expect(getRankEmoji('zeta')).toBe('🔥');
      expect(lastSent(bot).text).toContain('🔥');
      expect(datas(lastSent(bot))).toContain('admin_rank_limit_edit_zeta');
      await click(bot, 'admin_rank_management');
      expect(lastEdit(bot).text).toContain('🔥 *zeta*');
      expect(lastEdit(bot).text).toContain('🏅 *vip*'.replace('🏅', '⭐')); // vip: bawaan
    });

    it('input bukan emoji ditolak dan tetap menunggu; lalu emoji sah diterima', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_emoji_zeta');
      for (const bad of ['halo', '🔥🔥', '12']) {
        await say(bot, bad);
        expect(lastSent(bot).text).toMatch(/tepat satu emoji/);
        expect(await emojiOf('zeta')).toBeNull();
      }
      await say(bot, '🌟');
      expect(await emojiOf('zeta')).toBe('🌟');
    });

    it('"-" menghapus emoji buatan (kembali ke bawaan/🏅)', async () => {
      await saveRankEmoji('zeta', '🔥');
      const bot = buildBot();
      await click(bot, 'admin_rank_emoji_zeta');
      await say(bot, '-');
      expect(await emojiOf('zeta')).toBeNull();
      expect(getRankEmoji('zeta')).toBe('🏅');
      expect(lastSent(bot).text).toMatch(/dihapus/);
    });

    it('/cancel membatalkan tanpa mengubah', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_emoji_zeta');
      await say(bot, '/cancel');
      await say(bot, '🔥'); // bukan lagi input emoji
      expect(await emojiOf('zeta')).toBeNull();
    });

    it('rank tidak ada: pesan, tanpa state', async () => {
      const bot = buildBot();
      await click(bot, 'admin_rank_emoji_hantu');
      expect(lastEdit(bot).text).toMatch(/Rank tidak ditemukan/);
      await say(bot, '🔥');
      expect(await q('SELECT COUNT(*) AS n FROM rank_confession_limits WHERE emoji IS NOT NULL')).toEqual([{ n: 0 }]);
    });

    it('bukan admin: tombol dan teks tidak mengubah apa pun', async () => {
      await seedUser({ telegram_id: USER, username: 'biasa', rank: 'member' });
      const bot = buildBot();
      await click(bot, 'admin_rank_emoji_zeta', USER);
      await say(bot, '🔥', USER);
      expect(await emojiOf('zeta')).toBeNull();
    });

    it('menghapus rank membersihkan emoji dari cache', async () => {
      const bot = buildBot();
      await saveRankEmoji('zeta', '🔥');
      await click(bot, 'admin_rank_delete_confirm_zeta');
      expect(await q('SELECT 1 FROM rank_confession_limits WHERE `rank` = ?', ['zeta'])).toHaveLength(0);
      expect(getRankEmoji('zeta')).toBe('🏅');
    });
  });

  describe('rank nonaktif (keputusan A7)', () => {
    it('user yang sudah punya rank nonaktif tetap memakai limit rank itu; rank tidak diubah', async () => {
      expect(await getActionLimitByRank('lama', 'confess')).toBe(9);
      expect(await getActionLimitByRank('lama', 'hitme')).toBe(9);
      expect((await q('SELECT `rank` FROM users WHERE telegram_id = 201'))[0].rank).toBe('lama');
    });
    it('menonaktifkan rank lewat panel tidak mengubah rank user yang memakainya', async () => {
      await seedUser({ telegram_id: 202, username: 'pemegang_vip', rank: 'vip' });
      const bot = buildBot();
      await click(bot, 'admin_rank_toggle_vip');
      expect((await q('SELECT is_active FROM rank_confession_limits WHERE `rank` = ?', ['vip']))[0].is_active).toBe(0);
      expect((await q('SELECT `rank` FROM users WHERE telegram_id = 202'))[0].rank).toBe('vip');
      expect(await getActionLimitByRank('vip', 'confess')).toBe(5);
    });
  });
});

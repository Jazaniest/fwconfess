// Fitur P2: Profil (/profile, btn_profile), edit gender/origin, pengaturan privasi (toggle hide_*) dan
// efeknya pada menfess. Memakai profileCommand asli + MySQL test; hanya Telegram yang di-stub.
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import profileCommand from '../../src/commands/profile.js';
import confessCommand from '../../src/commands/confess.js';
import { configService } from '../../src/services/config.service.js';
import * as UserRepo from '../../src/repositories/user.repo.js';
import { formatConfessionMessage } from '../../src/utils/formatters.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { renderLegacyMarkdown } from '../helpers/telegram-markdown.js';
import { command, textMessage, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const U = 111111;
const ADMIN = Number(process.env.ADMIN_ID);
const CHANNEL = process.env.TARGET_CHANNEL_ID;
const TABLES = [
  'users', 'rank_confession_limits', 'bot_config', 'achievements', 'user_achievements',
  'confessions', 'action_rate_limits', 'leaderboards',
];

const q = async (sql, params = []) => (await db.query(sql, params))[0];
const userRow = async (id = U) => (await q('SELECT * FROM users WHERE telegram_id = ?', [id]))[0];
// Nama saklar persis seperti yang ditulis panel admin (bot & web): feature_referral_enabled. Dulu test ini menulis
// feature_referral_enabled_enabled (ikut salah seperti kodenya), sehingga link referral tidak pernah tampil di
// produksi tanpa ketahuan. Siapa yang boleh mengajak: bot_config referral_min_rank (tingkat = price_idr).
const FLAGS = ['referral'];
const setMinRank = (rank) => configService.set('referral_min_rank', rank);
const setFlag = (name, on) => configService.set(`feature_${name}_enabled`, on ? '1' : '0');

function buildBot(opts = {}) {
  const bot = createTestBot(opts);
  const { handleProfileText } = profileCommand(bot);
  const confess = confessCommand(bot, CHANNEL, {});
  // Sama dengan urutan di src/bot.js: edit origin dulu, lalu menfess pending.
  bot.on('text', handleProfileText);
  bot.on('text', (ctx, next) => (confess.isUserPending(ctx) ? confess.handleConfessText(ctx, next) : next()));
  return bot;
}
const click = (bot, data, userId = U, o = {}) => sendUpdate(bot, callbackQuery(data, { userId, ...o }));
const say = (bot, text, userId = U, o = {}) => sendUpdate(bot, textMessage(text, { userId, ...o }));
const profileCmd = (bot, o = {}) => sendUpdate(bot, command('profile', '', o));
const lastSent = (bot) => bot.callsTo('sendMessage').at(-1)?.payload;
const lastEdit = (bot) => bot.callsTo('editMessageText').at(-1)?.payload;
const nonMember = { responses: { getChatMember: () => ({ status: 'left', user: { id: 1, is_bot: false, first_name: 'T' } }) } };

describe('fitur profil + privasi', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    process.env.ADMIN_ID = '999000';
    await resetDb(TABLES);
    await configService.init();
    for (const f of FLAGS) await setFlag(f, false);
    await setMinRank('member');
    await db.query(
      `INSERT INTO rank_confession_limits (\`rank\`, max_count, is_active, hitme_max_count, showme_max_count, price_idr) VALUES
       ('member', 3, 1, 2, 1, 0), ('vip', 8, 1, 6, 5, 10000), ('gold', 10, 1, 8, 6, 25000), ('platinum', 12, 1, 9, 7, 50000)`
    );
    await seedUser({ telegram_id: U, username: 'lama', gender: 'male', origin: 'Bandung', rank: 'member' });
  });
  afterEach(async () => {
    for (const f of FLAGS) await setFlag(f, false);
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  describe('/profile & btn_profile', () => {
    it('menampilkan data lengkap + limit + tombol', async () => {
      await db.query('UPDATE users SET confession_count = 7 WHERE telegram_id = ?', [U]);
      const bot = buildBot();
      await profileCmd(bot);
      const m = lastSent(bot);
      expect(m.text).toMatch(new RegExp(`User ID: \`${U}\``));
      expect(m.text).toMatch(/Total Menfess: \*7\*/);
      expect(m.text).toMatch(/Status: ✅ Active/);
      expect(m.text).toMatch(/Origin: Bandung/);
      expect(m.text).toMatch(/Gender: male/);
      expect(m.text).toMatch(/Rank: \*member\*/);
      expect(m.text).toMatch(/Menfess: \*3x\*/);
      expect(m.text).toMatch(/Hit Me: \*2x\*/);
      expect(m.text).toMatch(/Show Me: \*1x\*/);
      const data = m.reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(data).toEqual(['edit_profile', 'privacy_settings', 'show_rank_menu', 'back_to_main']);
    });

    it('username dari Telegram disimpan ke DB dan di-escape Markdown', async () => {
      const bot = buildBot();
      await profileCmd(bot, { userId: U, from: { username: 'a_b' } });
      expect(lastSent(bot).text).toContain('@a\\_b');
      expect((await userRow()).username).toBe('a_b');
    });

    it('tanpa username Telegram: "Tidak ada"', async () => {
      const bot = buildBot();
      await profileCmd(bot, { userId: U, from: { username: undefined } });
      expect(lastSent(bot).text).toMatch(/_Tidak ada_/);
    });

    it('origin/gender kosong: "Tidak diisi"; origin berisi karakter Markdown di-escape', async () => {
      await db.query('UPDATE users SET origin = NULL, gender = NULL WHERE telegram_id = ?', [U]);
      const bot = buildBot();
      await profileCmd(bot);
      expect(lastSent(bot).text).toMatch(/Origin: Tidak diisi/);
      expect(lastSent(bot).text).toMatch(/Gender: Tidak diisi/);

      await db.query("UPDATE users SET origin = 'Kota_*[x' WHERE telegram_id = ?", [U]);
      bot.resetCalls();
      await profileCmd(bot);
      expect(lastSent(bot).text).toContain('Origin: Kota\\_\\*\\[x');
    });

    it('achievement ditampilkan (judul di-escape)', async () => {
      await db.query("INSERT INTO achievements (name, title, description, icon) VALUES ('a1', 'Juara_1', 'd', '🏅')");
      await db.query('INSERT INTO user_achievements (user_id, achievement_id) SELECT ?, id FROM achievements', [U]);
      const bot = buildBot();
      await profileCmd(bot);
      expect(lastSent(bot).text).toContain('🏅 Juara\\_1');
    });

    it('user nonaktif: Status Inactive', async () => {
      await db.query('UPDATE users SET is_active = 0 WHERE telegram_id = ?', [U]);
      const bot = buildBot();
      await profileCmd(bot);
      expect(lastSent(bot).text).toMatch(/Status: ❌ Inactive/);
    });

    it('belum terdaftar: pesan + tombol daftar, tanpa error', async () => {
      const bot = buildBot();
      await profileCmd(bot, { userId: 999999 });
      expect(bot.errors).toHaveLength(0);
      expect(lastSent(bot).text).toMatch(/Profile tidak ditemukan/);
      expect(lastSent(bot).reply_markup.inline_keyboard[0][0].callback_data).toBe('btn_register');
      expect(console.error).not.toHaveBeenCalled();
    });

    it('di grup ditolak (data pribadi tidak tampil di grup)', async () => {
      const bot = buildBot();
      await profileCmd(bot, { chatType: 'supergroup' });
      expect(lastSent(bot).text).toMatch(/chat pribadi/);
      expect(lastSent(bot).text).not.toMatch(/User ID/);
    });

    it('btn_profile mengedit pesan yang ada (bukan pesan baru)', async () => {
      const bot = buildBot();
      await click(bot, 'btn_profile');
      expect(lastEdit(bot).text).toMatch(/Profile Anda/);
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
      expect(bot.callsTo('answerCallbackQuery')).toHaveLength(1);
    });

    it('btn_profile di grup ditolak dengan alert', async () => {
      const bot = buildBot();
      await click(bot, 'btn_profile', U, { chatType: 'supergroup', chatId: -1001000000002 });
      const ans = bot.callsTo('answerCallbackQuery');
      expect(ans[0].payload.show_alert).toBe(true);
      expect(bot.callsTo('editMessageText')).toHaveLength(0);
    });

    describe('bagian referral', () => {
      it('fitur nonaktif: tidak ada bagian referral', async () => {
        const bot = buildBot();
        await profileCmd(bot);
        expect(lastSent(bot).text).not.toMatch(/Referral/);
      });

      it('aktif, rank minimum member (semua boleh): link referral berisi user id', async () => {
        await setFlag('referral', true);
        const bot = buildBot();
        await profileCmd(bot);
        // Username bot berisi "_": tanpa escape Telegram menolak pesan ("Can't find end of the entity").
        expect(renderLegacyMarkdown(lastSent(bot).text)).toContain(`https://t.me/test_bot?start=${U}`);
      });

      it('saklar dari panel admin (feature_referral_enabled) langsung berlaku tanpa restart', async () => {
        const bot = buildBot();
        await profileCmd(bot);
        expect(lastSent(bot).text).not.toMatch(/Referral/);
        await configService.set('feature_referral_enabled', '1');
        await profileCmd(bot);
        expect(lastSent(bot).text).toMatch(/Referral/);
      });

      it.each(['member', 'vip'])('rank minimum gold + rank %s: diminta upgrade ke gold, tanpa link', async (rank) => {
        await setFlag('referral', true);
        await setMinRank('gold');
        await db.query('UPDATE users SET `rank` = ? WHERE telegram_id = ?', [rank, U]);
        const bot = buildBot();
        await profileCmd(bot);
        expect(renderLegacyMarkdown(lastSent(bot).text)).toMatch(/khusus rank gold ke atas/);
        expect(lastSent(bot).text).not.toContain('?start=');
      });

      it.each(['gold', 'platinum'])('rank minimum gold + rank %s: link tampil', async (rank) => {
        await setFlag('referral', true);
        await setMinRank('gold');
        await db.query('UPDATE users SET `rank` = ? WHERE telegram_id = ?', [rank, U]);
        const bot = buildBot();
        await profileCmd(bot);
        expect(lastSent(bot).text).toContain(`?start=${U}`);
      });
    });
  });

  describe('edit gender', () => {
    it('edit_profile -> menu; edit_gender -> tiga pilihan + kembali', async () => {
      const bot = buildBot();
      await click(bot, 'edit_profile');
      expect(lastSent(bot).text).toMatch(/Edit Profile/);
      await click(bot, 'edit_gender');
      const data = lastSent(bot).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);
      expect(data).toEqual(['set_gender_male', 'set_gender_female', 'set_gender_other', 'edit_profile']);
    });

    it.each(['male', 'female', 'other'])('set_gender_%s menyimpan ke DB', async (g) => {
      const bot = buildBot();
      await click(bot, `set_gender_${g}`);
      expect((await userRow()).gender).toBe(g);
      expect(lastEdit(bot).text).toMatch(new RegExp(`diubah ke \\*${g}\\*`));
    });

    it('nilai gender di luar daftar ditolak, DB tidak berubah', async () => {
      const bot = buildBot();
      await click(bot, 'set_gender_robot');
      expect((await userRow()).gender).toBe('male');
      expect(lastSent(bot).text).toMatch(/tidak valid/);
    });

    it('belum terdaftar: tidak ada perubahan, ajakan daftar', async () => {
      const bot = buildBot();
      await click(bot, 'set_gender_female', 999999);
      expect(lastSent(bot).text).toMatch(/belum terdaftar/);
      expect(await q('SELECT * FROM users WHERE telegram_id = 999999')).toHaveLength(0);
    });

    it('bukan anggota channel/grup: diminta join, tidak ada perubahan, spinner dihentikan', async () => {
      const bot = buildBot(nonMember);
      await click(bot, 'set_gender_female');
      expect(lastSent(bot).text).toMatch(/harus bergabung/);
      expect((await userRow()).gender).toBe('male');
      expect(bot.callsTo('answerCallbackQuery').length).toBeGreaterThan(0);
    });

    it('admin melewati cek membership', async () => {
      await seedUser({ telegram_id: ADMIN, username: 'adm', gender: 'male' });
      const bot = buildBot(nonMember);
      await click(bot, 'set_gender_female', ADMIN);
      expect((await userRow(ADMIN)).gender).toBe('female');
    });
  });

  describe('edit origin', () => {
    const start = (bot, userId = U) => click(bot, 'edit_origin', userId);

    it('meminta teks lalu menyimpan; balasan teks polos (tanpa parse_mode)', async () => {
      const bot = buildBot();
      await start(bot);
      expect(lastSent(bot).text).toMatch(/Ubah Origin/);
      await say(bot, 'Surabaya');
      expect((await userRow()).origin).toBe('Surabaya');
      expect(lastSent(bot).text).toBe('✅ Origin berhasil diubah ke Surabaya.');
      expect(lastSent(bot).parse_mode).toBeUndefined();
    });

    it('"-" mengosongkan origin', async () => {
      const bot = buildBot();
      await start(bot);
      await say(bot, '-');
      expect((await userRow()).origin).toBeNull();
      expect(lastSent(bot).text).toMatch(/kosong/);
    });

    it('karakter Markdown di origin tidak membuat balasan gagal', async () => {
      const bot = buildBot();
      await start(bot);
      await say(bot, 'Kota_*`[x');
      expect(bot.errors).toHaveLength(0);
      expect((await userRow()).origin).toBe('Kota_*`[x');
    });

    it('spasi di tepi dipangkas', async () => {
      const bot = buildBot();
      await start(bot);
      await say(bot, '   Medan   ');
      expect((await userRow()).origin).toBe('Medan');
    });

    it('101 karakter ditolak dan tetap menunggu; 100 karakter diterima', async () => {
      const bot = buildBot();
      await start(bot);
      await say(bot, 'x'.repeat(101));
      expect((await userRow()).origin).toBe('Bandung');
      expect(lastSent(bot).text).toMatch(/terlalu panjang/);
      await say(bot, 'y'.repeat(100));
      expect((await userRow()).origin).toBe('y'.repeat(100));
    });

    it('teks perintah tak dikenal ("/foo") tidak menjadi origin', async () => {
      const bot = buildBot();
      await start(bot);
      await say(bot, '/foo');
      expect((await userRow()).origin).toBe('Bandung');
    });

    it('teks di grup dari user yang sedang mengedit diabaikan', async () => {
      const bot = buildBot();
      await start(bot);
      await say(bot, 'obrolan grup', U, { chatType: 'supergroup', chatId: -1001000000002 });
      expect((await userRow()).origin).toBe('Bandung');
    });

    it('hanya untuk user yang menekan tombol', async () => {
      await seedUser({ telegram_id: 222222, username: 'lain', origin: 'Medan' });
      const bot = buildBot();
      await start(bot);
      await say(bot, 'Bogor', 222222);
      expect((await userRow(222222)).origin).toBe('Medan');
    });

    it('batal: tidak ada perubahan; teks berikutnya bukan origin', async () => {
      const bot = buildBot();
      await start(bot);
      await click(bot, 'cancel_edit_origin');
      expect(lastEdit(bot).text).toMatch(/dibatalkan/);
      await say(bot, 'Bali');
      expect((await userRow()).origin).toBe('Bandung');
    });

    it('sekali simpan: teks kedua tidak mengubah lagi', async () => {
      const bot = buildBot();
      await start(bot);
      await say(bot, 'Bali');
      await say(bot, 'Lombok');
      expect((await userRow()).origin).toBe('Bali');
    });

    it('belum terdaftar: tidak masuk mode edit', async () => {
      const bot = buildBot();
      await start(bot, 999999);
      expect(lastSent(bot).text).toMatch(/belum terdaftar/);
      bot.resetCalls();
      await say(bot, 'Bali', 999999);
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });
  });

  describe('privasi', () => {
    const menuBtns = (bot) => lastSent(bot).reply_markup.inline_keyboard.flat().map((b) => b.callback_data);

    it('menu menampilkan status & tombol per field', async () => {
      const bot = buildBot();
      await click(bot, 'privacy_settings');
      expect(lastSent(bot).text).toMatch(/Username : 👁 Terlihat/);
      expect(menuBtns(bot)).toEqual(['toggle_hide_username', 'toggle_hide_gender', 'toggle_hide_origin', 'btn_profile']);
    });

    it.each(['username', 'gender', 'origin'])('toggle %s: bolak-balik tersimpan di DB', async (field) => {
      const bot = buildBot();
      await click(bot, `toggle_hide_${field}`);
      expect(Number((await userRow())[`hide_${field}`])).toBe(1);
      expect(lastEdit(bot).text).toMatch(new RegExp(`${field[0].toUpperCase() + field.slice(1)}\\s*: 🙈 Tersembunyi`));
      expect(lastEdit(bot).reply_markup.inline_keyboard.flat()[0].text).toBeDefined();
      await click(bot, `toggle_hide_${field}`);
      expect(Number((await userRow())[`hide_${field}`])).toBe(0);
    });

    it('field lain tidak ikut berubah', async () => {
      const bot = buildBot();
      await click(bot, 'toggle_hide_gender');
      const u = await userRow();
      expect([Number(u.hide_username), Number(u.hide_gender), Number(u.hide_origin)]).toEqual([0, 1, 0]);
    });

    it('label tombol berubah menjadi "Tampilkan" setelah disembunyikan', async () => {
      const bot = buildBot();
      await click(bot, 'toggle_hide_username');
      const labels = lastEdit(bot).reply_markup.inline_keyboard.flat().map((b) => b.text);
      expect(labels[0]).toMatch(/Tampilkan Username/);
    });

    it('terlihat di profil setelah diubah', async () => {
      const bot = buildBot();
      await click(bot, 'toggle_hide_origin');
      bot.resetCalls();
      await profileCmd(bot);
      expect(lastSent(bot).text).toMatch(/Origin\s+: 🙈 Tersembunyi/);
    });

    it('callback field tak dikenal diabaikan', async () => {
      const bot = buildBot();
      await click(bot, 'toggle_hide_rank');
      expect(bot.callsTo('editMessageText')).toHaveLength(0);
    });

    it('belum terdaftar: tidak ada perubahan', async () => {
      const bot = buildBot();
      await click(bot, 'toggle_hide_username', 999999);
      expect(lastSent(bot).text).toMatch(/belum terdaftar/);
    });

    it('bukan anggota: diminta join, tidak berubah', async () => {
      const bot = buildBot(nonMember);
      await click(bot, 'toggle_hide_username');
      expect(Number((await userRow()).hide_username)).toBe(0);
    });

    it('privacy_settings di grup ditolak', async () => {
      const bot = buildBot();
      await click(bot, 'privacy_settings', U, { chatType: 'supergroup', chatId: -1001000000002 });
      expect(bot.callsTo('answerCallbackQuery')[0].payload.show_alert).toBe(true);
      expect(bot.callsTo('sendMessage')).toHaveLength(0);
    });
  });

  describe('efek privasi pada menfess', () => {
    it('formatConfessionMessage menyamarkan field yang disembunyikan', async () => {
      const bot = buildBot();
      await click(bot, 'toggle_hide_username');
      await click(bot, 'toggle_hide_origin');
      const user = await UserRepo.getUserById(U);
      const text = formatConfessionMessage('halo', user);
      expect(text).not.toContain('@lama');
      expect(text).not.toContain('Bandung');
      expect(text).toContain('Gender: *male*');
    });

    it('alur penuh: sembunyikan origin -> menfess terkirim ke channel tanpa origin', async () => {
      const bot = buildBot();
      await click(bot, 'toggle_hide_origin');
      await click(bot, 'btn_confess');
      await say(bot, 'rahasia saya');
      const posted = bot.callsTo('sendMessage').filter((c) => String(c.payload.chat_id) === String(CHANNEL));
      expect(posted).toHaveLength(1);
      expect(posted[0].payload.text).toMatch(/Origin: \*xxxxx\*/);
      expect(posted[0].payload.text).not.toContain('Bandung');
      expect(posted[0].payload.text).toContain('@lama');
    });
  });
});

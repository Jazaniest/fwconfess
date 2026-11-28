// Halaman "Ajak Teman": /ajakteman dan tombol btn_referral di menu utama. MySQL test, Telegram di-stub.
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';
import referralCommand from '../../src/commands/referral.js';
import { configService } from '../../src/services/config.service.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { command, callbackQuery } from '../helpers/updates.js';
import { resetDb, closeDb, db, seedUser } from '../helpers/db.js';

const U = 111111;
const TABLES = ['referral_payouts', 'users', 'referral_rewards', 'bot_config', 'rank_confession_limits'];

function buildBot() {
  const bot = createTestBot();
  referralCommand(bot);
  return bot;
}
const lastSent = (bot) => bot.callsTo('sendMessage').at(-1)?.payload;
const buttons = (m) => (m.reply_markup?.inline_keyboard ?? []).flat();
const open = (bot, userId = U) => sendUpdate(bot, command('ajakteman', '', { userId }));

describe('halaman Ajak Teman', () => {
  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await resetDb(TABLES);
    configService.cache.clear();
    await configService.set('feature_referral_enabled', '1');
    await db.query('INSERT INTO referral_rewards (`level`, `reward_amount`) VALUES (1, 1), (2, 0.5), (3, 0), (4, 0), (5, 0)');
    await db.query(
      "INSERT INTO rank_confession_limits (`rank`, max_count, is_active, price_idr) VALUES ('member', 1, 1, 0), ('silver', 3, 1, 10000), ('gold', 5, 1, 25000), ('diamond', 9, 1, 100000)"
    );
    // Rank minimum bawaan (tanpa baris bot_config) = gold.
    await seedUser({ telegram_id: U, rank: 'gold' });
  });
  afterAll(async () => {
    vi.restoreAllMocks();
    await closeDb();
  });

  it('link berisi id user, hadiah dari pengaturan admin, tombol bagikan + menu utama; teks polos', async () => {
    const bot = buildBot();
    await open(bot);
    const m = lastSent(bot);
    expect(m.parse_mode).toBeUndefined();
    expect(m.text).toContain(`https://t.me/test_bot?start=${U}`);
    expect(m.text).toContain('Teman yang kamu undang langsung: 1 koin');
    expect(m.text).toContain('Tingkat 2');
    expect(m.text).not.toContain('Tingkat 3');
    const share = buttons(m).find((b) => b.url);
    expect(new URL(share.url).searchParams.get('url')).toBe(`https://t.me/test_bot?start=${U}`);
    expect(buttons(m).at(-1).callback_data).toBe('back_to_main');
  });

  it('ringkasan: jumlah teman yang mendaftar lewat link dan total koin referral', async () => {
    await seedUser({ telegram_id: 201, referrer_id: U });
    await seedUser({ telegram_id: 202, referrer_id: U });
    await seedUser({ telegram_id: 203, referrer_id: 999 });
    await db.query('INSERT INTO referral_payouts (recipient_id, new_user_id, level, reward_amount) VALUES (?, 201, 1, 1), (?, 301, 2, 0.5), (999, 203, 1, 1)', [U, U]);
    const bot = buildBot();
    await open(bot);
    expect(lastSent(bot).text).toContain('Teman yang mendaftar lewat link kamu: 2');
    expect(lastSent(bot).text).toContain('Total koin dari ajak teman: 1,5');
  });

  it('tombol menu btn_referral menampilkan halaman yang sama', async () => {
    const bot = buildBot();
    await sendUpdate(bot, callbackQuery('btn_referral'));
    expect(lastSent(bot).text).toMatch(/Ajak Teman/);
    expect(lastSent(bot).text).toContain(`?start=${U}`);
  });

  it('fitur nonaktif: /ajakteman memberi tahu, tombol menjawab alert tanpa pesan', async () => {
    await configService.set('feature_referral_enabled', '0');
    const bot = buildBot();
    await open(bot);
    expect(lastSent(bot).text).toMatch(/tidak aktif/);
    bot.resetCalls();
    await sendUpdate(bot, callbackQuery('btn_referral'));
    expect(bot.callsTo('sendMessage')).toHaveLength(0);
    expect(bot.callsTo('answerCallbackQuery')[0].payload.show_alert).toBe(true);
  });

  it('belum terdaftar: ajakan daftar, tanpa link', async () => {
    const bot = buildBot();
    await open(bot, 999999);
    expect(lastSent(bot).text).toMatch(/belum terdaftar/);
    expect(lastSent(bot).text).not.toContain('?start=');
    expect(buttons(lastSent(bot)).map((b) => b.callback_data)).toContain('btn_register');
  });

  it.each(['member', 'silver'])('rank minimum bawaan gold + rank %s: diminta upgrade (tanpa link)', async (rank) => {
    await db.query('UPDATE users SET `rank` = ? WHERE telegram_id = ?', [rank, U]);
    const bot = buildBot();
    await open(bot);
    expect(lastSent(bot).text).toMatch(/khusus pengguna rank gold ke atas/);
    expect(lastSent(bot).text).not.toContain('?start=');
    expect(buttons(lastSent(bot)).map((b) => b.callback_data)).toContain('show_rank_menu');
  });

  it('rank di atas minimum (diamond) tetap mendapat link', async () => {
    await db.query("UPDATE users SET `rank` = 'diamond' WHERE telegram_id = ?", [U]);
    const bot = buildBot();
    await open(bot);
    expect(lastSent(bot).text).toContain(`?start=${U}`);
  });

  it('admin mengganti rank minimum ke silver: silver langsung boleh, member tidak', async () => {
    await configService.set('referral_min_rank', 'silver');
    await db.query("UPDATE users SET `rank` = 'silver' WHERE telegram_id = ?", [U]);
    const bot = buildBot();
    await open(bot);
    expect(lastSent(bot).text).toContain(`?start=${U}`);
    await db.query("UPDATE users SET `rank` = 'member' WHERE telegram_id = ?", [U]);
    await open(bot);
    expect(lastSent(bot).text).toMatch(/rank silver ke atas/);
  });

  it('di grup ditolak', async () => {
    const bot = buildBot();
    await sendUpdate(bot, command('ajakteman', '', { chatType: 'supergroup' }));
    expect(lastSent(bot).text).toMatch(/chat pribadi/);
  });

  it('error DB: pesan error, tidak melempar', async () => {
    const spy = vi.spyOn(db, 'query').mockRejectedValueOnce(new Error('db mati'));
    const bot = buildBot();
    await open(bot);
    spy.mockRestore();
    expect(bot.errors).toHaveLength(0);
    expect(lastSent(bot).text).toMatch(/kesalahan/);
  });
});

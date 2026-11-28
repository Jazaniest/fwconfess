// Menu mengikuti saklar fitur: tombol /start, daftar perintah Telegram, teks bantuan. Fungsi murni (tanpa DB).
import { describe, it, expect, vi } from 'vitest';
import {
  buildMainMenuKeyboard, buildBotCommands, buildHelpCommandsText, buildHelpChatText,
  isMenuConfigKey, syncBotCommands, ALL_BOT_COMMANDS,
} from '../../src/services/feature-menu.js';
import { renderLegacyMarkdown } from '../helpers/telegram-markdown.js';

const OFF = { rank: false, leaderboard: false, referral: false, watchAd: false, superhit: false };
const ON = { rank: true, leaderboard: true, referral: true, watchAd: true, superhit: true };
const data = (kb) => kb.reply_markup.inline_keyboard.map((row) => row.map((b) => b.callback_data));

describe('buildMainMenuKeyboard', () => {
  it('semua saklar mati: menu dasar + Saldo Koin', () => {
    expect(data(buildMainMenuKeyboard(OFF))).toEqual([
      ['btn_confess'],
      ['btn_profile', 'btn_view'],
      ['btn_daget', 'btn_donasi'],
      ['btn_saldo'],
      ['btn_help'],
    ]);
  });

  it('semua aktif: tombol fitur dua per baris, Bantuan paling bawah', () => {
    expect(data(buildMainMenuKeyboard(ON))).toEqual([
      ['btn_confess'],
      ['btn_profile', 'btn_view'],
      ['btn_daget', 'btn_donasi'],
      ['show_rank_menu', 'btn_saldo'],
      ['btn_leaderboard', 'btn_referral'],
      ['btn_watch_ad'],
      ['btn_help'],
    ]);
  });

  it.each([
    ['rank', 'show_rank_menu'],
    ['leaderboard', 'btn_leaderboard'],
    ['referral', 'btn_referral'],
    ['watchAd', 'btn_watch_ad'],
  ])('saklar %s mengatur tombol %s', (flag, cb) => {
    expect(data(buildMainMenuKeyboard({ ...OFF, [flag]: true })).flat()).toContain(cb);
    expect(data(buildMainMenuKeyboard({ ...ON, [flag]: false })).flat()).not.toContain(cb);
  });
});

describe('buildBotCommands', () => {
  it('saklar mati: perintah fitur itu tidak didaftarkan', () => {
    const names = buildBotCommands(OFF).map((c) => c.command);
    expect(names).toEqual(['start', 'menfess', 'profile', 'saldo', 'daget', 'donasi']);
  });

  it('semua aktif: semua perintah, tanpa properti flag (format setMyCommands)', () => {
    const cmds = buildBotCommands(ON);
    expect(cmds.map((c) => c.command)).toEqual(ALL_BOT_COMMANDS.map((c) => c.command));
    for (const c of cmds) expect(Object.keys(c).sort()).toEqual(['command', 'description']);
  });

  it('aturan Telegram: nama huruf kecil/angka/_ (1-32), deskripsi 1-256', () => {
    for (const c of buildBotCommands(ON)) {
      expect(c.command).toMatch(/^[a-z0-9_]{1,32}$/);
      expect(c.description.length).toBeGreaterThan(0);
      expect(c.description.length).toBeLessThanOrEqual(256);
    }
  });
});

describe('teks bantuan', () => {
  it('Daftar Perintah mengikuti saklar dan valid sebagai Markdown', () => {
    const off = renderLegacyMarkdown(buildHelpCommandsText(OFF));
    expect(off).not.toContain('/leaderboard');
    expect(off).not.toContain('/ajakteman');
    expect(off).toContain('/cancel');
    const on = renderLegacyMarkdown(buildHelpCommandsText(ON));
    expect(on).toContain('/leaderboard');
    expect(on).toContain('/ajakteman');
    expect(on).toContain('/tontoniklan');
  });

  it('Fitur Chat: Super Hit hanya saat aktif', () => {
    expect(renderLegacyMarkdown(buildHelpChatText(OFF))).not.toContain('Super Hit');
    expect(renderLegacyMarkdown(buildHelpChatText(ON))).toContain('Super Hit');
  });
});

describe('isMenuConfigKey', () => {
  it.each([
    ['feature_referral_enabled', true],
    ['feature_watch_ad_enabled', true],
    ['rank_system_enabled', true],
    ['maintenance_mode_enabled', false],
    ['referral_cofounder_reward', false],
  ])('%s -> %s', (key, expected) => {
    expect(isMenuConfigKey(key)).toBe(expected);
  });
});

describe('syncBotCommands', () => {
  it('Telegram gagal: tidak melempar, hasil false', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const telegram = { setMyCommands: vi.fn().mockRejectedValue(new Error('Too Many Requests')) };
    // readMenuFlags membaca DB; DB yang tidak tersedia juga hanya membuat hasil false.
    await expect(syncBotCommands(telegram)).resolves.toBe(false);
    vi.restoreAllMocks();
  });
});

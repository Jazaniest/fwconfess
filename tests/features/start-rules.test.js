// Contoh test: membuktikan infrastruktur (bot palsu, update palsu, blokir HTTP) bekerja.
// Memakai /rules (murni logika, tanpa DB) lewat registrasi asli di src/commands/start.js.
import { describe, it, expect, beforeEach } from 'vitest';
import http from 'node:http';
import startCommand from '../../src/commands/start.js';
import { createTestBot, sendUpdate } from '../helpers/bot.js';
import { command, textMessage, callbackQuery } from '../helpers/updates.js';

describe('infrastruktur test: /rules', () => {
  let bot;

  beforeEach(() => {
    bot = createTestBot();
    startCommand(bot);
  });

  it('membalas /rules dengan sendMessage ke chat yang sama', async () => {
    await sendUpdate(bot, command('rules'));

    const sent = bot.callsTo('sendMessage');
    expect(sent).toHaveLength(1);
    expect(sent[0].payload.chat_id).toBe(111111);
    expect(sent[0].payload.parse_mode).toBe('Markdown');
    expect(sent[0].payload.text.length).toBeGreaterThan(0);
  });

  it('mengabaikan teks biasa dan mencatat answerCallbackQuery dari tombol bantuan', async () => {
    await sendUpdate(bot, textMessage('halo'));
    expect(bot.calls).toHaveLength(0);

    await sendUpdate(bot, callbackQuery('btn_help'));
    const methods = bot.calls.map((c) => c.method);
    expect(methods).toEqual(['answerCallbackQuery', 'editMessageText']);
  });

  it('memblokir request HTTP keluar yang tidak di-mock', async () => {
    const attempt = new Promise((resolve, reject) => {
      http.get('http://example.com/', resolve).on('error', reject);
    });
    await expect(attempt).rejects.toThrow(/Nock: Disallowed net connect/);
  });
});

import { Telegraf, Context, session } from 'telegraf';

export const TEST_BOT_INFO = {
  id: 123456,
  is_bot: true,
  first_name: 'TestBot',
  username: 'test_bot',
  can_join_groups: true,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
};

let fakeMessageId = 5000;

// Jawaban default per method Bot API. Bisa ditimpa lewat opsi `responses`.
// Nilai boleh berupa data, atau fungsi (payload, method) => data | throw Error.
const DEFAULT_RESPONSES = {
  getMe: () => TEST_BOT_INFO,
  getChatMember: (p) => ({
    status: 'member',
    user: { id: p?.user_id ?? 1, is_bot: false, first_name: 'Tester' },
  }),
  sendMessage: (p) => fakeMessage(p),
  sendPhoto: (p) => fakeMessage(p),
  copyMessage: () => ({ message_id: ++fakeMessageId }),
  forwardMessage: (p) => fakeMessage(p),
  editMessageText: (p) => fakeMessage(p),
  editMessageReplyMarkup: (p) => fakeMessage(p),
  answerCallbackQuery: () => true,
  deleteMessage: () => true,
  setMyCommands: () => true,
  setChatMenuButton: () => true,
  setWebhook: () => true,
};

function fakeMessage(p = {}) {
  return {
    message_id: ++fakeMessageId,
    date: Math.floor(Date.now() / 1000),
    chat: { id: p.chat_id ?? 0, type: 'private' },
    from: TEST_BOT_INFO,
    text: p.text,
  };
}

/**
 * Bot Telegraf dengan token dummy. Semua panggilan Bot API dicegat dan dicatat
 * di `bot.calls` ({ method, payload }) - tidak ada request jaringan sama sekali.
 *
 * Telegraf membuat instance Telegram baru per update, jadi stub dipasang lewat
 * contextType kustom (per update) dan juga pada bot.telegram (untuk panggilan
 * di luar update, mis. cron).
 *
 * opts:
 *  - responses: { method: data | (payload, method) => data } timpa default
 *  - session:   pasang middleware session seperti src/bot.js (default true)
 */
export function createTestBot(opts = {}) {
  const calls = [];
  const responses = { ...DEFAULT_RESPONSES, ...(opts.responses ?? {}) };

  const callApi = async (method, payload = {}) => {
    // Salin payload seperti serialisasi jaringan: kode yang memutasi objek setelah panggilan
    // (mis. array keyboard) tidak boleh mengubah catatan panggilan.
    let snapshot = payload;
    try {
      snapshot = structuredClone(payload);
    } catch {
      // payload tak bisa disalin (stream/fungsi): simpan referensi apa adanya
    }
    calls.push({ method, payload: snapshot });
    const handler = responses[method];
    if (handler === undefined) return true; // method tak dikenal: anggap sukses
    return typeof handler === 'function' ? handler(payload, method) : handler;
  };

  class TestContext extends Context {
    constructor(update, telegram, botInfo) {
      telegram.callApi = callApi;
      super(update, telegram, botInfo);
    }
  }

  const bot = new Telegraf(process.env.BOT_TOKEN || '123456:TEST-TOKEN', {
    contextType: TestContext,
  });
  bot.botInfo = TEST_BOT_INFO;
  bot.telegram.callApi = callApi;
  bot.catch((err) => {
    // Biarkan error handler terlihat oleh test lewat bot.errors, bukan hanya console.
    bot.errors.push(err);
  });
  bot.errors = [];
  bot.calls = calls;

  if (opts.session !== false) {
    bot.use(session({ defaultSession: () => ({}) }));
  }

  /** Method tertentu saja, mis. bot.callsTo('sendMessage'). */
  bot.callsTo = (method) => calls.filter((c) => c.method === method);
  bot.resetCalls = () => {
    calls.length = 0;
  };

  return bot;
}

/**
 * Promise yang diselesaikan dari luar: meniru panggilan Telegram yang belum kembali.
 * Dipakai untuk menguji bahwa dua panggilan berjalan BERSAMAAN (yang kedua sudah dikirim saat yang pertama masih tertahan).
 */
export function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

/** Kirim update ke bot lewat bot.handleUpdate(); mengembalikan bot.calls. */
export async function sendUpdate(bot, update) {
  await bot.handleUpdate(update);
  if (bot.errors?.length) {
    throw bot.errors[bot.errors.length - 1];
  }
  return bot.calls;
}

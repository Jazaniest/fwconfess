// Pembuat update Telegram palsu. Semua id bisa di-override lewat opsi.
export const DEFAULT_USER_ID = 111111;
export const DEFAULT_CHAT_ID = 111111; // chat pribadi: id chat = id user

let updateCounter = 0;
let messageCounter = 1000;

function baseFrom(userId, extra = {}) {
  return {
    id: userId,
    is_bot: false,
    first_name: 'Tester',
    username: `tester${userId}`,
    language_code: 'id',
    ...extra,
  };
}

function baseChat(chatId, userId, type) {
  if (type === 'private') {
    return { id: chatId, type, first_name: 'Tester', username: `tester${userId}` };
  }
  return { id: chatId, type, title: 'Test Group' };
}

/** Pesan teks biasa. opts: { userId, chatId, chatType, messageId, entities } */
export function textMessage(text, opts = {}) {
  const userId = opts.userId ?? DEFAULT_USER_ID;
  const chatType = opts.chatType ?? 'private';
  const chatId = opts.chatId ?? (chatType === 'private' ? userId : -1001000000002);
  const message = {
    message_id: opts.messageId ?? ++messageCounter,
    date: Math.floor(Date.now() / 1000),
    from: baseFrom(userId, opts.from),
    chat: baseChat(chatId, userId, chatType),
    text,
  };
  if (opts.entities) message.entities = opts.entities;
  return { update_id: ++updateCounter, message };
}

/** Command, mis. command('start', 'ref123') => "/start ref123" dengan entity bot_command. */
export function command(cmd, args = '', opts = {}) {
  const argText = Array.isArray(args) ? args.join(' ') : String(args ?? '');
  const name = cmd.replace(/^\//, '');
  const text = argText ? `/${name} ${argText}` : `/${name}`;
  return textMessage(text, {
    ...opts,
    entities: [{ type: 'bot_command', offset: 0, length: name.length + 1 }],
  });
}

/**
 * Klik tombol inline. opts: { userId, chatId, messageId, messageText }
 * Pesan asal tombol dianggap dikirim oleh bot.
 */
export function callbackQuery(data, opts = {}) {
  const userId = opts.userId ?? DEFAULT_USER_ID;
  const chatId = opts.chatId ?? userId;
  const chatType = opts.chatType ?? 'private';
  return {
    update_id: ++updateCounter,
    callback_query: {
      id: String(++updateCounter),
      from: baseFrom(userId, opts.from),
      chat_instance: 'test-instance',
      data,
      message: {
        message_id: opts.messageId ?? ++messageCounter,
        date: Math.floor(Date.now() / 1000),
        from: { id: 123456, is_bot: true, first_name: 'TestBot', username: 'test_bot' },
        chat: baseChat(chatId, userId, chatType),
        text: opts.messageText ?? 'pesan bot',
      },
    },
  };
}

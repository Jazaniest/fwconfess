/**
 * Ringkasan update Telegram untuk context log. TIDAK pernah memuat teks pesan (isi menfess/chat anonim):
 * hanya id update, jenis update, jenis chat, dan id pengirim (log hanya bisa dibaca admin).
 */
export function describeUpdateForLog(update) {
  const kind = Object.keys(update ?? {}).find((k) => k !== 'update_id') ?? 'unknown';
  const body = update?.[kind];
  let updateType = kind;
  if (kind === 'message' || kind === 'edited_message') {
    updateType = `${kind}(${typeof body?.text === 'string' ? 'text' : 'other'})`;
  } else if (kind === 'callback_query') {
    updateType = `callback_query(${String(body?.data ?? '').slice(0, 30)})`;
  }
  const chat = body?.chat ?? body?.message?.chat;
  return {
    updateId: update?.update_id,
    updateType,
    chatType: chat?.type,
    userId: body?.from?.id,
  };
}

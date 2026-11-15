/**
 * Pelacak waktu (opsional): aktifkan dengan env BOT_TRACE=1.
 * Mencatat untuk setiap update: jenis, user, total waktu, dan rincian tiap panggilan Telegram
 * (metode + ms) sehingga terlihat apakah lambat berasal dari jaringan ke Telegram atau dari bot sendiri.
 *
 * Contoh baris log:
 *   ⏱️ [TRACE] update 481 message(text) user=111 total=1180ms | telegram 5x=1105ms (sendMessage 231, sendMessage 243, ...) | lainnya 75ms
 * "lainnya" = total dikurangi waktu Telegram yang berurutan (DB, logika bot); angka kecil = bot sehat.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { Telegram } from 'telegraf';

const als = new AsyncLocalStorage();

function describeUpdate(update) {
  const kind = Object.keys(update ?? {}).find((k) => k !== 'update_id') ?? 'unknown';
  const sub = kind === 'message' ? (update.message.text ? 'text' : 'other') : kind === 'callback_query' ? update.callback_query.data : '';
  return sub ? `${kind}(${String(sub).slice(0, 30)})` : kind;
}

/** Bungkus Telegram.prototype.callApi (sekali) agar setiap panggilan tercatat ke konteks update yang sedang berjalan. */
function patchTelegram() {
  const original = Telegram.prototype.callApi;
  if (original.traced) return; // sudah dibungkus
  Telegram.prototype.callApi = async function tracedCallApi(method, payload, ...rest) {
    const store = als.getStore();
    if (!store) return original.call(this, method, payload, ...rest);
    const t0 = performance.now();
    try {
      return await original.call(this, method, payload, ...rest);
    } finally {
      store.calls.push({ method, start: t0, end: performance.now() });
    }
  };
  Telegram.prototype.callApi.traced = true;
}

/** Gabungan interval yang saling tumpang tindih (panggilan paralel tidak dihitung ganda). */
export function mergedMs(calls) {
  const sorted = [...calls].sort((a, b) => a.start - b.start);
  let total = 0;
  let curStart = null;
  let curEnd = null;
  for (const c of sorted) {
    if (curEnd === null || c.start > curEnd) {
      if (curEnd !== null) total += curEnd - curStart;
      curStart = c.start;
      curEnd = c.end;
    } else if (c.end > curEnd) {
      curEnd = c.end;
    }
  }
  if (curEnd !== null) total += curEnd - curStart;
  return total;
}

/**
 * Pasang pelacak pada bot. Harus dipanggil SEBELUM middleware lain (agar total mencakup semuanya).
 * @param {import('telegraf').Telegraf} bot
 * @param {{log?: (line: string) => void}} [opts]
 */
export function enableTrace(bot, { log = (line) => console.log(line) } = {}) {
  patchTelegram();
  bot.use(async (ctx, next) => {
    const store = { calls: [] };
    const t0 = performance.now();
    try {
      return await als.run(store, next);
    } finally {
      const total = performance.now() - t0;
      const tg = mergedMs(store.calls);
      const detail = store.calls.map((c) => `${c.method} ${Math.round(c.end - c.start)}`).join(', ');
      log(
        `⏱️ [TRACE] update ${ctx.update?.update_id} ${describeUpdate(ctx.update)} user=${ctx.from?.id ?? '-'} ` +
        `total=${Math.round(total)}ms | telegram ${store.calls.length}x=${Math.round(tg)}ms` +
        `${detail ? ` (${detail})` : ''} | lainnya ${Math.max(0, Math.round(total - tg))}ms`
      );
    }
  });
  return bot;
}

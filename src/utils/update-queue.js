/**
 * Antrean update per user.
 *
 * MASALAH: polling Telegraf mengambil update dalam batch lalu menunggu SELURUH batch selesai
 * (`await Promise.all(updates.map(handleUpdate))`) sebelum getUpdates berikutnya. Satu handler lambat
 * (mis. menfess = beberapa panggilan Telegram berurutan, ±220 ms masing-masing dari server ini) menahan
 * update SEMUA user. Update milik user yang sama dalam satu batch juga berjalan bersamaan, sehingga sesi
 * (dimuat dari MySQL, disimpan di akhir) bisa saling menimpa.
 *
 * SOLUSI: bungkus `bot.handleUpdate` -> update diantrekan per user (berurutan untuk user yang sama,
 * bersamaan antar user) dan fungsi langsung mengembalikan kontrol ke polling/webhook.
 */

export const DEFAULT_MAX_PENDING_PER_USER = 30;

/** Id user pengirim sebuah update (string), atau null bila update tidak punya pengirim (mis. channel_post). */
export function updateUserKey(update) {
  const carrier =
    update?.message ?? update?.edited_message ?? update?.callback_query ?? update?.inline_query ??
    update?.chosen_inline_result ?? update?.my_chat_member ?? update?.chat_member ??
    update?.shipping_query ?? update?.pre_checkout_query ?? update?.chat_join_request ?? null;
  const id = carrier?.from?.id;
  return id === undefined || id === null ? null : String(id);
}

/**
 * @param {import('telegraf').Telegraf} bot
 * @param {object} [opts]
 * @param {number} [opts.maxPending] batas update menunggu+berjalan per user; kelebihan dibuang
 * @param {(err: Error, update: object) => void} [opts.onError] galat handler yang lolos dari bot.catch
 * @param {(update: object, key: string) => void} [opts.onDrop] update dibuang karena antrean penuh
 * @returns {import('telegraf').Telegraf} bot yang sama; menambah `drainUpdates(timeoutMs)` dan `pendingUpdateCount()`
 */
export function serializeUpdatesPerUser(bot, {
  maxPending = DEFAULT_MAX_PENDING_PER_USER,
  onError = (err, update) => console.error(`❌ Update ${update?.update_id} gagal diproses:`, err?.message ?? err),
  onDrop = (update, key) => console.warn(`⚠️ Antrean user ${key} penuh (${maxPending}), update ${update?.update_id} dibuang.`),
} = {}) {
  if (bot.drainUpdates) return bot; // sudah dibungkus

  const original = bot.handleUpdate.bind(bot);
  const queues = new Map(); // key -> { tail: Promise, pending: number }
  const loose = new Set(); // update tanpa pengirim yang sedang berjalan

  const run = (update) =>
    // webhookResponse sengaja tidak diteruskan: respons HTTP webhook sudah selesai sebelum handler selesai
    Promise.resolve().then(() => original(update)).catch((err) => { onError(err, update); });

  bot.handleUpdate = (update, webhookResponse) => {
    // Mode webhook: jawab Telegram SEKARANG (200), handler berjalan di antrean. Fungsi asli Telegraf yang biasanya
    // menutup respons ini tidak menerimanya (lihat run), jadi tanpa baris ini request Telegram menggantung sampai
    // timeout dan update dikirim ulang terus.
    if (typeof webhookResponse?.end === 'function' && !webhookResponse.writableEnded) webhookResponse.end();
    const key = updateUserKey(update);
    if (key === null) {
      const p = run(update).finally(() => loose.delete(p));
      loose.add(p);
      return Promise.resolve();
    }

    let q = queues.get(key);
    if (!q) {
      q = { tail: Promise.resolve(), pending: 0 };
      queues.set(key, q);
    }
    if (q.pending >= maxPending) {
      onDrop(update, key);
      return Promise.resolve();
    }

    q.pending += 1;
    q.tail = q.tail.then(() => run(update)).finally(() => {
      q.pending -= 1;
      if (q.pending === 0 && queues.get(key) === q) queues.delete(key);
    });
    return Promise.resolve();
  };

  bot.pendingUpdateCount = () => {
    let n = loose.size;
    for (const q of queues.values()) n += q.pending;
    return n;
  };

  /** Tunggu update yang sedang berjalan/antre selesai (saat shutdown). @returns {Promise<boolean>} true bila kosong */
  bot.drainUpdates = async (timeoutMs = 5000) => {
    const all = Promise.allSettled([...queues.values()].map((q) => q.tail).concat([...loose]));
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve('timeout'), timeoutMs); timer.unref?.(); });
    const r = await Promise.race([all.then(() => 'done'), timeout]);
    clearTimeout(timer);
    return r === 'done';
  };

  return bot;
}

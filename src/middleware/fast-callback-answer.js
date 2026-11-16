/**
 * Jawaban callback tanpa opsi (`ctx.answerCbQuery()` atau toast `ctx.answerCbQuery('Memuat...')`) hanya
 * umpan balik UI: mematikan ikon loading di tombol / menampilkan toast sekilas. Handler tidak perlu
 * menunggunya: tiap panggilan Telegram makan satu round-trip jaringan, dan menunggu jawaban itu dulu
 * menambah jeda tersebut ke SETIAP klik tombol sebelum balasan sebenarnya dikirim.
 *
 * Middleware ini membuat `await ctx.answerCbQuery(...)` langsung kembali; permintaannya tetap dikirim dan
 * berjalan bersamaan dengan kerja handler. Update baru dianggap selesai setelah jawaban itu tuntas, jadi
 * antrean per user dan BOT_TRACE tetap akurat.
 *
 * Tidak diubah: jawaban ber-opsi, mis. `{ show_alert: true }` (tetap ditunggu, error tetap naik ke handler).
 * Jawaban tanpa opsi yang gagal (mis. klik lama saat bot mati: "query is too old") hanya dicatat sebagai
 * peringatan; handler tetap memproses kliknya.
 */
export function fastCallbackAnswer() {
  return async (ctx, next) => {
    if (!ctx.callbackQuery) return next();

    const pending = [];
    const original = ctx.answerCbQuery.bind(ctx);
    ctx.answerCbQuery = (text, extra) => {
      if (extra) return original(text, extra);
      pending.push(
        original(text).catch((err) => {
          console.warn('⚠️ Jawaban callback gagal (diabaikan):', err.message);
        })
      );
      return Promise.resolve(true);
    };

    try {
      return await next();
    } finally {
      await Promise.all(pending); // tiap entri sudah punya catch: tidak pernah melempar
    }
  };
}

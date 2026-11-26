/**
 * Penutupan bertahap: hentikan bot (jika berjalan), tutup server HTTP, tutup pool DB, lalu keluar.
 * Setiap langkah ditangkap errornya (satu kegagalan tidak boleh membatalkan sisanya) dan ada batas
 * waktu agar koneksi keep-alive yang menggantung tidak menahan proses selamanya.
 *
 * @param {object} deps
 * @param {() => ({close: Function, closeAllConnections?: Function}|undefined)} deps.getServer
 * @param {() => ({stop: Function}|undefined)} deps.getBot
 * @param {() => Promise<void>} [deps.closeDb]
 * @param {() => Promise<void>} [deps.flushLogs]  simpan antrean log (dijalankan sebelum closeDb)
 * @param {(code: number) => void} [deps.exit]
 * @param {number} [deps.timeoutMs]
 */
export function createGracefulShutdown({ getServer, getBot, closeDb, flushLogs, exit = (c) => process.exit(c), timeoutMs = 10_000 }) {
  let shuttingDown = false;

  return async function gracefulShutdown(signal) {
    if (shuttingDown) return; // sinyal kedua (Ctrl+C dua kali) tidak menjalankan ulang
    shuttingDown = true;
    console.log(`\n${signal} diterima. Menutup server...`);

    const timer = setTimeout(() => {
      console.error('⚠️ Penutupan melewati batas waktu, keluar paksa.');
      exit(1);
    }, timeoutMs);
    timer.unref?.();

    let code = 0;
    const step = async (name, fn) => {
      try {
        await fn();
      } catch (err) {
        code = 1;
        console.error(`❌ Gagal ${name}:`, err?.message ?? err);
      }
    };

    const bot = getBot();
    if (bot) {
      // bot.stop() melempar bila bot tidak sedang berjalan (mis. mode webhook); itu bukan kegagalan.
      await step('menghentikan bot', async () => {
        try {
          bot.stop(signal);
        } catch (err) {
          if (!/not running/i.test(err?.message ?? '')) throw err;
        }
      });
    }

    // Setelah polling berhenti, beri waktu update yang sedang berjalan (menfess setengah terkirim, dst.) untuk selesai
    // SEBELUM server dan pool DB ditutup.
    if (bot?.drainUpdates) {
      await step('menunggu update yang sedang berjalan', async () => {
        const drained = await bot.drainUpdates(5000);
        if (!drained) console.warn('⚠️ Masih ada update yang berjalan setelah 5 detik; ditutup paksa.');
      });
    }

    const server = getServer();
    if (server) {
      await step('menutup server HTTP', () => new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
        server.closeAllConnections?.(); // tutup koneksi keep-alive agar close() selesai
      }));
    }

    // Log yang masih di antrean disimpan selagi pool DB masih terbuka.
    if (flushLogs) await step('menyimpan log', flushLogs);
    if (closeDb) await step('menutup koneksi database', closeDb);

    clearTimeout(timer);
    console.log(code === 0 ? '✅ Server berhasil ditutup.' : '⚠️ Server ditutup dengan kesalahan.');
    exit(code);
  };
}

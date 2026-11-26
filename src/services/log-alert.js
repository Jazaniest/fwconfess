/**
 * Peringatan Telegram ke admin (ADMIN_ID) untuk log `error`/`fatal`, dibatasi agar tidak membanjiri:
 *  - per fingerprint: kejadian pertama dikirim segera, kejadian berikutnya dalam `windowMs` hanya dihitung; kejadian
 *    pertama setelah jendela dikirim dengan "(+N sejak peringatan terakhir)". `fatal` mengabaikan jendela ini.
 *  - global: maksimal `maxPerHour` peringatan per 60 menit; kelebihannya diganti satu pesan pembisuan.
 * Keputusan dibuat di memori (tetap jalan saat DB mati). Pesan TIDAK memuat context (tanpa id user): hanya tingkat,
 * sumber, judul (sudah disamarkan logger), jumlah, dan tautan ke panel web. Kegagalan kirim hanya dicetak ke konsol.
 */
const HOUR_MS = 60 * 60 * 1000;
const ALERT_LEVELS = new Set(['error', 'fatal']);

const clock = new Intl.DateTimeFormat('id-ID', { timeZone: 'Asia/Jakarta', hour: '2-digit', minute: '2-digit', hour12: false });
const hhmm = (ms) => clock.format(new Date(ms)).replace(':', '.');

/**
 * @param {object} opts
 * @param {{sendMessage: Function}} opts.telegram
 * @param {string|number} opts.adminId
 * @param {string} [opts.appUrl]
 */
export function createAlerter({
  telegram, adminId, appUrl = '', enabled = true, now = Date.now, windowMs = 10 * 60 * 1000, maxPerHour = 20, out = console,
}) {
  const perFp = new Map(); // fingerprint -> { lastSentAt, suppressed, total }
  let sentTimes = [];
  let muteNoticeUntil = -Infinity;
  const base = String(appUrl ?? '').replace(/\/+$/, '');

  const warnFail = (err) => {
    try { out.warn(`⚠️ Peringatan log gagal dikirim ke admin: ${err?.message ?? err}`); } catch { /* abaikan */ }
  };
  // Dikirim tanpa ditunggu (pemanggil logger tidak boleh menunggu Telegram); `flush()` menunggunya sebelum proses
  // keluar (fatal/shutdown), agar peringatan terpenting tidak terpotong.
  const pending = new Set();
  const send = (text) => {
    let p;
    try {
      p = Promise.resolve(telegram.sendMessage(adminId, text)).catch(warnFail);
    } catch (err) {
      warnFail(err);
      return;
    }
    pending.add(p);
    p.finally(() => pending.delete(p));
  };

  function notify(entry) {
    if (!enabled || !adminId || !telegram || !ALERT_LEVELS.has(entry?.level) || !entry.fingerprint) return;
    const t = now();
    let st = perFp.get(entry.fingerprint);
    if (!st) {
      st = { lastSentAt: -Infinity, suppressed: 0, total: 0 };
      perFp.set(entry.fingerprint, st);
    }
    st.total += 1;

    if (entry.level !== 'fatal' && t - st.lastSentAt < windowMs) {
      st.suppressed += 1;
      return;
    }

    sentTimes = sentTimes.filter((s) => t - s < HOUR_MS);
    if (sentTimes.length >= maxPerHour) {
      st.suppressed += 1;
      const until = sentTimes[0] + HOUR_MS;
      if (t >= muteNoticeUntil) {
        muteNoticeUntil = until;
        send(`🔕 Peringatan log dibisukan sampai ${hhmm(until)} WIB. Lihat /admin/logs.`);
      }
      return;
    }

    const extra = st.suppressed > 0 ? ` (+${st.suppressed} sejak peringatan terakhir)` : '';
    const head = entry.level === 'fatal' ? `🛑 FATAL · ${entry.source}` : `🔴 ERROR · ${entry.source}`;
    send([
      head,
      // Pesan console lama sering memuat id Telegram ("Gagal kirim DM ke 123..."): tidak dikirim ke Telegram.
      String(entry.title ?? entry.message).replace(/\d{5,}/g, '<id>'),
      `Kejadian: ${st.total}${extra}`,
      `Detail: ${base}/admin/logs/issues/${entry.fingerprint}`,
    ].join('\n'));
    st.lastSentAt = t;
    st.suppressed = 0;
    sentTimes.push(t);
    entry.alerted = true;
  }

  /** Isi jendela dari DB saat start (`app_log_issues.last_alert_at`), agar crash berulang tidak membanjiri. */
  function seed(rows) {
    for (const row of rows ?? []) {
      const at = Number(row.last_alert_at);
      if (!row.fingerprint || !Number.isFinite(at)) continue;
      perFp.set(row.fingerprint, { lastSentAt: at, suppressed: 0, total: 0 });
    }
  }

  /** Masalah ditandai selesai di web: kejadian berikutnya langsung diperingatkan. */
  function clear(fingerprint) {
    perFp.delete(fingerprint);
  }

  /** Tunggu kiriman yang belum selesai, paling lama `timeoutMs`. Tidak pernah melempar. */
  async function flush(timeoutMs = 2000) {
    if (pending.size === 0) return;
    let timer;
    await Promise.race([
      Promise.allSettled([...pending]),
      new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); timer.unref?.(); }),
    ]);
    clearTimeout(timer);
  }

  /** Ganti klien Telegram (mis. dari Telegram(BOT_TOKEN) saat start ke bot.telegram setelah bot dibuat). */
  function setTelegram(next) {
    if (next) telegram = next;
  }

  return { notify, seed, clear, flush, setTelegram };
}

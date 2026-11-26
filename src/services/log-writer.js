/**
 * Antrean tulis log ke DB. `push` sinkron dan murah; pengiriman berkelompok tiap `intervalMs` atau saat antrean
 * mencapai `batchSize`. Antrean dibatasi `maxQueue` (baris terlama dibuang). Kegagalan DB hanya dicetak ke konsol
 * (paling sering sekali per menit) dan TIDAK pernah lewat logger, agar tidak berputar.
 */
import * as LogRepo from '../repositories/log.repo.js';

const SEVERITY = { warn: 1, error: 2, fatal: 3 };
const WARN_EVERY_MS = 60_000;
const MAX_ROWS_PER_INSERT = 500;

/** Kelompokkan entry warn+ per fingerprint menjadi baris app_log_issues. */
export function groupIssues(entries) {
  const groups = new Map();
  for (const e of entries) {
    if (!e.fingerprint) continue;
    let g = groups.get(e.fingerprint);
    if (!g) {
      g = { fingerprint: e.fingerprint, level: e.level, source: e.source, title: e.title ?? e.message, count: 0, firstSeen: e.ts, lastSeen: e.ts, lastStack: null, lastAlertAt: null };
      groups.set(e.fingerprint, g);
    }
    g.count += 1;
    if ((SEVERITY[e.level] ?? 0) > (SEVERITY[g.level] ?? 0)) g.level = e.level;
    if (e.ts < g.firstSeen) g.firstSeen = e.ts;
    if (e.ts >= g.lastSeen) {
      g.lastSeen = e.ts;
      if (e.stack) g.lastStack = e.stack;
    } else if (!g.lastStack && e.stack) {
      g.lastStack = e.stack;
    }
    if (e.alerted && (g.lastAlertAt === null || e.ts > g.lastAlertAt)) g.lastAlertAt = e.ts;
  }
  return [...groups.values()];
}

const toRow = (e) => ({ ts: e.ts, level: e.level, source: e.source, message: e.message, context: e.context ?? null, stack: e.stack ?? null, fingerprint: e.fingerprint ?? null });

/**
 * @param {object} [opts]
 * @param {{insertLogs: Function, upsertIssues: Function}} [opts.repo]
 * @param {{warn: Function}} [opts.out]  konsol (asli) untuk peringatan writer
 */
export function createLogWriter({
  repo = LogRepo, intervalMs = 2000, batchSize = 50, maxQueue = 1000, out = console, now = Date.now,
} = {}) {
  const queue = [];
  const stats = { dropped: 0, get queued() { return queue.length; } };
  let timer = null;
  let inFlight = null;
  let lastWarnAt = -Infinity;
  let lastDropWarnAt = -Infinity;
  let droppedSinceWarn = 0;

  const warnOnce = (msg) => {
    const t = now();
    if (t - lastWarnAt < WARN_EVERY_MS) return;
    lastWarnAt = t;
    try { out.warn(msg); } catch { /* konsol pun gagal: tidak ada lagi yang bisa dilakukan */ }
  };

  async function drain() {
    while (queue.length) {
      const batch = queue.splice(0, MAX_ROWS_PER_INSERT);
      try {
        await repo.insertLogs(batch.map(toRow));
        await repo.upsertIssues(groupIssues(batch));
      } catch (err) {
        warnOnce(`⚠️ Log gagal disimpan ke DB (${batch.length} baris dibuang; sudah tercetak di konsol): ${err?.message ?? err}`);
      }
    }
  }

  function flush() {
    if (!inFlight) {
      inFlight = drain().finally(() => { inFlight = null; });
    }
    return inFlight;
  }

  function push(entry) {
    if (queue.length >= maxQueue) {
      queue.shift();
      stats.dropped += 1;
      droppedSinceWarn += 1;
      const t = now();
      if (t - lastDropWarnAt >= WARN_EVERY_MS) {
        lastDropWarnAt = t;
        try { out.warn(`⚠️ Antrean log penuh (${maxQueue}): ${droppedSinceWarn} baris terlama dibuang.`); } catch { /* abaikan */ }
        droppedSinceWarn = 0;
      }
    }
    queue.push(entry);
    if (!timer) {
      timer = setInterval(() => { flush(); }, intervalMs);
      timer.unref?.();
    }
    if (queue.length >= batchSize && !inFlight) flush();
  }

  async function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    await flush();
  }

  return { push, flush, stop, stats };
}

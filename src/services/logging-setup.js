/**
 * Pemasangan log aktivitas saat bot dijalankan sungguhan (server.js). Tidak dipanggil di test fitur lain, jadi
 * suite lama tetap memakai logger "konsol saja".
 *  - writer DB (app_logs/app_log_issues) + alerter Telegram (error/fatal ke ADMIN_ID)
 *  - pembungkus console.error/console.warn lama -> logger (source 'console'), tetap tercetak seperti biasa
 *  - unhandledRejection -> error (proses tetap jalan); uncaughtException -> fatal, simpan log, exit(1)
 */
import { logger, configureLogger, resetLogger, flushLogs } from './logger.js';
import { createLogWriter } from './log-writer.js';
import { createAlerter } from './log-alert.js';
import util from 'node:util';
import { Telegram } from 'telegraf';
import { firstAppFrame, redactText } from './log-redact.js';
import * as LogRepo from '../repositories/log.repo.js';

const ALERT_WINDOW_MS = 10 * 60 * 1000;
let restoreConsole = null;
let rawOutRef = null;
let capturing = false;

/** Frame aplikasi pemanggil console.* (bukan file ini), untuk membedakan pesan sama dari tempat berbeda. */
function callSite() {
  const stack = new Error().stack ?? '';
  return firstAppFrame(stack.split('\n').filter((l) => !l.includes('logging-setup.js')).join('\n'));
}

/**
 * Bungkus console.error/console.warn. Idempoten. @returns {() => void} pelepas (mengembalikan console asli)
 */
export function installConsoleCapture() {
  if (restoreConsole) return restoreConsole;
  const raw = { log: console.log, warn: console.warn, error: console.error };
  const rawOut = {
    log: (...a) => raw.log.apply(console, a),
    warn: (...a) => raw.warn.apply(console, a),
    error: (...a) => raw.error.apply(console, a),
  };
  rawOutRef = rawOut;
  configureLogger({ out: rawOut }); // logger.* mencetak lewat fungsi asli: tidak tercatat dua kali

  const wrap = (level, original) => function capturedConsole(...args) {
    // Cetakan lama juga disamarkan (token di pesan/stack error Telegram tidak boleh muncul di konsol server).
    let line;
    try {
      line = redactText(util.format(...args));
    } catch {
      line = '[log tidak bisa diformat]';
    }
    original.call(console, line);
    if (capturing) return; // log yang dicetak saat sedang mencatat (mis. peringatan writer) tidak dicatat ulang
    capturing = true;
    try {
      logger.capture(level, args, { source: 'console', callSite: callSite() });
    } finally {
      capturing = false;
    }
  };
  console.error = wrap('error', raw.error);
  console.warn = wrap('warn', raw.warn);

  restoreConsole = () => {
    console.error = raw.error;
    console.warn = raw.warn;
    configureLogger({ out: null });
    restoreConsole = null;
    rawOutRef = null;
  };
  return restoreConsole;
}

/** Konsol asli (sebelum dibungkus), untuk writer/alerter agar pesannya tidak masuk lagi ke logger. */
function rawConsole() {
  return rawOutRef ?? { log: console.log.bind(console), warn: console.warn.bind(console), error: console.error.bind(console) };
}

const installedOn = new WeakSet();

/**
 * @param {object} [opts]
 * @param {NodeJS.EventEmitter} [opts.proc]
 * @param {(code: number) => void} [opts.exit]
 */
export function installProcessHandlers({ proc = process, exit = (code) => process.exit(code) } = {}) {
  if (installedOn.has(proc)) return;
  installedOn.add(proc);
  proc.on('unhandledRejection', (reason) => {
    // Diputuskan pemilik: dicatat sebagai error, bot tetap melayani user lain.
    logger.error('unhandledRejection', { source: 'process', err: reason });
  });
  proc.on('uncaughtException', (err) => {
    // Kondisi proses tidak bisa dipercaya: simpan log (maks 2 dtk) lalu keluar seperti perilaku bawaan Node.
    logger.fatal('uncaughtException', { source: 'process', err });
    flushLogs(2000).finally(() => exit(1));
  });
}

/**
 * Pasang semua. Dipanggil SEBELUM startBot agar kegagalan start pun tersimpan; peringatan Telegram diaktifkan
 * setelah bot ada lewat `attachBot(bot)`.
 * @returns {Promise<{attachBot: (bot: object) => void, writer: object, uninstall: () => Promise<void>}>}
 */
export async function installLogging({ env = process.env, proc = process, exit, out, telegram } = {}) {
  const uninstallConsole = installConsoleCapture();
  const quiet = out ?? rawConsole();
  const writer = createLogWriter({ out: quiet });
  // Alerter dibuat SEKARANG (klien Telegram dari BOT_TOKEN), agar start yang gagal pun diperingatkan;
  // attachBot() memindahkannya ke bot.telegram setelah bot dibuat.
  const client = telegram ?? (env.BOT_TOKEN ? new Telegram(env.BOT_TOKEN) : null);
  const alerter = client
    ? createAlerter({ telegram: client, adminId: env.ADMIN_ID, appUrl: env.APP_URL, enabled: env.LOG_ALERTS !== '0', out: quiet })
    : null;
  configureLogger({ level: env.LOG_LEVEL, sink: writer, alerter });
  installProcessHandlers({ proc, exit });

  try {
    alerter?.seed(await LogRepo.getAlertSeeds(Date.now() - ALERT_WINDOW_MS));
  } catch {
    // tabel belum ada / DB mati: mulai dengan jendela kosong
  }

  return {
    writer,
    attachBot(bot) {
      if (bot?.telegram) alerter?.setTelegram(bot.telegram);
    },
    async uninstall() {
      await writer.stop();
      uninstallConsole();
      resetLogger();
    },
  };
}

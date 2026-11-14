import { Router } from 'express';
import bcrypt from 'bcrypt';
import { db } from '../services/db.js';
import * as UserRepo from '../repositories/user.repo.js';
import * as ConfessionRepo from '../repositories/confession.repo.js';
import * as ReportRepo from '../repositories/report.repo.js';
import * as ChatRepo from '../repositories/chat.repo.js';
import * as ConfigRepo from '../repositories/config.repo.js';
import * as StatsRepo from '../repositories/stats.repo.js';
import * as BanRepo from '../repositories/ban.repo.js';
import { configService } from '../services/config.service.js';
import { FailureLimiter } from '../utils/rate-limiter.js';

const router = Router();

// Brute force login: 5 kegagalan / 15 menit per IP (di belakang proxy, set TRUST_PROXY agar req.ip benar).
export const loginLimiter = new FailureLimiter({ max: 5, windowMs: 15 * 60 * 1000 });
const PER_PAGE = 20;

// --- Navigasi ---
// Broadcast, Blacklist, dan Logs dikeluarkan: view-nya ada tetapi route-nya belum diimplementasikan (404).
// Broadcast dijalankan lewat panel admin di bot Telegram.
const NAV = [
  { url: '/admin', label: 'Dashboard', icon: 'grid-outline' },
  { url: '/admin/users', label: 'Users', icon: 'people-outline' },
  { url: '/admin/confessions', label: 'Confessions', icon: 'chatbox-ellipses-outline' },
  { url: '/admin/reports', label: 'Reports', icon: 'shield-checkmark-outline' },
  { url: '/admin/chat', label: 'Chat Sessions', icon: 'chatbubbles-outline' },
  { url: '/admin/donations', label: 'Donations', icon: 'wallet-outline' },
  { url: '/admin/statistics', label: 'Statistics', icon: 'stats-chart-outline' },
  { url: '/admin/settings', label: 'Settings', icon: 'options-outline' },
];

function activeNav(url) {
  return NAV.map(n => ({ ...n, active: n.url === url }));
}

// --- Middleware Autentikasi ---
function isAuthenticated(req, res, next) {
  if (req.session.adminAuthed) {
    res.locals.admin = { username: req.session.adminUsername };
    return next();
  }
  res.redirect('/admin/login');
}

// --- Helper ---
async function safeQuery(promise, defaultValue, name) {
  try {
    const result = await promise;
    return result === undefined || result === null ? defaultValue : result;
  } catch (error) {
    console.error(`Error in safeQuery for [${name}]:`, error.message);
    return defaultValue;
  }
}

// --- Route Login & Logout ---
router.get('/login', (req, res) => {
    if (req.session.adminAuthed) return res.redirect('/admin');
    res.render('login', { layout: false, error: null });
});

router.post('/login', async (req, res) => {
    const key = req.ip;
    const wait = loginLimiter.retryAfterMs(key);
    if (wait > 0) {
        res.set('Retry-After', String(Math.ceil(wait / 1000)));
        return res.status(429).render('login', { layout: false, error: 'Terlalu banyak percobaan gagal. Coba lagi nanti.' });
    }

    const { username, password } = req.body ?? {};
    const adminUsername = process.env.ADMIN_USERNAME;
    const adminPasswordHash = process.env.ADMIN_PASSWORD_HASH;

    if (!adminUsername || !adminPasswordHash) {
        return res.status(500).render('login', { layout: false, error: 'Server configuration error.' });
    }
    // Form tanpa field / bukan string (bcrypt.compare melempar error -> 500) dihitung sebagai percobaan gagal.
    const wellFormed = typeof username === 'string' && typeof password === 'string' && password.length > 0;
    const isPasswordMatch = wellFormed && await bcrypt.compare(password, adminPasswordHash);
    if (wellFormed && username === adminUsername && isPasswordMatch) {
        loginLimiter.reset(key);
        // Sesi baru setelah login (mencegah session fixation).
        return req.session.regenerate((err) => {
            if (err) return res.status(500).render('login', { layout: false, error: 'Gagal membuat sesi.' });
            req.session.adminAuthed = true;
            req.session.adminUsername = username;
            req.session.save(() => res.redirect('/admin'));
        });
    }
    loginLimiter.recordFailure(key);
    res.status(401).render('login', { layout: false, error: 'Invalid username or password.' });
});

router.get('/logout', (req, res) => {
    req.session.destroy(err => {
        if (err) return res.redirect('/admin');
        res.clearCookie('connect.sid');
        res.redirect('/admin/login');
    });
});

// --- Lindungi semua route di bawah ini ---
router.use(isAuthenticated);

// --- Routes ---
router.get('/', async (req, res) => {
    const [totalUsers, totalConfessions, recentConfessions, recentDonations] = await Promise.all([
        safeQuery(UserRepo.countAllUsers(), 0, 'countAllUsers'),
        safeQuery(ConfessionRepo.getTotalConfessions(), 0, 'getTotalConfessions'),
        safeQuery(db.query('SELECT * FROM confessions ORDER BY created_at DESC LIMIT 5').then(r => r[0]), []),
        safeQuery(db.query('SELECT * FROM donations ORDER BY created_at DESC LIMIT 5').then(r => r[0]), []),
    ]);
    res.render('index', {
        nav: activeNav('/admin'),
        title: 'Dashboard',
        sum: { totalUsers, totalConfessions },
        recentConfessions, recentDonations,
    });
});

router.get('/users', async (req, res) => {
    const page = Math.max(0, parseInt(req.query.page) || 0);
    const offset = page * PER_PAGE;
    const [users, total] = await Promise.all([
        UserRepo.getUsersPaginated(PER_PAGE, offset),
        UserRepo.countAllUsers(),
    ]);
    res.render('users', { nav: activeNav('/admin/users'), title: 'User Management', users, total, page, totalPages: Math.ceil(total / PER_PAGE) });
});

// ... (semua route lainnya direplikasi dari kode asli)
router.get('/confessions', async (req, res) => {
    const page = Math.max(0, parseInt(req.query.page) || 0);
    const offset = page * PER_PAGE;
    const [confessions, [[{ total }]]] = await Promise.all([
        db.query('SELECT * FROM confessions ORDER BY created_at DESC LIMIT ? OFFSET ?', [PER_PAGE, offset]).then(r => r[0]),
        db.query('SELECT COUNT(*) AS total FROM confessions'),
    ]);
    res.render('confessions', { nav: activeNav('/admin/confessions'), title: 'Confessions', confessions, total, page, totalPages: Math.ceil(total / PER_PAGE) });
});

router.get('/reports', async (req, res) => {
    const page = Math.max(0, parseInt(req.query.page) || 0);
    const offset = page * PER_PAGE;
    const [reports, stats] = await Promise.all([
        ReportRepo.getReportsPaginated(null, PER_PAGE, offset),
        ReportRepo.getReportStats(),
    ]);
    res.render('reports', { nav: activeNav('/admin/reports'), title: 'Reports', reports, stats, page, totalPages: Math.ceil(stats.total / PER_PAGE) });
});

router.get('/chat', async (req, res) => {
    const page = Math.max(0, parseInt(req.query.page) || 0);
    const offset = page * PER_PAGE;
    // Chat anonim ada di anonymous_chats (chat_sessions = tabel lama yang sudah tidak ditulis).
    const total = await safeQuery(StatsRepo.countAnonymousChats(), 0, 'chat count');
    const sessions = await safeQuery(StatsRepo.listAnonymousChats(PER_PAGE, offset), [], 'chat list');
    res.render('chat', { nav: activeNav('/admin/chat'), title: 'Chat Sessions', sessions, total, page, totalPages: Math.ceil(total / PER_PAGE) });
});

router.get('/donations', async (req, res) => {
    const page = Math.max(0, parseInt(req.query.page) || 0);
    const offset = page * PER_PAGE;
    const totalCount = await safeQuery(ConfigRepo.getTotalDonationCount(), 0);
    const rows = await safeQuery(db.query('SELECT * FROM donations ORDER BY created_at DESC LIMIT ? OFFSET ?', [PER_PAGE, offset]).then(r => r[0]), []);
    res.render('donations', { nav: activeNav('/admin/donations'), title: 'Donations', donations: rows, total: totalCount, page, totalPages: Math.ceil(totalCount / PER_PAGE) });
});

router.get('/statistics', async (req, res) => {
    const [totalUsers, totalConfessions, bannedUsers, reportsCount, chatStats, totalDonations, activeDaget, newUsers, reportStats] = await Promise.all([
        safeQuery(UserRepo.countAllUsers(), 0),
        safeQuery(ConfessionRepo.getTotalConfessions(), 0),
        safeQuery(UserRepo.getBannedUsersCount(), 0),
        safeQuery(ReportRepo.getTotalReports(), 0),
        safeQuery(ChatRepo.getSessionStats(), { active: 0, messages: 0 }),
        safeQuery(ConfigRepo.getTotalDonations(), 0),
        safeQuery(db.query("SELECT COUNT(*) AS total FROM dagetan WHERE status = 'waiting'").then(r => r[0][0].total), 0, 'daget'),
        safeQuery(UserRepo.countNewUsers(), { day1: 0 }),
        safeQuery(ReportRepo.getReportStats(), { pending: 0 }),
    ]);
    res.render('statistics', {
        nav: activeNav('/admin/statistics'),
        title: 'Statistics',
        stats: { totalUsers, totalConfessions, bannedUsers, reportsCount, activeChatSessions: chatStats.active, totalMessages: chatStats.messages, totalDonations, activeDaget, newUsersToday: newUsers.day1, pendingReports: reportStats.pending },
    });
});

// Saklar fitur yang boleh diubah dari web (daftar tetap: form tidak boleh menulis key bot_config sembarang).
export const WEB_FEATURE_KEYS = [
    'feature_leaderboard_enabled', 'feature_achievements_enabled',
    'feature_superhit_enabled', 'feature_rank_purchase_enabled', 'feature_tagging_enabled',
    'feature_referral_enabled', 'feature_referral_rank_restriction_enabled', 'feature_watch_ad_enabled',
];
export const MAINTENANCE_MESSAGE_MAX = 500;

router.get('/settings', async (req, res) => {
    const stored = await ConfigRepo.getConfigs(['maintenance_mode_enabled', 'maintenance_mode_message', ...WEB_FEATURE_KEYS]);
    // Saklar yang belum punya baris di bot_config tetap tampil (nonaktif), agar bisa dinyalakan dari web.
    const configs = { ...Object.fromEntries(WEB_FEATURE_KEYS.map(k => [k, '0'])), ...stored };
    res.render('settings', {
        nav: activeNav('/admin/settings'),
        title: 'Bot Settings',
        configs
    });
});

router.post('/settings', async (req, res) => {
    try {
        const body = req.body ?? {};
        // Pesan hanya diubah bila dikirim sebagai teks (field hilang / bukan string = tidak diubah, bukan 500).
        if (typeof body.maintenance_mode_message === 'string') {
            await configService.set('maintenance_mode_message', body.maintenance_mode_message.trim().slice(0, MAINTENANCE_MESSAGE_MAX));
        }
        await configService.set('maintenance_mode_enabled', body.maintenance_mode_enabled ? '1' : '0');
        // all_features[] = saklar yang ada di form; yang tidak dicentang tidak terkirim -> dimatikan.
        const submitted = [].concat(body.all_features ?? []);
        for (const key of WEB_FEATURE_KEYS) {
            if (submitted.includes(key)) await configService.set(key, body[key] ? '1' : '0');
        }
        res.redirect('/admin/settings');
    } catch (error) {
        console.error('Error updating settings:', error);
        res.status(500).send('Gagal menyimpan pengaturan.');
    }
});

// ... (sisa POST routes)
router.post('/users/:telegram_id/suspend', async (req, res) => {
    const { telegram_id } = req.params;
    if (!/^\d+$/.test(telegram_id)) return res.status(400).send('telegram_id tidak valid.');
    try {
        // User tidak dikenal: jangan membuat baris ban yatim.
        if (!(await UserRepo.getUserById(telegram_id))) return res.status(404).send('User tidak ditemukan.');
        await BanRepo.banUser(telegram_id);
        res.redirect('/admin/users');
    } catch (error) {
        console.error('Error suspending user:', error);
        res.status(500).send('Gagal suspend user.');
    }
});
router.post('/users/:telegram_id/activate', async (req, res) => {
    const { telegram_id } = req.params;
    if (!/^\d+$/.test(telegram_id)) return res.status(400).send('telegram_id tidak valid.');
    try {
        if (!(await UserRepo.getUserById(telegram_id))) return res.status(404).send('User tidak ditemukan.');
        await BanRepo.unbanUser(telegram_id);
        res.redirect('/admin/users');
    } catch (error) {
        console.error('Error activating user:', error);
        res.status(500).send('Gagal mengaktifkan user.');
    }
});
// ...etc

export default router;

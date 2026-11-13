import { Router } from 'express';
import bcrypt from 'bcrypt';
import { db } from '../services/db.js';
import * as UserRepo from '../repositories/user.repo.js';
import * as ConfessionRepo from '../repositories/confession.repo.js';
import * as ReportRepo from '../repositories/report.repo.js';
import * as ChatRepo from '../repositories/chat.repo.js';
import * as ConfigRepo from '../repositories/config.repo.js';
import * as BanRepo from '../repositories/ban.repo.js';
import { configService } from '../services/config.service.js';

const router = Router();
const PER_PAGE = 20;

// --- Navigasi ---
const NAV = [
  { url: '/admin', label: 'Dashboard', icon: 'grid-outline' },
  { url: '/admin/users', label: 'Users', icon: 'people-outline' },
  { url: '/admin/confessions', label: 'Confessions', icon: 'chatbox-ellipses-outline' },
  { url: '/admin/reports', label: 'Reports', icon: 'shield-checkmark-outline' },
  { url: '/admin/chat', label: 'Chat Sessions', icon: 'chatbubbles-outline' },
  { url: '/admin/donations', label: 'Donations', icon: 'wallet-outline' },
  { url: '/admin/statistics', label: 'Statistics', icon: 'stats-chart-outline' },
  { url: '/admin/broadcast', label: 'Broadcast', icon: 'megaphone-outline' },
  { url: '/admin/blacklist', label: 'Blacklist', icon: 'ban-outline' },
  { url: '/admin/logs', label: 'Logs', icon: 'document-text-outline' },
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
    const { username, password } = req.body;
    const adminUsername = process.env.ADMIN_USERNAME;
    const adminPasswordHash = process.env.ADMIN_PASSWORD_HASH;

    if (!adminUsername || !adminPasswordHash) {
        return res.status(500).render('login', { layout: false, error: 'Server configuration error.' });
    }
    const isPasswordMatch = await bcrypt.compare(password, adminPasswordHash);
    if (username === adminUsername && isPasswordMatch) {
        req.session.adminAuthed = true;
        req.session.adminUsername = username;
        return res.redirect('/admin');
    }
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
    const totalResult = await safeQuery(db.query('SELECT COUNT(*) AS total FROM chat_sessions'), [{ total: 0 }]);
    const total = totalResult[0]?.total || 0;
    const sessions = await safeQuery(db.query('SELECT * FROM chat_sessions ORDER BY created_at DESC LIMIT ? OFFSET ?', [PER_PAGE, offset]).then(r => r[0]), []);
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
        safeQuery(db.query("SELECT COUNT(*) AS total FROM dagetan WHERE status = 'waiting'").then(r => r[0][0].total), 0),
        safeQuery(UserRepo.countNewUsers(), { day1: 0 }),
        safeQuery(ReportRepo.getReportStats(), { pending: 0 }),
    ]);
    res.render('statistics', {
        nav: activeNav('/admin/statistics'),
        title: 'Statistics',
        stats: { totalUsers, totalConfessions, bannedUsers, reportsCount, activeChatSessions: chatStats.active, totalMessages: chatStats.messages, totalDonations, activeDaget, newUsersToday: newUsers.day1, pendingReports: reportStats.pending },
    });
});

router.get('/settings', async (req, res) => {
    const keys = [
        'maintenance_mode_enabled', 'maintenance_mode_message',
        'feature_leaderboard_enabled', 'feature_achievements_enabled',
        'feature_superhit_enabled', 'feature_rank_purchase_enabled', 'feature_tagging_enabled',
        'feature_referral_enabled', 'feature_referral_rank_restriction_enabled'
    ];
    const configs = await ConfigRepo.getConfigs(keys);
    res.render('settings', {
        nav: activeNav('/admin/settings'),
        title: 'Bot Settings',
        configs
    });
});

router.post('/settings', async (req, res) => {
    try {
        const { maintenance_mode_message, all_features } = req.body;
        await configService.set('maintenance_mode_message', maintenance_mode_message);
        const maintenanceEnabled = req.body.maintenance_mode_enabled ? '1' : '0';
        await configService.set('maintenance_mode_enabled', maintenanceEnabled);
        if (all_features && Array.isArray(all_features)) {
            for (const key of all_features) {
                const isEnabled = req.body[key] ? '1' : '0';
                await configService.set(key, isEnabled);
            }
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
        await BanRepo.unbanUser(telegram_id);
        res.redirect('/admin/users');
    } catch (error) {
        console.error('Error activating user:', error);
        res.status(500).send('Gagal mengaktifkan user.');
    }
});
// ...etc

export default router;

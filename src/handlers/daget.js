import { Markup } from 'telegraf';
import {
    dbCreateDaget,
    dbGetDagetById,
    dbGetActiveDagetan,
    dbMarkDagetCancelled,
    dbDrawDaget,
    dbGetEligibleUsers,
    dbGetSelectableRanks,
} from '../repositories/daget.repo.js';
// Semua pesan di file ini memakai parse_mode 'Markdown' (gaya lama): teks di luar entitas -> escLegacyMd,
// teks di dalam *tebal* -> inBoldLegacyMd (aturannya dijelaskan di utils/formatters.js).
import { ALL_RANKS, formatDate, escLegacyMd, inBoldLegacyMd } from '../utils/formatters.js';
import { isAdmin } from '../middleware/admin-auth.js';
import { startFlow } from '../utils/flow-state.js';

/** Fisher-Yates shuffle */
function shuffle(arr) {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
}

/**
 * Parse string tanggal format DD/MM/YYYY HH:MM sebagai waktu WIB (UTC+7), apa pun zona waktu server.
 * Mengembalikan Date atau null jika tidak valid (termasuk tanggal yang tidak ada, mis. 31/02).
 */
export function parseDrawTime(str) {
    const match = String(str).trim().match(/^(\d{2})\/(\d{2})\/(\d{4})\s+(\d{2}):(\d{2})$/);
    if (!match) return null;
    const [, dd, mm, yyyy, hh, min] = match;
    const date = new Date(`${yyyy}-${mm}-${dd}T${hh}:${min}:00+07:00`);
    if (isNaN(date.getTime())) return null;
    // Tolak tanggal yang "bergeser" (31/02 -> 03/03): bandingkan kembali dengan tampilan WIB.
    const back = new Date(date.getTime() + 7 * 3600 * 1000).toISOString();
    if (back.slice(0, 16) !== `${yyyy}-${mm}-${dd}T${hh}:${min}`) return null;
    return date;
}

/** setTimeout memakai integer 32-bit: delay lebih dari ini langsung berjalan (~24,8 hari). */
const MAX_TIMEOUT_MS = 2 ** 31 - 1;
const MIN_LEAD_MS = 60_000; // undian minimal 1 menit dari sekarang

const scheduledTimers = new Map();

/** Label rank: "Semua rank" bila semua rank yang tersedia dipilih. */
function rankLabel(ranks, available = ALL_RANKS) {
    return available.length > 0 && available.every(r => ranks.includes(r)) ? 'Semua rank' : ranks.join(', ');
}

/** Baris hadiah untuk pesan (kosong untuk daget lama yang belum punya hadiah). */
function prizeLine(prize) {
    return prize ? `💰 Hadiah: *${inBoldLegacyMd(prize)}*\n` : '';
}

function parseRanks(raw) {
    try {
        const v = JSON.parse(raw);
        return Array.isArray(v) ? v : [];
    } catch {
        return [];
    }
}

async function executeDraw(bot, channelId, discussionGroupId, dagetId) {
    try {
        const daget = await dbGetDagetById(dagetId);
        if (!daget || daget.status !== 'waiting') return;

        const ranks = parseRanks(daget.ranks);
        const pool = await dbGetEligibleUsers(ranks);

        // Tidak ada peserta → batalkan
        if (pool.length === 0) {
            if (!(await dbMarkDagetCancelled(dagetId))) return; // sudah diproses pihak lain
            scheduledTimers.delete(dagetId);
            await bot.telegram.sendMessage(
                channelId,
                `🎲 *Daget "${inBoldLegacyMd(daget.title)}" Dibatalkan*\n\nTidak ada peserta yang memenuhi syarat rank.`,
                { parse_mode: 'Markdown' }
            ).catch(() => { });
            return;
        }

        const winners = shuffle(pool).slice(0, Math.min(daget.winner_count, pool.length));

        // Klaim + simpan pemenang atomik: hanya satu pemicu yang menang.
        if (!(await dbDrawDaget(dagetId, winners))) return;
        scheduledTimers.delete(dagetId);

        // Pesan pengumuman ke channel
        const winnerLines = winners.map((w, i) => {
            const mention = w.username ? `@${w.username}` : `ID: ${w.telegram_id}`;
            return `${i + 1}. ${escLegacyMd(mention)}`;
        }).join('\n');

        const adminHandle = process.env.ADMIN_USERNAME ? `@${String(process.env.ADMIN_USERNAME).replace(/^@/, '')}` : 'admin';

        const channelMsg =
            `🎉 *Pengumuman Pemenang Daget!*\n\n` +
            `🎁 *${inBoldLegacyMd(daget.title)}*\n` +
            prizeLine(daget.prize) +
            `👥 Rank peserta: ${escLegacyMd(rankLabel(ranks, await dbGetSelectableRanks()))}\n` +
            `🏆 Jumlah pemenang: ${winners.length}\n\n` +
            `🥳 *Pemenang:*\n${winnerLines}\n\n` +
            `_Selamat! Segera hubungi admin untuk klaim hadiah._`;

        await bot.telegram.sendMessage(channelId, channelMsg, { parse_mode: 'Markdown' }).catch(() => { });

        // Notifikasi private ke masing-masing pemenang
        for (const w of winners) {
            await bot.telegram.sendMessage(
                w.telegram_id,
                `🎉 *Selamat, kamu menang Daget!*\n\n` +
                `🎁 *${inBoldLegacyMd(daget.title)}*\n` +
                prizeLine(daget.prize) + `\n` +
                `Kamu terpilih sebagai pemenang.\n` +
                `Segera hubungi admin ${escLegacyMd(adminHandle)} untuk klaim hadiahmu!`,
                { parse_mode: 'Markdown' }
            ).catch(() => { });
        }

        console.log(`✅ [DAGET] ID ${dagetId} selesai. Pemenang: ${winners.length}`);
    } catch (err) {
        console.error(`❌ [DAGET] Error undian ID ${dagetId}:`, err);
    }
}

function scheduleDraw(bot, channelId, discussionGroupId, dagetId, drawAt) {
    if (scheduledTimers.has(dagetId)) {
        clearTimeout(scheduledTimers.get(dagetId));
        scheduledTimers.delete(dagetId);
    }
    const delay = new Date(drawAt).getTime() - Date.now();
    if (delay <= 0) {
        executeDraw(bot, channelId, discussionGroupId, dagetId);
        return;
    }
    // Delay panjang dipecah: timer tidur paling lama MAX_TIMEOUT_MS lalu menghitung ulang sisa waktunya.
    const timer = setTimeout(() => {
        scheduledTimers.delete(dagetId);
        scheduleDraw(bot, channelId, discussionGroupId, dagetId, drawAt);
    }, Math.min(delay, MAX_TIMEOUT_MS));
    scheduledTimers.set(dagetId, timer);
}

async function syncScheduler(bot, channelId, discussionGroupId) {
    const dagetan = await dbGetActiveDagetan();
    for (const d of dagetan) {
        scheduleDraw(bot, channelId, discussionGroupId, d.id, d.draw_at);
    }
    console.log(`📅 [DAGET] ${dagetan.length} daget disinkronisasi ke scheduler.`);
}

// ─── Keyboard ─────────────────────────────────────────────────────────────────

/** Keyboard toggle rank dengan checkbox visual */
function buildRankKeyboard(available, selectedRanks = []) {
    const rows = [];

    const allSelected = available.every(r => selectedRanks.includes(r));
    rows.push([Markup.button.callback(allSelected ? '✅ Semua Rank (klik untuk batal semua)' : '☑️ Pilih Semua Rank', 'daget_rank_all')]);
    for (let i = 0; i < available.length; i += 2) {
        const row = [];
        for (let j = i; j < Math.min(i + 2, available.length); j++) {
            const r = available[j];
            const label = `${selectedRanks.includes(r) ? '✅' : '⬜'} ${r.charAt(0).toUpperCase() + r.slice(1)}`;
            row.push(Markup.button.callback(label, `daget_rank_${r}`));
        }
        rows.push(row);
    }
    rows.push([Markup.button.callback('❌ Batal', 'daget_cancel'), Markup.button.callback('➡️ Lanjut', 'daget_rank_confirm')]);
    return Markup.inlineKeyboard(rows);
}

const cancelKeyboard = () => Markup.inlineKeyboard([[Markup.button.callback('❌ Batal', 'daget_cancel')]]).reply_markup;
const homeKeyboard = () => Markup.inlineKeyboard([[Markup.button.callback('🏠 Menu Utama', 'back_to_main')]]).reply_markup;

// ─── Session helpers ──────────────────────────────────────────────────────────

async function initSession(ctx) {
    if (!ctx.session) ctx.session = {};
    let available = await dbGetSelectableRanks();
    if (available.length === 0) available = [...ALL_RANKS]; // tabel rank kosong: daftar bawaan
    startFlow(ctx, 'daget'); // membatalkan alur lain (menfess, edit origin, registrasi)
    ctx.session.daget = { step: 'title', ranks: [], available };
}

function clearSession(ctx) {
    if (ctx.session) delete ctx.session.daget;
}

// ─── Tampilan daftar daget aktif ──────────────────────────────────────────────

async function showDagetList(ctx) {
    const dagetan = await dbGetActiveDagetan();
    // Hanya admin yang boleh membuat daget; user lain hanya melihat daftar.
    const rows = [[Markup.button.callback('🏠 Menu Utama', 'back_to_main')]];
    if (isAdmin(ctx.from.id)) rows.unshift([Markup.button.callback('➕ Buat Daget Baru', 'daget_create')]);
    // Admin bisa membatalkan daget yang masih menunggu undian.
    if (isAdmin(ctx.from.id)) {
        dagetan.forEach((d, i) => rows.splice(rows.length - 1, 0, [Markup.button.callback(`🛑 Batalkan #${i + 1}`, `daget_stop_${d.id}`)]));
    }
    const createKb = Markup.inlineKeyboard(rows);

    if (dagetan.length === 0) {
        return ctx.reply('📭 Tidak ada daget yang sedang aktif saat ini.', createKb);
    }

    const available = await dbGetSelectableRanks();
    let text = `🎲 *Daget Aktif (${dagetan.length})*\n\n`;
    dagetan.forEach((d, i) => {
        const ranks = parseRanks(d.ranks);
        text += `*${i + 1}. ${inBoldLegacyMd(d.title)}*\n` + prizeLine(d.prize) + `⏰ Undian: ${formatDate(d.draw_at)}\n` + `🏆 Pemenang: ${d.winner_count} orang\n` + `👥 Rank: ${escLegacyMd(rankLabel(ranks, available))}\n\n`;
    });
    await ctx.reply(text, { parse_mode: 'Markdown', reply_markup: createKb.reply_markup });
}

// ─── Main export ──────────────────────────────────────────────────────────────

export default function dagetCommand(bot, channelId, discussionGroupId) {
    syncScheduler(bot, channelId, discussionGroupId)
        .catch((err) => console.error('❌ [DAGET] Gagal sinkronisasi scheduler:', err));

    // ── /daget ──────────────────────────────────────────────────────────────────
    bot.command('daget', async (ctx) => {
        if (ctx.chat.type !== 'private') return;
        clearSession(ctx);
        await showDagetList(ctx);
    });

    // ── Tombol dari menu utama ──────────────────────────────────────────────────
    bot.action('btn_daget', async (ctx) => {
        await ctx.answerCbQuery();
        clearSession(ctx);
        await showDagetList(ctx);
    });

    // ── Mulai buat daget ────────────────────────────────────────────────────────
    bot.action('daget_create', async (ctx) => {
        if (!isAdmin(ctx.from.id)) {
            return ctx.answerCbQuery('❌ Hanya admin yang bisa membuat daget.', { show_alert: true });
        }
        await ctx.answerCbQuery();
        await initSession(ctx);
        await ctx.reply(`🎲 *Buat Daget Baru*\n\n*Langkah 1 dari 5 — Nama Daget*\n\nKetik nama atau judul daget ini.\nContoh: _Giveaway Pulsa 50rb_`, { parse_mode: 'Markdown', reply_markup: cancelKeyboard() });
    });

    // ── Batal ───────────────────────────────────────────────────────────────────
    bot.action('daget_cancel', async (ctx) => {
        await ctx.answerCbQuery('Dibatalkan.');
        clearSession(ctx);
        await ctx.reply('❌ Pembuatan daget dibatalkan.', { reply_markup: homeKeyboard() });
    });

    // ── Batalkan daget aktif (admin): konfirmasi dulu ───────────────────────────
    bot.action(/^daget_stop_(\d+)$/, async (ctx) => {
        if (!isAdmin(ctx.from.id)) {
            return ctx.answerCbQuery('❌ Hanya admin yang bisa membatalkan daget.', { show_alert: true });
        }
        const daget = await dbGetDagetById(Number(ctx.match[1]));
        if (!daget || daget.status !== 'waiting') {
            return ctx.answerCbQuery('Daget ini sudah tidak aktif.', { show_alert: true });
        }
        await ctx.answerCbQuery();
        await ctx.reply(
            `🛑 *Batalkan daget ini?*\n\n🎁 *${inBoldLegacyMd(daget.title)}*\n${prizeLine(daget.prize)}⏰ Undian: ${formatDate(daget.draw_at)}\n\nPengumuman pembatalan akan dikirim ke channel. Tidak bisa diurungkan.`,
            {
                parse_mode: 'Markdown',
                reply_markup: Markup.inlineKeyboard([[
                    Markup.button.callback('✅ Ya, Batalkan', `daget_stopyes_${daget.id}`),
                    Markup.button.callback('↩️ Tidak', 'btn_daget'),
                ]]).reply_markup,
            }
        );
    });

    bot.action(/^daget_stopyes_(\d+)$/, async (ctx) => {
        if (!isAdmin(ctx.from.id)) {
            return ctx.answerCbQuery('❌ Hanya admin yang bisa membatalkan daget.', { show_alert: true });
        }
        const id = Number(ctx.match[1]);
        const daget = await dbGetDagetById(id);
        // Bersyarat 'waiting': klik ganda / undian yang bersamaan hanya satu yang menang.
        if (!daget || !(await dbMarkDagetCancelled(id))) {
            return ctx.answerCbQuery('Daget ini sudah tidak aktif.', { show_alert: true });
        }
        await ctx.answerCbQuery('Daget dibatalkan.');
        if (scheduledTimers.has(id)) {
            clearTimeout(scheduledTimers.get(id));
            scheduledTimers.delete(id);
        }
        await bot.telegram.sendMessage(
            channelId,
            `🛑 *Daget "${inBoldLegacyMd(daget.title)}" Dibatalkan*\n\nDaget ini dibatalkan oleh admin dan tidak akan diundi.`,
            { parse_mode: 'Markdown' }
        ).catch((err) => console.error('❌ [DAGET] Gagal mengumumkan pembatalan ke channel:', err?.message));
        await ctx.reply('✅ Daget dibatalkan dan pembatalan diumumkan ke channel.', {
            reply_markup: Markup.inlineKeyboard([[Markup.button.callback('🎲 Lihat Daget Aktif', 'btn_daget')], [Markup.button.callback('🏠 Menu Utama', 'back_to_main')]]).reply_markup,
        });
    });

    // ── Toggle "Pilih Semua" rank ───────────────────────────────────────────────
    bot.action('daget_rank_all', async (ctx) => {
        await ctx.answerCbQuery();
        const s = ctx.session?.daget;
        if (!s || s.step !== 'ranks') return;
        const allSelected = s.available.every(r => s.ranks.includes(r));
        s.ranks = allSelected ? [] : [...s.available];
        await ctx.editMessageReplyMarkup(buildRankKeyboard(s.available, s.ranks).reply_markup).catch(() => {});
    });

    // ── Konfirmasi pilihan rank → minta jumlah pemenang ─────────────────────────
    bot.action('daget_rank_confirm', async (ctx) => {
        const s = ctx.session?.daget;
        if (!s || s.step !== 'ranks') return ctx.answerCbQuery();
        if (s.ranks.length === 0) {
            return ctx.answerCbQuery('⚠️ Pilih minimal 1 rank terlebih dahulu!', { show_alert: true });
        }
        await ctx.answerCbQuery();
        s.step = 'winner_count';
        await ctx.reply(`✅ Rank dipilih: *${inBoldLegacyMd(rankLabel(s.ranks, s.available))}*\n\n*Langkah 4 dari 5 — Jumlah Pemenang*\n\nMasukkan jumlah pemenang (angka 1–100).\nContoh: _3_`, { parse_mode: 'Markdown', reply_markup: cancelKeyboard() });
    });

    // ── Toggle rank individual (rank dinamis dari rank_confession_limits) ───────
    bot.action(/^daget_rank_(.+)$/, async (ctx) => {
        await ctx.answerCbQuery();
        const s = ctx.session?.daget;
        if (!s || s.step !== 'ranks') return;
        const rank = ctx.match[1];
        if (!s.available.includes(rank)) return; // bukan pilihan yang sah
        const idx = s.ranks.indexOf(rank);
        if (idx === -1) s.ranks.push(rank);
        else s.ranks.splice(idx, 1);
        await ctx.editMessageReplyMarkup(buildRankKeyboard(s.available, s.ranks).reply_markup).catch(() => {});
    });

    bot.action('daget_confirm_yes', async (ctx) => {
        await ctx.answerCbQuery();
        const s = ctx.session?.daget;
        if (!s || s.step !== 'confirm' || !isAdmin(ctx.from.id)) return;

        // Ambil data dan tutup sesi SEKARANG: klik ganda tidak boleh membuat dua daget.
        // drawAt tersimpan di sesi sebagai teks ISO setelah dimuat ulang dari MySQL: ubah kembali ke Date.
        const { title, prize, winnerCount, ranks, available } = s;
        const drawAt = new Date(s.drawAt);
        clearSession(ctx);

        if (!(drawAt.getTime() >= Date.now() + 5_000)) {
            return ctx.reply('⚠️ Waktu undian yang kamu pilih sudah lewat. Silakan buat ulang daget dengan waktu yang baru.', { reply_markup: homeKeyboard() });
        }

        let dagetId;
        try {
            dagetId = await dbCreateDaget(title, winnerCount, ranks, drawAt, ctx.from.id, prize);
        } catch (err) {
            console.error('❌ [DAGET] Error membuat daget:', err);
            return ctx.reply('❌ Gagal membuat daget. Silakan coba lagi.');
        }

        scheduleDraw(bot, channelId, discussionGroupId, dagetId, drawAt);

        const announcementText = `🎲 *Daget Baru Telah Dibuat!*\n\n` + `🎁 Judul: *${inBoldLegacyMd(title)}*\n` + prizeLine(prize) + `👥 Rank peserta: ${escLegacyMd(rankLabel(ranks, available))}\n` + `🏆 Jumlah pemenang: *${winnerCount} orang*\n` + `⏰ Akan diundi pada: *${formatDate(drawAt)}*\n\n` + `Semoga beruntung!`;
        let announced = true;
        await bot.telegram.sendMessage(channelId, announcementText, { parse_mode: 'Markdown' }).catch((err) => {
            announced = false;
            console.error('❌ [DAGET] Gagal mengumumkan daget ke channel:', err?.message);
        });
        await ctx.reply(
            announced
                ? `🎉 *Daget Berhasil Dibuat!*\n\nPengumuman telah dikirim ke channel. Bot akan otomatis mengundi pada waktu yang ditentukan.`
                : `🎉 *Daget Berhasil Dibuat!*\n\n⚠️ Pengumuman ke channel gagal terkirim, tetapi daget tetap aktif dan akan diundi otomatis pada waktunya.`,
            { parse_mode: 'Markdown', reply_markup: Markup.inlineKeyboard([[Markup.button.callback('🎲 Lihat Daget Aktif', 'btn_daget')], [Markup.button.callback('🏠 Menu Utama', 'back_to_main')]]).reply_markup }
        );
    });

    bot.action('daget_confirm_no', async (ctx) => {
        await ctx.answerCbQuery('Dibatalkan.');
        clearSession(ctx);
        await ctx.reply('❌ Pembuatan daget dibatalkan.', { reply_markup: homeKeyboard() });
    });

    // ─── Handler teks (dipanggil dari bot.js) ────────────────────────────────────

    /**
     * Proses input teks selama sesi pembuatan daget.
     * Return true jika pesan sudah ditangani, false jika tidak.
     */
    async function handleDagetText(ctx) {
        const session = ctx.session?.daget;
        if (!session) return false;

        const text = ctx.message.text.trim();

        // ── Langkah 1: Nama daget ─────────────────────────────────────────────────
        if (session.step === 'title') {
            if (text.length < 3 || text.length > 200) {
                await ctx.reply('❌ Judul harus 3–200 karakter. Coba lagi.', { reply_markup: cancelKeyboard() });
                return true;
            }
            session.title = text;
            session.step = 'prize';
            await ctx.reply(`✅ Judul: *${inBoldLegacyMd(text)}*\n\n*Langkah 2 dari 5 — Hadiah*\n\nKetik hadiah yang dibagikan.\nContoh: _Pulsa 50rb_`, { parse_mode: 'Markdown', reply_markup: cancelKeyboard() });
            return true;
        }

        // ── Langkah 2: Hadiah ─────────────────────────────────────────────────────
        if (session.step === 'prize') {
            if (text.length < 2 || text.length > 200) {
                await ctx.reply('❌ Hadiah harus 2–200 karakter. Coba lagi.', { reply_markup: cancelKeyboard() });
                return true;
            }
            session.prize = text;
            session.step = 'ranks';
            await ctx.reply(`✅ Hadiah: *${inBoldLegacyMd(text)}*\n\n*Langkah 3 dari 5 — Pilih Rank Peserta*\n\nPilih rank yang boleh ikut, lalu tekan ➡️ Lanjut.`, { parse_mode: 'Markdown', reply_markup: buildRankKeyboard(session.available, []).reply_markup });
            return true;
        }

        // ── Langkah 3 / konfirmasi: dikendalikan tombol ────────────────────────────
        if (session.step === 'ranks' || session.step === 'confirm') {
            await ctx.reply('ℹ️ Gunakan tombol pada pesan sebelumnya untuk melanjutkan, atau tekan ❌ Batal.', { reply_markup: cancelKeyboard() });
            return true;
        }

        // ── Langkah 4: Jumlah pemenang ────────────────────────────────────────────
        if (session.step === 'winner_count') {
            const num = /^\d{1,3}$/.test(text) ? parseInt(text, 10) : NaN;
            if (isNaN(num) || num < 1 || num > 100) {
                await ctx.reply('❌ Masukkan angka 1–100. Contoh: 3', { reply_markup: cancelKeyboard() });
                return true;
            }
            session.winnerCount = num;
            session.step = 'draw_at';
            await ctx.reply(`✅ Jumlah pemenang: *${num} orang*\n\n*Langkah 5 dari 5 — Waktu Undian*\n\nKetik waktu undian (WIB) dengan format *DD/MM/YYYY HH:MM*.\nContoh: _25/12/2026 20:00_`, { parse_mode: 'Markdown', reply_markup: cancelKeyboard() });
            return true;
        }

        // ── Langkah 5: Waktu undian ───────────────────────────────────────────────
        if (session.step === 'draw_at') {
            const date = parseDrawTime(text);
            if (!date) {
                await ctx.reply('❌ Format waktu tidak valid. Gunakan DD/MM/YYYY HH:MM (WIB). Contoh: 25/12/2026 20:00', { reply_markup: cancelKeyboard() });
                return true;
            }
            if (date.getTime() < Date.now() + MIN_LEAD_MS) {
                await ctx.reply('❌ Waktu undian harus minimal 1 menit dari sekarang.', { reply_markup: cancelKeyboard() });
                return true;
            }
            session.drawAt = date;
            session.step = 'confirm';
            const { title, prize, winnerCount, ranks, available } = session;
            const pool = await dbGetEligibleUsers(ranks);
            await ctx.reply(
                `📋 *Konfirmasi Daget*\n\n` +
                `🎁 Judul: *${inBoldLegacyMd(title)}*\n` +
                prizeLine(prize) +
                `👥 Rank peserta: ${escLegacyMd(rankLabel(ranks, available))}\n` +
                `🙋 Peserta memenuhi syarat saat ini: ${pool.length} orang\n` +
                `🏆 Jumlah pemenang: *${winnerCount} orang*\n` +
                `⏰ Diundi pada: *${formatDate(date)}*\n\n` +
                `Daget akan diumumkan ke channel. Buat sekarang?`,
                { parse_mode: 'Markdown', reply_markup: Markup.inlineKeyboard([[Markup.button.callback('✅ Ya, Buat!', 'daget_confirm_yes'), Markup.button.callback('❌ Batal', 'daget_confirm_no')]]).reply_markup }
            );
            return true;
        }
        return false;
    }

    /**
     * Cek apakah user sedang dalam sesi pembuatan daget (hanya di chat pribadi:
     * teks di grup tidak boleh dianggap input wizard).
     * @param {object} ctx - Telegraf context
     * @returns {boolean}
     */
    function isUserInDagetSession(ctx) {
        return ctx.chat?.type === 'private' && !!(ctx.session?.daget?.step);
    }

    return { handleDagetText, isUserInDagetSession };
}

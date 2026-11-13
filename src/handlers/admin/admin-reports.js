/**
 * Admin reports handler — business logic untuk laporan.
 */
import { Database } from '../../commands/database.js';
import * as ReportRepo from '../../repositories/report.repo.js';
import * as ConfessionRepo from '../../repositories/confession.repo.js';
import { reportReasonLabel } from '../report/report.js';
import { escLegacyMd } from '../../utils/formatters.js';

const STATUSES = ['pending', 'handled', 'rejected'];
const PAGE_SIZE = 5;

const fmtDate = (d) => new Date(d).toLocaleDateString('id-ID');
// Label alasan memuat emoji & "_" (mis. fake_identity) - selalu di-escape untuk parse_mode Markdown.
const reason = (v) => escLegacyMd(reportReasonLabel(v));
const backKb = (data, text = '🔙 Kembali') => ({ inline_keyboard: [[{ text, callback_data: data }]] });

export async function handleAdminReports(ctx) {
  try {
    const reportStats = await Database.getReportStats();
    const recentReports = await Database.getReportsPaginated('pending', PAGE_SIZE, 0);

    let text = `📋 *Laporan User*\n\n`;
    text += `📊 *Ringkasan:*\n`;
    text += `• Total: *${reportStats.total}*  |  ⏰ Pending: *${reportStats.pending}*\n`;
    text += `• ✅ Ditangani: *${reportStats.handled}*  |  ❌ Ditolak: *${reportStats.rejected}*\n\n`;

    if (recentReports.length > 0) {
      text += `🆕 *Laporan Pending Terbaru:*\n`;
      recentReports.forEach((r, i) => {
        text += `${i + 1}. \`#${r.id}\` — ${reason(r.reason)} — ${fmtDate(r.created_at)}\n`;
      });
    } else {
      text += `✅ Tidak ada laporan pending.`;
    }

    await ctx.editMessageText(text, {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '⏰ Pending', callback_data: 'admin_reports_filter_pending_0' },
            { text: '✅ Ditangani', callback_data: 'admin_reports_filter_handled_0' },
            { text: '❌ Ditolak', callback_data: 'admin_reports_filter_rejected_0' }
          ],
          [{ text: '🏠 Kembali', callback_data: 'back_to_admin' }]
        ]
      }
    });
  } catch (error) {
    console.error('❌ Error getting reports:', error);
    await ctx.editMessageText('❌ Error memuat laporan.', {
      reply_markup: backKb('back_to_admin', '🏠 Kembali')
    }).catch(() => {});
  }
}

export async function handleAdminReportsFilter(ctx, status, offset) {
  if (!STATUSES.includes(status)) return ctx.editMessageText('❌ Filter laporan tidak valid.', { reply_markup: backKb('admin_reports') });
  const limit = PAGE_SIZE;
  const reports = await Database.getReportsPaginated(status, limit + 1, offset);
  const hasMore = reports.length > limit;
  const page = reports.slice(0, limit);

  const statusLabel = { pending: '⏰ Pending', handled: '✅ Ditangani', rejected: '❌ Ditolak' }[status];

  let text = `📋 *Laporan — ${statusLabel}*\n\n`;
  if (page.length === 0) {
    text += `Tidak ada laporan dengan status ini.`;
  } else {
    page.forEach((r, i) => {
      text += `*${offset + i + 1}.* ID \`#${r.id}\`\n`;
      text += `   Alasan: ${reason(r.reason)}\n`;
      text += `   Tanggal: ${fmtDate(r.created_at)}\n\n`;
    });
  }

  const detailButtons = page.map(r => ([{
    text: `🔍 Detail Laporan #${r.id}`,
    callback_data: `admin_report_detail_${r.id}_${status}_${offset}`
  }]));

  const navButtons = [];
  if (offset > 0) navButtons.push({ text: '⬅️ Sebelumnya', callback_data: `admin_reports_filter_${status}_${Math.max(0, offset - limit)}` });
  if (hasMore) navButtons.push({ text: '➡️ Selanjutnya', callback_data: `admin_reports_filter_${status}_${offset + limit}` });

  const keyboard = [
    ...detailButtons,
    ...(navButtons.length ? [navButtons] : []),
    [{ text: '🔙 Kembali', callback_data: 'admin_reports' }]
  ];

  await ctx.editMessageText(text, {
    parse_mode: 'Markdown',
    reply_markup: { inline_keyboard: keyboard }
  });
}

export async function handleAdminReportDetail(ctx, reportId, backStatus, backOffset) {
  const report = await Database.getReportWithDetail(reportId);
  if (!report) return ctx.editMessageText('❌ Laporan tidak ditemukan.', { reply_markup: backKb(`admin_reports_filter_${backStatus}_${backOffset}`) });

  // Isi menfess dari user: wajib di-escape (karakter * _ ` [ merusak parse_mode Markdown dan
  // membuat admin tidak bisa membuka laporan). Menfess yang sudah terhapus dari DB: tampil keterangan.
  const raw = report.confession_text;
  const confessPreview = raw == null
    ? '_(menfess tidak ditemukan di database)_'
    : escLegacyMd(raw.substring(0, 200)) + (raw.length > 200 ? '...' : '');

  const text =
    `🔍 *Detail Laporan #${report.id}*\n\n` +
    `📌 Status: *${report.status}*\n` +
    `⚠️ Alasan: ${reason(report.reason)}\n` +
    `👤 Reporter ID: \`${report.reporter_id}\`\n` +
    `✍️ Confessor ID: \`${report.confessor_id ?? '-'}\`\n` +
    `📅 Tanggal: ${new Date(report.created_at).toLocaleString('id-ID')}\n\n` +
    `💬 *Isi Confession:*\n${confessPreview}`;

  const actionButtons = report.status === 'pending'
    ? [
        [
          { text: '✅ Tandai Ditangani', callback_data: `admin_report_status_${reportId}_handled_${backStatus}_${backOffset}` },
          { text: '❌ Tolak Laporan', callback_data: `admin_report_status_${reportId}_rejected_${backStatus}_${backOffset}` }
        ],
        ...(report.channel_message_id
          ? [[{ text: '🗑️ Hapus Confession dari Channel', callback_data: `admin_report_delete_${reportId}_${backStatus}_${backOffset}` }]]
          : [])
      ]
    : [];

  await ctx.editMessageText(text, {
    parse_mode: 'Markdown',
    reply_markup: {
      inline_keyboard: [
        ...actionButtons,
        [{ text: '🔙 Kembali', callback_data: `admin_reports_filter_${backStatus}_${backOffset}` }]
      ]
    }
  });
}

export async function handleAdminReportStatus(ctx, reportId, newStatus, backStatus, backOffset) {
  const back = backKb(`admin_reports_filter_${backStatus}_${backOffset}`, '🔙 Kembali ke Daftar');
  if (!(await ReportRepo.updateReportStatus(reportId, newStatus))) {
    return ctx.editMessageText('❌ Laporan tidak ditemukan.', { reply_markup: back });
  }
  const label = newStatus === 'handled' ? '✅ Ditandai sebagai Ditangani' : '❌ Laporan Ditolak';

  await ctx.editMessageText(
    `${label}\n\nLaporan \`#${reportId}\` berhasil diperbarui.`,
    { parse_mode: 'Markdown', reply_markup: back }
  );
}

export async function handleAdminReportDelete(ctx, reportId, backStatus, backOffset) {
  const report = await Database.getReportWithDetail(reportId);
  if (!report) return ctx.editMessageText('❌ Laporan tidak ditemukan.', { reply_markup: backKb(`admin_reports_filter_${backStatus}_${backOffset}`) });

  await ctx.editMessageText(
    `🗑️ *Konfirmasi Hapus*\n\n` +
    `Apakah kamu yakin ingin menghapus confession ini dari channel?\n\n` +
    `ID Laporan: \`#${reportId}\`\n` +
    `Confessor: \`${report.confessor_id ?? '-'}\`\n\n` +
    `⚠️ _Tindakan ini tidak bisa dibatalkan._`,
    {
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Ya, Hapus', callback_data: `admin_report_delete_confirm_${reportId}_${backStatus}_${backOffset}` },
            { text: '❌ Batal', callback_data: `admin_report_detail_${reportId}_${backStatus}_${backOffset}` }
          ]
        ]
      }
    }
  );
}

export async function handleAdminReportDeleteConfirm(ctx, reportId, targetChannelId, backStatus, backOffset) {
  const report = await Database.getReportWithDetail(reportId);
  const back = backKb(`admin_reports_filter_${backStatus}_${backOffset}`, '🔙 Kembali ke Daftar');
  if (!report) return ctx.editMessageText('❌ Laporan tidak ditemukan.', { reply_markup: back });

  let deleteSuccess = false;
  if (report.channel_message_id) {
    try {
      await ctx.telegram.deleteMessage(targetChannelId, report.channel_message_id);
      deleteSuccess = true;
    } catch (err) {
      console.error('❌ Gagal hapus pesan dari channel:', err.message);
    }
  }

  await ReportRepo.updateReportStatus(reportId, 'handled');

  if (deleteSuccess) {
    // Menfess tidak lagi tampil di "Lihat Menfess"; laporan lain atas menfess yang sama ikut selesai.
    // Tidak fatal bila gagal (mis. kolom status berupa ENUM tanpa nilai 'deleted').
    try {
      await ConfessionRepo.markConfessionDeleted(report.target_message_id);
      await ReportRepo.handlePendingReportsForConfession(report.target_message_id);
    } catch (err) {
      console.error('⚠️ Gagal memperbarui status menfess / laporan terkait:', err.message);
    }
  }

  await ctx.editMessageText(
    deleteSuccess
      ? `✅ *Confession berhasil dihapus dari channel.*\n\nLaporan \`#${reportId}\` ditandai sebagai Ditangani.`
      : `⚠️ *Gagal menghapus pesan dari channel.*\n\nMungkin sudah dihapus sebelumnya. Laporan tetap ditandai Ditangani.`,
    { parse_mode: 'Markdown', reply_markup: back }
  );
}

/**
 * database.js — BARREL RE-EXPORT
 *
 * Semua query database telah dipindah ke src/repositories/ per domain.
 * File ini tetap ada untuk backward compatibility. Hanya alias yang benar-benar dipakai
 * yang dipertahankan (A6); fungsi lain dipanggil langsung dari repo-nya.
 * Jika nanti semua impor diarahkan ke repo langsung, file ini bisa dihapus.
 */
import * as UserRepo from '../repositories/user.repo.js';
import * as ConfessionRepo from '../repositories/confession.repo.js';
import * as ChatRepo from '../repositories/chat.repo.js';
import * as ReportRepo from '../repositories/report.repo.js';
import * as BanRepo from '../repositories/ban.repo.js';
import * as ConfigRepo from '../repositories/config.repo.js';

// ─── Database class — backward-compatible wrapper ───────────────────────────

export class Database {
  // ── User ──
  static getUserById             = UserRepo.getUserById;
  static getUsersPaginated       = UserRepo.getUsersPaginated;
  static countAllUsers           = UserRepo.countAllUsers;
  static getTotalUsers           = UserRepo.countAllUsers; // alias
  static searchUsers             = UserRepo.searchUsers;
  static countSearchUsers        = UserRepo.countSearchUsers;
  static getBannedUsersPaginated = UserRepo.getBannedUsersPaginated;
  static countNewUsers           = UserRepo.countNewUsers;
  static getTopUsersByAction     = UserRepo.getTopUsersByAction;
  static getPrivacySettings      = UserRepo.getPrivacySettings;
  static recordReferralPayout    = UserRepo.recordReferralPayout;
  static getCoFounders           = UserRepo.getCoFounders;
  static setUserCoFounderStatus  = UserRepo.setUserCoFounderStatus;
  static getActiveUsersToday     = UserRepo.getActiveUsersToday;
  static getBannedUsersCount     = UserRepo.getBannedUsersCount;

  // ── Confession ──
  static getConfessionByChannelMessageId = ConfessionRepo.getConfessionByChannelMessageId;
  static getTotalConfessions          = ConfessionRepo.getTotalConfessions;
  static getLatestConfessionByUserId  = ConfessionRepo.getLatestConfessionByUserId;
  static countRecentActions           = ConfessionRepo.countRecentActions;
  static getOldestActionTime          = ConfessionRepo.getOldestActionTime;
  static recordActionSent             = ConfessionRepo.recordActionSent;
  static getActionLimitByRank         = ConfessionRepo.getActionLimitByRank;
  static getEffectiveRank             = ConfessionRepo.getEffectiveRank;

  // ── Chat ──
  static getTotalHitsReceived        = ChatRepo.getTotalHitsReceived;

  // ── Report ──
  static hasUserReported     = ReportRepo.hasUserReported;
  static getReportWithDetail = ReportRepo.getReportWithDetail;
  static getReportsPaginated = ReportRepo.getReportsPaginated;
  static saveReport          = ReportRepo.saveReport;
  static getTotalReports     = ReportRepo.getTotalReports;
  static getReportStats      = ReportRepo.getReportStats;

  // ── Ban ──
  static getActiveBan     = BanRepo.getActiveBan;
  static createBan        = BanRepo.createBan;
  static removeBan        = BanRepo.removeBan;
  static getBanHistory    = BanRepo.getBanHistory;
  static banUser          = BanRepo.banUser;
  static unbanUser        = BanRepo.unbanUser;

  // ── Config ──
  static getConfig          = ConfigRepo.getConfig;
  static getConfigs         = ConfigRepo.getConfigs;
  static setConfig          = ConfigRepo.setConfig;
  static getAllRankLimits   = ConfigRepo.getAllRankLimits;
  static updateRankLimit    = ConfigRepo.updateRankLimit;
  static updateRankPrices   = ConfigRepo.updateRankPrices;
  static getAllReferralRewards = ConfigRepo.getAllReferralRewards;
  static updateReferralReward = ConfigRepo.updateReferralReward;
  static saveDonation       = ConfigRepo.saveDonation;
  static getTotalDonations  = ConfigRepo.getTotalDonations;
  static getTopDonators     = ConfigRepo.getTopDonators;
  static getAnonymousDonationStats = ConfigRepo.getAnonymousDonationStats;
  static getRecentDonations = ConfigRepo.getRecentDonations;
}

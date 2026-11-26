-- tests/schema.missing.sql
-- Tabel/kolom yang dipakai kode (src/repositories, src/services, src/routes,
-- src/commands/watchAd.js) tetapi TIDAK ada di tests/schema.sql.
-- Seluruh isi file ini adalah TEBAKAN dari query; belum dicocokkan dengan DB produksi.
-- Dimuat oleh applySchema() (tests/helpers/db.js) setelah tests/schema.sql.
-- Semua tebakan tipe data / index / foreign key ditandai "ASUMSI".
-- Konvensi: telegram_id/user_id = BIGINT (sama dengan users.telegram_id). Tidak ada FK
-- (ASUMSI) agar test bisa menyisipkan baris tanpa membuat user dulu.

-- ============================================================================
-- BAGIAN 1: TABEL YANG BELUM ADA (aman: CREATE TABLE IF NOT EXISTS)
-- ============================================================================

-- INFERRED dari kode, belum diverifikasi
-- Dipakai: src/repositories/ban.repo.js:30-130
CREATE TABLE IF NOT EXISTS `user_bans` (
  `id`          INT AUTO_INCREMENT PRIMARY KEY,
  `telegram_id` BIGINT NOT NULL,
  `ban_type`    VARCHAR(20) NOT NULL,                 -- ASUMSI: 'permanent' | 'temporary' (kode membandingkan 'temporary'); bisa jadi ENUM
  `reason`      TEXT NULL,
  `banned_at`   DATETIME DEFAULT CURRENT_TIMESTAMP,   -- ASUMSI: default (kode tidak mengisi saat INSERT, tapi ORDER BY banned_at)
  `expires_at`  DATETIME NULL,                        -- ASUMSI: NULL untuk permanent
  `banned_by`   BIGINT NULL,                          -- ASUMSI: telegram_id admin
  `is_active`   TINYINT(1) NOT NULL DEFAULT 1,        -- ASUMSI: default 1 (INSERT tidak mengisi)
  `unbanned_at` DATETIME NULL,
  `unbanned_by` BIGINT NULL,
  INDEX `idx_user_bans_tg_active` (`telegram_id`, `is_active`)  -- ASUMSI: index
);

-- INFERRED dari kode, belum diverifikasi
-- Dipakai: src/repositories/confession.repo.js:82-116 (rate limit confess/hitme/showme),
--          src/repositories/user.repo.js getTopUsersByAction (JOIN users)
CREATE TABLE IF NOT EXISTS `action_rate_limits` (
  `id`          INT AUTO_INCREMENT PRIMARY KEY,
  `telegram_id` BIGINT NOT NULL,
  `action_type` VARCHAR(50) NOT NULL,                 -- ASUMSI: 'confess' | 'hitme' | 'showme' (panjang ditebak)
  `sent_at`     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,  -- ASUMSI: default (INSERT tidak mengisi)
  INDEX `idx_arl_user_action_time` (`telegram_id`, `action_type`, `sent_at`)  -- ASUMSI: index
);

-- INFERRED dari kode, belum diverifikasi
-- Dipakai: src/repositories/config.repo.js:62-72 (SELECT *, UPDATE ... WHERE level)
-- Catatan: tests/repositories/config.repo.test.js juga mengisi (level, reward_amount) = (1, 0.5)
CREATE TABLE IF NOT EXISTS `referral_rewards` (
  `level`         INT NOT NULL PRIMARY KEY,           -- ASUMSI: PK = level 1..5
  `reward_amount` DOUBLE NOT NULL DEFAULT 0           -- ASUMSI: DOUBLE, bukan DECIMAL (mysql2 mengembalikan DECIMAL sebagai string; test config.repo mengharapkan angka 0.6)
);

-- INFERRED dari kode, belum diverifikasi
-- Dipakai: src/repositories/user.repo.js:186 (INSERT), src/routes/payment.js:101 (SELECT id ... WHERE new_user_id)
CREATE TABLE IF NOT EXISTS `referral_payouts` (
  `id`            INT AUTO_INCREMENT PRIMARY KEY,
  `recipient_id`  BIGINT NOT NULL,
  `new_user_id`   BIGINT NOT NULL,
  `level`         INT NOT NULL,
  `reward_amount` DOUBLE NOT NULL,                    -- ASUMSI: tipe sama dengan referral_rewards.reward_amount
  `created_at`    TIMESTAMP DEFAULT CURRENT_TIMESTAMP, -- ASUMSI: kolom waktu (tidak dibaca kode)
  INDEX `idx_rp_new_user` (`new_user_id`)             -- ASUMSI: index
);

-- INFERRED dari migrations/001_add_watch_ad_feature.sql (BUKAN dari schema.sql).
-- Dipakai: src/commands/watchAd.js:43,74; src/routes/adWebhook.js:30,50,59
-- Disalin dari migrasi karena applySchema() tidak membaca migrations/.
CREATE TABLE IF NOT EXISTS `ad_view_tokens` (
  `id`         INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `token`      VARCHAR(64) NOT NULL,
  `user_id`    BIGINT NOT NULL,
  `status`     ENUM('pending','claimed','expired') NOT NULL DEFAULT 'pending',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `expires_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,                    -- ASUMSI: lihat catatan zona waktu (NOW() + INTERVAL 10 MINUTE). DEFAULT ditambah agar valid di MariaDB 10.4 (NO_ZERO_DATE); kode selalu mengisinya
  UNIQUE INDEX `token_UNIQUE` (`token`),
  INDEX `user_id_idx` (`user_id`)
);

-- INFERRED dari migrations/001 (BUKAN dari schema.sql). Dipakai: watchAd.js:74, adWebhook.js:59
CREATE TABLE IF NOT EXISTS `ad_view_history` (
  `id`        INT NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `user_id`   BIGINT NOT NULL,
  `viewed_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  INDEX `user_id_viewed_at_idx` (`user_id`, `viewed_at`)
);

-- ============================================================================
-- BAGIAN 2: KOLOM YANG BELUM ADA DI TABEL YANG SUDAH ADA
-- MySQL tidak punya "ADD COLUMN IF NOT EXISTS". applySchema() menjalankan tiap ALTER
-- dan mengabaikan error ER_DUP_FIELDNAME (kolom sudah ada), jadi aman diulang.
-- Satu statement ALTER = satu unit: jika salah satu ADD COLUMN sudah ada, seluruh
-- statement dilewati. Jangan campur kolom lama dan baru dalam satu ALTER.
-- ============================================================================

-- INFERRED dari kode, belum diverifikasi: tabel users
--   users.confession_count   dipakai user.repo.js:22,42,52 + confession.repo.js:22 (confession_count + 1)
--   users.is_cofounder       dipakai user.repo.js getCoFounders / setUserCoFounderStatus
--   users.referrer_id        dipakai register.js:112 (INSERT), user.repo.js getUserById, payment.js:112, referral.service.js
--   users.free_menfess_balance  ada di migrations/001 (bukan schema.sql); dipakai user.repo.js getUserById + adWebhook
ALTER TABLE `users` ADD COLUMN `confession_count` INT NOT NULL DEFAULT 0;  -- ASUMSI: default 0
ALTER TABLE `users` ADD COLUMN `is_cofounder` TINYINT(1) NOT NULL DEFAULT 0;  -- ASUMSI
ALTER TABLE `users` ADD COLUMN `referrer_id` BIGINT NULL;  -- ASUMSI: NULL = tanpa referrer, tanpa FK
ALTER TABLE `users` ADD COLUMN `free_menfess_balance` INT NOT NULL DEFAULT 0;  -- dari migrations/001

-- INFERRED dari kode, belum diverifikasi: tabel confessions
--   confessions.status  dipakai confession.repo.js:16 (INSERT 'pending'), :39 ('published'), :48 ('failed'), :55, :71, :126
ALTER TABLE `confessions` ADD COLUMN `status` VARCHAR(20) NOT NULL DEFAULT 'pending';  -- ASUMSI: pending, published, failed

-- INFERRED dari kode, belum diverifikasi: tabel dagetan  (KONFLIK dengan schema.sql)
-- schema.sql mendefinisikan: message_id NOT NULL, creator_id NOT NULL, amount NOT NULL, status, draw_at.
-- daget.repo.js memakai: title, winner_count, ranks (JSON), draw_at, created_by, status, drawn_at.
-- INSERT dbCreateDaget tidak mengisi message_id/creator_id/amount (NOT NULL) -> INSERT akan gagal.
-- KEPUTUSAN (asumsi): kode dijadikan acuan; kolom lama dibuat NULLABLE, kolom baru ditambah.
-- Periksa DB produksi sebelum menganggap ini benar.
ALTER TABLE `dagetan` ADD COLUMN `title` VARCHAR(255) NULL;
ALTER TABLE `dagetan` ADD COLUMN `prize` VARCHAR(255) NULL;  -- hadiah (teks bebas), diisi admin saat membuat daget
ALTER TABLE `dagetan` ADD COLUMN `ranks` TEXT NULL;  -- ASUMSI: JSON.stringify(ranks); bisa tipe JSON
ALTER TABLE `dagetan` ADD COLUMN `created_by` BIGINT NULL;
ALTER TABLE `dagetan` ADD COLUMN `drawn_at` DATETIME NULL;
ALTER TABLE `dagetan` MODIFY COLUMN `message_id` BIGINT NULL;
ALTER TABLE `dagetan` MODIFY COLUMN `creator_id` BIGINT NULL;
ALTER TABLE `dagetan` MODIFY COLUMN `amount` INT NULL;

-- INFERRED dari kode, belum diverifikasi: tabel daget_winners  (KONFLIK dengan schema.sql)
-- schema.sql: winner_id NOT NULL, amount NOT NULL, win_at.
-- daget.repo.js dbSaveDagetWinners memakai: daget_id, telegram_id, username.
ALTER TABLE `daget_winners` ADD COLUMN `telegram_id` BIGINT NULL;
ALTER TABLE `daget_winners` ADD COLUMN `username` VARCHAR(255) NULL;
ALTER TABLE `daget_winners` MODIFY COLUMN `winner_id` BIGINT NULL;
ALTER TABLE `daget_winners` MODIFY COLUMN `amount` INT NULL;

-- Referral memberi reward pecahan (0.5, 0.4, ...) lewat EconomyRepo.addCoins, jadi saldo
-- memakai DECIMAL(18,4) (eksak, tanpa selisih float). Menormalkan DB test lama (INT/DOUBLE).
-- DB produksi butuh migrasi terpisah (lihat STATUS.md).
ALTER TABLE `user_wallets` MODIFY COLUMN `balance` DECIMAL(18,4) NOT NULL DEFAULT 0;
ALTER TABLE `coin_transactions` MODIFY COLUMN `amount` DECIMAL(18,4) NOT NULL;

-- Dari README.md (DDL produksi). FK anonymous_chats.confession_id -> confessions dihilangkan di test:
-- tipe confessions.id test (INT) beda dengan produksi (bigint unsigned).
-- Dipakai: src/handlers/chat/chat-manager.js, request-manager.js
CREATE TABLE IF NOT EXISTS `anonymous_chats` (
  `id`              BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `confession_id`   BIGINT UNSIGNED NOT NULL,
  `confessor_id`    BIGINT NOT NULL,
  `hitter_id`       BIGINT NOT NULL,
  `status`          ENUM('active','ended','expired') NOT NULL DEFAULT 'active',
  `created_at`      TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  `ended_at`        TIMESTAMP NULL DEFAULT NULL,
  `last_message_at` TIMESTAMP NULL DEFAULT NULL,
  KEY `confession_id` (`confession_id`),
  KEY `confessor_id` (`confessor_id`, `status`),
  KEY `hitter_id` (`hitter_id`, `status`)
);

CREATE TABLE IF NOT EXISTS `hitme_requests` (
  `id`                   BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  `confession_author_id` BIGINT NOT NULL,
  `hitter_id`            BIGINT NOT NULL,
  `confession_id`        BIGINT UNSIGNED NOT NULL,
  `status`               ENUM('pending','approved','declined','expired') NOT NULL DEFAULT 'pending',
  `is_super_hit`         TINYINT(1) NOT NULL DEFAULT 0,
  `created_at`           TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  KEY `confession_author_id` (`confession_author_id`, `status`)
);

-- migrations/004_add_chat_reveal.sql (reveal identitas). ALTER terpisah agar error "kolom sudah ada" (1060) bisa diabaikan satu per satu.
ALTER TABLE `anonymous_chats` ADD COLUMN `reveal_requested_by` BIGINT NULL DEFAULT NULL;
ALTER TABLE `anonymous_chats` ADD COLUMN `revealed_at` TIMESTAMP NULL DEFAULT NULL;

-- Sesi bot Telegram & panel admin web (src/db/schema-spec.js: bot_sessions)
CREATE TABLE IF NOT EXISTS `bot_sessions` (
  `scope`       VARCHAR(10) NOT NULL,
  `session_key` VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `data`        MEDIUMTEXT NOT NULL,
  `expires_at`  BIGINT NOT NULL,
  `updated_at`  BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (`scope`, `session_key`),
  KEY `idx_bot_sessions_expires` (`expires_at`)
);

-- Emoji rank buatan admin (A7): kolom baru di rank_confession_limits.
ALTER TABLE `rank_confession_limits` ADD COLUMN `emoji` VARCHAR(16) NULL;

-- Log aktivitas (src/db/schema-spec.js: app_logs, app_log_issues; migrations/005_add_app_logs.sql)
CREATE TABLE IF NOT EXISTS `app_logs` (
  `id`          BIGINT NOT NULL AUTO_INCREMENT,
  `ts`          BIGINT NOT NULL,
  `level`       VARCHAR(5) NOT NULL,
  `source`      VARCHAR(20) NOT NULL,
  `message`     VARCHAR(1000) NOT NULL,
  `context`     TEXT NULL,
  `stack`       TEXT NULL,
  `fingerprint` CHAR(16) NULL,
  PRIMARY KEY (`id`),
  KEY `idx_app_logs_ts` (`ts`),
  KEY `idx_app_logs_level_ts` (`level`, `ts`),
  KEY `idx_app_logs_fp_ts` (`fingerprint`, `ts`)
);

CREATE TABLE IF NOT EXISTS `app_log_issues` (
  `fingerprint`   CHAR(16) NOT NULL,
  `level`         VARCHAR(5) NOT NULL,
  `source`        VARCHAR(20) NOT NULL,
  `title`         VARCHAR(255) NOT NULL,
  `count`         INT NOT NULL DEFAULT 0,
  `first_seen`    BIGINT NOT NULL,
  `last_seen`     BIGINT NOT NULL,
  `last_stack`    TEXT NULL,
  `status`        VARCHAR(10) NOT NULL DEFAULT 'open',
  `resolved_at`   BIGINT NULL,
  `last_alert_at` BIGINT NULL,
  PRIMARY KEY (`fingerprint`),
  KEY `idx_app_log_issues_status_seen` (`status`, `last_seen`)
);

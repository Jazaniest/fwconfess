-- Log aktivitas bertingkat (src/services/logger.js):
--   app_logs       : satu baris per kejadian (debug/info/warn/error/fatal)
--   app_log_issues : masalah warn/error/fatal terkelompok per fingerprint (jumlah, pertama/terakhir terlihat, status)
-- Waktu = epoch milidetik (BIGINT), bebas zona waktu server. Sama dengan src/db/schema-spec.js; `npm run db:sync`
-- juga membuatnya. Aman dijalankan ulang (IF NOT EXISTS).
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

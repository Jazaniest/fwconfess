-- Permintaan Show Me (sebelumnya hanya di memori bot). Antrian per owner = baris 'pending'
-- terurut id; yang pertama adalah yang aktif (notified_at terisi saat owner sudah diberi notifikasi).
CREATE TABLE IF NOT EXISTS `showme_requests` (
  `id`             INT AUTO_INCREMENT PRIMARY KEY,
  `request_id`     VARCHAR(64) NOT NULL UNIQUE,
  `from_user_id`   BIGINT NOT NULL,
  `to_user_id`     BIGINT NOT NULL,
  `message_id`     BIGINT NOT NULL,            -- channel_message_id confession
  `pending_msg_id` BIGINT NULL,                -- pesan "menunggu" di chat peminta
  `status`         VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending|approved|rejected|expired|failed
  `notified_at`    TIMESTAMP NULL,
  `created_at`     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `resolved_at`    TIMESTAMP NULL,
  INDEX `idx_showme_owner_status` (`to_user_id`, `status`, `id`),
  INDEX `idx_showme_from` (`from_user_id`, `to_user_id`, `message_id`, `status`),
  INDEX `idx_showme_status_created` (`status`, `created_at`)
);

-- Reveal identitas chat anonim (sebelumnya memakai tabel lama chat_sessions/reveal_status yang tidak ada di DB produksi).
-- Disimpan di anonymous_chats:
--   reveal_requested_by : telegram_id yang meminta reveal; NULL = tidak ada permintaan
--   revealed_at         : terisi bila kedua pihak sudah saling reveal (selalu mutual)
-- Jalankan SEKALI (MySQL tidak mendukung ADD COLUMN IF NOT EXISTS); error 1060 "Duplicate column" = sudah pernah.
ALTER TABLE `anonymous_chats` ADD COLUMN `reveal_requested_by` BIGINT NULL DEFAULT NULL;
ALTER TABLE `anonymous_chats` ADD COLUMN `revealed_at` TIMESTAMP NULL DEFAULT NULL;

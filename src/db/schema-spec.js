/**
 * Spesifikasi skema DB yang DIBUTUHKAN kode (sumber tunggal untuk `npm run db:check` / `db:sync`
 * dan untuk membangun DB test dari nol). Bersifat aditif: hanya menambah tabel/kolom yang kurang dan
 * melonggarkan beberapa kolom yang menghalangi kode; tidak pernah menghapus atau mengecilkan apa pun.
 *
 * Sintaks dijaga kompatibel dengan MySQL 8 dan MariaDB 10.4 (tanpa ADD COLUMN IF NOT EXISTS,
 * tanpa collation eksplisit: tabel baru mengikuti default database).
 *
 * Tabel lama yang sudah tidak dipakai kode (chat_sessions, anonymous_messages, reveal_status, ranks)
 * sengaja tidak masuk spesifikasi dan tidak disentuh.
 */

const ENGINE = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4';

/**
 * @param {string} name
 * @param {object} def
 * @param {Array<[string,string]>} def.cols   [nama kolom, definisi]; semuanya ditambahkan bila hilang
 * @param {string[]} [def.keys]               definisi key/index (hanya untuk CREATE TABLE)
 * @param {string} [def.pk]                   definisi PRIMARY KEY (hanya untuk CREATE TABLE)
 * @param {string} [def.id]                   kolom id auto-increment (hanya untuk CREATE TABLE)
 */
function table(name, { cols, keys = [], pk = null, id = null }) {
  const lines = [];
  if (id) lines.push(`\`id\` ${id}`);
  for (const [col, ddl] of cols) lines.push(`\`${col}\` ${ddl}`);
  if (id) lines.push('PRIMARY KEY (`id`)');
  else if (pk) lines.push(pk);
  lines.push(...keys);
  return {
    name,
    create: `CREATE TABLE IF NOT EXISTS \`${name}\` (\n  ${lines.join(',\n  ')}\n) ${ENGINE}`,
    columns: Object.fromEntries(cols),
  };
}

/** FK ke users.telegram_id (hanya saat tabel DIBUAT; sama dengan DB produksi bergaya README). */
const fkUser = (name, col = 'user_id') =>
  `CONSTRAINT \`${name}\` FOREIGN KEY (\`${col}\`) REFERENCES \`users\` (\`telegram_id\`) ON DELETE CASCADE`;

const AI_INT = 'INT NOT NULL AUTO_INCREMENT';
const AI_BIG = 'BIGINT UNSIGNED NOT NULL AUTO_INCREMENT';

export const TABLES = [
  table('users', {
    id: AI_BIG,
    cols: [
      ['telegram_id', 'BIGINT NOT NULL'],
      ['username', 'VARCHAR(255) NULL'],
      ['gender', 'VARCHAR(20) NULL'],
      ['origin', 'VARCHAR(100) NULL'],
      ['rank', "VARCHAR(50) NOT NULL DEFAULT 'member'"],
      ['is_active', 'TINYINT(1) NOT NULL DEFAULT 1'],
      ['registered_at', 'DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP'],
      ['hide_username', 'TINYINT(1) NOT NULL DEFAULT 0'],
      ['hide_gender', 'TINYINT(1) NOT NULL DEFAULT 0'],
      ['hide_origin', 'TINYINT(1) NOT NULL DEFAULT 0'],
      ['free_menfess_balance', 'INT NOT NULL DEFAULT 0'],
      ['referrer_id', 'BIGINT NULL'],
      ['is_cofounder', 'TINYINT(1) NOT NULL DEFAULT 0'],
      ['confession_count', 'INT NOT NULL DEFAULT 0'],
    ],
    keys: ['UNIQUE KEY `uq_telegram_id` (`telegram_id`)', 'KEY `idx_is_active` (`is_active`)', 'KEY `idx_referrer_id` (`referrer_id`)'],
  }),

  table('confessions', {
    id: AI_BIG,
    cols: [
      ['telegram_id', 'BIGINT NOT NULL'],
      ['message_text', 'TEXT NOT NULL'],
      ['channel_message_id', 'BIGINT NULL'],
      ['created_at', 'DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP'],
      ['tags', 'VARCHAR(255) NULL'],
      ['status', "ENUM('pending','published','failed','deleted') NOT NULL DEFAULT 'pending'"],
    ],
    keys: ['KEY `idx_telegram_id` (`telegram_id`)', 'KEY `idx_channel_message_id` (`channel_message_id`)'],
  }),

  table('bot_config', {
    cols: [['key', 'VARCHAR(100) NOT NULL'], ['value', 'TEXT NULL']],
    pk: 'PRIMARY KEY (`key`)',
  }),

  table('rank_confession_limits', {
    cols: [
      ['rank', 'VARCHAR(50) NOT NULL'],
      ['max_count', 'INT NULL'],
      ['is_active', 'TINYINT(1) NOT NULL DEFAULT 1'],
      ['updated_at', 'TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'],
      ['hitme_max_count', 'INT NULL'],
      ['showme_max_count', 'INT NULL'],
      ['price_coins', 'INT NOT NULL DEFAULT 0'],
      ['price_idr', 'INT NOT NULL DEFAULT 0'],
      ['emoji', 'VARCHAR(16) NULL'],
    ],
    pk: 'PRIMARY KEY (`rank`)',
  }),

  table('user_wallets', {
    cols: [
      ['user_id', 'BIGINT NOT NULL'],
      ['balance', 'DECIMAL(18,4) NOT NULL DEFAULT 0'],
      ['updated_at', 'TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'],
    ],
    pk: 'PRIMARY KEY (`user_id`)',
    keys: [fkUser('user_wallets_ibfk_1')],
  }),

  table('coin_transactions', {
    cols: [
      ['id', 'VARCHAR(50) NOT NULL'],
      ['user_id', 'BIGINT NOT NULL'],
      ['type', 'VARCHAR(50) NOT NULL'],
      ['amount', 'DECIMAL(18,4) NOT NULL'],
      ['description', 'VARCHAR(255) NULL'],
      ['created_at', 'TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP'],
    ],
    pk: 'PRIMARY KEY (`id`)',
    keys: ['KEY `user_id` (`user_id`)', fkUser('coin_transactions_ibfk_1')],
  }),

  table('processed_payments', {
    id: AI_INT,
    cols: [
      ['transaction_id', 'VARCHAR(255) NOT NULL'],
      ['type', 'VARCHAR(30) NOT NULL'],
      ['created_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP'],
    ],
    keys: ['UNIQUE KEY `uq_transaction_id` (`transaction_id`)'],
  }),

  table('donations', {
    id: AI_INT,
    cols: [
      ['transaction_id', 'VARCHAR(255) NOT NULL'],
      ['supporter_name', 'VARCHAR(255) NULL'],
      ['supporter_message', 'TEXT NULL'],
      ['unit', 'VARCHAR(50) NULL'],
      ['quantity', 'INT NULL'],
      ['price', 'INT NULL'],
      ['total_amount', 'INT NULL'],
      ['user_id', 'BIGINT NULL'],
      ['created_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP'],
    ],
    keys: ['UNIQUE KEY `uq_donation_transaction` (`transaction_id`)', 'KEY `idx_donations_user` (`user_id`)'],
  }),

  table('reports', {
    id: AI_INT,
    cols: [
      ['reporter_id', 'BIGINT NOT NULL'],
      ['target_message_id', 'BIGINT NULL'],
      ['reason', 'TEXT NULL'],
      ['status', "VARCHAR(20) NOT NULL DEFAULT 'pending'"],
      ['created_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP'],
      ['updated_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'],
    ],
    keys: ['KEY `idx_reports_reporter` (`reporter_id`)'],
  }),

  table('broadcasts', {
    id: AI_INT,
    cols: [['message_text', 'TEXT NOT NULL'], ['created_at', 'DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP']],
  }),

  table('admin_logs', {
    id: AI_BIG,
    cols: [
      ['admin_action', 'VARCHAR(100) NOT NULL'],
      ['target', 'VARCHAR(255) NULL'],
      ['created_at', 'DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP'],
    ],
    keys: ['KEY `idx_admin_action` (`admin_action`)', 'KEY `idx_created_at` (`created_at`)'],
  }),

  table('user_bans', {
    id: AI_INT,
    cols: [
      ['telegram_id', 'BIGINT NOT NULL'],
      ['ban_type', "ENUM('permanent','temporary') NOT NULL DEFAULT 'permanent'"],
      ['reason', 'VARCHAR(500) NULL'],
      ['banned_at', 'DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP'],
      ['expires_at', 'DATETIME NULL'],
      ['banned_by', 'BIGINT NULL'], // NULL: suspend dari panel web admin tidak punya akun Telegram
      ['is_active', 'TINYINT(1) NOT NULL DEFAULT 1'],
      ['unbanned_at', 'DATETIME NULL'],
      ['unbanned_by', 'BIGINT NULL'],
    ],
    keys: ['KEY `idx_telegram_id` (`telegram_id`)', 'KEY `idx_active_expires` (`is_active`, `expires_at`)'],
  }),

  table('action_rate_limits', {
    id: AI_BIG,
    cols: [
      ['telegram_id', 'BIGINT NOT NULL'],
      ['action_type', "ENUM('confess','hitme','showme') NOT NULL"],
      ['sent_at', 'DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP'],
    ],
    keys: ['KEY `idx_user_action_time` (`telegram_id`, `action_type`, `sent_at`)'],
  }),

  table('leaderboards', {
    id: AI_INT,
    cols: [
      ['user_id', 'BIGINT NOT NULL'],
      ['type', 'VARCHAR(50) NOT NULL'],
      ['score', 'INT DEFAULT 0'],
      ['week_of_year', 'INT NOT NULL'],
      ['year', 'INT NOT NULL'],
    ],
    keys: ['UNIQUE KEY `user_leaderboard_unique` (`user_id`, `type`, `week_of_year`, `year`)', fkUser('leaderboards_ibfk_1')],
  }),

  table('user_badges', {
    id: AI_INT,
    cols: [
      ['user_id', 'BIGINT NOT NULL'],
      ['badge_title', 'VARCHAR(100) NOT NULL'],
      ['badge_icon', 'VARCHAR(10) NULL'],
      ['source_description', 'VARCHAR(255) NULL'],
      ['expires_at', 'TIMESTAMP NULL DEFAULT NULL'],
    ],
    keys: ['UNIQUE KEY `uq_badge_user` (`user_id`)', fkUser('user_badges_ibfk_1')],
  }),

  table('achievements', {
    id: AI_INT,
    cols: [
      ['name', 'VARCHAR(50) NOT NULL'],
      ['title', 'VARCHAR(100) NOT NULL'],
      ['description', 'TEXT NULL'],
      ['icon', 'VARCHAR(10) NULL'],
    ],
    keys: ['UNIQUE KEY `name` (`name`)'],
  }),

  table('user_achievements', {
    id: AI_INT,
    cols: [
      ['user_id', 'BIGINT NOT NULL'],
      ['achievement_id', 'INT NOT NULL'],
      ['unlocked_at', 'TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP'],
    ],
    keys: [
      'UNIQUE KEY `user_achievement_unique` (`user_id`, `achievement_id`)',
      'KEY `achievement_id` (`achievement_id`)',
      fkUser('user_achievements_ibfk_1'),
      'CONSTRAINT `user_achievements_ibfk_2` FOREIGN KEY (`achievement_id`) REFERENCES `achievements` (`id`) ON DELETE CASCADE',
    ],
  }),

  table('referral_rewards', {
    cols: [['level', 'INT NOT NULL'], ['reward_amount', 'DOUBLE NOT NULL DEFAULT 0']],
    pk: 'PRIMARY KEY (`level`)',
  }),

  table('referral_payouts', {
    id: AI_INT,
    cols: [
      ['recipient_id', 'BIGINT NOT NULL'],
      ['new_user_id', 'BIGINT NOT NULL'],
      ['level', 'INT NOT NULL'],
      ['reward_amount', 'DOUBLE NOT NULL'],
      ['created_at', 'TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP'],
    ],
    keys: ['KEY `idx_rp_new_user` (`new_user_id`)'],
  }),

  table('ad_view_tokens', {
    id: AI_INT,
    cols: [
      ['token', 'VARCHAR(64) NOT NULL'],
      ['user_id', 'BIGINT NOT NULL'],
      ['status', "ENUM('pending','claimed','expired') NOT NULL DEFAULT 'pending'"],
      ['created_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP'],
      ['expires_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP'],
    ],
    keys: ['UNIQUE KEY `token_UNIQUE` (`token`)', 'KEY `user_id_idx` (`user_id`)'],
  }),

  table('ad_view_history', {
    id: AI_INT,
    cols: [['user_id', 'BIGINT NOT NULL'], ['viewed_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP']],
    keys: ['KEY `user_id_viewed_at_idx` (`user_id`, `viewed_at`)'],
  }),

  table('anonymous_chats', {
    id: AI_BIG,
    cols: [
      ['confession_id', 'BIGINT UNSIGNED NOT NULL'],
      ['confessor_id', 'BIGINT NOT NULL'],
      ['hitter_id', 'BIGINT NOT NULL'],
      ['status', "ENUM('active','ended','expired') NOT NULL DEFAULT 'active'"],
      ['created_at', 'TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP'],
      ['ended_at', 'TIMESTAMP NULL DEFAULT NULL'],
      ['last_message_at', 'TIMESTAMP NULL DEFAULT NULL'],
      ['reveal_requested_by', 'BIGINT NULL DEFAULT NULL'], // migrations/004
      ['revealed_at', 'TIMESTAMP NULL DEFAULT NULL'], //        migrations/004
    ],
    keys: ['KEY `confession_id` (`confession_id`)', 'KEY `confessor_id` (`confessor_id`, `status`)', 'KEY `hitter_id` (`hitter_id`, `status`)'],
  }),

  table('hitme_requests', {
    id: AI_BIG,
    cols: [
      ['confession_author_id', 'BIGINT NOT NULL'],
      ['hitter_id', 'BIGINT NOT NULL'],
      ['confession_id', 'BIGINT UNSIGNED NOT NULL'],
      ['status', "ENUM('pending','approved','declined','expired') NOT NULL DEFAULT 'pending'"],
      ['is_super_hit', 'TINYINT(1) NOT NULL DEFAULT 0'],
      ['created_at', 'TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP'],
    ],
    keys: ['KEY `confession_author_id` (`confession_author_id`, `status`)'],
  }),

  table('showme_requests', {
    id: AI_INT,
    cols: [
      ['request_id', 'VARCHAR(64) NOT NULL'],
      ['from_user_id', 'BIGINT NOT NULL'],
      ['to_user_id', 'BIGINT NOT NULL'],
      ['message_id', 'BIGINT NOT NULL'],
      ['pending_msg_id', 'BIGINT NULL'],
      ['status', "VARCHAR(20) NOT NULL DEFAULT 'pending'"],
      ['notified_at', 'TIMESTAMP NULL'],
      ['created_at', 'TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP'],
      ['resolved_at', 'TIMESTAMP NULL'],
    ],
    keys: [
      'UNIQUE KEY `uq_showme_request_id` (`request_id`)',
      'KEY `idx_showme_owner_status` (`to_user_id`, `status`, `id`)',
      'KEY `idx_showme_from` (`from_user_id`, `to_user_id`, `message_id`, `status`)',
      'KEY `idx_showme_status_created` (`status`, `created_at`)',
    ],
  }),

  // Daget: bentuk lama (message_id/creator_id/amount NOT NULL) tidak cocok dengan kode; kolom kode ditambahkan
  // dan kolom lama dilonggarkan (lihat RELAX).
  table('dagetan', {
    id: AI_INT,
    cols: [
      ['title', 'VARCHAR(255) NULL'],
      ['prize', 'VARCHAR(255) NULL'],
      ['winner_count', 'INT NOT NULL DEFAULT 1'],
      ['ranks', 'TEXT NULL'],
      ['status', "VARCHAR(20) DEFAULT 'waiting'"],
      ['created_by', 'BIGINT NULL'],
      ['created_at', 'DATETIME DEFAULT CURRENT_TIMESTAMP'],
      ['draw_at', 'DATETIME NULL'],
      ['drawn_at', 'DATETIME NULL'],
    ],
  }),

  table('daget_winners', {
    id: AI_INT,
    cols: [
      ['daget_id', 'INT NOT NULL'],
      ['telegram_id', 'BIGINT NULL'],
      ['username', 'VARCHAR(255) NULL'],
    ],
    keys: ['KEY `daget_id` (`daget_id`)'],
  }),

  // Sesi bot Telegram ('tg') dan panel admin web ('web') agar alur setengah jalan & login admin bertahan
  // saat restart. Nama sengaja `bot_sessions`: DB produksi sudah punya tabel lama `sessions` dengan bentuk lain.
  // session_key ascii_bin: id sesi express peka huruf besar/kecil.
  table('bot_sessions', {
    pk: 'PRIMARY KEY (`scope`, `session_key`)',
    cols: [
      ['scope', 'VARCHAR(10) NOT NULL'],
      ['session_key', 'VARCHAR(128) CHARACTER SET ascii COLLATE ascii_bin NOT NULL'],
      ['data', 'MEDIUMTEXT NOT NULL'],
      ['expires_at', 'BIGINT NOT NULL'],
      ['updated_at', 'BIGINT NOT NULL DEFAULT 0'],
    ],
    keys: ['KEY `idx_bot_sessions_expires` (`expires_at`)'],
  }),

  // Log aktivitas (src/services/logger.js): satu baris per kejadian. Waktu = epoch ms (bebas zona waktu server).
  table('app_logs', {
    id: 'BIGINT NOT NULL AUTO_INCREMENT',
    cols: [
      ['ts', 'BIGINT NOT NULL'],
      ['level', 'VARCHAR(5) NOT NULL'],
      ['source', 'VARCHAR(20) NOT NULL'],
      ['message', 'VARCHAR(1000) NOT NULL'],
      ['context', 'TEXT NULL'],
      ['stack', 'TEXT NULL'],
      ['fingerprint', 'CHAR(16) NULL'],
    ],
    keys: [
      'KEY `idx_app_logs_ts` (`ts`)',
      'KEY `idx_app_logs_level_ts` (`level`, `ts`)',
      'KEY `idx_app_logs_fp_ts` (`fingerprint`, `ts`)',
    ],
  }),

  // Masalah terkelompok (warn/error/fatal) per fingerprint, ala Sentry.
  table('app_log_issues', {
    pk: 'PRIMARY KEY (`fingerprint`)',
    cols: [
      ['fingerprint', 'CHAR(16) NOT NULL'],
      ['level', 'VARCHAR(5) NOT NULL'],
      ['source', 'VARCHAR(20) NOT NULL'],
      ['title', 'VARCHAR(255) NOT NULL'],
      ['count', 'INT NOT NULL DEFAULT 0'],
      ['first_seen', 'BIGINT NOT NULL'],
      ['last_seen', 'BIGINT NOT NULL'],
      ['last_stack', 'TEXT NULL'],
      ['status', "VARCHAR(10) NOT NULL DEFAULT 'open'"],
      ['resolved_at', 'BIGINT NULL'],
      ['last_alert_at', 'BIGINT NULL'],
    ],
    keys: ['KEY `idx_app_log_issues_status_seen` (`status`, `last_seen`)'],
  }),
];

/**
 * Pelonggaran kolom yang ada: dijalankan hanya bila `needs(info)` benar. `info` = baris information_schema.COLUMNS.
 */
export const RELAX = [
  {
    table: 'user_bans', column: 'banned_by',
    reason: 'suspend dari panel web admin tidak punya akun Telegram (banned_by NULL)',
    needs: (c) => c.IS_NULLABLE === 'NO',
    sql: 'ALTER TABLE `user_bans` MODIFY COLUMN `banned_by` BIGINT NULL',
  },
  {
    table: 'confessions', column: 'status',
    reason: "laporan admin menandai menfess 'deleted'; ENUM lama tidak memuat nilai itu",
    needs: (c) => /^enum\(/i.test(c.COLUMN_TYPE) && !/'deleted'/i.test(c.COLUMN_TYPE),
    sql: "ALTER TABLE `confessions` MODIFY COLUMN `status` ENUM('pending','published','failed','deleted') NOT NULL DEFAULT 'pending'",
  },
  ...[
    ['dagetan', 'message_id', 'BIGINT NULL'],
    ['dagetan', 'creator_id', 'BIGINT NULL'],
    ['dagetan', 'amount', 'INT NULL'],
    ['daget_winners', 'winner_id', 'BIGINT NULL'],
    ['daget_winners', 'amount', 'INT NULL'],
  ].map(([t, column, type]) => ({
    table: t, column,
    reason: 'kolom bentuk lama yang tidak diisi kode (NOT NULL tanpa default membuat INSERT gagal)',
    needs: (c) => c.IS_NULLABLE === 'NO',
    sql: `ALTER TABLE \`${t}\` MODIFY COLUMN \`${column}\` ${type}`,
  })),
];

/** Baris yang wajib ada (INSERT IGNORE: tidak menimpa yang sudah ada). */
export const SEEDS = [
  {
    table: 'rank_confession_limits', key: ['rank', 'member'],
    reason: "rank bawaan 'member' dipakai semua user baru",
    sql: "INSERT IGNORE INTO `rank_confession_limits` (`rank`, `max_count`, `is_active`, `hitme_max_count`, `showme_max_count`, `price_coins`, `price_idr`) VALUES ('member', 1, 1, 1, 1, 0, 0)",
  },
  ...[1, 2, 3, 4, 5].map((level) => ({
    table: 'referral_rewards', key: ['level', level],
    reason: `baris level ${level}: admin hanya bisa UPDATE reward (tidak ada INSERT), nilai awal 0`,
    sql: `INSERT IGNORE INTO \`referral_rewards\` (\`level\`, \`reward_amount\`) VALUES (${level}, 0)`,
  })),
];

export const TABLE_NAMES = TABLES.map((t) => t.name);

// Memastikan schema test (schema.sql + schema.missing.sql) lengkap dan idempoten.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { applySchema, closeDb, db } from './helpers/db.js';

const REQUIRED_TABLES = [
  'users', 'confessions', 'chat_sessions', 'anonymous_messages', 'reveal_status',
  'reports', 'bot_config', 'donations', 'rank_confession_limits', 'user_wallets',
  'coin_transactions', 'leaderboards', 'user_badges', 'dagetan', 'daget_winners',
  'user_bans', 'action_rate_limits', 'referral_rewards', 'referral_payouts',
  'ad_view_tokens', 'ad_view_history', 'app_logs', 'app_log_issues',
];

const REQUIRED_COLUMNS = {
  users: ['confession_count', 'is_cofounder', 'referrer_id', 'free_menfess_balance'],
  confessions: ['status'],
  dagetan: ['title', 'prize', 'ranks', 'created_by', 'drawn_at'],
  daget_winners: ['telegram_id', 'username'],
  rank_confession_limits: ['emoji'],
};

// Menguji skema TEST lama (schema.sql + schema.missing.sql); tidak relevan pada mode TEST_SCHEMA_SOURCE=sync.
describe.skipIf(process.env.TEST_SCHEMA_SOURCE === 'sync')('schema test DB', () => {
  beforeAll(async () => {
    await applySchema();
    await applySchema(); // kedua kali tidak boleh error
  });
  afterAll(closeDb);

  it('memiliki semua tabel yang dipakai kode', async () => {
    const [rows] = await db.query(
      'SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()'
    );
    const names = rows.map((r) => r.name.toLowerCase());
    for (const t of REQUIRED_TABLES) expect(names, `tabel ${t}`).toContain(t);
  });

  it('memiliki kolom tambahan yang dipakai kode', async () => {
    for (const [table, cols] of Object.entries(REQUIRED_COLUMNS)) {
      const [rows] = await db.query(
        'SELECT column_name AS name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ?',
        [table]
      );
      const have = rows.map((r) => r.name.toLowerCase());
      for (const c of cols) expect(have, `${table}.${c}`).toContain(c);
    }
  });
});

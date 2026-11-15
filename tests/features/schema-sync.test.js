// Sinkronisasi skema produksi (src/db/schema-spec.js + schema-sync.js, dipakai `npm run db:check/db:sync`).
// Memakai database sementara `menfess_bot_sync_test` (dibuat & dihapus oleh test ini, hanya di host lokal).
import mysql from 'mysql2/promise';
import { describe, it, expect, beforeEach, afterAll, beforeAll } from 'vitest';
import { TABLES, TABLE_NAMES } from '../../src/db/schema-spec.js';
import { planSchemaSync, applySchemaSync, describeAction } from '../../src/db/schema-sync.js';
import { assertSafeTestDb } from '../helpers/db.js';

const SCRATCH = 'menfess_bot_sync_test';
const base = () => ({
  host: process.env.DB_HOST,
  port: process.env.DB_PORT || 3306,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
});

let admin;
let conn;
const q = async (sql, params = []) => (await conn.query(sql, params))[0];
const tables = async () => (await q('SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()')).map((r) => r.name.toLowerCase());
const kinds = (plan) => plan.reduce((m, a) => ({ ...m, [a.kind]: (m[a.kind] ?? 0) + 1 }), {});
const has = (plan, kind, table, column) => plan.some((a) => a.kind === kind && a.table === table && (column === undefined || a.column === column));

async function freshDb() {
  await admin.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
  await admin.query(`CREATE DATABASE \`${SCRATCH}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await conn.query(`USE \`${SCRATCH}\``);
}

/** Skema produksi bergaya README (lama): users tanpa kolom rank (pakai rank_id), enum status lama, banned_by NOT NULL, dagetan bentuk lama. */
async function legacyReadmeSchema() {
  await q(`CREATE TABLE ranks (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, name VARCHAR(255) NOT NULL,
    type ENUM('permanent','subscription') NOT NULL, price_coins INT NOT NULL DEFAULT 0,
    PRIMARY KEY (id), UNIQUE KEY name (name)) ENGINE=InnoDB`);
  await q(`CREATE TABLE users (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, telegram_id BIGINT NOT NULL, username VARCHAR(255) DEFAULT NULL,
    hide_username TINYINT(1) NOT NULL DEFAULT 0, gender VARCHAR(20) DEFAULT NULL, origin VARCHAR(100) DEFAULT NULL,
    is_active TINYINT(1) NOT NULL DEFAULT 1, registered_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    rank_id BIGINT UNSIGNED DEFAULT NULL,
    PRIMARY KEY (id), UNIQUE KEY uq_telegram_id (telegram_id),
    CONSTRAINT fk_users_rank FOREIGN KEY (rank_id) REFERENCES ranks (id) ON DELETE SET NULL) ENGINE=InnoDB`);
  await q(`CREATE TABLE confessions (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT, telegram_id BIGINT NOT NULL, message_text TEXT NOT NULL,
    channel_message_id BIGINT DEFAULT NULL, created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, tags VARCHAR(255) DEFAULT NULL,
    status ENUM('pending','published','failed') NOT NULL DEFAULT 'pending', PRIMARY KEY (id)) ENGINE=InnoDB`);
  await q(`CREATE TABLE user_bans (
    id INT UNSIGNED NOT NULL AUTO_INCREMENT, telegram_id BIGINT NOT NULL,
    ban_type ENUM('permanent','temporary') NOT NULL DEFAULT 'permanent', reason VARCHAR(500) DEFAULT NULL,
    banned_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, expires_at DATETIME DEFAULT NULL,
    banned_by BIGINT NOT NULL, is_active TINYINT(1) NOT NULL DEFAULT 1, unbanned_at DATETIME DEFAULT NULL, unbanned_by BIGINT DEFAULT NULL,
    PRIMARY KEY (id)) ENGINE=InnoDB`);
  await q(`CREATE TABLE dagetan (
    id INT NOT NULL AUTO_INCREMENT, message_id BIGINT NOT NULL, creator_id BIGINT NOT NULL, amount INT NOT NULL,
    winner_count INT NOT NULL, status VARCHAR(20) DEFAULT 'waiting', created_at DATETIME DEFAULT CURRENT_TIMESTAMP, draw_at DATETIME DEFAULT NULL,
    PRIMARY KEY (id)) ENGINE=InnoDB`);
  await q(`CREATE TABLE daget_winners (
    id INT NOT NULL AUTO_INCREMENT, daget_id INT NOT NULL, winner_id BIGINT NOT NULL, amount INT NOT NULL,
    win_at DATETIME DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (id), KEY daget_id (daget_id),
    CONSTRAINT daget_winners_ibfk_1 FOREIGN KEY (daget_id) REFERENCES dagetan (id) ON DELETE CASCADE) ENGINE=InnoDB`);
}

// DDL ke ~30 tabel InnoDB bisa memakan 4-7 dtk (disk/OneDrive); batas bawaan 5 dtk membuat tes ini kadang gagal (flake).
describe('sinkronisasi skema produksi', { timeout: 60_000 }, () => {
  beforeAll(async () => {
    assertSafeTestDb(); // menolak host non-lokal
    admin = await mysql.createConnection(base());
    conn = await mysql.createConnection({ ...base(), multipleStatements: false });
  });
  beforeEach(freshDb);
  afterAll(async () => {
    await admin.query(`DROP DATABASE IF EXISTS \`${SCRATCH}\``);
    await conn.end();
    await admin.end();
  });

  describe('DB kosong', () => {
    it('rencana: membuat SEMUA tabel spesifikasi + mengisi baris wajib', async () => {
      const plan = await planSchemaSync(conn);
      expect(kinds(plan).create).toBe(TABLES.length);
      expect(kinds(plan).seed).toBe(6); // member + 5 level referral
      expect(plan.filter((a) => a.kind === 'create').map((a) => a.table).sort()).toEqual([...TABLE_NAMES].sort());
    });

    it('rencana (dry run) tidak mengubah database', async () => {
      await planSchemaSync(conn);
      expect(await tables()).toHaveLength(0);
    });

    it('terapkan: tabel lengkap, baris wajib ada, rencana berikutnya kosong; terapkan lagi = tidak melakukan apa pun', async () => {
      const plan = await planSchemaSync(conn);
      const done = await applySchemaSync(conn, plan);
      expect(done).toBe(plan.length);
      expect((await tables()).sort()).toEqual([...TABLE_NAMES].sort());

      expect(await q("SELECT `rank`, max_count, is_active FROM rank_confession_limits")).toEqual([{ rank: 'member', max_count: 1, is_active: 1 }]);
      expect((await q('SELECT level, reward_amount FROM referral_rewards ORDER BY level')).map((r) => [r.level, r.reward_amount])).toEqual([[1, 0], [2, 0], [3, 0], [4, 0], [5, 0]]);

      expect(await planSchemaSync(conn)).toEqual([]);
      expect(await applySchemaSync(conn, await planSchemaSync(conn))).toBe(0);
    });

    it('urutan tindakan: create sebelum seed (seed butuh tabelnya)', async () => {
      const plan = await planSchemaSync(conn);
      const lastCreate = plan.map((a) => a.kind).lastIndexOf('create');
      const firstSeed = plan.map((a) => a.kind).indexOf('seed');
      expect(lastCreate).toBeLessThan(firstSeed);
    });

    it('baris wajib tidak menimpa data yang sudah ada (INSERT IGNORE)', async () => {
      await applySchemaSync(conn, await planSchemaSync(conn));
      await q("UPDATE rank_confession_limits SET max_count = 7 WHERE `rank` = 'member'");
      await q('UPDATE referral_rewards SET reward_amount = 0.5 WHERE level = 1');
      expect(await planSchemaSync(conn)).toEqual([]); // tidak ada seed baru
      await q("DELETE FROM referral_rewards WHERE level = 3"); // baris hilang -> dikembalikan, yang lain utuh
      const plan = await planSchemaSync(conn);
      expect(kinds(plan)).toEqual({ seed: 1 });
      await applySchemaSync(conn, plan);
      expect((await q("SELECT max_count FROM rank_confession_limits WHERE `rank` = 'member'"))[0].max_count).toBe(7);
      expect((await q('SELECT reward_amount FROM referral_rewards WHERE level = 1'))[0].reward_amount).toBe(0.5);
      expect(await q('SELECT * FROM referral_rewards')).toHaveLength(5);
    });

    it('FK ke users dibuat pada tabel baru: dompet untuk user yang tidak ada ditolak', async () => {
      await applySchemaSync(conn, await planSchemaSync(conn));
      await expect(q('INSERT INTO user_wallets (user_id, balance) VALUES (999, 1)')).rejects.toMatchObject({ code: 'ER_NO_REFERENCED_ROW_2' });
      await q("INSERT INTO users (telegram_id, username) VALUES (999, 'x')");
      await q('INSERT INTO user_wallets (user_id, balance) VALUES (999, 1.25)');
      await q('DELETE FROM users WHERE telegram_id = 999');
      expect(await q('SELECT * FROM user_wallets')).toHaveLength(0); // ON DELETE CASCADE
    });
  });

  describe('DB lama bergaya README (tanpa users.rank, enum status lama, dst.)', () => {
    beforeEach(async () => {
      await legacyReadmeSchema();
      await q("INSERT INTO ranks (id, name, type, price_coins) VALUES (1, 'Gold', 'permanent', 50), (2, 'Silver', 'permanent', 20)");
      await q("INSERT INTO users (telegram_id, username, rank_id) VALUES (101, 'a', 1), (102, 'b', 2), (103, 'c', NULL)");
      await q("INSERT INTO confessions (telegram_id, message_text, status) VALUES (101, 'halo', 'published')");
      await q("INSERT INTO dagetan (message_id, creator_id, amount, winner_count) VALUES (1, 1, 1, 2)");
    });

    it('rencana memuat perbaikan yang tepat (kolom hilang, enum, NOT NULL, salin rank, tabel baru)', async () => {
      const plan = await planSchemaSync(conn);
      for (const col of ['rank', 'free_menfess_balance', 'referrer_id', 'is_cofounder', 'confession_count', 'hide_gender', 'hide_origin']) {
        expect(has(plan, 'add_column', 'users', col), `users.${col}`).toBe(true);
      }
      expect(has(plan, 'relax', 'confessions', 'status')).toBe(true);
      expect(has(plan, 'relax', 'user_bans', 'banned_by')).toBe(true);
      for (const col of ['message_id', 'creator_id', 'amount']) expect(has(plan, 'relax', 'dagetan', col)).toBe(true);
      for (const col of ['winner_id', 'amount']) expect(has(plan, 'relax', 'daget_winners', col)).toBe(true);
      expect(has(plan, 'add_column', 'dagetan', 'title')).toBe(true);
      expect(has(plan, 'add_column', 'daget_winners', 'telegram_id')).toBe(true);
      expect(has(plan, 'data', 'users', 'rank')).toBe(true);
      expect(has(plan, 'create', 'rank_confession_limits')).toBe(true);
      expect(has(plan, 'create', 'anonymous_chats')).toBe(true);
      // tabel yang sudah ada tidak dibuat ulang
      expect(has(plan, 'create', 'users')).toBe(false);
      expect(has(plan, 'create', 'confessions')).toBe(false);
    });

    it('terapkan: rencana berikutnya kosong; data lama utuh; rank lama disalin (huruf kecil)', async () => {
      await applySchemaSync(conn, await planSchemaSync(conn));
      expect(await planSchemaSync(conn)).toEqual([]);

      expect((await q('SELECT telegram_id, `rank` FROM users ORDER BY telegram_id')).map((r) => [Number(r.telegram_id), r.rank]))
        .toEqual([[101, 'gold'], [102, 'silver'], [103, 'member']]);
      expect(await q('SELECT message_text, status FROM confessions')).toEqual([{ message_text: 'halo', status: 'published' }]);
      expect((await q('SELECT winner_count FROM dagetan'))[0].winner_count).toBe(2);
    });

    it('setelah terapkan, kode bisa menulis hal yang sebelumnya gagal', async () => {
      await applySchemaSync(conn, await planSchemaSync(conn));
      await q("UPDATE confessions SET status = 'deleted' WHERE telegram_id = 101"); // enum lama menolak nilai ini
      await q("INSERT INTO user_bans (telegram_id, ban_type, reason, banned_by) VALUES (101, 'permanent', 'admin suspend', NULL)"); // banned_by NOT NULL menolak
      await q("INSERT INTO dagetan (title, winner_count, ranks, draw_at, created_by) VALUES ('Pulsa', 1, '[\"gold\"]', NOW(), 5)"); // kolom lama NOT NULL tanpa default menolak
      await q('INSERT INTO daget_winners (daget_id, telegram_id, username) VALUES (1, 101, "a")');
      await q("INSERT INTO users (telegram_id, username) VALUES (555, 'baru')"); // rank default 'member'
      expect((await q('SELECT `rank` FROM users WHERE telegram_id = 555'))[0].rank).toBe('member');
    });

    it('tanpa tabel ranks: kolom rank ditambahkan tanpa salin data (tidak error)', async () => {
      await q('ALTER TABLE users DROP FOREIGN KEY fk_users_rank');
      await q('DROP TABLE ranks');
      const plan = await planSchemaSync(conn);
      expect(has(plan, 'data', 'users')).toBe(false);
      await applySchemaSync(conn, plan);
      expect(await planSchemaSync(conn)).toEqual([]);
    });
  });

  describe('keselamatan', () => {
    it('tidak pernah menghasilkan DROP / DELETE / TRUNCATE', async () => {
      await legacyReadmeSchema();
      const plan = await planSchemaSync(conn);
      // ("ON DELETE CASCADE" pada FK tabel baru sah; yang dilarang adalah pernyataan perusak)
      for (const a of plan) {
        expect(a.sql).not.toMatch(/^\s*(DROP|DELETE|TRUNCATE|RENAME)\b/i);
        expect(a.sql).not.toMatch(/\bALTER\s+TABLE\s+\S+\s+(DROP|RENAME)\b/i);
      }
    });

    it('tindakan gagal: pesan menyebut tindakan yang gagal, tindakan sesudahnya tidak dijalankan', async () => {
      const plan = await planSchemaSync(conn);
      const broken = [{ kind: 'create', table: 'x', sql: 'CREATE TABLE tidak valid' }, ...plan];
      await expect(applySchemaSync(conn, broken)).rejects.toThrow(/Gagal pada create x/);
      expect(await tables()).toHaveLength(0);
    });

    it('describeAction menjelaskan tindakan dalam bahasa Indonesia', async () => {
      await legacyReadmeSchema();
      const text = (await planSchemaSync(conn)).map(describeAction).join('\n');
      expect(text).toMatch(/TAMBAH KOLOM users\.rank/);
      expect(text).toMatch(/LONGGARKAN user_bans\.banned_by — suspend dari panel web admin/);
      expect(text).toMatch(/BUAT TABEL rank_confession_limits/);
      expect(text).toMatch(/SALIN DATA users\.rank/);
    });
  });
});

describe('spesifikasi vs skema test', () => {
  it('setiap tabel punya CREATE yang memuat semua kolomnya (tidak ada kolom hilang dari DDL)', () => {
    for (const t of TABLES) {
      for (const col of Object.keys(t.columns)) expect(t.create, `${t.name}.${col}`).toContain(`\`${col}\``);
    }
  });

  it('nama tabel unik dan tidak memuat tabel legacy', () => {
    expect(new Set(TABLE_NAMES).size).toBe(TABLE_NAMES.length);
    for (const legacy of ['chat_sessions', 'anonymous_messages', 'reveal_status', 'ranks']) expect(TABLE_NAMES).not.toContain(legacy);
  });
});

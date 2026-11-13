// Helper database test (MySQL, sama dengan production, tapi DB terpisah).
// db.js memaksa database = menfess_bot_test saat NODE_ENV=test. Guard di bawah
// menolak jalan jika host bukan lokal, supaya DB asli/remote tidak tersentuh.
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../../src/services/db.js';

const SAFE_HOSTS = ['localhost', '127.0.0.1', '::1'];

export function assertSafeTestDb() {
  const host = process.env.DB_HOST || 'localhost';
  if (process.env.NODE_ENV !== 'test') {
    throw new Error('Test DB helper hanya boleh dipakai dengan NODE_ENV=test');
  }
  if (!SAFE_HOSTS.includes(host)) {
    throw new Error(`Menolak menjalankan test: DB_HOST="${host}" bukan lokal`);
  }
}

const SCHEMA_FILES = ['tests/schema.sql', 'tests/schema.missing.sql'];
// 1060 = ER_DUP_FIELDNAME: ALTER ... ADD COLUMN yang sudah pernah dijalankan.
const IGNORED_ALTER_ERRNO = [1060];

function splitStatements(sql) {
  // Buang komentar "-- ..." (seluruh baris maupun akhir baris) sebelum memecah di ';'.
  // Asumsi: file schema tidak memuat " -- " di dalam string literal.
  const withoutComments = sql.replace(/(^|\s)--.*$/gm, '$1');
  return withoutComments
    .split(/;\s*(?:\r?\n|$)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Buat tabel dari tests/schema.sql lalu tests/schema.missing.sql. Idempoten:
 * CREATE TABLE IF NOT EXISTS, dan ALTER yang kolomnya sudah ada diabaikan.
 */
export async function applySchema() {
  assertSafeTestDb();
  for (const file of SCHEMA_FILES) {
    const sql = fs.readFileSync(path.resolve(file), 'utf8');
    for (const stmt of splitStatements(sql)) {
      try {
        await db.query(stmt);
      } catch (err) {
        const isAlter = /^ALTER\s/i.test(stmt);
        if (isAlter && IGNORED_ALTER_ERRNO.includes(err.errno)) continue;
        err.message = `[${file}] ${err.message}\n  SQL: ${stmt.slice(0, 120)}`;
        throw err;
      }
    }
  }
}

/**
 * Kosongkan tabel di DB test. Panggil di beforeEach.
 * Tanpa argumen: semua tabel (lambat). Dengan daftar nama: hanya tabel itu.
 */
export async function resetDb(tables = null) {
  assertSafeTestDb();
  let names = tables;
  if (!names) {
    const [rows] = await db.query(
      'SELECT table_name AS name FROM information_schema.tables WHERE table_schema = DATABASE()'
    );
    names = rows.map((r) => r.name);
  }
  const conn = await db.getConnection();
  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const name of names) await conn.query('TRUNCATE TABLE `' + name + '`');
  } finally {
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
    conn.release();
  }
}

/** Sisipkan satu user ke tabel users; kembalikan objek yang disisipkan. */
export async function seedUser(overrides = {}) {
  const user = {
    telegram_id: 111111,
    username: 'alice',
    gender: 'laki-laki',
    origin: 'Bandung',
    rank: 'member',
    ...overrides,
  };
  const cols = Object.keys(user);
  await db.query(
    'INSERT INTO users (' + cols.map((c) => '`' + c + '`').join(', ') + ') VALUES (' + cols.map(() => '?').join(', ') + ')',
    Object.values(user)
  );
  return user;
}

export async function closeDb() {
  await db.end();
}

export { db };

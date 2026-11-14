// Dijalankan sekali sebelum semua test (vitest globalSetup): membangun DB test dari nol.
// Berjalan di proses utama, jadi env harus diset sebelum src/services/db.js diimpor.
//
// DB `menfess_bot_test` SELALU dibuat ulang kosong (hanya host lokal; lihat assertSafeTestDb) agar hasil test
// tidak bergantung pada sisa run sebelumnya (mis. bentuk skema dari mode lain).
//
// Mode biasa: tests/schema.sql + tests/schema.missing.sql (applySchema).
// Mode `TEST_SCHEMA_SOURCE=sync`: dibangun HANYA dari src/db/schema-spec.js (yang dipakai `npm run db:sync`
// di produksi). Jika seluruh suite lulus dalam mode ini, spesifikasi skema produksi mencakup semua yang
// dibutuhkan kode:   TEST_SCHEMA_SOURCE=sync npm test
export default async function globalSetup() {
  process.env.NODE_ENV = 'test';
  const { applySchema, assertSafeTestDb, closeDb } = await import('./helpers/db.js');
  assertSafeTestDb();

  const mysql = (await import('mysql2/promise')).default;
  const admin = await mysql.createConnection({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT || 3306,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
  });
  try {
    await admin.query('DROP DATABASE IF EXISTS `menfess_bot_test`');
    await admin.query('CREATE DATABASE `menfess_bot_test` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci');
  } finally {
    await admin.end();
  }

  try {
    if (process.env.TEST_SCHEMA_SOURCE === 'sync') {
      const { db } = await import('../src/services/db.js');
      const { planSchemaSync, applySchemaSync } = await import('../src/db/schema-sync.js');
      await applySchemaSync(db, await planSchemaSync(db));
    } else {
      await applySchema();
    }
  } finally {
    await closeDb();
  }
}

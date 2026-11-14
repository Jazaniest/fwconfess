#!/usr/bin/env node
/**
 * Cek / sinkronkan skema database dengan yang dibutuhkan kode.
 *
 *   npm run db:check   -> hanya menampilkan rencana (tidak mengubah apa pun); kode keluar 1 bila ada selisih
 *   npm run db:sync    -> menerapkan rencana (aditif & idempoten), lalu memverifikasi ulang
 *
 * Database yang dipakai = DB_NAME di .env (atau menfess_bot_test bila NODE_ENV=test).
 * SELALU backup database dulu sebelum db:sync.
 */
import dotenv from 'dotenv';
import { db } from '../src/services/db.js';
import { planSchemaSync, applySchemaSync, describeAction } from '../src/db/schema-sync.js';

dotenv.config();

const apply = process.argv.includes('--apply');
const showSql = process.argv.includes('--sql') || !apply;

async function main() {
  const [[{ name }]] = await db.query('SELECT DATABASE() AS name');
  console.log(`Database: ${name} @ ${process.env.DB_HOST || 'localhost'}\n`);

  const plan = await planSchemaSync(db);
  if (plan.length === 0) {
    console.log('✅ Skema sudah sesuai dengan yang dibutuhkan kode. Tidak ada yang perlu dilakukan.');
    return 0;
  }

  console.log(`${plan.length} perbedaan ditemukan:\n`);
  for (const a of plan) {
    console.log(`  • ${describeAction(a)}`);
    if (showSql) console.log(`      ${a.sql.replace(/\s*\n\s*/g, ' ')}`);
  }

  if (!apply) {
    console.log('\nBelum ada yang diubah. Backup database, lalu jalankan: npm run db:sync');
    return 1;
  }

  console.log('\nMenerapkan...');
  await applySchemaSync(db, plan, { onStep: (a, n) => console.log(`  ✓ [${n}/${plan.length}] ${describeAction(a)}`) });

  const remaining = await planSchemaSync(db);
  if (remaining.length > 0) {
    console.error(`\n⚠️ Masih ada ${remaining.length} perbedaan setelah sinkronisasi:`);
    for (const a of remaining) console.error(`  • ${describeAction(a)}`);
    return 1;
  }
  console.log('\n✅ Selesai. Skema sesuai.');
  return 0;
}

main()
  .then((code) => { process.exitCode = code; })
  .catch((err) => {
    console.error('❌', err.message);
    process.exitCode = 2;
  })
  .finally(() => db.end());

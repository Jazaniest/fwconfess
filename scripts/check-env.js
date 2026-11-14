#!/usr/bin/env node
/**
 * Validasi .env tanpa menjalankan bot:  npm run env:check
 * Kode keluar 1 bila ada masalah WAJIB; peringatan saja = 0. Nilai variabel tidak pernah dicetak.
 */
import dotenv from 'dotenv';
import { validateEnv } from '../src/config/env.js';

dotenv.config({ quiet: true });

const { errors, warnings } = validateEnv(process.env);
for (const e of errors) console.error(`❌ ${e}`);
for (const w of warnings) console.warn(`⚠️  ${w}`);

if (errors.length === 0 && warnings.length === 0) console.log('✅ Semua variabel lingkungan lengkap dan valid.');
else if (errors.length === 0) console.log(`\n✅ Tidak ada masalah wajib (${warnings.length} peringatan di atas).`);
else console.error(`\n${errors.length} masalah wajib. Bot tidak akan mau start.`);

process.exitCode = errors.length > 0 ? 1 : 0;

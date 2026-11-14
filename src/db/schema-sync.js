/**
 * Bandingkan DB yang berjalan dengan src/db/schema-spec.js dan (opsional) terapkan perbedaannya.
 * Aditif dan idempoten: menjalankan dua kali tidak mengubah apa pun pada kali kedua.
 */
import { TABLES, RELAX, SEEDS } from './schema-spec.js';

const KIND_ORDER = ['create', 'add_column', 'relax', 'data', 'seed'];

/**
 * @param {{query: Function}} conn  pool/koneksi mysql2/promise yang terarah ke database target
 * @returns {Promise<Array<{kind: string, table: string, column?: string, sql: string, reason?: string}>>}
 *   daftar tindakan yang perlu dilakukan, berurutan (kosong = skema sudah sesuai)
 */
export async function planSchemaSync(conn) {
  const [tableRows] = await conn.query('SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()');
  const have = new Set(tableRows.map((r) => String(r.name).toLowerCase()));

  const [colRows] = await conn.query(
    'SELECT TABLE_NAME, COLUMN_NAME, IS_NULLABLE, COLUMN_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE()'
  );
  const cols = new Map(); // table(lower) -> Map(column(lower) -> info)
  for (const r of colRows) {
    const t = String(r.TABLE_NAME).toLowerCase();
    if (!cols.has(t)) cols.set(t, new Map());
    cols.get(t).set(String(r.COLUMN_NAME).toLowerCase(), r);
  }

  const actions = [];
  const created = new Set();

  for (const spec of TABLES) {
    if (!have.has(spec.name)) {
      actions.push({ kind: 'create', table: spec.name, sql: spec.create });
      created.add(spec.name);
      continue;
    }
    const existing = cols.get(spec.name) ?? new Map();
    for (const [column, ddl] of Object.entries(spec.columns)) {
      if (!existing.has(column.toLowerCase())) {
        actions.push({ kind: 'add_column', table: spec.name, column, sql: `ALTER TABLE \`${spec.name}\` ADD COLUMN \`${column}\` ${ddl}` });
      }
    }
  }

  for (const r of RELAX) {
    const info = cols.get(r.table)?.get(r.column.toLowerCase());
    if (info && r.needs(info)) actions.push({ kind: 'relax', table: r.table, column: r.column, sql: r.sql, reason: r.reason });
  }

  // DB lama bergaya README memakai users.rank_id -> ranks.id; kolom users.rank baru berisi 'member' untuk semua.
  // Salin nama rank lama (huruf kecil) agar user tidak turun pangkat diam-diam.
  const addsUserRank = actions.some((a) => a.kind === 'add_column' && a.table === 'users' && a.column === 'rank');
  if (addsUserRank && cols.get('users')?.has('rank_id') && have.has('ranks')) {
    actions.push({
      kind: 'data', table: 'users', column: 'rank',
      sql: 'UPDATE `users` u JOIN `ranks` r ON r.`id` = u.`rank_id` SET u.`rank` = LOWER(r.`name`) WHERE u.`rank_id` IS NOT NULL',
      reason: 'salin rank lama (users.rank_id -> ranks.name) ke kolom users.rank yang baru',
    });
  }

  for (const s of SEEDS) {
    const [column, value] = s.key;
    let missing = created.has(s.table);
    if (!missing && have.has(s.table)) {
      const hasKeyColumn = cols.get(s.table)?.has(column.toLowerCase());
      if (hasKeyColumn) {
        const [rows] = await conn.query(`SELECT 1 FROM \`${s.table}\` WHERE \`${column}\` = ? LIMIT 1`, [value]);
        missing = rows.length === 0;
      } else {
        missing = true; // kolom kunci akan ditambahkan oleh tindakan sebelumnya
      }
    }
    if (missing) actions.push({ kind: 'seed', table: s.table, sql: s.sql, reason: s.reason });
  }

  return actions.sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind));
}

/**
 * Jalankan tindakan satu per satu (berhenti di kegagalan pertama dengan pesan yang menyebut tindakannya).
 * @returns {Promise<number>} jumlah tindakan yang dijalankan
 */
export async function applySchemaSync(conn, actions, { onStep } = {}) {
  let done = 0;
  for (const a of actions) {
    try {
      await conn.query(a.sql);
    } catch (err) {
      err.message = `Gagal pada ${a.kind} ${a.table}${a.column ? '.' + a.column : ''}: ${err.message}`;
      throw err;
    }
    done++;
    onStep?.(a, done);
  }
  return done;
}

/** Ringkas satu tindakan untuk ditampilkan ke manusia. */
export function describeAction(a) {
  const target = a.column ? `${a.table}.${a.column}` : a.table;
  const label = { create: 'BUAT TABEL', add_column: 'TAMBAH KOLOM', relax: 'LONGGARKAN', data: 'SALIN DATA', seed: 'ISI BARIS' }[a.kind] ?? a.kind;
  return `${label} ${target}${a.reason ? ` — ${a.reason}` : ''}`;
}

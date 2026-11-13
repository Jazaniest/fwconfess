// Dijalankan sekali sebelum semua test (vitest globalSetup): memastikan schema test ada.
// Berjalan di proses utama, jadi env harus diset sebelum src/services/db.js diimpor.
export default async function globalSetup() {
  process.env.NODE_ENV = 'test';
  const { applySchema, closeDb } = await import('./helpers/db.js');
  try {
    await applySchema();
  } finally {
    await closeDb();
  }
}

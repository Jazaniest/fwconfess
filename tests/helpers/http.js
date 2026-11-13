// Mock HTTP keluar memakai nock. Default (tests/setup.js): semua request keluar DIBLOKIR.
// Pakai mockApi() untuk mengizinkan request tertentu di satu test; dibersihkan otomatis
// oleh afterEach di tests/setup.js.
import nock from 'nock';

export { nock };

/**
 * mockApi('https://api.trakteer.id')
 *   .post('/v1/x').reply(200, { ok: true });
 */
export function mockApi(baseUrl) {
  return nock(baseUrl);
}

/** Pastikan semua mock yang dipasang benar-benar terpakai. */
export function assertAllMocksUsed() {
  if (!nock.isDone()) {
    const pending = nock.pendingMocks();
    nock.cleanAll();
    throw new Error(`Mock HTTP belum terpakai: ${pending.join(', ')}`);
  }
}

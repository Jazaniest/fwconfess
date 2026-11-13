// Paket top up koin. Satu sumber kebenaran untuk menu /topup (economy.js) dan webhook (routes/payment.js).
export const COIN_PACKAGES = {
  koin_10: { label: '10 Koin', coins: 10, price: 10000 },
  koin_50: { label: '50 Koin', coins: 50, price: 45000 },
  koin_100: { label: '100 Koin', coins: 100, price: 80000 },
};

// Satuan Trakteer = Rp1.000 (sama dengan pembelian rank: quantity = harga / 1000).
export const TRAKTEER_UNIT_IDR = 1000;

/** supporter_message untuk top up: TOPUP;{item};{USER_ID} */
export function buildTopupMessage(item, userId) {
  return `TOPUP;${item};${userId}`;
}

/** Parse "TOPUP;item;userId" -> { item, userId } atau null bila format salah. */
export function parseTopupMessage(message) {
  if (typeof message !== 'string') return null;
  const parts = message.split(';');
  if (parts.length !== 3 || parts[0] !== 'TOPUP' || !/^\d{1,15}$/.test(parts[2])) return null;
  if (!Object.hasOwn(COIN_PACKAGES, parts[1])) return null;
  return { item: parts[1], userId: Number(parts[2]) };
}

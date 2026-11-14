/**
 * Pembatas percobaan GAGAL sederhana di memori (mis. login admin): setelah `max` kegagalan dalam
 * `windowMs`, kunci diblokir sampai kegagalan tertua keluar dari jendela. Keberhasilan mereset hitungan.
 */
export class FailureLimiter {
  constructor({ max = 5, windowMs = 15 * 60 * 1000, now = () => Date.now() } = {}) {
    this.max = max;
    this.windowMs = windowMs;
    this.now = now;
    this.failures = new Map(); // key -> [timestamp, ...]
  }

  _recent(key) {
    const cutoff = this.now() - this.windowMs;
    const list = (this.failures.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length) this.failures.set(key, list);
    else this.failures.delete(key);
    return list;
  }

  /** Milidetik sampai boleh mencoba lagi (0 = tidak diblokir). */
  retryAfterMs(key) {
    const list = this._recent(key);
    if (list.length < this.max) return 0;
    return Math.max(0, list[list.length - this.max] + this.windowMs - this.now());
  }

  isBlocked(key) {
    return this.retryAfterMs(key) > 0;
  }

  recordFailure(key) {
    this._recent(key);
    const list = this.failures.get(key) ?? [];
    list.push(this.now());
    this.failures.set(key, list);
  }

  reset(key) {
    this.failures.delete(key);
  }

  clear() {
    this.failures.clear();
  }
}

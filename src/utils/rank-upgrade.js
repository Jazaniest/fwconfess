export const LIMIT_FIELDS = ['max_count', 'hitme_max_count', 'showme_max_count'];

/**
 * Rank target dianggap peningkatan jika melebihi rank sekarang di minimal satu batas
 * (menfess / hit me / show me). Rank yang sama atau lebih rendah di semua batas ditolak.
 * Rank sekarang tanpa baris di rank_confession_limits (mis. sudah dihapus) -> boleh.
 */
export function isUpgrade(currentLimits, targetLimits) {
    if (!currentLimits) return true;
    return LIMIT_FIELDS.some(f => Number(targetLimits[f] ?? 0) > Number(currentLimits[f] ?? 0));
}

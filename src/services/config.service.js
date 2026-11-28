import { db } from './db.js';

class ConfigService {
    constructor() {
        this.cache = new Map();
        this.isInitialized = false;
        this.listeners = new Set();
    }

    /**
     * Dengarkan perubahan lewat set() (panel admin bot & web). Listener dipanggil setelah DB + cache
     * diperbarui; error di listener tidak menggagalkan set().
     * @returns {() => void} fungsi untuk berhenti mendengarkan
     */
    onChange(listener) {
        this.listeners.add(listener);
        return () => this.listeners.delete(listener);
    }

    async init() {
        if (this.isInitialized) return;
        console.log('🔄 Menginisialisasi dan memuat cache konfigurasi...');
        const [rows] = await db.query('SELECT `key`, `value` FROM `bot_config`');
        for (const row of rows) {
            this.cache.set(row.key, row.value);
        }
        this.isInitialized = true;
        console.log(`✅ Cache konfigurasi dimuat dengan ${this.cache.size} item.`);
    }

    get(key, defaultValue = null) {
        return this.cache.get(key) || defaultValue;
    }

    isFeatureEnabled(featureKey) {
        const fullKey = `feature_${featureKey}_enabled`;
        return this.get(fullKey, '0') === '1';
    }

    isMaintenanceMode() {
        return this.get('maintenance_mode_enabled', '0') === '1';
    }

    async set(key, value) {
        // DB dulu: bila gagal, cache tidak menyimpang dari DB
        await db.query(
            'INSERT INTO `bot_config` (`key`, `value`) VALUES (?, ?) ON DUPLICATE KEY UPDATE `value` = VALUES(`value`)',
            [key, value]
        );
        this.cache.set(key, value);
        console.log(`🔧 Konfigurasi diperbarui: ${key} -> ${value}`);
        for (const listener of this.listeners) {
            try {
                listener(key, value);
            } catch (err) {
                console.warn(`⚠️ Listener konfigurasi gagal untuk ${key}:`, err.message);
            }
        }
    }
}

// Ekspor sebagai instance singleton
export const configService = new ConfigService();

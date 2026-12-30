-- Migration: 20261226120000_perbaikan_temuan_uji.sql
-- Perbaikan temuan pengujian:
--   1) `pesanan.voucher` VARCHAR(20) TIDAK cocok dengan `promo.kode` VARCHAR(50) —
--      promo berkode 21–50 karakter berhasil dibuat tetapi gagal dipakai di pesanan
--      dengan error 500 ER_DATA_TOO_LONG. Kolom disamakan menjadi VARCHAR(50).
-- Eksekusi manual: mysql web_sudirja < db/migrations/20261226120000_perbaikan_temuan_uji.sql

-- ===========================================================================
-- UP
-- ===========================================================================

ALTER TABLE `pesanan` MODIFY COLUMN `voucher` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL;

-- ===========================================================================
-- DOWN (rollback manual)
-- ===========================================================================
-- ALTER TABLE `pesanan` MODIFY COLUMN `voucher` varchar(20) COLLATE utf8mb4_unicode_ci DEFAULT NULL;

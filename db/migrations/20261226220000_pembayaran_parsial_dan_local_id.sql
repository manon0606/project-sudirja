-- Migration: 20261226220000_pembayaran_parsial_dan_local_id.sql
-- Dukungan perbaikan aplikasi POS (hasil audit backend POS):
--   1) `bayar_tunai` / `bayar_qris` — pembayaran parsial di meja kasir (POS sering
--      membayar gabungan tunai + QRIS); sebelumnya rincian ini hilang saat sinkron.
--   2) `local_id` — kunci idempotensi transaksi lokal perangkat POS (unik lintas
--      perangkat); mencegah penjualan perangkat lain terbuang saat `no_pesanan`
--      kebetulan sama (fallback device_id sama).
-- Eksekusi manual: mysql web_sudirja < db/migrations/20261226220000_pembayaran_parsial_dan_local_id.sql

-- ===========================================================================
-- UP
-- ===========================================================================

ALTER TABLE `pesanan`
  ADD COLUMN `bayar_tunai` decimal(14,2) DEFAULT NULL AFTER `uang_diterima`,
  ADD COLUMN `bayar_qris` decimal(14,2) DEFAULT NULL AFTER `bayar_tunai`,
  ADD COLUMN `local_id` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL AFTER `catatan`,
  ADD UNIQUE KEY `uq_pesanan_local_id` (`local_id`);

-- ===========================================================================
-- DOWN (rollback manual)
-- ===========================================================================
-- ALTER TABLE `pesanan`
--   DROP KEY `uq_pesanan_local_id`,
--   DROP COLUMN `local_id`,
--   DROP COLUMN `bayar_qris`,
--   DROP COLUMN `bayar_tunai`;

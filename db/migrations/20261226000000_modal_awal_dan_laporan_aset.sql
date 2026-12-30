-- Migration: 20261226000000_modal_awal_dan_laporan_aset.sql
-- Fitur: Modal Awal (entri modal toko, bisa lebih dari satu) + pemantauan aset
-- di Laporan keuangan (modal awal, pemasukan, pengeluaran, hutang, piutang).
-- Eksekusi manual: mysql web_sudirja < db/migrations/20261226000000_modal_awal_dan_laporan_aset.sql
--
-- Catatan akuntansi (PENTING — jangan sampai laporan tidak valid):
-- Pembelian kredit (tempo) SUDAH terhitung penuh pada pos "Pembelian" laporan,
-- dan penjualan kredit SUDAH terhitung penuh pada "Pemasukan". Karena itu
-- hutang & piutang di laporan ditampilkan sebagai INFORMASI posisi, tidak
-- mengurangi/menambah angka Aset (anti double counting).

-- ===========================================================================
-- UP
-- ===========================================================================

CREATE TABLE `modal_awal` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `tanggal` date NOT NULL,
  `jumlah` decimal(14,2) NOT NULL,
  `keterangan` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `dicatat_oleh` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `dicatat_oleh_username` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_modal_awal_tanggal` (`tanggal`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===========================================================================
-- DOWN (rollback manual)
-- ===========================================================================
-- DROP TABLE `modal_awal`;

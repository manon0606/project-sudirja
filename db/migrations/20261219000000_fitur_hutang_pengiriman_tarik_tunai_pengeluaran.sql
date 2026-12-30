-- Migration: 20261219000000_fitur_hutang_pengiriman_tarik_tunai_pengeluaran.sql
-- Fitur: Hutang (pembelian kredit + angsuran), Pengiriman, Tarik Tunai, Pengeluaran.
-- Eksekusi manual: mysql web_sudirja < db/migrations/20261219000000_fitur_hutang_pengiriman_tarik_tunai_pengeluaran.sql
--
-- Catatan kompatibilitas: MySQL 5.7. Semua kolom datetime bisnis memakai DATETIME,
-- audit memakai TIMESTAMP (konsisten dgn tabel pesanan/pembelian/shift_kas).

-- ===========================================================================
-- UP
-- ===========================================================================

-- 1) HUTANG — pembelian dengan metode Kredit menjadi hutang ke supplier.
--    Pembayaran/angsuran dicatat terpisah (pembelian_bayar); totalDibayar dan
--    sisaHutang selalu dikelola sebagai agregat, tidak pernah disimpan dobel.
ALTER TABLE `pembelian`
  ADD COLUMN `metode_bayar` ENUM('Tunai','Kredit') NOT NULL DEFAULT 'Tunai' AFTER `ppn`,
  ADD COLUMN `periode_kredit` VARCHAR(30) DEFAULT NULL AFTER `metode_bayar`,
  ADD COLUMN `jatuh_tempo` DATE DEFAULT NULL AFTER `periode_kredit`,
  ADD KEY `idx_pembelian_metode_bayar` (`metode_bayar`),
  ADD KEY `idx_pembelian_jatuh_tempo` (`jatuh_tempo`);

CREATE TABLE `pembelian_bayar` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `pembelian_id` int(10) unsigned NOT NULL,
  `jumlah` decimal(14,2) NOT NULL,
  `catatan` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `dicatat_oleh` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_pembelian_bayar_pembelian` (`pembelian_id`),
  CONSTRAINT `fk_pembelian_bayar_pembelian` FOREIGN KEY (`pembelian_id`) REFERENCES `pembelian` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2) PENGIRIMAN — 1 baris per pesanan commerce (dibuat lazy-idempoten oleh
--    pengiriman-service). Status pengiriman TIDAK disimpan dobel: status
--    berasal dari pesanan.status_pengiriman (Menunggu Kurir/Diantar/Selesai).
CREATE TABLE `pengiriman` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `no_pengiriman` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
  `pesanan_id` int(10) unsigned NOT NULL,
  `jadwal_kirim` datetime NOT NULL,
  `estimasi_tiba` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `penerima_nama` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `penerima_telepon` varchar(30) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `alamat` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `area` varchar(100) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `ongkir` decimal(12,2) NOT NULL DEFAULT '0.00',
  `status_pembayaran` ENUM('Lunas','Tagih di Tempat') NOT NULL DEFAULT 'Lunas',
  `catatan` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_pengiriman_no` (`no_pengiriman`),
  UNIQUE KEY `uq_pengiriman_pesanan` (`pesanan_id`),
  KEY `idx_pengiriman_jadwal` (`jadwal_kirim`),
  CONSTRAINT `fk_pengiriman_pesanan` FOREIGN KEY (`pesanan_id`) REFERENCES `pesanan` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `pengiriman_event` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `pengiriman_id` int(10) unsigned NOT NULL,
  `judul` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `deskripsi` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `occurred_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_pengiriman_event_pengiriman` (`pengiriman_id`),
  CONSTRAINT `fk_pengiriman_event_pengiriman` FOREIGN KEY (`pengiriman_id`) REFERENCES `pengiriman` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3) TARIK TUNAI — catatan penarikan kas dengan rincian nominal (create + read
--    only, mengikuti desain: tanpa edit/hapus).
CREATE TABLE `tarik_tunai` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `no_tarik` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tanggal` datetime NOT NULL,
  `kategori` ENUM('Setoran Bank','Operasional Toko','Kas Kecil','Lainnya') NOT NULL,
  `sumber_kas` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `referensi` varchar(50) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `keterangan` varchar(500) COLLATE utf8mb4_unicode_ci NOT NULL,
  `dicatat_oleh` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `dicatat_oleh_username` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tarik_tunai_no` (`no_tarik`),
  KEY `idx_tarik_tunai_tanggal` (`tanggal`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tarik_tunai_detail` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `tarik_tunai_id` int(10) unsigned NOT NULL,
  `jumlah` decimal(14,2) NOT NULL,
  `keterangan` varchar(200) COLLATE utf8mb4_unicode_ci NOT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_tarik_tunai_detail_tarik` (`tarik_tunai_id`),
  CONSTRAINT `fk_tarik_tunai_detail_tarik` FOREIGN KEY (`tarik_tunai_id`) REFERENCES `tarik_tunai` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4) PENGELUARAN — pengeluaran pribadi toko (prive). Create + read only,
--    mengikuti desain. Nomor server-generated: EXP-YYYYMMDD-XXXXXXXX.
CREATE TABLE `pengeluaran` (
  `id` int(10) unsigned NOT NULL AUTO_INCREMENT,
  `no_pengeluaran` varchar(30) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tanggal` date NOT NULL,
  `keterangan` varchar(200) COLLATE utf8mb4_unicode_ci NOT NULL,
  `catatan` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `jumlah` decimal(12,2) NOT NULL,
  `dicatat_oleh` varchar(100) COLLATE utf8mb4_unicode_ci NOT NULL,
  `dicatat_oleh_username` varchar(50) COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_pengeluaran_no` (`no_pengeluaran`),
  KEY `idx_pengeluaran_tanggal` (`tanggal`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===========================================================================
-- DOWN (rollback manual)
-- ===========================================================================
-- DROP TABLE `pengeluaran`;
-- DROP TABLE `tarik_tunai_detail`;
-- DROP TABLE `tarik_tunai`;
-- DROP TABLE `pengiriman_event`;
-- DROP TABLE `pengiriman`;
-- DROP TABLE `pembelian_bayar`;
-- ALTER TABLE `pembelian`
--   DROP KEY `idx_pembelian_jatuh_tempo`,
--   DROP KEY `idx_pembelian_metode_bayar`,
--   DROP COLUMN `jatuh_tempo`,
--   DROP COLUMN `periode_kredit`,
--   DROP COLUMN `metode_bayar`;

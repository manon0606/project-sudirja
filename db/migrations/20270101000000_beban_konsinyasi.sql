-- Jalankan satu kali ketika penulisan pesanan dan sinkronisasi dihentikan.
ALTER TABLE pesanan_item ADD COLUMN konsinyasi_tercatat TINYINT NOT NULL DEFAULT 0;
ALTER TABLE konsinyasi_item ADD COLUMN qty_terjual_lama INT NOT NULL DEFAULT 0;
UPDATE konsinyasi_item SET qty_terjual_lama = qty_terjual WHERE qty_terjual > 0;

-- Snapshot tetap tersedia sesudah dokumen titipan ditutup atau dihapus.
-- retur_id 0 untuk penjualan, qty negatif untuk pembalikan.
CREATE TABLE beban_konsinyasi (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
  pesanan_id BIGINT UNSIGNED NOT NULL,
  pesanan_item_id BIGINT UNSIGNED NOT NULL,
  konsinyasi_item_id BIGINT UNSIGNED NOT NULL,
  retur_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
  no_konsinyasi VARCHAR(190) NOT NULL,
  supplier_nama VARCHAR(255) NOT NULL,
  harga_beli DECIMAL(20,2) NOT NULL,
  qty INT NOT NULL,
  UNIQUE KEY uq_beban_item (pesanan_item_id, retur_id, konsinyasi_item_id),
  KEY idx_beban_pesanan (pesanan_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
CREATE INDEX idx_kas_periode ON shift_kas (occurred_at);

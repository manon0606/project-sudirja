-- Nullable untuk data historis dan perangkat POS lama. Shift dapat tiba setelah transaksi.
ALTER TABLE pesanan ADD COLUMN kode_shift VARCHAR(64) NULL, ADD INDEX idx_pesanan_kode_shift (kode_shift);
ALTER TABLE retur_pesanan ADD COLUMN kode_shift VARCHAR(64) NULL, ADD INDEX idx_retur_pesanan_kode_shift (kode_shift);
ALTER TABLE kredit_pembayaran ADD COLUMN kode_shift VARCHAR(64) NULL, ADD INDEX idx_kredit_pembayaran_kode_shift (kode_shift);

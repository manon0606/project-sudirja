-- Jalankan sekali sebelum deploy. NULL menandai item lama tanpa riwayat alokasi.
-- Array JSON berisi satuan dan qty yang benar-benar dikeluarkan per item.
-- TEXT agar kompatibel dengan MySQL 5.7 dan MariaDB.
ALTER TABLE pesanan_item ADD COLUMN alokasi_stok TEXT NULL;

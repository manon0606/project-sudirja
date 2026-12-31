-- Tahap 4. Cadangkan database dan hentikan sementara penulisan transaksi.
-- DDL melakukan implicit commit. Jalankan seluruh file dalam satu koneksi.
ALTER TABLE pengiriman MODIFY status_pembayaran
  ENUM('Lunas','Tagih di Tempat','Belum Lunas') NOT NULL DEFAULT 'Lunas';

START TRANSACTION;
-- Nomor khusus data lama agar tidak berbenturan dengan nomor harian DLV-YYYYMMDD-NNN.
INSERT INTO pengiriman
  (no_pengiriman, pesanan_id, jadwal_kirim, penerima_nama, penerima_telepon,
   alamat, area, ongkir, catatan)
SELECT CONCAT('DLV-LEGACY-', p.id), p.id, p.created_at, LEFT(COALESCE(c.nama,''),100),
       LEFT(c.telepon,30), LEFT(c.alamat,255), LEFT(c.kecamatan,100),
       COALESCE((SELECT o.ongkir FROM ongkir_kecamatan o
                 WHERE o.kecamatan = c.kecamatan AND o.is_active = 1 LIMIT 1),0),
       LEFT(p.catatan_pengiriman,500)
FROM pesanan p
LEFT JOIN pelanggan c ON c.id = p.pelanggan_id
LEFT JOIN pengiriman d ON d.pesanan_id = p.id
WHERE p.asal_pesanan = 'commerce' AND p.status_pengiriman IS NOT NULL AND d.id IS NULL;

INSERT INTO pengiriman_event (pengiriman_id, judul, deskripsi)
SELECT d.id, 'Migrasi pengiriman', CONCAT('Status saat migrasi: ', p.status_pengiriman)
FROM pengiriman d JOIN pesanan p ON p.id = d.pesanan_id
WHERE d.no_pengiriman = CONCAT('DLV-LEGACY-', p.id)
  AND NOT EXISTS (SELECT 1 FROM pengiriman_event e WHERE e.pengiriman_id = d.id);

-- Saldo kredit memakai subtotal retur (termasuk pengurangan piutang), bukan refund tunai.
UPDATE pengiriman d JOIN pesanan p ON p.id = d.pesanan_id
SET d.status_pembayaran = CASE
  WHEN LOWER(TRIM(p.metode_bayar)) LIKE 'kredit%' THEN
    IF(p.total > COALESCE((SELECT SUM(k.jumlah) FROM kredit_pembayaran k WHERE k.pesanan_id = p.id),0)
               + COALESCE((SELECT SUM(i.subtotal) FROM retur_pesanan r JOIN retur_item i ON i.retur_id = r.id
                           WHERE r.pesanan_id = p.id),0), 'Belum Lunas', 'Lunas')
  WHEN LOWER(TRIM(p.metode_bayar)) = 'tunai' AND p.status_pengiriman <> 'Selesai' THEN 'Tagih di Tempat'
  ELSE 'Lunas' END
WHERE p.asal_pesanan = 'commerce' AND p.status_pengiriman IS NOT NULL;

UPDATE pesanan p JOIN pengiriman d ON d.pesanan_id = p.id
SET p.status = IF(p.status_pengiriman = 'Selesai' AND d.status_pembayaran = 'Lunas','Selesai','Diproses')
WHERE p.asal_pesanan = 'commerce' AND p.status_pengiriman IS NOT NULL
  AND p.status IN ('Diproses','Selesai');
COMMIT;

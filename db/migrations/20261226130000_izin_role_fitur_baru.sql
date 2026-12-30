-- Migration: 20261226130000_izin_role_fitur_baru.sql
-- Penegakan ACL per fitur di lapisan API membuat `roles.permissions` benar-benar
-- berlaku. Role sistem yang ada di DB lebih dulu dari fitur Hutang/Pengiriman/
-- Modal Awal/Tarik Tunai/Pengeluaran, sehingga izinnya belum memuat kode fitur
-- baru — tanpa pembaruan ini admin non-superadmin justru kehilangan akses ke
-- fitur yang baru dibuat. Kurir diberi izin `pengiriman` sesuai desain.
-- Eksekusi manual: mysql web_sudirja < db/migrations/20261226130000_izin_role_fitur_baru.sql

-- ===========================================================================
-- UP
-- ===========================================================================

UPDATE `roles`
SET `permissions` = 'dashboard,pesanan,produk,stok,promo,user,pembelian,hutang,konsinyasi,pengiriman,laporan,modal-awal,pelanggan,supplier,commerce,pemetaan,tarik-tunai,pengeluaran,settings'
WHERE `name` = 'superadmin';

UPDATE `roles`
SET `permissions` = 'dashboard,pesanan,produk,stok,promo,user,pembelian,hutang,konsinyasi,pengiriman,laporan,modal-awal,pelanggan,supplier,commerce,pemetaan,tarik-tunai,pengeluaran'
WHERE `name` IN ('supervisor', 'owner');

UPDATE `roles`
SET `permissions` = 'pesanan,commerce,pengiriman'
WHERE `name` = 'kurir';

-- Baseline role lain (dipakai juga saat membuat DB uji baru agar perilakunya sama
-- dengan DB produksi/dev — nilai sama dengan seed awal aplikasi).
UPDATE `roles`
SET `permissions` = 'pesanan,commerce'
WHERE `name` = 'kasir';

UPDATE `roles`
SET `permissions` = 'produk,stok'
WHERE `name` = 'gudang';

-- ===========================================================================
-- DOWN (rollback manual — kembalikan ke daftar izin sebelum fitur baru)
-- ===========================================================================
-- UPDATE `roles` SET `permissions` = 'dashboard,pesanan,produk,stok,promo,user,pembelian,konsinyasi,laporan,pelanggan,commerce,pemetaan,settings' WHERE `name`='superadmin';
-- UPDATE `roles` SET `permissions` = 'dashboard,pesanan,produk,stok,promo,user,pembelian,konsinyasi,laporan,pelanggan,commerce,pemetaan' WHERE `name` IN ('supervisor','owner');
-- UPDATE `roles` SET `permissions` = 'pesanan,commerce' WHERE `name`='kurir';

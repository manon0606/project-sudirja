# Integration Test — Backoffice sudirja-next

Suite API-level (positif & negatif) untuk seluruh fitur backoffice. **Menulis data** —
jalankan HANYA terhadap server dengan DB terisolasi, jangan pernah terhadap DB dev
`web_sudirja`.

## Cara menjalankan

```bash
# 1. Siapkan lingkungan terisolasi (contoh: clone repo + DB web_sudirja_itest berisi
#    skema + role sistem, lalu jalankan servernya di port 3101)
# 2. Jalankan suite dengan BASE_URL eksplisit (tanpa ini suite menolak berjalan):
BASE_URL=http://localhost:3101 pnpm test:integration
```

`BASE_URL` wajib — harness tidak punya default agar tidak mungkin tidak sengaja
menyentuh server/DB milik user. Semua data uji dibuat dengan prefix unik
(`ITEST-…`) dan boleh ditinggalkan di DB uji.

## Struktur

- `harness.mjs` — helper `api()/login()/registerAdmin()/expectOk()/expectFail()/uid()`.
- `<fitur>.test.ts` — satu file per fitur; nama test memuat ID kasus dari
  `docs/TEST_CASES.md` (mis. `TC-AUTH-01`) agar hasil bisa dipetakan 1:1 ke dokumen.

## Catatan

- Test dijalankan **berurutan** (`--test-concurrency=1` pada `pnpm test:integration`).
  Ini disengaja: suite berbagi satu DB uji, sebagian asersi laporan memakai delta
  terhadap kondisi sebelum test, dan penomoran dokumen (mis. `KON-…`) bisa balapan
  bila file berjalan paralel. Menjalankan paralel membuat suite saling mengganggu —
  sudah dibuktikan saat pengembangan.
- Test berjalan berurutan dalam satu file (node:test default) dan berbagi sesi login.
- Jalankan terhadap DB yang boleh dikotori; untuk hasil deterministik, buat DB uji
  baru per run. Beberapa suite membersihkan data penghalangnya sendiri (mis.
  `perbaikiNomorKonsinyasi` pada suite konsinyasi).
- Ada 2 test berstatus `todo` yang sengaja gagal sesuai **bug aplikasi nyata** yang
  ditemukan saat penyusunan (lihat `docs/TEST_CASES.md` Lampiran C dan laporan tugas):
  `TC-KONSINYASI-15 [BUG]` (penomoran `KON-` berbasis COUNT → 500 setelah delete) dan
  `TC-PEMBELIAN-18 [BUG]` (DELETE `/pembelian/<id non-angka>` → 500). Keduanya gagal
  bila bug sudah diperbaiki — ubah menjadi test biasa saat perbaikan diterapkan.

## Pemetaan kasus (docs/TEST_CASES.md) ↔ suite otomatis

Dokumen test case memuat 307 kasus (26 fitur); suite otomatis memuat ±353 test (+87 unit test).
Pemetaan per fitur (kode ID dokumen → file suite; "tercakup" = kasus inti fitur
diotomasi, bukan pemetaan 1:1 setiap baris dokumen):

| Fitur | ID di dokumen | File suite |
|---|---|---|
| Auth | `TC-AUTH-01…09` | `auth.test.ts` (ID identik 1:1) |
| Dashboard | `TC-DASH-*` | `dashboard.test.ts` (`TC-DASHBOARD-*`) |
| Pesanan | `TC-PESANAN-*` | `pesanan.test.ts` |
| Pesanan Kredit | `TC-PESANKREDIT-*` | `kredit.test.ts` |
| Pengembalian/Retur | `TC-RETUR-*` | `pengembalian.test.ts` (`TC-PENGEMBALIAN-*`, termasuk 4 kasus baru 09–12) |
| Produk | `TC-PRODUK-*` | `produk.test.ts` |
| Satuan/Merk/Kategori | `TC-REF-*` | `referensi.test.ts` (`TC-REFERENSI-*`) |
| Stok | `TC-STOK-*` | `stok.test.ts` |
| Promo | `TC-PROMO-*` | `promo.test.ts` |
| User/Role/Komisi | `TC-USER-*`, `TC-ROLE-*`, `TC-KOMISI-*` | `user.test.ts` |
| Pembelian | `TC-PEMBELIAN-*` | `pembelian.test.ts` |
| Hutang | `TC-HUTANG-*` | `hutang.test.ts` |
| Konsinyasi | `TC-KONSINYASI-*` | `konsinyasi.test.ts` |
| Pengiriman | `TC-PENGIRIMAN-*` | `pengiriman.test.ts` |
| Laporan + Aset | `TC-LAPORAN-*` | `laporan.test.ts` |
| Modal Awal | `TC-MODALAWAL-*` | `modal-awal.test.ts` |
| Pelanggan | `TC-PELANGGAN-*` | `pelanggan.test.ts` |
| Supplier | `TC-SUPPLIER-*` | `supplier.test.ts` |
| Commerce + Kurir | `TC-COMMERCE-*` | `commerce.test.ts` |
| Pemetaan & Ongkir | `TC-ONGKIR-*` | `pemetaan.test.ts` |
| Tarik Tunai | `TC-TARIKTUNAI-*` | `tarik-tunai.test.ts` |
| Pengeluaran | `TC-PENGELUARAN-*` | `pengeluaran.test.ts` |
| Settings | `TC-SETTINGS-*` | `settings.test.ts` |
| ACL per fitur | `TC-ROLE-10…12` | `acl.test.ts` (`TC-ACL-*`) |
| Validasi lintas route (id/kode) | — (pelengkap) | `validasi-param.test.ts` |

Kasus dokumen yang belum diotomasi (mis. beberapa kasus `TC-POSSYNC` untuk POS,
kasus UI murni) tetap dapat dijalankan manual sesuai kolom Langkah/Ekspektasi di
`docs/TEST_CASES.md`. Temuan bug aplikasi dari penyusunan suite tercatat pada
test berstatus `todo` dan di Lampiran C dokumen.

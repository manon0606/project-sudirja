# Integration Test — Backoffice sudirja-next

Suite API-level (positif & negatif) untuk seluruh fitur backoffice. **Menulis data** —
jalankan HANYA terhadap server dengan DB terisolasi, jangan pernah terhadap DB dev
`web_sudirja`.

## Cara menjalankan

```bash
# 1. Siapkan lingkungan terisolasi (contoh: clone repo + DB web_sudirja_itest berisi
#    skema, role sistem, dan satu superadmin uji aktif sesuai README proyek).
#    Jalankan server di port 3101. Atur ADMIN_USER dan ADMIN_PASS untuk akun uji tersebut.
# 2. Jalankan suite dengan BASE_URL eksplisit (tanpa ini suite menolak berjalan):
BASE_URL=http://localhost:3101 pnpm test:integration
```

`BASE_URL` wajib — harness tidak punya default agar tidak mungkin tidak sengaja
menyentuh server/DB milik user. Semua data uji dibuat dengan prefix unik
(`ITEST-…`) dan boleh ditinggalkan di DB uji.

## Regresi tahap 6

Pastikan skema uji mencakup `komisi_transaksi` dan indeks unik pada
`pelanggan.kode`, `supplier.kode` dan `promo.kode`. Jalankan suite secara serial
karena beberapa kasus mengubah mode online dan mengembalikannya setelah uji.

- Periksa kasus ACL yang mengirim sesi tanpa izin bersama kunci perangkat sah.
  Hasil yang diharapkan adalah HTTP 403.
- Pada server uji tanpa trafik lain, bandingkan penghitung SELECT sesi di
  MySQL Performance Schema sebelum dan sesudah satu permintaan terautentikasi.
  Periksa daftar pesanan, satuan produk, stok dan pencatatan angsuran satu per satu.
  Harapkan satu pembacaan sesi per permintaan.
- Di browser uji, buka pesanan manual dan simulasikan kegagalan verifikasi sesi
  hanya di lingkungan sementara. Pastikan HTTP 503 mempertahankan isian.
  Setelah layanan pulih, pastikan `GET /auth/me` berhasil tanpa login ulang.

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

## Regresi penjualan dan retur

Gunakan server dan database uji terisolasi seperti di atas dengan migrasi
`20261230160000_alokasi_stok_penjualan.sql` dan `20261231000000_integritas_pengiriman.sql`. Suite POS mengaktifkan mode online
dan mengganti kunci uji. Jangan arahkan ke server toko.

```bash
pnpm test
BASE_URL=http://localhost:3101 node --conditions=react-server \
  --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --import ./tests/register.mjs \
  --test --test-concurrency=1 \
  tests/integration/{pesanan,kredit,hutang,pengembalian,commerce,sync-pos,laporan,stok,konsinyasi,pembelian,pengiriman,session-security,dashboard}.test.ts
```

Gunakan Bash atau Zsh untuk ekspansi daftar file. Periksa transaksi paralel pada
stok terakhir, dua satuan bernama sama, retur setelah diskon, sisa kredit di
laporan, retry pembayaran lunas dan perubahan setelah pratinjau.

### Pemeriksaan kasir di browser

1. Buat pesanan kredit tiga barang seharga Rp10.000 per barang dengan diskon
   Rp6.000, lalu catat angsuran Rp18.000. Cari nomor pesanan di daftar.
2. Buka detail dan pilih Retur Pesanan, Semua Produk. Pilih alasan dan lanjutkan.
   Pastikan nilai bersih Rp24.000, pengurangan tagihan Rp6.000 dan dana kembali
   Rp18.000. Konfirmasikan dan periksa hasil di Pengembalian.
3. Ulangi pada pesanan baru di layar kecil dengan satu barang diretur. Dana
   kembali Rp2.000. Buka ulang pesanan dan cek dua barang tersisa senilai Rp16.000.
4. Pada pesanan baru, buka konfirmasi retur penuh lalu catat angsuran tambahan
   Rp2.000 dari sesi lain. Konfirmasi lama harus ditolak dengan HTTP 422 tanpa
   perubahan stok atau retur. Buka ulang untuk melihat nominal baru.

### Pemeriksaan lintas aplikasi

Jalankan `cargo test --locked --lib --tests` di `sudirja-pos/src-tauri`.
Untuk tes jaringan, siapkan `POS_E2E_URL` dan `POS_E2E_TOKEN` dari server uji
di atas, lalu jalankan `cargo test --locked --lib e2e_push_semua_entitas -- --ignored`.
Gunakan database uji khusus. Tes membuat nomor penjualan dan retur unik setiap kali dijalankan.

Uji juga saat POS terputus dari jaringan. Catat satu transaksi tunai dan satu
kredit masing-masing Rp10.000. Catat angsuran Rp5.000 untuk kredit, lalu retur
penuh kedua transaksi. Hubungkan kembali dan sinkronkan. Pastikan dua penjualan,
satu angsuran dan dua retur berhasil. Setelah sinkronisasi kedua, jumlahnya
tetap sama. Jika angsuran gagal, retur terkait harus menunggu tanpa menahan
pesanan lain. Cocokkan nominal pada perangkat dan server secara terpisah.

### Regresi tahap 3

- Jalankan suite di atas dengan dua pelunasan paralel. Untuk hutang, hanya
  satu pembayaran boleh tercatat. Untuk angsuran POS dengan referensi sama,
  kedua permintaan harus berhasil dan satu ditandai duplikat. Ulangi dengan
  nominal berbeda dan pastikan item ditolak.
- Simulasikan penutupan shift offline dengan saldo awal Rp100.000, bagian
  tunai Rp39.000, non-tunai Rp61.000 dan kredit Rp20.000. Transaksi setelah
  jam tutup harus dikecualikan. Saldo Rp139.000 menghasilkan selisih nol.
- Pada server sementara, buat 12.345 produk, 7.000 satuan dan 7.000 stok uji
  dengan waktu pembaruan identik sebelum data lain. Mulai dari SQLite uji kosong.
  Dengan batas bawaan 2.000, periksa 10.000 produk setelah lima halaman,
  posisi di `pull.halaman` dan `pull.since` masih kosong. Buka ulang SQLite,
  lanjutkan sinkronisasi dan cocokkan jumlah ketiga entitas. Pastikan
  `pull.halaman` hilang dan `pull.since` terisi setelah halaman terakhir.
  Ulangi lewat API dengan `limit=5000` dan periksa keunikan ID per entitas.

### Regresi tahap 4

Gunakan suite di atas dengan skema terbaru. Selain pengujian API otomatis di
`pengiriman.test.ts`, periksa hal berikut di lingkungan uji terisolasi.

- Jalankan migrasi dua kali pada salinan data lama. Bandingkan kredit lunas
  sebelum pengantaran, kredit terkirim yang belum lunas, tunai terkirim dan
  pesanan offline. Jangan sampai ada pengiriman atau event migrasi ganda.
- Siapkan pesanan Commerce tanpa baris pengiriman langsung di database uji.
  Buka daftar dua kali. Jumlah pengiriman dan event tidak boleh berubah.
- Buat pesanan kredit baru. Pilih Kirim di Pengiriman dan selesaikan di
  Commerce. Filter Terkirim, buka detail dan cek event serta label Belum Lunas.
  Lunasi melalui Pesanan Kredit dan periksa kembali setelah memuat ulang.
- Di database sekali pakai, simulasikan kegagalan insert event. Pastikan
  pembuatan pesanan gagal tanpa stok berkurang dan aksi kirim yang gagal
  tidak mengubah status. Hentikan simulasi sebelum pengujian berikutnya.

### Regresi tahap 5

1. Jalankan tes unit dan suite integrasi di atas. Tes hutang mencatat
   pembelian pada akhir Januari 2020 lalu membayarnya sekarang. Bandingkan
   laporan Januari sebelum dan setelah pelunasan.
2. Di database uji, catat hutang Rp50.000 dan piutang Rp60.000 pada Januari.
   Bayar masing-masing Rp10.000 pada 31 Januari pukul 23.59.59 WIB.
   Pada 1 Februari pukul 00.00 WIB, bayar hutang Rp20.000 dan piutang Rp15.000,
   lalu retur Rp5.000. Sisa hutang dan piutang Januari harus Rp40.000 dan
   Rp50.000. Posisi Februari harus Rp20.000 dan Rp30.000.
3. Siapkan 251 dokumen per modul dengan awalan unik dan satu item per dokumen.
   Filter awalan tersebut di Pembelian, Konsinyasi dan Commerce. Cocokkan
   seluruh nomor unik di CSV. Putus permintaan halaman kedua dan pastikan
   pesan gagal tampil, tanpa unduhan parsial. Tombol dapat dipakai kembali.
4. Buat pesanan manual dengan dan tanpa voucher. Pada desktop dan layar kecil
   cocokkan nomor, kasir, waktu WIB, barang, diskon dan total struk dengan
   respons POST. Periksa pratinjau cetak hanya berisi nota. Tutup struk dan
   periksa daftar pesanan dimuat ulang.

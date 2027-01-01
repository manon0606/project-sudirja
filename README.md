# Sudirja Next — Admin Backoffice

Sistem administrasi toko Sudirja (Next.js App Router + MySQL). Berisi portal
admin lengkap: pesanan, produk, stok, promo, user/role/ACL/komisi, pembelian,
konsinyasi, laporan keuangan, pelanggan, supplier, commerce (pesanan online +
kurir), pemetaan ongkir, dan settings API key POS.

## Mulai

```bash
pnpm install
pnpm dev
# Buka http://localhost:3000/backoffice-sudirja/login
```

- Sesuaikan kredensial DB di `.env.local` (contoh: `MYSQL_DATABASE=web_sudirja`).
- Jalankan migrasi SQL di `db/migrations/` secara berurutan terhadap DB tsb.

## Pembaruan penjualan dan retur

Sebelum menjalankan versi ini pada database lama, cadangkan database dan jalankan
[migrasi alokasi stok](db/migrations/20261230160000_alokasi_stok_penjualan.sql)
**sekali**. Periksa dengan `SHOW COLUMNS FROM pesanan_item LIKE 'alokasi_stok';`.
Jika kolom sudah ada, lewati migrasi ini. File gabungan lama belum memuat kolom tersebut.
Saat mengembalikan versi aplikasi, pertahankan kolom nullable agar jejak transaksi tetap ada.

Periksa [aturan retur dan POS](docs/ADMIN_API.md#integritas-penjualan-dan-retur)
serta [skenario regresi](tests/integration/README.md#regresi-penjualan-dan-retur)
sebelum membuka akses kasir. Tidak ada variabel lingkungan baru untuk fitur ini.

Pembaruan mencakup dua direktori sumber. Untuk toko dengan POS offline, selesaikan
sinkronisasi antrean lama dan cocokkan kas terlebih dahulu. Saat transaksi dihentikan
sementara, jalankan migrasi, rilis server, lalu perbarui aplikasi desktop dari
`sudirja-pos` (frontend dan Rust harus dibangun bersama). Jangan gunakan klien lama
untuk retur kredit atau pesanan diskon selama pergantian versi. Uji penjualan,
angsuran dan retur pada satu perangkat sebelum membuka kasir lainnya.
Jika ada antrean gagal, pertahankan database lokal dan periksa status transaksi
di server sebelum mencoba ulang. Jangan membuat nomor transaksi baru untuk retry.

## Keamanan akun dan sesi

- Produksi memerlukan HTTPS. Sebelum deploy, pastikan setidaknya satu akun aktif di
  `admins` memiliki profil aktif di `users` melalui `admin_id` dan role `superadmin` di `roles`.
  Akun lama tanpa profil perlu dipulihkan oleh pengelola database sebelum pembaruan.
- Instalasi yang sudah memiliki admin tidak perlu variabel tambahan. Pembuatan superadmin
  melalui `POST /api/backoffice-sudirja/auth/register` memerlukan sesi superadmin aktif.
- Khusus instalasi kosong, seed role sistem dahulu. Atur sementara `SUDIRJA_BOOTSTRAP_TOKEN`
  di server dengan nilai acak minimal 32 karakter. Kirim nilai itu lewat header
  `X-Bootstrap-Token` ke endpoint registrasi melalui HTTPS dengan JSON berisi
  `username`, `email`, `fullName`, dan `password`. Setelah sukses, hapus variabel dari
  server dan restart. Jalur ini tertutup jika variabel tidak diatur atau sudah ada akun.
- Riwayat laporan terikat pada tab dan sesi saat ini. Unduh PDF yang perlu disimpan
  sebelum keluar. Cache laporan lama yang digunakan bersama tidak diimpor.

## Dokumentasi

- **[docs/ADMIN_FEATURES.md](docs/ADMIN_FEATURES.md)** — ringkasan semua fitur
  admin, menu, konsistensi UI tombol aksi, integrasi antar fitur, dan ACL.
- **[docs/ADMIN_API.md](docs/ADMIN_API.md)** — dokumentasi API lengkap seluruh
  modul (auth, pesanan, produk, stok, promo, user/role/komisi, supplier,
  pelanggan, ongkir, konsinyasi, pembelian, laporan, settings).

## Struktur singkat

```
src/app/backoffice-sudirja/   # halaman & komponen UI admin
src/app/api/backoffice-sudirja/ # route handler (API)
src/lib/                        # service + types + client api per modul
db/migrations/                  # skema database (SQL)
```

## Tahap 3 — pembayaran, shift dan sinkronisasi POS

Rilis server terlebih dahulu, lalu bangun ulang dan perbarui aplikasi desktop
`sudirja-pos`. Tahap ini tidak menambah migrasi atau variabel lingkungan.
Pertahankan skema tahap sebelumnya dan tabel transaksi InnoDB. Jangan menghapus
SQLite atau antrean lokal saat memperbarui perangkat.

- Server mengunci pesanan atau pembelian selama pemeriksaan saldo dan pencatatan
  pembayaran. Pengiriman ulang angsuran POS memakai referensi yang sama.
- Saat POS terlambat mengirim tutup shift, rekap memakai waktu tutup dari POS.
  Pembayaran campuran hanya menambah kas sebesar bagian tunai. Jika data parsial
  lama tidak menyimpan rincian, sistem memakai uang diterima hingga batas total.
  Selisih shift lama yang sudah ditutup tidak ditulis ulang.
- POS baru menyimpan posisi setiap halaman bersama cache SQLite. Jika sinkronisasi
  berhenti setelah lima halaman, sinkronisasi berikutnya melanjutkan dari sana.
  Klien atau server lama masih dapat mengulang halaman jika sangat banyak baris
  memiliki waktu pembaruan yang sama.

Lihat [kontrak API](docs/ADMIN_API.md#sinkronisasi-pos) dan
[panduan regresi](tests/integration/README.md#pemeriksaan-lintas-aplikasi).

## Tahap 4 — Commerce dan Pengiriman

1. Cadangkan database dan hentikan sementara penulisan transaksi termasuk
   sinkronisasi POS. Pertahankan SQLite serta antrean lokal.
2. Setelah migrasi tahap sebelumnya, jalankan
   [migrasi pengiriman](db/migrations/20261231000000_integritas_pengiriman.sql) dalam
   satu koneksi sebelum mengaktifkan server baru. Jika memakai file gabungan
   lama, jalankan file tahap 4 secara terpisah. Migrasi menambah nilai enum
   `Belum Lunas`, melengkapi pengiriman lama yang hilang dengan nomor
   `DLV-LEGACY-<id>` dan menyelaraskan pembayaran serta status utama.
   Event migrasi mencatat status saat migrasi. Riwayat yang hilang tidak direka.
3. Pastikan setiap pesanan Commerce dengan status pengiriman memiliki tepat
   satu pengiriman. Cocokkan sampel kredit dengan saldo di Pesanan Kredit.
   Aktifkan server baru dan lanjutkan sinkronisasi. Tahap 4 tidak memerlukan
   pembaruan desktop POS atau variabel lingkungan baru.
4. Jika verifikasi gagal, tahan penulisan dan pulihkan versi server serta
   cadangan sebelum migrasi. DDL MySQL melakukan commit otomatis.

## Tahap 5 — laporan dan bukti transaksi

- Batas waktu laporan mengikuti WIB. Pembayaran hutang, angsuran piutang dan
  retur dihitung sampai sebelum pukul 00.00 WIB hari setelah periode berakhir.
  Laporan dibuat dari data saat permintaan. Koreksi data sumber atau transaksi
  offline yang masuk terlambat dengan tanggal lama masih dapat mengubah hasil.
- Ekspor Pembelian, Konsinyasi dan Commerce mengikuti pencarian, filter dan
  urutan daftar. Tunggu seluruh halaman selesai. Jika jumlah dokumen berubah,
  ID berulang atau pengambilan gagal, muat ulang daftar dan ulangi ekspor.
  Pengambilan per halaman tidak mengunci data selama proses ekspor.
- Struk manual Toko Sudirja memakai data pesanan tersimpan. Cetak Nota membuka
  dialog cetak browser. Pilih printer atau simpan sebagai PDF.

Tahap 5 memakai skema tahap 4, tanpa migrasi tambahan atau perubahan aplikasi POS.
Lihat [pengujian tahap 5](tests/integration/README.md#regresi-tahap-5).

## Tahap 6 — pemisahan komponen dan aturan bersama

Halaman Pesanan, Produk, Stok, Pembelian dan Laporan memuat dialog besar
saat dibuka. Pencarian di pesanan manual memakai `useDataPesananManual`.
Respons pencarian lama diabaikan agar pilihan terbaru tetap ditampilkan.

- Gunakan `adminDenganIzin` saat handler memerlukan identitas admin untuk mencatat aksi.
  Pakai hasil pemeriksaan itu sepanjang permintaan. Jangan simpan sesi lintas permintaan.
- Di `src/lib`, gunakan `csv.ts` untuk membaca CSV, `nomor-dokumen.ts` untuk
  nomor urut, dan `perhitungan-pembelian.ts` untuk perhitungan bersama laporan.
- Jalankan mutasi dan pencatatan riwayat di `mutasi-stok.ts` dalam transaksi
  pemanggil. Pertahankan aturan stok khusus penjualan offline dan retur.

## Tahap 7 — ESLint dan pemuatan data

Jalankan `pnpm exec eslint --max-warnings=0` untuk memeriksa kode dan tes.
Folder `coverage/` berisi laporan yang dihasilkan otomatis dan dikecualikan.

Pada halaman dengan filter, `usePemuatan` menjalankan pemuatan awal dan
mengembalikan fungsi untuk memuat ulang dengan filter aktif. Periksa
`signal.aborted` setelah operasi asinkron dan sebelum memperbarui data,
pesan kesalahan, atau indikator pemuatan. Sinyal ini tidak membatalkan
transaksi yang sudah diterima server.

Pembelian dan Konsinyasi menggunakan `useCariProduk`. Uji dengan mengganti
kata pencarian saat respons pertama masih tertunda. Hasil kedua harus tetap
terlihat setelah respons pertama tiba. Jika layanan gagal, tampilkan pesan
kesalahan dan pertahankan isian. Tawarkan pembuatan produk di Pembelian
hanya setelah pencarian berhasil dan hasilnya kosong.

## Tahap 8 — transaksi POS offline

Pasang backoffice sebelum memperbarui aplikasi kasir. POS mengirim nomor
final SQLite dan `localId` yang sama saat mencoba ulang. Untuk antrean lama,
nomor pesanan dibaca kembali dari SQLite berdasarkan `localId`. Transaksi
yang sudah selesai disinkronkan tidak ditulis ulang.

POS mengecek voucher saat keranjang berubah dan saat menyimpan transaksi.
Backoffice mencatat pemakaian berdasarkan kode promo saat penjualan offline
pertama kali masuk. Diskon yang sudah diberikan tetap dihormati. Kuota
global tidak dapat dijamin ketika beberapa kasir bekerja tanpa koneksi.

Jika muncul peringatan cache setelah struk terbit, jangan ulangi pembayaran.
Cocokkan transaksi dan saldo shift sebelum keluar dari aplikasi.

Regresi mencakup `tests/integration/sync-pos.test.ts` pada server uji serta
tes Rust POS. Dari folder `sudirja-pos`, jalankan `npm run build` dan
`node tests/transaksi-offline.mjs` dengan Playwright dan Chromium tersedia.
Variabel opsional `PLAYWRIGHT_MODULE` menunjuk modul Playwright jika berada
di luar proyek. Tes browser menyimulasikan IPC Tauri. Tes Rust
`e2e_push_semua_entitas_ke_server_uji` menggunakan server uji terisolasi.

## Pencarian dan stok POS offline (tahap 9)

Pasang backoffice lebih dahulu, lalu distribusikan build POS terbaru. Tidak ada
migrasi skema. Setelah sinkronisasi selesai, kasir dan pesanan manual mencari
di seluruh katalog aktif SQLite mulai tiga karakter. Barcode yang sama persis
diprioritaskan dalam delapan hasil teratas.

POS mengirim antrean sebelum mengambil perubahan. Selama penjualan atau retur
belum diakui server, saldo satuan terkait tetap mengikuti transaksi lokal.
Periksa antrean gagal bila saldo belum mengikuti backoffice. Setelah antrean
diterima, indeks pada sinkronisasi berikutnya menyelaraskan saldo meski waktu
perubahan sudah terlewati. Lihat [kontrak sinkronisasi](docs/ADMIN_API.md#sinkronisasi-pos).

## Shift dan rekonsiliasi kas (tahap 10)

1. Sebelum pembaruan, selesaikan shift dan sinkronkan antrean perangkat lama
   bila memungkinkan. Cadangkan database dan jadwalkan jeda penulisan.
2. Setelah migrasi terdahulu, jalankan [migrasi kode shift](db/migrations/20261231120000_rekonsiliasi_shift.sql)
   sekali sebelum merilis server. File gabungan lama belum mencakup perubahan
   ini. Setiap ALTER TABLE melakukan commit otomatis. Bila terhenti, periksa
   kolom dan indeks pada ketiga tabel sebelum melanjutkan.
3. Rilis backoffice, lalu perbarui POS. Bila perlu kembali ke versi sebelumnya,
   pertahankan kolom nullable agar hubungan transaksi baru tetap tersimpan.
4. Periksa satu siklus buka, jual, angsur, retur, kas masuk/keluar, tutup, dan
   sinkronisasi. Cocokkan saldo fisik dengan rekap sebelum mengonfirmasi.

POS membaca shift aktif dari SQLite saat aplikasi dibuka dan sesudah login.
Keluar lewat profil juga memerlukan penutupan shift. Jika rekap gagal dibaca
atau saldo berubah, buka ulang dialog. Bila penutupan belum sampai ke server,
periksa antrean transaksi terkait. Jangan menghapus database lokal.
Riwayat lama tidak diisi ulang secara otomatis. Angsuran lama yang hanya
menyimpan nama lengkap dan retur lama dari kasir lain perlu diperiksa manual.

## Kredit dan retur POS (tahap 11)

Setelah migrasi tahap 10, rilis backoffice terlebih dahulu dan perbarui POS.
Tahap ini tidak memerlukan SQL MySQL tambahan. POS menambah kolom penanda
impor dan indeks pada SQLite secara otomatis. Cadangkan data perangkat sebelum
pembaruan. Jangan menghapus database atau antrean untuk mencoba ulang.

Sinkronkan sebelum menerima angsuran atau retur bila pesanan juga dilayani
di backoffice. Saat offline, POS hanya mengetahui perubahan sampai sinkronisasi
terakhir dan transaksi lokal. Bila dua tempat menerima uang untuk pesanan yang
sama saat terputus, periksa antrean gagal dan cocokkan bukti pembayaran
sebelum menerima pembayaran berikutnya.

Retur lanjutan memakai jumlah unit yang belum dikembalikan. Riwayat yang
ditarik dari server tidak mengubah kas shift lokal atau mengembalikan stok
untuk kedua kalinya. Periksa peringatan di Pengaturan setelah sinkronisasi.
Waktu transaksi lama yang sudah diterima server tidak diubah otomatis.

## Konsistensi laporan dan stabilitas POS (tahap 12)

Dashboard dan laporan menghitung penjualan bersih berdasarkan retur yang
sudah terjadi sampai akhir periode WIB. Lihat [aturan periode laporan](docs/ADMIN_API.md)
untuk cara membandingkan nilai antarperiode.

Di POS, saat sinkronisasi memperbarui saldo kredit, hanya hasil pembacaan
terbaru yang digunakan. Jika riwayat gagal dibaca, gunakan **Muat ulang
riwayat** sebelum mencatat pembayaran. Tahap ini tidak menambah migrasi
database atau mengubah kontrak sinkronisasi.

## Konvensi

- Envelope API: `{ ok: true, data }` / `{ ok: false, error: { code, message } }`.
- Semua endpoint admin butuh sesi login (cookie `sudirja_admin_session`);
  `POST /pesanan` juga menerima API key POS (`X-API-Key`) saat mode online.
- UI tombol aksi header memakai komponen shared `ActionButtons.tsx` agar
  konsisten (Export outline hijau `px-5 py-3`, Tambah solid hijau `px-6 py-3`).

## Konflik refund kredit POS (tahap 13)

Perbarui backoffice dan seluruh POS dalam satu jadwal rilis. Cadangkan SQLite
sebelum pembaruan. Tidak ada migrasi tambahan. Backoffice baru menahan retur
kredit dari POS lama yang belum mengirim nominal. POS baru mengambil nominal
antrean lama dari retur di SQLite. Jangan mengosongkan antrean.

Jika Pengaturan menampilkan konflik setelah sinkronisasi, catat nomor pesanan,
nomor retur dan nominal pada perangkat. Cocokkan struk, kas yang benar-benar
diserahkan, serta waktu dan jumlah angsuran dengan riwayat backoffice.
Jangan membuat retur pengganti atau membayar ulang sebelum rekonsiliasi.

POS menandai retur dengan `sync_status='conflict'`. Untuk pesanan tersebut,
POS menahan perubahan riwayat, angsuran dan retur lanjutan. Retur yang belum
diakui tetap di antrean dan dapat menahan sinkronisasi penutupan shift terkait.
Pesanan lain tetap diproses. Tahap ini mendeteksi dan menahan konflik.
Penyelesaian selisih dan pelepasan penanda memerlukan peninjauan manual
oleh pengelola dengan dukungan teknis. Belum ada tombol penyelesaian di aplikasi.

## Integritas shift, setoran dan antrean kas (tahap 14)

Tidak ada migrasi baru. Gunakan skema tahap 10 dan pastikan pengguna MySQL
aplikasi dapat memakai `GET_LOCK` dan `RELEASE_LOCK` pada server penulis yang
sama. Rilis backoffice terlebih dahulu, lalu perbarui POS. Cadangkan SQLite
dan pertahankan antrean yang belum terkirim.

Satu akun hanya boleh memiliki satu shift aktif di backoffice dan pada setiap
database lokal POS. Dua perangkat tanpa koneksi tidak dapat memeriksa status
satu sama lain. Hindari memakai akun yang sama di dua perangkat offline.
Jika pembukaan ditolak saat tersambung kembali, cocokkan kode shift dan
waktu kerja dengan backoffice sebelum mencoba lagi. Data ganda historis
tidak digabung atau ditutup otomatis.

POS tetap bisa menutup shift secara lokal tanpa internet. Saat tersambung,
POS menunggu konfirmasi kas sebelum mengirim penutupan dan menahan
pembukaan berikutnya untuk kasir yang sama sampai penutupan dikonfirmasi.
Antrean panjang diproses hingga 12 permintaan shift per putaran dan dilanjutkan
pada sinkronisasi berikutnya. Periksa sisa antrean di Pengaturan dan cocokkan
saldo, setoran, dan selisih dengan [kontrak API](docs/ADMIN_API.md).

## Pengiriman, retur dan stok lokal (tahap 15)

Retur pesanan online baru tersedia setelah pengiriman selesai, termasuk
untuk pesanan kredit. Pesanan offline tetap dapat diretur tanpa pengiriman.
Perubahan ini tidak mengubah status pesanan lama yang telanjur diretur.

POS memeriksa stok SQLite sebelum membuka pembayaran dan saat menyimpan
transaksi, termasuk pesanan manual. Bila jumlah melebihi stok lokal, kurangi
jumlah atau sinkronkan stok. Bila stok satuan belum ada, sinkronkan sebelum
menjual. Keranjang tetap tersedia bila transaksi ditolak.

Pada retur lama, POS tetap langsung menambahkan jumlah yang diretur ke
baris stok lokal yang tersedia. Saldo lokal dapat berbeda sementara dari
backoffice jika transaksi lama tidak memotong seluruh jumlah terjual atau
beberapa perangkat berjualan saat offline. Setelah antrean diakui, periksa
saldo hasil sinkronisasi. Jangan menghapus antrean atau database perangkat.

Tidak ada migrasi tambahan. Rilis backoffice dan perbarui aplikasi desktop
beserta komponen Rust-nya. Pastikan sinkronisasi katalog dan stok berhasil
sebelum kasir mulai berjualan.

## Laporan keuangan dan riwayat POS (tahap 16)

1. Cadangkan MySQL dan SQLite. Jeda penulisan transaksi di backoffice dan
   sinkronisasi POS selama migrasi. Pertahankan antrean perangkat.
2. Setelah migrasi tahap sebelumnya, jalankan
   [migrasi beban konsinyasi](db/migrations/20270101000000_beban_konsinyasi.sql)
   satu kali. Skrip ini terpisah dari berkas gabungan lama. Periksa bahwa
   saldo lama sama dengan jumlah terjual sebelum menerima pesanan baru.
3. Rilis backoffice baru sebelum membuka penulisan dan sinkronisasi. Perbarui
   aplikasi desktop beserta Rust untuk mengaktifkan pemeriksaan versi.
   Sinkronisasi pertama membaca detail untuk membentuk cache perangkat.

Tanggal filter Pesanan, Pesanan Kredit, Retur dan Laporan mengikuti WIB.
Buat ulang laporan untuk memperoleh perhitungan baru. Riwayat yang sudah
tersimpan di browser tetap menampilkan hasil saat dibuat. Kas shift masuk
dan keluar mengikuti waktu transaksi, termasuk ketika dikirim belakangan.
Laporan menampilkan kode shift agar mutasi dapat dicocokkan dengan rekap.

Beban konsinyasi baru mengikuti waktu penjualan dan harga beli dari alokasi
barang saat transaksi dicatat. Retur atas titipan aktif membalik beban
alokasi asal sampai batas akhir laporan. Periksa laporan hari penjualan dan
periode yang mencakup retur untuk mencocokkan hasil dengan rincian.

Data sebelum migrasi tanpa tanggal penjualan tetap memakai tanggal dokumen
masuk dan ditandai **historis**. Retur pelanggan setelah titipan selesai
tidak mengurangi beban yang telah diselesaikan dengan pemasok. Kedua kasus
ini mempertahankan perilaku lama sampai ada keputusan perubahan kebijakan.
Untuk penjualan offline, alokasi ditentukan dari titipan aktif saat pesanan
diterima server. Sinkronkan semua perangkat sebelum menutup titipan.

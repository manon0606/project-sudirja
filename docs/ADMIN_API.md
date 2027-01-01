# Dokumentasi API Admin Sudirja

Base URL: `/api/backoffice-sudirja`

Semua endpoint memerlukan **session admin** (cookie `sudirja_admin_session`,
didapat dari `POST /auth/login`). Kecuali dinyatakan, response tanpa sesi = `401`.

Cookie sesi produksi memerlukan HTTPS. Akun, profil, dan role harus tersedia dan aktif sesuai skema.
Pembuatan atau perubahan akun superadmin termasuk lewat impor hanya boleh dilakukan superadmin.
Pengelolaan perangkat POS juga khusus superadmin. Saat mode online aktif, endpoint POS menerima
API key global atau token perangkat aktif melalui `X-API-Key`. Mode offline menutup kedua jalur kunci.
Sinkronisasi push dengan cookie admin memerlukan izin `pesanan` atau role superadmin.

Pada endpoint dengan `requireAdminOrPosKey`, sesi admin yang sah selalu mengikuti
izin admin. Jika izin kurang, respons tetap `403` meski ada kunci POS yang sah.
Tanpa sesi admin yang sah, kunci POS dapat digunakan pada endpoint tersebut.
Jika pemeriksaan sesi atau kunci gagal karena gangguan layanan, akses ditolak
dengan `503 INTERNAL_ERROR`. Pertahankan sesi dan isian pengguna. Jangan mengulang
transaksi secara otomatis. Respons `401` menandakan kredensial tidak ada atau tidak sah.

## Envelope

```jsonc
// Sukses
{ "ok": true, "data": ... }
// Gagal
{ "ok": false, "error": { "code": "...", "message": "...", "details": { ... } } }
```

Error codes umum: `VALIDATION_ERROR` (422), `NOT_FOUND` (404), `UNAUTHORIZED` (401),
`INTERNAL_ERROR` (500), dan kode spesifik per modul.

---

## Dashboard

| Method | Path | Keterangan |
|--------|------|-----------|
| GET | `/dashboard` | Ringkasan dashboard (data real). Params: `range=7\|30\|year` (default 7). Response `data`: `{range, summary{totalPenjualan,totalPesanan,produkTerjual,pelangganBaru,pertumbuhan{…}}, grafik[{label,tanggal,total,jumlah}], statusHariIni{selesai,diproses,lainnya,total}, pesananTerbaru[{noPesanan,asal,nama,total,status,waktu}]}` |

Ringkasan dan grafik memakai tanggal pesanan dan mengurangi nilai serta jumlah barang
yang sudah diretur. Pesanan batal dan pesanan tanpa sisa barang dikecualikan.
Ringkasan juga memuat jumlah pelanggan baru. `pertumbuhan` = % naik/turun vs periode
sebelumnya (null bila periode sebelumnya kosong).

---

## Auth

| Method | Path | Keterangan |
|--------|------|-----------|
| POST | `/auth/register` | Khusus superadmin aktif. Akun pertama mengikuti prosedur inisialisasi di README. Akun dan profil dibuat dalam satu transaksi. Body: `{username,email,password,fullName}` → 201 |
| POST | `/auth/login` | Login admin → set cookie + data admin (role/permissions). Body: `{username,password}` |
| POST | `/auth/logout` | Hapus sesi |
| GET | `/auth/me` | Profil admin yang login (role, roleLabel, permissions, isSuperadmin) |

Response login/me `data.admin`: `{id,username,email,fullName,role,roleLabel,permissions[],isSuperadmin,createdAt}`.

---

## Pesanan

| Method | Path | Keterangan |
|--------|------|-----------|
| GET | `/pesanan` | List pesanan. Params: `page,pageSize,search,status,asal(offline\|commerce),statusPengiriman,dateFrom,dateTo,sortBy,sortOrder` |
| POST | `/pesanan` | Buat pesanan. Body: `{items[],metodeBayar,asal?,pelangganId?,voucher?,uangDiterima?,cashIn?,cashOut?,catatan?}`. **Commerce wajib `pelangganId`** (dari master). Item: `{produkId?,produkSatuanId?,namaProduk,qty,harga}`. Auth: sesi admin **atau** header `X-API-Key` POS (saat mode online settings). Mengurangi stok & mencatat komisi/konsinyasi terjual. |
| GET | `/pesanan/[no]` | Detail pesanan, item, pelanggan dan kurir. Tambahkan `?retur=1` untuk membaca `riwayatRetur`. |
| PATCH | `/pesanan/[no]` | Pengiriman Commerce menerima `{kurirId}`, `{kurirId?,statusPengiriman:"Diantar"}` atau `{statusPengiriman:"Selesai"}` |
| POST | `/pesanan/[no]/retur` | Buat retur sebagian atau semua barang tersisa. Lihat aturan di bawah. |
| GET | `/pesanan/produk` | Cari produk utk form pesanan: `?search=` → `[{produkId,sku,nama,harga,stok,satuan[]}]` |
| GET | `/pesanan/kredit` | List pesanan kredit |
| GET | `/pesanan/kredit/[no]` | Detail kredit + pembayaran |
| POST | `/pesanan/kredit/[no]` | Tambah angsuran |
| GET | `/pesanan/retur` | List retur |
| GET | `/kurir` | Daftar user role kurir (aktif) |

### Integritas penjualan dan retur

- Penjualan langsung mengunci stok per satuan. Jika stok kurang, server membatalkan seluruh transaksi dan mengembalikan HTTP 422. Tanpa `produkSatuanId`, server memilih satuan berdasarkan harga lalu ID dalam urutan naik.
- Retur baru pesanan `commerce` (tunai maupun kredit, sebagian maupun penuh) memerlukan `statusPengiriman = "Selesai"`. Pelunasan saja tidak cukup. Server memeriksa status pada baris pesanan yang dikunci dalam transaksi. Penolakan menghasilkan HTTP 422 pada endpoint retur dan status `failed` pada entri sinkronisasi. Pengiriman ulang retur yang sudah diterima tetap diperiksa berdasarkan nomor dan rincian aslinya.
- Untuk transaksi baru di POS, kebutuhan stok dijumlahkan per `produkSatuanId` di SQLite. Jika saldo kurang atau baris stok belum tersedia, POS menolak penyimpanan sebelum mengantrekan penjualan. Pemeriksaan ini tidak diterapkan ulang pada antrean lama saat push.
- Sinkronisasi yang diautentikasi sebagai POS melalui `POST /pos/sync/push`, atau `POST /pesanan` dengan `localId` atau `noPesanan`, tetap mencatat penjualan yang sudah terjadi. `items[].selisihStok` menunjukkan jumlah yang tidak terpotong. Retur hanya memulihkan alokasi aktual. Pada data lama dengan `alokasi_stok IS NULL`, server memakai satuan asal atau satuan pertama jika hanya ID produk yang tersedia. Selisih historis tidak bisa direkonstruksi.
- Gunakan kembali `localId` penjualan, `clientRef` pembayaran dan `noRetur` saat mencoba ulang transaksi yang sama. Batch memproses penjualan, angsuran, lalu retur. Jika nomor penjualan bentrok dan server menggantinya, pembayaran dan retur dalam batch yang sama mengikuti nomor baru. Periksa status tiap entri walaupun HTTP 200.
- Klien desktop mengirim per entitas melalui `kirim_antrean_transaksi` di `sudirja-pos/src-tauri/src/sync.rs`. `sync_siap_kirim` di `db.rs` menahan angsuran dan retur selama pesanan belum tersinkronisasi, serta menahan retur jika angsuran pesanan itu tertunda. Nomor pengganti dari server diterapkan juga pada payload antrean anak yang belum selesai. Pengiriman antarentitas menggunakan permintaan HTTP terpisah.
- Untuk pratinjau, `riwayatRetur` berisi `qty` per ID item pesanan, `nilai` kumulatif, `refund` kumulatif dan `terbayar`. Kirim `tipe` (`sebagian` atau `semua`), `alasan`, dan `items[]` berisi `pesananItemId`, `namaProduk`, `qty`, `harga`. ID harus milik pesanan. Tanpa ID, nama harus unik atau dapat dibedakan berdasarkan harga. Server menolak pilihan ambigu. Harga dapat berupa string numerik.
- Backoffice menyertakan `refundPratinjau` dan `qtyReturSebelumnya` (jumlah seluruh barang yang pernah diretur). Jika nominal atau jumlah tersebut berubah, HTTP 422 membatalkan transaksi. Buka ulang pesanan untuk meninjau ulang.
- POS mengirim kedua nilai sebagai angka. Untuk retur kredit, `refundPratinjau` wajib, termasuk jika nol. Antrean lama mengambil refund dari `returns.total_refund` lokal dan boleh tidak memiliki `qtyReturSebelumnya`. Retur nonkredit lama tetap dapat dikirim tanpa pratinjau.
- Di `POST /pos/sync/push`, konflik menghasilkan HTTP 200 dengan `status: "failed"`, `code: "RETUR_CONFLICT"` dan pesan pada entri retur. Nominal yang berbeda, riwayat kuantitas yang berubah, atau penggunaan ulang nomor dengan rincian barang berbeda memerlukan rekonsiliasi. Tidak ada mutasi retur atau stok untuk entri tersebut. Angsuran yang sudah berhasil tetap tercatat. Saat mengirim ulang, pertahankan urutan item dan nominal asli.
- `retur_item.subtotal` adalah nilai bersih setelah alokasi diskon proporsional dengan pembulatan kumulatif dua desimal. `totalRefund` adalah uang yang dikembalikan. Nilai retur mengurangi tagihan yang belum dibayar lebih dahulu. Untuk nonkredit tanpa rincian pembayaran dan tanpa nominal tunai positif, server menganggap total pesanan telah dibayar. Kredit memakai angsuran tercatat.
- Daftar kredit menghitung `total` setelah retur, `totalDibayar` maksimal sebesar total bersih, dan `sisa` minimal nol. Riwayat angsuran tetap utuh. Retur kredit sebagian mempertahankan `Diproses` selama masih ada tagihan, lalu `Selesai` saat lunas. Retur penuh dan retur nonkredit menandai pesanan `Dikembalikan`. Gunakan sisa kuantitas per item untuk menentukan apakah retur berikutnya tersedia.
- Laporan memotong nilai retur pada pesanan asal sampai batas akhir periode. Piutang juga memperhitungkan angsuran sampai batas itu. Migrasi tidak menghitung ulang nominal retur lama.

---

## Produk & referensi

| Method | Path | Keterangan |
|--------|------|-----------|
| GET/POST | `/products/produk` | List (search/sort/paginate) / create produk. ProdukDTO: `{id,sku,nama,deskripsi,gambarUrl,kategoriKode,nama,merkKode,nama,status,createdAt,satuan[]}` — `satuan[]` berisi `{id,satuanKode,satuanNama,jumlahUnit,kodeItem,harga}` (**id = produk_satuan.id** utk stok) |
| GET/PATCH/DELETE | `/products/produk/[sku]` | Detail/update/hapus produk |
| POST | `/products/produk/bulk` | Bulk upsert produk (multi-satuan via CSV) |
| GET/POST | `/products/satuan`, `/products/merk`, `/products/kategori` | CRUD referensi (kode prefix SAT/MRK/KAT) |
| PATCH/DELETE | `/products/satuan/[kode]` dst | Update/hapus referensi |

---

## Stok

| Method | Path | Keterangan |
|--------|------|-----------|
| GET | `/stok` | List stok per SKU (agregat satuan). Params `search` dst |
| PATCH | `/stok/[sku]` | Mutasi stok. Body: `{catatan?,satuan:[{satuanKode,qty?,bufferStok?,batasBawah?}]}` — mencatat `stok_history` |
| POST | `/stok/bulk` | Bulk update stok banyak SKU |
| GET | `/stok/[sku]/history` | Riwayat mutasi stok |

Stok tersimpan per `produk_satuan_id` (unique). Pembelian & konsinyasi menambah;
pesanan mengurangi; retur pesanan mengembalikan stok item yang diretur; konsinyasi
selesai/hapus mengembalikan sisa.

---

## Promo

| Method | Path | Keterangan |
|--------|------|-----------|
| GET | `/promo` | List promo: `page,pageSize,search,tipe,sortBy,sortOrder` |
| POST | `/promo` | Create promo. Body: `{kode,nama,tipe(Diskon Ongkir\|Diskon Nominal\|Diskon %),deskripsi?,nilaiDiskon,minimalBelanja?,maksimalDiskon?,tanggalMulai,tanggalBerakhir,batasKuota,syaratKetentuan?,isActive?}` |
| GET/PATCH/DELETE | `/promo/[id]` | Detail / update (partial) / hapus |
| POST | `/promo/bulk` | Bulk create dari CSV |
| GET | `/promo/validate` | Validasi voucher utk pesanan: `?kode=&subtotal=` → `{valid,message,promo?{…,diskonAmount}}` |

Voucher aktif & valid dipakai otomatis di `POST /pesanan` (voucher = kode promo),
kuota `jumlah_digunakan` bertambah.

---

## User & Role & Komisi

| Method | Path | Keterangan |
|--------|------|-----------|
| GET | `/users` | List user: `page,pageSize,search,role,sortBy,sortOrder`. DTO: `{id,adminId,username,fullName,role,roleLabel,phone,email,isActive}` |
| POST | `/users` | Create user = **buat admin (username+password) + profil user (data pribadi+role)** dalam satu transaksi. Body: `{username,password,fullName,role,phone?,email?,isActive?}` |
| GET/PATCH/DELETE | `/users/[id]` | Detail/update (username/password/fullName/role/phone/email/isActive)/hapus |
| POST | `/users/bulk` | Bulk create user |
| GET/POST | `/roles` | List role dinamis / create role `{name,label,permissions[]}` (otomatis masuk komisi_settings) |
| GET/PATCH/DELETE | `/roles/[name]` | Detail/update (label,permissions)/hapus (non-system, tidak dipakai user) |
| GET | `/komisi/settings` | Daftar setting komisi per role (roleLabel + persen + aktif) |
| PATCH | `/komisi/settings` | Update: `{role,persenKomisi,aktif}` |
| GET | `/komisi` | Rekap komisi per user `?search&role&page`; dengan `?userId=` → detail transaksi komisi |

Role & ACL: role menentukan `permissions` (kode fitur) yang dipakai sidebar &
guard. Superadmin selalu akses semua.

---

## Supplier / Pelanggan / Pemetaan-Ongkir

| Method | Path | Keterangan |
|--------|------|-----------|
| GET/POST | `/supplier` | List (search nama/kota/telepon) / create. Field: kode auto `SUP-xxx`, nama, alamat, kota, provinsi, negara, kodepos, telepon, fax, bank, norek, atasnama, kontak, email, keterangan, isActive |
| GET/PATCH/DELETE | `/supplier/[id]` | Detail/update/hapus |
| POST | `/supplier/bulk` | Bulk create |
| GET/POST | `/pelanggan` | List / create pelanggan (kode auto `CUST-xxx`). DTO sertakan statistik `totalTransaksi,totalBelanja` (commerce) |
| GET/PATCH/DELETE | `/pelanggan/[id]` | Detail/update/hapus |
| POST | `/pelanggan/bulk` | Bulk create |
| GET/POST | `/ongkir` | List pemetaan kecamatan→ongkir / create |
| PATCH/DELETE | `/ongkir/[kode]` | Update/hapus |
| POST | `/ongkir/bulk` | Bulk create |

---

## Konsinyasi

| Method | Path | Keterangan |
|--------|------|-----------|
| GET | `/konsinyasi` | List: `page,pageSize,search,status(aktif\|selesai),dateFrom,dateTo,sortBy,sortOrder`. DTO: header + items `{produkSatuanId,satuanNama,qtyKonsinyasi,qtyTerjual,qtyDikembalikan,hargaBeli,hargaJual}` |
| POST | `/konsinyasi` | Create (menambah stok ke satuan). Body: `{tanggal,supplierId,catatan?,items[]}` — item wajib `produkSatuanId` |
| GET/PATCH/DELETE | `/konsinyasi/[id]` | Detail / PATCH `{status}` (selesai → kurangi sisa dari stok) / DELETE (tarik sisa dari stok) |
| POST | `/konsinyasi/bulk` | Bulk create |

---

## Pembelian

| Method | Path | Keterangan |
|--------|------|-----------|
| GET | `/pembelian` | List: `page,pageSize,search,dateFrom,dateTo,sortBy,sortOrder,metodeBayar(Tunai\|Kredit)`. DTO sertakan `totalPembelian,totalPpn,grandTotal,estimasiLaba` + field hutang `metodeBayar,periodeKredit,jatuhTempo,totalDibayar,sisaHutang,statusHutang` |
| POST | `/pembelian` | Create (menambah stok). Body: `{tanggal,supplierId,ppn?,catatan?,metodeBayar?(Tunai\|Kredit, default Tunai),periodeKredit?,items[]}` — item `{produkId?,produkSatuanId,sku,namaProduk,qty,hargaBeli,hargaJual,diskon?}`. **Kredit wajib `periodeKredit`** (Bayar Bulan Depan\|Cicil 3 Bulan\|Cicil 6 Bulan\|Cicil 12 Bulan); `jatuh_tempo` = tanggal + 1/3/6/12 bulan |
| GET/DELETE | `/pembelian/[id]` | Detail (termasuk `pembayaran[]` angsuran) / DELETE (stok dikembalikan) |
| POST | `/pembelian/[id]/bayar` | Catat angsuran/pelunasan hutang pembelian **Kredit**. Body: `{jumlah,catatan?}`; `0 < jumlah ≤ sisa` (422 bila melebihi/untuk Tunai) |
| POST | `/pembelian/bulk` | Bulk create |

---

## Hutang (pembelian kredit)

Hutang usaha ke supplier = pembelian dengan `metodeBayar=Kredit`. Tidak ada entitas
terpisah: daftar hutang dibaca dari `GET /pembelian?metodeBayar=Kredit`; `sisaHutang`
= `grandTotal − Σ pembelian_bayar.jumlah` (pembelian Tunai selalu `Lunas` dengan
`sisaHutang = 0`). Pembayaran dicatat lewat `POST /pembelian/[id]/bayar`.

---

## Pengiriman

Pengiriman pesanan **commerce** — otomatis 1 baris `pengiriman` per pesanan
commerce. Pembuatan pesanan, pemotongan stok, pengiriman dan event awal berada dalam satu transaksi. Daftar dan detail tidak menulis data. Status pengiriman mengikuti `pesanan.status_pengiriman` (Menunggu Kurir→"Siap Dikirim",
Diantar→"Dalam Perjalanan", Selesai→"Terkirim").

Kedua endpoint PATCH memakai aturan dan riwayat yang sama. Transisi mundur,
melompati tahap, penggantian kurir tanpa alasan dan aksi ganda ditolak dengan
HTTP 422. Jika respons terputus, baca ulang status sebelum mengulang aksi.
Gunakan `alih-kurir` untuk mengganti kurir yang sudah ditugaskan.

`statusPembayaran` bernilai `Tagih di Tempat` untuk tunai sebelum diterima,
`Belum Lunas` untuk kredit dengan saldo positif, atau `Lunas`. Angsuran dan
nilai retur mengurangi sisa piutang. Pengiriman dapat berstatus `Terkirim`
selama kredit masih berjalan. Status utama menjadi `Selesai` setelah pembayaran
lunas dan barang diterima. Retur penuh tetap berstatus `Dikembalikan`.

| Method | Path | Keterangan |
|--------|------|-----------|
| GET | `/pengiriman` | List lengkap (filter `search,status,dateFrom,dateTo`). DTO: `noPengiriman, noPesanan, status, jadwalKirim, estimasiTiba, penerima*, alamat, area, ongkir, statusPembayaran, metodeBayar, orderTotal, kurir, items[], events[]` |
| PATCH | `/pengiriman/[id]` | Aksi: `{aksi:"kirim"\|"selesai"\|"alih-kurir", kurirId?, alasan?}`. Transisi maju saja (kirim dari "Siap Dikirim", selesai dari "Dalam Perjalanan"); `alih-kurir` wajib `kurirId` (user role kurir aktif) + `alasan` ≥ 10 karakter. Setiap aksi menulis `pengiriman_event`; aksi `selesai` mengubah `status_pembayaran` "Tagih di Tempat"→"Lunas" |

---

## Tarik Tunai

Catatan penarikan kas dengan rincian nominal — **create + read + export** saja
(tanpa edit/hapus). Nomor server-generated `TT-YYYYMMDD-NNN` (urut per hari).

| Method | Path | Keterangan |
|--------|------|-----------|
| GET | `/tarik-tunai` | List lengkap urut tanggal desc → `{items[]}` (item termasuk `details[]` + `total`) |
| POST | `/tarik-tunai` | Create. Body: `{tanggal:"YYYY-MM-DD",waktu:"HH:mm",kategori(Setoran Bank\|Operasional Toko\|Kas Kecil\|Lainnya),sumberKas(Kas Utama\|Kasir 01\|Kasir 02\|Kas Kecil),referensi?,keterangan,rincian:[{jumlah,keterangan}]}`. Waktu input WIB. Pencatat diambil dari sesi admin |

---

## Pengeluaran

Pengeluaran pribadi toko (prive) — **create + read** saja (tanpa edit/hapus).
Nomor server-generated `EXP-YYYYMMDD-XXXXXXXX`. Otomatis ikut hitungan Laporan.

| Method | Path | Keterangan |
|--------|------|-----------|
| GET | `/pengeluaran` | List lengkap urut tanggal desc → `{items[]}` |
| POST | `/pengeluaran` | Create. Body: `{tanggal:"YYYY-MM-DD",keterangan(≤200),jumlah(integer>0),catatan?(≤500)}`; pesan validasi literal desain; pencatat dari sesi admin |

---

## Modal Awal

Catatan setoran modal toko (boleh lebih dari satu entri: modal awal + setoran
tambahan). Total seluruh entri menjadi komponen **Modal Awal** pada posisi aset
di Laporan keuangan. Create + read + delete (koreksi salah input = hapus, tanpa edit).

| Method | Path | Keterangan |
|--------|------|-----------|
| GET | `/modal-awal` | List lengkap → `{items[], totalModalAwal, jumlahEntri}` (urut tanggal desc) |
| POST | `/modal-awal` | Create. Body: `{tanggal:"YYYY-MM-DD",jumlah(number>0, boleh desimal),keterangan?(≤255)}` → 201 DTO; `dicatat_oleh*` dari sesi |
| DELETE | `/modal-awal/[id]` | Hapus entri → 200 `{message}`; 404 bila tak ada |

---

## Laporan keuangan

| Method | Path | Keterangan |
|--------|------|-----------|
| GET | `/laporan` | Generate laporan real-time. Params: `tipe=daily\|monthly\|yearly\|custom`, `dateFrom=YYYY-MM-DD` (daily: tanggal; monthly: `YYYY-MM`; yearly: `YYYY`), `dateTo` (custom). Response: `{id,tipe,periodeMulai,periodeAkhir,summary,rincian{penjualan,pembelian,konsinyasi,cashFlow,pengeluaran,modalAwal,hutang,piutang}}` |

Definisi summary:
- Penjualan offline dan online dihitung bersih setelah retur sampai akhir periode. Pesanan dibatalkan dikecualikan. Pesanan berstatus `Dikembalikan` tetap masuk rincian karena retur dapat mencakup sebagian barang.
- Kas masuk dari pesanan dan mutasi shift menambah pemasukan. Baris shift pada `cashFlow` memuat `kodeShift`, `noPesanan` kosong dan waktu `occurred_at`. Saldo buka dan setoran tidak dihitung lagi.
- Pembelian (grand total incl. PPN, **termasuk pembelian kredit/tempo**), beban konsinyasi saat barang terjual, kas keluar pesanan dan shift, **pengeluaran pribadi (prive)** → pengeluaran.
- **Laba bersih = totalPemasukan − totalPengeluaran.**
- Rincian konsinyasi memisahkan nilai titipan pada tanggal masuk dan `totalDibayar` pada tanggal jual. Retur yang membalik beban diperhitungkan sampai akhir periode penjualan. `historis: true` menandai biaya dari saldo lama tanpa tanggal jual.

Periode dihitung dalam WIB. Batas atas SQL adalah awal hari berikutnya
(eksklusif). Pembayaran supplier, angsuran pelanggan dan retur memakai
`created_at` masing-masing. `periodeAkhir` pada respons tetap menunjukkan
akhir hari terakhir.

Dashboard dan laporan memakai batas akhir yang sama untuk penjualan bersih.
Penjualan tanggal 1 yang diretur tanggal 5 tetap utuh pada laporan tanggal 1.
Pada periode tanggal 1–5, retur mengurangi nilai penjualan tanggal 1.
Pada grafik dashboard, seluruh titik menggunakan akhir rentang yang dipilih.
Pesanan yang seluruh unitnya sudah diretur tidak menambah jumlah pesanan
atau produk terjual. Daftar aktivitas terbaru tetap menampilkan nilai pesanan asli.

Rentang dashboard 7 dan 30 hari mencakup hari ini WIB. Rentang `year`
dimulai pada 1 Januari hingga akhir hari ini. Pertumbuhan tahunan dibandingkan
dengan tanggal yang sama tahun lalu, dengan 28 Februari sebagai pembanding
untuk 29 Februari. Gunakan laporan `custom` dengan tanggal awal dan akhir
yang sama untuk membandingkan angka.

Posisi aset kumulatif hingga akhir periode laporan
- `totalModalAwal` = Σ entri `modal_awal` s.d. akhir periode.
- `totalPemasukanKumulatif` / `totalPengeluaranKumulatif` = arus kumulatif sejak awal waktu s.d. akhir periode (rumus sama dgn summary periode).
- **`aset = totalModalAwal + totalPemasukanKumulatif − totalPengeluaranKumulatif`**.
- `totalHutang` = Σ sisa hutang supplier (pembelian Kredit belum lunas) — **informasi posisi**, `totalPiutang` = Σ sisa tagihan pesanan kredit pelanggan — **informasi posisi**. Keduanya TIDAK mengurangi/menambah `aset` (anti double counting: pembelian tempo sudah termasuk Pembelian, penjualan kredit sudah termasuk Pemasukan). Keterangan ini juga tampil di UI & PDF laporan.
- Rincian `modalAwal` (semua entri s.d. akhir periode), `hutang` & `piutang` (baris dengan sisa > 0) ikut pada response.

---

## Settings (API key POS)

| Method | Path | Keterangan |
|--------|------|-----------|
| GET | `/settings` | Status online + hint API key (hanya superadmin) |
| PATCH | `/settings` | `{isOnline}` utk toggle, atau `{regenerate:true}` → API key baru (tampil sekali) |

API key dipakai aplikasi POS via header `X-API-Key` pada `POST /pesanan` saat mode
online aktif. Tanpa key valid → 401. Settings hanya superadmin (403 utk lainnya).

## Shift kasir dan kas

GET `/shift`, GET `/shift/[kode]` dan POST `/shift/buka`, `/shift/kas`,
`/shift/tutup` memerlukan izin `pesanan` untuk sesi admin biasa. Superadmin
dan perangkat POS dengan kunci valid tetap dapat mengaksesnya.

Pada push POS, setiap item pesanan, angsuran dan retur dapat membawa
`kodeShift` (maksimal 64 karakter). Kode merujuk shift saat uang berpindah,
termasuk bila transaksi dikirim sebelum pembukaan shift sampai ke server.
Untuk data tanpa kode, server memakai waktu pencatatan dan identitas kasir
penjualan untuk pesanan dan retur, serta `dicatat_oleh` yang cocok dengan
username untuk angsuran.

`rekap.harapanKas` = modal awal + penjualan tunai + `rekap.angsuran` +
kas masuk − kas keluar − refund selesai. Perhitungan menganggap seluruh
angsuran dan refund melalui laci kas. POS menunda pengiriman penutupan
selama transaksi berkode shift tersebut belum diterima server.

Pengiriman ulang kas dengan `clientRef` dan rincian kas yang sama tetap
mengembalikan catatan sebelumnya setelah tutup. Perubahan shift, tipe,
jumlah, pencatat, atau catatan dengan referensi lama ditolak.

Pembukaan shift menggunakan kunci MySQL per database dengan batas tunggu
lima detik. Gunakan `clientRef` yang sama saat mengulang pembukaan.
Identitas perangkat, username, kode yang dikirim dan modal awal harus sama.
Kas dan penutupan mengunci baris shift yang sama sampai transaksi selesai.
Jika kas tercatat dahulu, rekap penutupan memuatnya. Jika penutupan selesai
dahulu, mutasi baru ditolak.

Pada `POST /shift/tutup`, kirim saldo fisik dalam `closingBalance`.
`setoran` yang tidak diisi mengikuti `rekap.harapanKas`. Nilai nol eksplisit
tetap nol. Saldo dan setoran yang dikirim harus nonnegatif dan maksimal
dua angka desimal. Pengulangan harus memakai referensi, saldo, nilai setoran
dan catatan yang sama. Perbedaan menghasilkan HTTP 422 tanpa mengubah hasil.

Pada `POST /pos/sync/push`, baca status setiap entri walaupun HTTP 200.
Penutupan berstatus `failed` jika ada kegagalan transaksi dengan `kodeShift`
yang sama dalam batch itu atau masih ada mutasi kas setelah entri penutupan.
POS menunggu pengakuan pembukaan sebelum mengirim kas, lalu menunggu
pengakuan semua mutasi sebelum mengirim penutupan. Referensi transaksi
yang sudah diakui tidak perlu dibuat ulang.

## Sinkronisasi POS

### Riwayat kredit dan retur

`POST /pos/sync/riwayat` menerima kunci POS atau sesi dengan izin `pesanan`.
Kirim `{"localIds":["uuid-pesanan"]}` berisi 1–100 ID lokal pesanan yang telah
diterima server. Respons `data.pesanan` memuat `localId`, `noPesanan`, `status`,
`pembayaran` dan `retur` selesai beserta item. ID yang tidak ditemukan tidak
disertakan. POS memperingatkan pengguna jika daftar tidak lengkap.

Dengan `{"mode":"versi","localIds":["uuid-pesanan"]}` batasnya 2.000 ID.
Respons `data.versi` memetakan ID ke penanda perubahan yang diperlakukan sebagai
string utuh. Setiap putaran tetap memeriksa semua ID tersinkron, termasuk
pesanan lama. POS mengambil detail untuk versi baru, berubah, atau tidak
diketahui. Versi disimpan dalam transaksi SQLite yang sama dengan impor,
kecuali ada konflik atau aksi terkait masih tertunda. Jika server lama
menolak ukuran kelompok atau belum menyediakan versi, POS meminta detail
seperti sebelumnya. Impor memakai ID server, `clientRef`
angsuran dan `noRetur` untuk mengenali data yang sudah tercatat. Transaksi
lokal yang belum diterima tetap di antrean. Penghapusan atau koreksi manual
baris historis di database server tidak direplikasi oleh mekanisme ini.

Pada `POST /pos/sync/push`, item `kreditPembayaran` dan `retur` menerima
`terjadiAt` ISO 8601 dengan zona waktu. Tanpa waktu itu, server memakai waktu
pencatatan. POS melengkapi antrean lama dari waktu transaksi SQLite bila ada.

### Katalog

`GET /sync/pull` menerima sesi admin atau `X-API-Key` POS yang valid.

**Indeks untuk rekonsiliasi.** Panggil `GET /sync/pull?indeks=1&setelah=0`.
`data.indeks` memuat `versi` (1), `setelah`, daftar ID `produk`, `produkSatuan`,
`promo` (termasuk data nonaktif), dan `stok` berupa daftar
`[idStok, produkSatuanId, qty]`. Teruskan `lanjut` sebagai `setelah` sampai
`lanjut` bernilai null. Batas `limit` sama dengan pull biasa. Setiap sinkronisasi
membaca seluruh indeks secara bertahap, sehingga biaya transfer mengikuti ukuran katalog.

POS hanya membersihkan cache setelah semua halaman indeks valid. Riwayat dan
antrean lokal tetap disimpan. Server lama yang merespons dengan delta biasa
tidak mendukung pembersihan ini. Jika data berubah selama pembacaan beberapa
halaman, sinkronisasi berikutnya memeriksa indeks kembali.

**Pull data dan perubahan.** Gunakan permintaan terpisah tanpa `indeks`.
Tanpa `since` server memulai unduhan penuh. Kirim `since` dalam ISO UTC untuk
perubahan inklusif. `limit` berlaku per entitas, default 2.000 dan maksimal 5.000.

1. Simpan data dengan upsert berdasarkan ID. Simpan `data.nextCursor` dalam
   transaksi lokal yang sama dengan cache.
2. Selama `nextCursor` tersedia, panggil `GET /sync/pull?cursor=<nextCursor>`.
   Gunakan cursor apa adanya. Server melanjutkan setiap entitas di `truncated`
   menurut waktu pembaruan dan ID. Entitas yang selesai mengembalikan array kosong.
3. Setelah `nextCursor` bernilai null dan `truncated` kosong, simpan `data.next`
   sebagai `since` berikutnya. Waktu ini tetap selama proses pagination.
   Cursor rusak atau `since` yang berbeda dari cursor menghasilkan HTTP 422.

Pada `POST /pos/sync/push`, gunakan kembali `localId` yang sama saat mengulang
pesanan. Jika nomor bentrok, gunakan `noPesanan` hasil server untuk angsuran dan
retur berikutnya. Dalam satu batch, server memetakan nomor tersebut. Setiap
angsuran harus punya `clientRef` unik maksimal 64 karakter. Pengulangan referensi
untuk pesanan dan nominal yang sama menghasilkan `duplicate: true` meski lunas.
Periksa status setiap item karena batch dapat berhasil sebagian.

# Dokumen Test Case — Backoffice `sudirja-next`

Test case detail (positif & negatif) untuk **seluruh fitur backoffice** `sudirja-next`.
Dokumen ini disusun dari sumber kebenaran berikut (bukan asumsi):

1. `docs/ADMIN_API.md` — daftar endpoint & kontrak API.
2. `docs/ADMIN_FEATURES.md` — daftar menu/fitur & aturan bisnis (integrasi antar fitur).
3. Kode aktual `src/app/api/backoffice-sudirja/**/route.ts` dan `src/lib/*-service.ts`
   — validasi, pesan error literal, dan aturan bisnis yang persis.
4. `src/app/backoffice-sudirja/components/AdminSidebar.tsx` — daftar menu sidebar.

> Setiap **Ekspektasi** di dokumen ini mengikuti perilaku kode yang ada saat dokumen
> ditulis. Pesan yang ditulis **tebal dalam tanda kutip** adalah pesan literal yang
> ada di kode — test otomatis boleh memakainya sebagai assertion persis.

---

## 1. Pendahuluan

### 1.1 Tujuan

- Menjadi acuan QA untuk menguji seluruh fitur backoffice secara manual maupun otomatis.
- Menjadi **spesifikasi eksekusi** bagi test otomatis: setiap baris memuat
  `METHOD /path`, data uji, dan ekspektasi status HTTP + bentuk envelope.
- Mendokumentasikan perilaku aktual (termasuk edge case & pelanggaran aturan bisnis)
  sehingga regresi mudah terdeteksi.

### 1.2 Cara menjalankan test

**Unit test (sudah ada, tanpa DB)** — fungsi murni service:

```bash
cd sudirja-next
pnpm install
pnpm test
# = node --conditions=react-server --import ./tests/register.mjs --test "tests/*.test.ts"
```

Cakupan unit yang sudah tersedia: `tests/modal-awal.test.ts`, `tests/hutang.test.ts`,
`tests/pengeluaran.test.ts`, `tests/pengiriman.test.ts`, `tests/tarik-tunai.test.ts`,
`tests/user-types.test.ts`.

**Integration test (suite API-level, terhadap server + DB terisolasi)**:

```bash
# Server uji dijalankan terpisah dengan DB terisolasi (BUKAN DB dev web_sudirja)
BASE_URL=http://localhost:3101 ADMIN_USER=itest ADMIN_PASS=Itest12345 pnpm test:integration
```

Aturan menjalankan integration test (lihat `tests/integration/README.md`):

- `BASE_URL` **wajib** diisi eksplisit; harness menolak berjalan tanpa itu agar tidak
  mungkin tidak sengaja menyentuh dev server/DB milik user.
- Suite **menulis data**. Jalankan hanya terhadap server dengan DB terisolasi
  (mis. clone repo + database `web_sudirja_itest`).
- Data uji memakai prefix unik (`ITEST-…` / `uid()`), sehingga aman dijalankan berulang.
- Berjalan berurutan per file dan berbagi cookie sesi login.

> **Catatan penting tentang skema DB.** Repo hanya memuat dua migrasi tambahan
> (`db/migrations/20261219000000_*.sql` dan `20261226000000_modal_awal_dan_laporan_aset.sql`).
> Skema dasar (`admins`, `admin_sessions`, `users`, `roles`, `satuan`, `merk`, `kategori`,
> `produk`, `produk_satuan`, `stok`, `stok_history`, `promo`, `pesanan`, dst.) tidak ada
> di repo. Untuk integration test, siapkan DB uji berisi skema dasar + role sistem
> terlebih dahulu (lihat Lampiran B).

### 1.3 Konvensi ID kasus

- Format: `TC-<KODEFITUR>-<NN>` — mis. `TC-AUTH-01`, `TC-MODALAWAL-03`, `TC-LAPORAN-07`.
- `<KODEFITUR>` memakai huruf kapital tanpa pemisah, mengikuti modul di `src/lib/*-service.ts`.
- `<NN>` dua digit, **stabil & unik**, urut per fitur, tidak dipakai ulang walau kasus
  dihapus (bila kasus dihapus, nomornya dianggap retired).
- Nama test di suite integration **wajib memuat ID kasus** (mis.
  `test("TC-AUTH-04 login valid …")`) agar hasil run bisa dipetakan 1:1 ke dokumen ini.
- ID yang sudah dipakai di `tests/integration/auth.test.ts` **dipertahankan persis**
  (`TC-AUTH-01` … `TC-AUTH-09`) — dokumen ini mengikuti ID tersebut, bukan sebaliknya.

### 1.4 Konvensi kolom tabel

| Kolom | Arti |
|-------|------|
| **ID** | ID kasus stabil & unik. |
| **Skenario** | Apa yang diuji. |
| **Jenis** | `Positif` (happy path / variasi sah) atau `Negatif` (ditolak/ditolak). |
| **Endpoint/Aksi** | `METHOD /api/backoffice-sudirja/...` (siap diimplementasikan sebagai test API) atau aksi UI yang setara. |
| **Data Uji** | Payload/prasyarat ringkas. Variabel standar didefinisikan di Lampiran B. |
| **Ekspektasi** | Status HTTP + bentuk envelope + pesan literal bila kode menyediakannya. |

### 1.5 Envelope & konvensi umum

Seluruh endpoint backoffice memakai envelope seragam (`src/lib/api-helpers.ts`):

```jsonc
// Sukses
{ "ok": true, "data": ... }
// Gagal
{ "ok": false, "error": { "code": "...", "message": "...", "details": { ... } } }
```

- **Sesi**: cookie `sudirja_admin_session` (httpOnly, `sameSite=lax`, `path=/`, TTL 8 jam).
  Token sesi 64 karakter hex; DB hanya menyimpan `sha256(token)`.
- **401 tanpa sesi** — pesan umum: `"Sesi tidak valid atau sudah berakhir."`
  Endpoint yang juga menerima API key POS memakai
  `"Sesi tidak valid atau API key POS tidak sah."`
- **400** dipakai khusus untuk body bukan JSON yang valid:
  `"Body request bukan JSON yang valid."` dengan `code: "VALIDATION_ERROR"`.
- **500** — `"Terjadi kesalahan server."` atau
  `"Terjadi kesalahan server. Coba lagi nanti."` (lihat kode masing-masing route).
- Semua path di kolom **Endpoint/Aksi** ditulis tanpa prefix host; base URL
  `/api/backoffice-sudirja`.

### 1.6 Catatan akurasi perilaku (wajib dibaca QA)

Beberapa hal berikut adalah **perilaku aktual kode**, sering berbeda dari dugaan umum,
dan sengaja dijadikan kasus uji di bawah:

1. **ACL per fitur KINI ditegakkan di lapisan API** (diperbaiki saat pengujian — sebelumnya
   `permissions` hanya dipakai sidebar & guard URL client). Helper `tolakTanpaIzin`/
   `tolakTanpaIzinAtauPosKey` di `src/lib/api-helpers.ts` terpasang di seluruh route
   (kecuali `/auth/*`, `/pos/*`, `/sync/*`, `/shift/*` yang jalur auth/POS). Perilaku baru:
   - tanpa sesi → `401 UNAUTHORIZED`; role tanpa izin fitur → `403 UNAUTHORIZED`
     `"Anda tidak memiliki akses ke fitur ini."`; superadmin selalu lolos.
   - route yang dipakai beberapa layar memakai **any-of** kode fitur (mis. `/pembelian*`
     menerima `pembelian` atau `hutang`; `/pesanan*` menerima `pesanan` atau `commerce`;
     `/products/*` menerima `produk`/`pembelian`/`konsinyasi`) — pemetaan lengkap ada di
     komentar `api-helpers.ts` & `tests/integration/acl.test.ts`.
   - jalur POS ber-`X-API-Key` tetap lolos tanpa ACL role.
   Lihat `TC-ROLE-10…12` dan suite `tests/integration/acl.test.ts`.
2. **Validasi `catatan` mutasi stok tidak ditegakkan.** `stok-types.ts` menyatakan catatan
   "wajib bila ada perubahan qty", tetapi route/service tidak menolak ketiadaannya →
   200 dan `stok_history.catatan = null`. Lihat `TC-STOK-*`.
3. **`GET /stok/[sku]/history` untuk SKU tak dikenal → 200 dengan array kosong**, bukan 404.
4. ~~**`POST /users` dengan role tidak terdaftar → 500**~~ — **SUDAH DIPERBAIKI**: kini `422` `code:"ROLE_NOT_FOUND"` (route memetakan error service).
5. ~~**`POST /roles` duplikat → `error.code = "VALIDATION_ERROR"`**~~ — **SUDAH DIPERBAIKI**: kini `409` `code:"ROLE_NAME_TAKEN"`. (Catatan lama: status 409 tetapi `error.code`
   (bukan kode duplikat tersendiri).
6. **`POST /products/produk` sukses → 201 dengan `data.message`**, bukan `ProdukDTO`.
7. **`GET /promo/validate` selalu 200** untuk kode apa pun; ketidakvalidan dinyatakan lewat
   `data.valid = false` + `data.message`, bukan status error.
8. **Modal Awal belum punya endpoint edit** — koreksi salah input = `DELETE` lalu `POST` ulang.
9. **Pengeluaran & Tarik Tunai tidak punya endpoint edit/hapus** (create + read saja).
10. **Posisi aset Laporan** memakai `aset = totalModalAwal + totalPemasukanKumulatif − totalPengeluaranKumulatif`;
    hutang & piutang hanya **informasi posisi** dan tidak mengubah `aset` (anti *double counting*).
    Lihat catatan status implementasi di seksi Laporan & Modal Awal.

---

## 2. Ringkasan cakupan

Total **307 kasus** untuk **26 fitur** — **155 positif** dan **152 negatif**. Setiap fitur
punya minimal 4 kasus positif **dan** 4 kasus negatif; fitur besar (Pesanan, Pembelian,
Produk, Laporan) 16–18 kasus. ID stabil, unik, dan berurutan tanpa celah.

| # | Fitur (menu sidebar) | Kode ID | Positif | Negatif | Total |
|---|----------------------|---------|--------:|--------:|------:|
| 1 | Auth (register / login / logout / me) | `TC-AUTH` | 5 | 7 | 12 |
| 2 | Dashboard | `TC-DASH` | 5 | 4 | 9 |
| 3 | Pesanan (daftar + buat manual + detail + pengiriman) | `TC-PESANAN` | 10 | 8 | 18 |
| 4 | Pesanan Kredit (angsuran) | `TC-PESANKREDIT` | 5 | 5 | 10 |
| 5 | Pengembalian (retur pesanan) | `TC-RETUR` | 4 | 8 | 12 |
| 6 | Produk (CRUD + bulk + barcode) | `TC-PRODUK` | 8 | 8 | 16 |
| 7 | Kelola Satuan / Merk / Kategori | `TC-REF` | 7 | 7 | 14 |
| 8 | Stok (mutasi + history + bulk) | `TC-STOK` | 7 | 6 | 13 |
| 9 | Promo (CRUD + validate) | `TC-PROMO` | 6 | 6 | 12 |
| 10 | User (CRUD + bulk) | `TC-USER` | 5 | 5 | 10 |
| 11 | Role & Akses (ACL) | `TC-ROLE` | 5 | 7 | 12 |
| 12 | Komisi (settings + rekap) | `TC-KOMISI` | 5 | 4 | 9 |
| 13 | Pembelian (termasuk repack/pecahan/bahan, bulk, delete) | `TC-PEMBELIAN` | 9 | 9 | 18 |
| 14 | Hutang (pembelian kredit + bayar angsuran) | `TC-HUTANG` | 5 | 5 | 10 |
| 15 | Konsinyasi (CRUD + retur + bulk) | `TC-KONSINYASI` | 6 | 6 | 12 |
| 16 | Pengiriman (daftar + kirim/selesai/alih-kurir) | `TC-PENGIRIMAN` | 5 | 7 | 12 |
| 17 | Laporan Keuangan (generate + rincian + PDF + posisi aset) | `TC-LAPORAN` | 14 | 5 | 19 |
| 18 | Modal Awal (fitur baru) | `TC-MODALAWAL` | 7 | 7 | 14 |
| 19 | Pelanggan (CRUD + bulk) | `TC-PELANGGAN` | 5 | 5 | 10 |
| 20 | Supplier (CRUD + bulk) | `TC-SUPPLIER` | 5 | 5 | 10 |
| 21 | Commerce (pesanan online + kurir) | `TC-COMMERCE` | 6 | 4 | 10 |
| 22 | Pemetaan & Ongkir (CRUD + bulk) | `TC-ONGKIR` | 5 | 5 | 10 |
| 23 | Tarik Tunai (GET/POST) | `TC-TARIKTUNAI` | 4 | 5 | 9 |
| 24 | Pengeluaran (GET/POST) | `TC-PENGELUARAN` | 4 | 5 | 9 |
| 25 | Settings (API key POS, superadmin saja) | `TC-SETTINGS` | 4 | 5 | 9 |
| 26 | POS & Sync *(pelengkap)* | `TC-POSSYNC` | 4 | 4 | 8 |
| | **TOTAL** | | **155** | **152** | **307** |

**Cakupan kasus negatif yang diwakili** (sesuai ketentuan): tanpa sesi `401`,
resource tidak ada `404`, validasi input `422` dengan pesan literal dari kode,
duplikat/bentrok `409`/`UNIQUE` (`SKU_TAKEN`, `DUPLICATE_NAME`, `DUPLICATE_CODE`,
`DUPLICATE_KODE`, `DUPLICATE_KECAMATAN`, `USERNAME_TAKEN`, `IN_USE`),
pelanggaran aturan bisnis (bayar hutang > sisa, jumlah ≤ 0, transisi status pengiriman
tidak sah, hapus yang tidak boleh, stok habis, role tanpa izin, role sistem/dipakai user),
`403` (akun nonaktif, non-superadmin ke `/settings`), `400` body bukan JSON,
`405` method tidak tersedia, serta kasus edge (nilai batas, data kosong,
pagination di luar jangkauan, filter tanggal terbalik, `range`/`tipe`/`sortBy` tak dikenal).

**Pemetaan ke test otomatis.** Kolom **Endpoint/Aksi** seluruhnya dapat langsung
diimplementasikan lewat `api(method, path, body)` di `tests/integration/harness.mjs`;
kolom **Data Uji** memakai variabel standar di Lampiran B; dan **Ekspektasi** memuat
status + `ok` + `error.code` + pesan literal sehingga cocok untuk `expectOk()` /
`expectFail()`. Kasus yang ditandai *aksi UI* (`TC-LAPORAN-10`, `TC-COMMERCE-03`–`06`,
`TC-ROLE-10` bagian b) diuji di level E2E/browser; sisanya API-level.

---

## Auth

Register / login / logout / profil admin. Sumber: `src/lib/auth.ts`,
`src/app/api/backoffice-sudirja/auth/*/route.ts`.

Konstanta penting: `SESSION_COOKIE_NAME = "sudirja_admin_session"`,
`SESSION_TTL_SECONDS = 28800` (8 jam), `USERNAME_RE = /^[a-zA-Z0-9._]{3,50}$/`,
`PASSWORD_MIN = 8`, nama lengkap 2–100 karakter. Register selalu membuat baris `users`
dengan `role = 'superadmin'` → `isSuperadmin: true`, `roleLabel: "Super Admin"`.
Admin tanpa baris `users` terkait juga jatuh ke fallback akses penuh (superadmin).

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-AUTH-01 | Register admin baru dengan data valid | Positif | `POST /api/backoffice-sudirja/auth/register` | `{username:"auth-<uid>", email:"auth-<uid>@itest.local", password:"Rahasia123", fullName:"Pendaftar Baru"}` | `201` `{ok:true,data:{admin}}`; `data.admin.username` sama dengan input; `isSuperadmin === true`; `roleLabel:"Super Admin"`; `createdAt` ISO string |
| TC-AUTH-02 | Register tanpa email valid ditolak | Negatif | `POST /api/backoffice-sudirja/auth/register` | `{username:"authx-<uid>", password:"Rahasia123", fullName:"Tanpa Email"}` (tanpa `email`) | `422` `{ok:false,error:{code:"VALIDATION_ERROR",message:"Data registrasi tidak valid.",details}}`; `details.email === "Format email tidak valid."` |
| TC-AUTH-03 | Register username duplikat ditolak | Negatif | `POST /api/backoffice-sudirja/auth/register` (2× dengan `username` sama) | `username` sama, `email` berbeda | Panggilan kedua `409` `error.code:"USERNAME_TAKEN"`, `message:"Username sudah digunakan."` |
| TC-AUTH-04 | Login valid mengembalikan profil + cookie sesi | Positif | `POST /api/backoffice-sudirja/auth/login` | `{username:"itest", password:"Itest12345"}` | `200` `{ok:true,data:{admin}}`; header `Set-Cookie: sudirja_admin_session=…` dengan `HttpOnly`, `SameSite=Lax`, `Path=/`; `data.admin.permissions` berupa array |
| TC-AUTH-05 | Login password salah ditolak | Negatif | `POST /api/backoffice-sudirja/auth/login` | `{username:"itest", password:"password-salah"}` | `401` `error.code:"INVALID_CREDENTIALS"`, `message:"Username atau password salah."`; **tidak** ada `Set-Cookie` sesi |
| TC-AUTH-06 | Login username tidak dikenal ditolak | Negatif | `POST /api/backoffice-sudirja/auth/login` | `{username:"tidakada-<uid>", password:"apaSaja123"}` | `401` `error.code:"INVALID_CREDENTIALS"`, `message:"Username atau password salah."` (pesan sama dengan TC-AUTH-05 — tanpa enumerasi username) |
| TC-AUTH-07 | `GET /auth/me` dengan sesi valid (200) dan tanpa sesi (401) | Positif | `GET /api/backoffice-sudirja/auth/me` | (a) sesi dari `login()`; (b) tanpa cookie / cookie di-reset | (a) `200` `{ok:true,data:{admin}}`, `data.admin.username` sama; (b) `401` `error.code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-AUTH-08 | Logout menghapus sesi | Positif | `POST /api/backoffice-sudirja/auth/logout` lalu `GET /auth/me` | sesi valid | Logout `200` `{ok:true,data:{message:"Logout berhasil."}}` + cookie di-`Max-Age=0`; `/auth/me` sesudahnya `401 UNAUTHORIZED` |
| TC-AUTH-09 | Endpoint terlindung tanpa sesi ditolak | Negatif | `GET /api/backoffice-sudirja/pesanan`, `/products/produk`, `/modal-awal`, `/pengeluaran` (tanpa cookie) | tidak login | Masing-masing `401` `error.code:"UNAUTHORIZED"` dengan envelope `ok:false` |
| TC-AUTH-10 | Register membuat profil user + role superadmin, dan bisa langsung login | Positif | `POST /auth/register` → `POST /auth/login` | `username:"reg-<uid>"`, `password:"Rahasia123"`, `email:"reg-<uid>@itest.local"` | Register `201`; login `200` dengan `data.admin.isSuperadmin === true` dan `data.admin.role === "superadmin"`; `permissions` array (boleh kosong) |
| TC-AUTH-11 | Login akun nonaktif ditolak | Negatif | `POST /api/backoffice-sudirja/auth/login` | admin uji dengan `admins.is_active = 0` (set via DB / `PATCH /users/[id]` `{isActive:false}`) | `403` `error.code:"ACCOUNT_DISABLED"`, `message:"Akun ini dinonaktifkan. Hubungi superadmin."` |
| TC-AUTH-12 | Body bukan JSON dan validasi input register/login ditolak | Negatif | `POST /auth/register` & `POST /auth/login` | (a) body `"{"` (JSON rusak); (b) `{username:"ab", password:"pendek", fullName:"X", email:"bukan-email"}`; (c) `{username:"", password:""}` | (a) `400` `code:"VALIDATION_ERROR"`, `message:"Body request bukan JSON yang valid."`; (b) `422` dengan `details.username === "Username 3-50 karakter, hanya huruf, angka, titik, underscore."`, `details.password === "Password minimal 8 karakter dan mengandung huruf serta angka."`, `details.fullName === "Nama lengkap wajib diisi (2-100 karakter)."`; (c) `422` `message:"Username dan password wajib diisi."`, `details.username === "Username wajib diisi."`, `details.password === "Password wajib diisi."` |

---

## Dashboard

Ringkasan aktivitas toko dari data real. Sumber: `src/lib/dashboard-service.ts`,
`src/app/api/backoffice-sudirja/dashboard/route.ts`.

`range` hanya menerima `"7" | "30" | "year"`; nilai lain **tidak error** melainkan
jatuh kembali ke `"7"`. Pesanan berstatus `Dibatalkan`/`Dikembalikan` dikeluarkan dari
agregat penjualan. `pesananTerbaru` maksimal 8 baris dan **tidak** memfilter status.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-DASH-01 | Ringkasan default (7 hari) terisi dari data real | Positif | `GET /api/backoffice-sudirja/dashboard` | sesi admin; ada pesanan pada 7 hari terakhir | `200` `data.range === "7"`; `data.summary` punya `totalPenjualan,totalPesanan,produkTerjual,pelangganBaru,pertumbuhan{totalPenjualan,totalPesanan,produkTerjual,pelangganBaru}`; `data.statusHariIni` punya `selesai,diproses,lainnya,total` |
| TC-DASH-02 | Rentang 30 hari dan tahunan mengubah bentuk grafik | Positif | `GET /api/backoffice-sudirja/dashboard?range=30` dan `?range=year` | sesi admin | `range=30` → `data.range === "30"`, `data.grafik` berisi satu titik per hari (hari tanpa penjualan diisi `total:0,jumlah:0`); `range=year` → `data.range === "year"`, `data.grafik` dikelompokkan per bulan dengan `label` `"Jan"…"Des"` dan `tanggal` `"YYYY-MM"` |
| TC-DASH-03 | Pesanan terbaru maksimal 8 dan terurut terbaru | Positif | `GET /api/backoffice-sudirja/dashboard` | DB berisi > 8 pesanan | `data.pesananTerbaru.length <= 8`; tiap elemen punya `noPesanan,asal,nama,total,status,waktu` (ISO); urut `created_at` menurun; `asal` ∈ `offline\|commerce` |
| TC-DASH-04 | Pesanan `Dibatalkan`/`Dikembalikan` tidak dihitung di penjualan | Positif | `GET /api/backoffice-sudirja/dashboard?range=7` | 1 pesanan `Selesai` 100.000 + 1 pesanan `Dibatalkan` 500.000 hari ini | `summary.totalPenjualan` tidak memasukkan nilai pesanan `Dibatalkan`; `summary.totalPesanan` hanya menghitung yang bukan `Dibatalkan`/`Dikembalikan`; `summary.produkTerjual` mengecualikan qty dari kedua status tsb |
| TC-DASH-05 | `pertumbuhan` bernilai null saat periode sebelumnya kosong | Positif | `GET /api/backoffice-sudirja/dashboard?range=7` | tidak ada pesanan pada 7 hari sebelum rentang berjalan | `200`; keempat field di `summary.pertumbuhan` bernilai `null` (bukan `0` atau `NaN`) |
| TC-DASH-06 | Tanpa sesi ditolak | Negatif | `GET /api/backoffice-sudirja/dashboard` | tanpa cookie sesi | `401` `error.code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-DASH-07 | `range` tidak dikenal ditolak 422 | Negatif | `GET /api/backoffice-sudirja/dashboard?range=abc`, `?range=999`, `?range=` | sesi admin | `422` `code:"VALIDATION_ERROR"`, `message:"Range harus 7, 30, atau year."` untuk `abc`/`999`; `?range=` kosong tetap `200` dengan `data.range === "7"` (diperbaiki saat pengujian — sebelumnya semua nilai tak dikenal jatuh diam-diam ke `"7"`) |
| TC-DASH-08 | DB kosong menghasilkan angka nol yang wajar | Negatif | `GET /api/backoffice-sudirja/dashboard?range=7` | DB uji tanpa pesanan & pelanggan pada rentang | `200`; `totalPenjualan === 0`, `totalPesanan === 0`, `produkTerjual === 0`, `pelangganBaru === 0`; `statusHariIni.total === 0`; `pesananTerbaru` array (boleh berisi pesanan lama bila ada) |
| TC-DASH-09 | Koneksi DB gagal dipetakan ke 500 | Negatif | `GET /api/backoffice-sudirja/dashboard` | DB tidak dapat dijangkau / kredensial salah | `500` `error.code:"INTERNAL_ERROR"`, `message:"Terjadi kesalahan server."` |

---

## Pesanan

Daftar, buat pesanan manual (offline & commerce), detail, update pengiriman, dan pencarian
produk untuk form. Sumber: `src/lib/pesanan-service.ts`,
`src/app/api/backoffice-sudirja/pesanan/**`.

Aturan penting: nomor `ORD-YYYYMMDD-NNN`; status awal offline non-kredit → `Selesai`,
kredit → `Diproses`, commerce → `Diproses` + `statusPengiriman: "Menunggu Kurir"`;
`kembalian` hanya dihitung untuk `metodeBayar = "Tunai"`; `POST /pesanan` menerima sesi
admin **atau** header `X-API-Key` POS; push ulang dengan `noPesanan` yang sudah tercatat
→ `200` (idempoten), transaksi baru → `201`.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-PESANAN-01 | Daftar pesanan default terpaginasi | Positif | `GET /api/backoffice-sudirja/pesanan` | sesi admin; ≥ 11 pesanan | `200` `{ok:true,data:{items,pagination}}`; `pagination.page === 1`, `pageSize === 10`, `total`, `totalPages === ceil(total/pageSize)`; tiap item `PesananDTO` lengkap dengan `items[]` |
| TC-PESANAN-02 | Filter + search + sort pada daftar pesanan | Positif | `GET /api/backoffice-sudirja/pesanan?search=&status=&asal=&statusPengiriman=&dateFrom=&dateTo=&sortBy=&sortOrder=` | `?search=ORD`, `?status=Selesai`, `?asal=commerce`, `?dateFrom=<hari ini>&dateTo=<hari ini>`, `?sortBy=total&sortOrder=asc` | `200`; `search` mencocokkan `no_pesanan` **atau** nama pelanggan; `asal=commerce` hanya mengembalikan `asal:"commerce"`; `sortBy=total&sortOrder=asc` terurut naik; `sortBy` di luar daftar (`no_pesanan,created_at,kasir_nama,total,metode_bayar`) diabaikan → jatuh ke `created_at` |
| TC-PESANAN-03 | Pesanan manual offline dibuat | Positif | `POST /api/backoffice-sudirja/pesanan` | `{items:[{produkId,produkSatuanId,namaProduk:"Kopi",qty:2,harga:15000}], metodeBayar:"Tunai", uangDiterima:50000, catatan:"uji"}` | `201` `{ok:true,data:PesananDTO}`; `noPesanan` cocok pola `ORD-\d{8}-\d{3}`; `asal:"offline"`, `status:"Selesai"`, `statusPengiriman:null`; `subtotal === 30000`, `total === 30000`, `kembalian === 20000`; `items[0].satuanNama` terisi; `createdAt` ISO |
| TC-PESANAN-04 | Pesanan dengan voucher aktif menambah diskon & kuota | Positif | `POST /pesanan` | `voucher` = kode promo aktif valid, `subtotal ≥ minimalBelanja` | `201`; `data.voucher` = kode promo, `data.diskonAmount` > 0, `data.total === subtotal − diskonAmount`; `promo.jumlah_digunakan` bertambah 1 |
| TC-PESANAN-05 | Pesanan kredit dibuat dengan status `Diproses` | Positif | `POST /pesanan` | `metodeBayar:"Kredit"`, `periodeKredit:"Cicil 6 Bulan"` | `201`; `status:"Diproses"` (bukan `Selesai`); `periodeKredit:"Cicil 6 Bulan"`; `kembalian === 0` walau `uangDiterima` dikirim |
| TC-PESANAN-06 | Pesanan commerce dibuat dengan pelanggan master | Positif | `POST /pesanan` | `asal:"commerce"`, `pelangganId:<id pelanggan aktif>`, `metodeBayar:"QRIS"` | `201`; `asal:"commerce"`, `status:"Diproses"`, `statusPengiriman:"Menunggu Kurir"`; `data.pelanggan` berisi `{id,kode,nama,email,telepon,alamat,kecamatan,isMember}`; `kembalian === 0` (bukan Tunai) |
| TC-PESANAN-07 | Detail pesanan + items terbaca | Positif | `GET /api/backoffice-sudirja/pesanan/[no]` | `no` dari TC-PESANAN-03 | `200` `{ok:true,data:PesananDTO}`; `data.items` array dengan `produkId,produkSatuanId,satuanNama,namaProduk,qty,harga,subtotal`; `subtotal` tiap item = `harga × qty` |
| TC-PESANAN-08 | Cari produk untuk form pesanan | Positif | `GET /api/backoffice-sudirja/pesanan/produk?search=&limit=` | `?search=kopi&limit=5` | `200` `data` berupa array `{produkId,sku,nama,harga,stok,satuan:[{produkSatuanId,satuanNama,harga}]}`; hanya produk `status='active'` dan `stok > 0`; `harga` = harga satuan termurah; `limit` di-clamp 1..50 |
| TC-PESANAN-09 | Push ulang `noPesanan` yang sama bersifat idempoten | Positif | `POST /pesanan` (2×) | body sama persis dengan `noPesanan:"POS-<uid>"` (maks 32 karakter) | Panggilan pertama `201`; panggilan kedua `200` (bukan `201`) dengan `data.noPesanan` sama; **tidak** ada baris pesanan baru dan **tidak** ada pengurangan stok kedua kali |
| TC-PESANAN-10 | Ubah pengiriman pesanan commerce (assign kurir / ubah status) | Positif | `PATCH /api/backoffice-sudirja/pesanan/[no]` | (a) `{kurirId:<id kurir aktif>}`; (b) `{statusPengiriman:"Selesai"}` | `200` `PesananDTO`; (a) `statusPengiriman:"Diantar"`, `status:"Diproses"`, `dikirimAt` terisi ISO, `kurir.fullName` terisi; (b) `statusPengiriman:"Selesai"`, `status:"Selesai"`, `selesaiAt` terisi |
| TC-PESANAN-11 | Tanpa sesi & API key tidak sah ditolak | Negatif | `GET /pesanan`, `GET /pesanan/[no]`, `POST /pesanan` | tanpa cookie & tanpa `X-API-Key` | `401` `error.code:"UNAUTHORIZED"`; `GET` memakai `message:"Sesi tidak valid atau API key POS tidak sah."`; `POST` memakai `message:"API key tidak valid atau mode online nonaktif."` |
| TC-PESANAN-12 | Pesanan tanpa item / tanpa metode bayar ditolak | Negatif | `POST /pesanan` | (a) `{items:[], metodeBayar:"Tunai"}`; (b) `{items:[{namaProduk:"A",qty:1,harga:1000}], metodeBayar:""}` | (a) `422` `message:"Minimal 1 produk harus ditambahkan."`; (b) `422` `message:"Metode pembayaran wajib dipilih."`; keduanya `code:"VALIDATION_ERROR"` |
| TC-PESANAN-13 | Item tidak valid ditolak dengan detail per indeks | Negatif | `POST /pesanan` | `items:[{namaProduk:"",qty:1,harga:1000},{namaProduk:"B",qty:0,harga:1000},{namaProduk:"C",qty:1,harga:-1}]` | `422` `message:"Data pesanan tidak valid."`; `details["items[0]"] === "Nama produk wajib diisi."`, `details["items[1]"] === "Qty wajib angka bulat >= 1."`, `details["items[2]"] === "Harga wajib angka >= 0."` |
| TC-PESANAN-14 | `uangDiterima` negatif ditolak | Negatif | `POST /pesanan` | `uangDiterima:-100` | `422` `message:"Uang diterima wajib angka >= 0."`, `details.uangDiterima === "Uang diterima wajib angka >= 0."` |
| TC-PESANAN-15 | Produk dengan stok 0 tidak boleh dipesan | Negatif | `POST /pesanan` | item dengan `produkId` yang seluruh satuannya berstok `0` | `422` `code:"VALIDATION_ERROR"`, `message:"Produk \"<nama>\" stok habis (0) dan tidak dapat ditambahkan ke pesanan."`, `details.stok === "Stok <nama> = 0."`; pesanan **tidak** tersimpan |
| TC-PESANAN-16 | Voucher tidak valid ditolak dengan kode `INVALID_VOUCHER` | Negatif | `POST /pesanan` | (a) `voucher:"TIDAKADA"`; (b) promo `isActive:false`; (c) subtotal < `minimalBelanja` | (a) `422` `code:"INVALID_VOUCHER"`, `message:"Kode voucher tidak ditemukan."`; (b) `message:"Voucher sedang nonaktif."`; (c) `message` cocok pola `Minimal belanja Rp … untuk memakai voucher ini.` |
| TC-PESANAN-17 | Pesanan commerce tanpa pelanggan / pelanggan tak ada ditolak | Negatif | `POST /pesanan` | (a) `asal:"commerce"` tanpa `pelangganId`; (b) `pelangganId:999999` | (a) `422` `message:"Pesanan commerce wajib memilih pelanggan dari daftar pelanggan."`; (b) `422` `message:"Pelanggan terkait tidak ditemukan."` |
| TC-PESANAN-18 | Detail/patch pesanan tidak ada & input patch tidak valid ditolak | Negatif | `GET /pesanan/[no]`, `PATCH /pesanan/[no]` | (a) `no:"ORD-00000000-999"`; (b) `PATCH` body `{}`; (c) `PATCH {kurirId:0}`; (d) `PATCH {statusPengiriman:"Dikirim"}`; (e) `PATCH` pada pesanan `asal:"offline"` | (a) `404` `code:"NOT_FOUND"`, `message:"Pesanan ORD-00000000-999 tidak ditemukan."`; (b) `422` `message:"Tidak ada perubahan yang dikirim."`; (c) `422` `message:"kurirId tidak valid."`; (d) `422` `message:"statusPengiriman tidak valid."`; (e) `422` `message:"Pesanan bukan dari commerce."` |

---

## Pesanan Kredit (Angsuran)

Pesanan dengan `metodeBayar` diawali `Kredit` + pencatatan angsuran. Sumber:
`src/lib/pesanan-service.ts` (`listKredit`, `getKreditByNo`, `addKreditPembayaranTx`),
`src/app/api/backoffice-sudirja/pesanan/kredit/**`.

`sisa = max(0, total − Σ angsuran)`; `isLunas = (sisa === 0)`; bila angsuran `≥ sisa`
maka `pesanan.status` otomatis menjadi `'Selesai'`. Endpoint `POST` angsuran mengembalikan
`200` (bukan `201`).

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-PESANKREDIT-01 | Daftar pesanan kredit dengan agregat pembayaran | Positif | `GET /api/backoffice-sudirja/pesanan/kredit` | sesi admin; ada ≥ 1 pesanan kredit | `200` `{ok:true,data:{items,pagination}}`; setiap item punya `totalDibayar, sisa, isLunas, pembayaran[], periodeKredit`; hanya pesanan `metode_bayar LIKE 'Kredit%'` yang tampil |
| TC-PESANKREDIT-02 | Search, filter tanggal, dan sort daftar kredit | Positif | `GET /pesanan/kredit?search=&dateFrom=&dateTo=&sortBy=&sortOrder=` | `?search=ORD`, `?sortBy=totalDibayar&sortOrder=desc`, `?dateFrom=&dateTo=` | `200`; `search` hanya mencocokkan `no_pesanan`; `sortBy` ∈ `no_pesanan,created_at,kasir_nama,total,totalDibayar` (nilai lain → `created_at`); `sortBy=totalDibayar` mengurutkan berdasar Σ angsuran |
| TC-PESANKREDIT-03 | Detail pesanan kredit + riwayat angsuran | Positif | `GET /api/backoffice-sudirja/pesanan/kredit/[no]` | `no` pesanan kredit yang punya ≥ 1 angsuran | `200` `KreditDTO`; `pembayaran[]` terisi `{id,jumlah,dicatatOleh,catatan,createdAt}` urut naik; `totalDibayar === Σ pembayaran.jumlah`; `sisa === max(0, total − totalDibayar)` |
| TC-PESANKREDIT-04 | Catat angsuran sebagian | Positif | `POST /api/backoffice-sudirja/pesanan/kredit/[no]` | `{jumlah:100000, catatan:"Angsuran 1"}` pada pesanan bersisa 500.000 | `200` `KreditDTO`; `totalDibayar` bertambah 100.000; `sisa` berkurang 100.000; `isLunas === false`; `pembayaran` bertambah 1 elemen dengan `dicatatOleh` = nama lengkap admin sesi |
| TC-PESANKREDIT-05 | Angsuran yang melunasi mengubah status pesanan jadi `Selesai` | Positif | `POST /pesanan/kredit/[no]` | `{jumlah:<sisa persis>}` | `200`; `sisa === 0`, `isLunas === true`, `totalDibayar === total`; `data.status === "Selesai"` |
| TC-PESANKREDIT-06 | Tanpa sesi / API key tidak sah ditolak | Negatif | `GET /pesanan/kredit`, `GET /pesanan/kredit/[no]`, `POST /pesanan/kredit/[no]` | tanpa cookie & tanpa `X-API-Key` | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau API key POS tidak sah."` |
| TC-PESANKREDIT-07 | Jumlah angsuran ≤ 0 atau bukan angka ditolak | Negatif | `POST /pesanan/kredit/[no]` | `{jumlah:0}`, `{jumlah:-1000}`, `{jumlah:"abc"}`, `{}` | `422` `code:"VALIDATION_ERROR"`, `message:"Jumlah pembayaran wajib angka > 0."`, `details.jumlah === "Jumlah pembayaran wajib angka > 0."` |
| TC-PESANKREDIT-08 | Angsuran melebihi sisa ditolak (aturan bisnis) | Negatif | `POST /pesanan/kredit/[no]` | `{jumlah:<sisa + 1>}` | `422` `code:"VALIDATION_ERROR"`, `message:"Jumlah pembayaran melebihi sisa (<angka>)."` (nilai sisa dalam pesan); **tidak** ada baris `kredit_pembayaran` baru |
| TC-PESANKREDIT-09 | Angsuran pada pesanan non-kredit ditolak | Negatif | `POST /pesanan/kredit/[no]` | `no` pesanan `metodeBayar:"Tunai"` | `422` `code:"VALIDATION_ERROR"`, `message:"Pesanan ini bukan pesanan kredit."` |
| TC-PESANKREDIT-10 | Pesanan kredit tidak ada / rentang tanggal terbalik (edge) | Negatif | `GET /pesanan/kredit/[no]`, `POST /pesanan/kredit/[no]`, `GET /pesanan/kredit?dateFrom=&dateTo=` | (a) `no:"ORD-00000000-999"`; (b) `?dateFrom=2026-12-31&dateTo=2026-01-01` | (a) `404` `code:"NOT_FOUND"`, `message:"Pesanan kredit ORD-00000000-999 tidak ditemukan."`; (b) `200` — filter tanggal **diabaikan** sehingga seluruh pesanan kredit dikembalikan (bukan error) |

---

## Pengembalian (Retur Pesanan)

Daftar retur + pembuatan retur atas sebuah pesanan. Sumber:
`src/lib/pesanan-service.ts` (`createReturTx`, `listRetur`),
`src/app/api/backoffice-sudirja/pesanan/[no]/retur/route.ts`, `pesanan/retur/route.ts`.

Efek samping retur: stok satuan dikembalikan (`stok_history` tipe `in`),
`qty_terjual` konsinyasi aktif dibatalkan, dan `pesanan.status` → `'Dikembalikan'`.
Nomor retur `RTR-YYYYMMDD-NNN`. `201` untuk retur baru, `200` bila `noRetur` sudah tercatat.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-RETUR-01 | Retur sebagian dibuat untuk sebuah pesanan | Positif | `POST /api/backoffice-sudirja/pesanan/[no]/retur` | `{tipe:"sebagian", alasan:"Barang rusak", items:[{pesananItemId,namaProduk:"Kopi",qty:1,harga:15000}]}` | `201` `{ok:true,data:ReturDTO}`; `noRetur` cocok pola `RTR-\d{8}-\d{3}`; `totalRefund === 15000`; `status:"Selesai"`; `items` terisi |
| TC-RETUR-02 | Retur mengembalikan stok & mengubah status pesanan | Positif | `POST /pesanan/[no]/retur` → `GET /stok/[sku]` → `GET /pesanan/[no]` | pesanan dengan item bersatuan dikenal, stok awal 8, jual 2 → stok 6, lalu retur 1 | Setelah retur: stok satuan kembali menjadi `7`; ada baris `stok_history` baru bertipe `"in"` dengan catatan memuat `noRetur`; `pesanan.status === "Dikembalikan"` |
| TC-RETUR-03 | Daftar pengembalian dengan search, filter tanggal, sort, pagination | Positif | `GET /api/backoffice-sudirja/pesanan/retur?page=&pageSize=&search=&dateFrom=&dateTo=&sortBy=&sortOrder=` | `?search=RTR`, `?sortBy=total_refund&sortOrder=asc`, `?page=2&pageSize=1` | `200` `{ok:true,data:{items,pagination}}`; `search` mencocokkan `no_retur` **atau** `no_pesanan`; `sortBy` ∈ `no_retur,created_at,no_pesanan,total_refund` (nilai lain → `created_at`); tiap item `ReturDTO` dengan `items[]` |
| TC-RETUR-04 | Push ulang `noRetur` sama bersifat idempoten | Positif | `POST /pesanan/[no]/retur` (2×) | body sama dengan `noRetur:"POS-RTR-<uid>"` | Panggilan pertama `201`; kedua `200` dengan `data.noRetur` sama; stok **tidak** dikembalikan dua kali dan tidak ada retur ganda |
| TC-RETUR-05 | Tanpa sesi / API key tidak sah ditolak | Negatif | `POST /pesanan/[no]/retur`, `GET /pesanan/retur` | tanpa cookie & tanpa `X-API-Key` | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau API key POS tidak sah."` |
| TC-RETUR-06 | Tipe retur / alasan / item tidak valid ditolak | Negatif | `POST /pesanan/[no]/retur` | (a) `{tipe:"sebagian"}` tanpa `alasan`; (b) `{alasan:"x",items:[]}` tanpa `tipe`; (c) `{tipe:"semua",alasan:"x",items:[]}`; (d) item `qty:0` | (a) `422` `message:"Alasan retur wajib diisi."`; (b) `422` `message:"Tipe retur wajib 'semua' atau 'sebagian'."`; (c) `422` `message:"Minimal 1 item retur harus diisi."`; (d) `422` `message:"Data retur tidak valid."` dengan `details["items[0]"] === "Qty retur wajib angka bulat >= 1."` |
| TC-RETUR-07 | Pesanan tidak ditemukan | Negatif | `POST /pesanan/[no]/retur` | `no:"ORD-00000000-999"` dengan body valid | `404` `code:"NOT_FOUND"`, `message:"Pesanan ORD-00000000-999 tidak ditemukan."` |
| TC-RETUR-08 | Retur tanpa `pesananItemId` & daftar kosong (edge) | Negatif | `POST /pesanan/[no]/retur`, `GET /pesanan/retur?search=TIDAKADA` | (a) item tanpa `pesananItemId` tetapi `namaProduk` **sama dengan item pesanan**; (b) `search` yang tak cocok apa pun | (a) `201` — retur tetap tercatat (`totalRefund` benar) walau pencocokan hanya lewat nama, tanpa `500`; (b) `200` `items: []`, `pagination.total === 0` |
| TC-RETUR-09 | Retur melebihi qty pesanan ditolak (anti laporan tidak valid) | Negatif | `POST /pesanan/[no]/retur` | pesanan qty 2 → `{tipe:"sebagian",alasan:"Uji lebih",items:[{namaProduk:<sama>,qty:99,harga:10000}]}` | `422` `code:"VALIDATION_ERROR"`, `message:"Qty retur melebihi jumlah pada pesanan."`, `details["items[0]"]` berisi "Maksimal …"; tidak ada baris `retur_pesanan` baru dan stok tidak bertambah |
| TC-RETUR-10 | Item retur yang bukan bagian pesanan ditolak | Negatif | `POST /pesanan/[no]/retur` | `{tipe:"sebagian",alasan:"Item asing",items:[{namaProduk:"Tidak Pernah Dibeli",qty:1,harga:10000}]}` | `422` `code:"VALIDATION_ERROR"`, `message:"Item retur tidak sesuai dengan pesanan."` |
| TC-RETUR-11 | Harga retur melebihi harga pesanan ditolak (anti refund menggelembung) | Negatif | `POST /pesanan/[no]/retur` | pesanan harga 10.000 → `{items:[{namaProduk:<sama>,qty:1,harga:99999999}]}` | `422` `code:"VALIDATION_ERROR"`, `message:"Harga retur melebihi harga pada pesanan."` |
| TC-RETUR-12 | Retur bertahap tidak boleh melebihi total pembelian (edge) | Negatif | `POST /pesanan/[no]/retur` 2× | pesanan qty 3 → retur 2 (sah, `201`) lalu retur 2 lagi | Panggilan kedua `422` `message:"Qty retur melebihi jumlah pada pesanan."` — akumulasi retur diperhitungkan |

> **Catatan validasi retur (ditambahkan saat pengujian — lihat TC-RETUR-09…12):** `createReturTx` kini memvalidasi setiap item retur terhadap pesanan asli: item harus ada pada pesanan, qty ≤ sisa qty pesanan (dihitung termasuk retur sebelumnya dan item ganda dalam satu request), dan harga ≤ harga pesanan. Baris pesanan dikunci `FOR UPDATE` sehingga dua retur bersamaan tidak dapat saling melewati validasi. Sebelumnya retur melebihi pembelian **diterima** dengan refund menggelembung — ini ditutup karena membuat laporan keuangan tidak valid.


---

## Produk

CRUD produk multi-satuan, bulk upsert, dan render barcode. Sumber:
`src/lib/products-service.ts`, `src/app/api/backoffice-sudirja/products/produk/**`,
`products/barcode/route.ts`.

Penting: `POST /products/produk` sukses mengembalikan `201` dengan
`data: { message: "Produk <SKU> berhasil dibuat." }` — **bukan** `ProdukDTO`.
Setiap satuan produk otomatis dibuatkan baris `stok` bervalawal `qty = 0` (idempoten,
tidak pernah mereset stok yang sudah ada). `kodeItem` unik secara global.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-PRODUK-01 | Daftar produk dengan pagination, search, filter, sort | Positif | `GET /api/backoffice-sudirja/products/produk?page=&pageSize=&search=&kategoriKode=&merkKode=&status=&sortBy=&sortOrder=` | `?search=kopi`, `?kategoriKode=KAT-001`, `?status=active`, `?sortBy=nama&sortOrder=asc` | `200` `{ok:true,data:{items,pagination}}`; tiap `ProdukDTO` memuat `satuan[]` berisi `{id,satuanKode,satuanNama,jumlahUnit,kodeItem,harga}`; `search` mencocokkan `sku` atau `nama`; `sortBy` ∈ `sku,nama,status,created_at` (lain → `created_at`) |
| TC-PRODUK-02 | Buat produk baru multi-satuan | Positif | `POST /api/backoffice-sudirja/products/produk` | `{sku:"SKU-<uid>", nama:"Kopi Bubuk", deskripsi:"…", kategoriKode:"KAT-001", merkKode:"MRK-001", status:"active", satuan:[{satuanKode:"SAT-001",kodeItem:"KI-<uid>-1",harga:15000},{satuanKode:"SAT-002",kodeItem:"KI-<uid>-2",harga:170000}]}` | `201` `{ok:true,data:{message:"Produk SKU-<uid> berhasil dibuat."}}`; `GET /products/produk/<sku>` sesudahnya `200` dengan `satuan.length === 2` dan tiap satuan punya `id` (produk_satuan.id) |
| TC-PRODUK-03 | Produk baru otomatis punya baris stok qty 0 per satuan | Positif | `POST /products/produk` → `GET /stok/[sku]` | seperti TC-PRODUK-02 | `GET /stok/[sku]` `200` dengan `satuan.length === 2`, tiap `qty === 0`, `bufferStok === 0`, `totalQty === 0` |
| TC-PRODUK-04 | Detail produk per SKU | Positif | `GET /api/backoffice-sudirja/products/produk/[sku]` | `sku` yang ada | `200` `ProdukDTO`; `kategoriNama` & `merkNama` ter-join dari master; `satuan[].harga` numerik |
| TC-PRODUK-05 | Update parsial produk tidak menghapus field lain & tidak mereset stok | Positif | `PATCH /api/backoffice-sudirja/products/produk/[sku]` | produk dengan stok `qty:10` pada satu satuan; kirim `{nama:"Kopi Bubuk Super"}` saja | `200` `ProdukDTO` dengan `nama` baru; `deskripsi`, `gambarUrl`, dan `satuan[]` **tetap**; stok satuan tetap `10` (tidak ter-reset) |
| TC-PRODUK-06 | Update status produk menjadi `inactive` | Positif | `PATCH /products/produk/[sku]` | `{status:"inactive"}` | `200` `data.status === "inactive"`; `GET /pesanan/produk` tidak lagi menampilkan produk tsb (hanya `status='active'`) |
| TC-PRODUK-07 | Bulk upsert produk + penggabungan SKU sama | Positif | `POST /api/backoffice-sudirja/products/produk/bulk` | `{rows:[row1(SKU sama, satuan SAT-001), row2(SKU sama, satuan SAT-002), row3(SKU baru)]}` | `200` `{ok:true,data:{success,failures}}`; `success` = jumlah SKU unik; dua baris ber-SKU sama digabung menjadi satu produk dengan 2 satuan; `failures: []` |
| TC-PRODUK-08 | Render barcode menghasilkan PNG data URL | Positif | `POST /api/backoffice-sudirja/products/barcode` | `{kodeItem:"KI-<uid>", format:"CODE128"}` | `200` `{ok:true,data:{kodeItem,format:"CODE128",dataUrl}}`; `dataUrl` diawali `"data:image/png;base64,"` |
| TC-PRODUK-09 | Tanpa sesi ditolak | Negatif | `GET /products/produk`, `POST /products/produk`, `PATCH`/`DELETE /products/produk/[sku]`, `POST /products/produk/bulk`, `POST /products/barcode` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` (untuk `GET /products/produk`: `"Sesi tidak valid atau API key POS tidak sah."`) |
| TC-PRODUK-10 | Validasi field produk ditolak dengan pesan literal | Negatif | `POST /products/produk` | `{sku:"SKU BURUK!", nama:"", kategoriKode:"", merkKode:"", status:"nonaktif", satuan:[]}` | `422` `message:"Data produk tidak valid."`; `details.sku === "SKU wajib diisi (huruf/angka/-/_ , maks 50)."`, `details.nama === "Nama produk wajib diisi (maks 200 karakter)."`, `details.kategoriKode === "Kategori wajib dipilih."`, `details.merkKode === "Merk wajib dipilih."`, `details.status === "Status wajib 'active' atau 'inactive'."`, `details.satuan === "Tambahkan minimal 1 satuan dengan kode item dan harga."` |
| TC-PRODUK-11 | Validasi baris satuan ditolak (duplikat, kode item, harga) | Negatif | `POST /products/produk` | `satuan:[{satuanKode:"SAT-001",kodeItem:"A",harga:1000},{satuanKode:"SAT-001",kodeItem:"B",harga:1000}]`; dan satuan dengan `harga:-1` | `422` `message:"Data produk tidak valid."`; kasus duplikat → `details["satuan[1]"] === "Satuan SAT-001 lebih dari satu kali."`; harga negatif → `details["satuan[0]"] === "Harga wajib angka >= 0."`; kode item duplikat dalam payload → `details[…] === "Kode item <kode> duplikat dalam payload."` |
| TC-PRODUK-12 | SKU dan kode item duplikat ditolak (409) | Negatif | `POST /products/produk` (2×) | (a) `sku` yang sudah ada; (b) `kodeItem` yang sudah dipakai produk lain | (a) `409` `code:"SKU_TAKEN"`, `message:"SKU <sku> sudah digunakan produk lain."`; (b) `409` `code:"KODE_ITEM_TAKEN"`, `message:"Kode item <kodeItem> sudah digunakan."` |
| TC-PRODUK-13 | Master referensi (kategori/merk/satuan) tidak ditemukan ditolak | Negatif | `POST /products/produk` | (a) `kategoriKode:"KAT-999"`; (b) `merkKode:"MRK-999"`; (c) `satuanKode:"SAT-999"` | `422` `code:"VALIDATION_ERROR"` berturut-turut: `"Kategori tidak ditemukan."`, `"Merk tidak ditemukan."`, `"Satuan SAT-999 tidak ditemukan."` |
| TC-PRODUK-14 | Gambar tidak valid / terlalu besar ditolak | Negatif | `POST /products/produk` | (a) `gambarUrl:"ftp://x/a.png"`; (b) `gambarUrl:"data:image/gif;base64,AAAA"`; (c) `gambarUrl:"https://x/"+ "a".repeat(600)` | `422` `message:"Data produk tidak valid."`; (a) & (c) → `details.gambarUrl === "Gambar harus data URL (JPEG/PNG/WebP) atau URL http(s) maksimal 500 karakter."`; (b) → `details.gambarUrl === "Data URL gambar tidak valid (harus JPEG, PNG, atau WebP)."` |
| TC-PRODUK-15 | SKU tidak ditemukan untuk detail/update/hapus | Negatif | `GET`/`PATCH`/`DELETE /products/produk/[sku]` | `sku:"SKU-TIDAKADA"` | `404` `code:"NOT_FOUND"`, `message:"Produk SKU-TIDAKADA tidak ditemukan."` |
| TC-PRODUK-16 | Hapus produk + edge bulk/barcode ditolak dengan benar | Negatif | `DELETE /products/produk/[sku]`, `POST /products/produk/bulk`, `POST /products/barcode` | (a) hapus SKU ada; (b) `bulk` `{rows:[]}`; (c) `barcode` `{kodeItem:""}` dan `{kodeItem:"ABC",format:"EAN13"}` | (a) `200` `{ok:true,data:{message:"Produk <sku> berhasil dihapus."}}` dan `GET` sesudahnya `404`; (b) `422` `message:"Tidak ada baris untuk diproses."`; (c) `422` `message:"Kode item tidak valid (1-64 karakter alfanumerik, . _ -)."` untuk kosong, dan `message:"EAN13 membutuhkan tepat 12 digit angka."` untuk `format:"EAN13"` non-12-digit |

---

## Kelola Satuan / Merk / Kategori

Tiga tabel referensi (`satuan`, `merk`, `kategori`) dengan service yang sama
(`listReference`/`createReference`/`updateReference`/`deleteReference`). Sumber:
`src/lib/products-service.ts`, `src/app/api/backoffice-sudirja/products/{satuan,merk,kategori}/**`.

Kode digenerate otomatis: `SAT-001`, `MRK-001`, `KAT-001` (3 digit, `MAX+1`).
Urutan sort default `kode`; `activeOnly=1|true` hanya mengembalikan `is_active = 1`.
Hapus ditolak dengan `409 IN_USE` bila masih dipakai produk/konfigurasi harga.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-REF-01 | Daftar satuan dengan search, sort, pagination | Positif | `GET /api/backoffice-sudirja/products/satuan?page=&pageSize=&search=&sortBy=&sortOrder=` | `?search=pcs`, `?sortBy=nama&sortOrder=desc`, `?page=2&pageSize=1` | `200` `{ok:true,data:{items,pagination}}`; tiap `SatuanDTO` `{kode,nama,jumlahUnit,isActive,createdAt}`; `sortBy` ∈ `kode,nama,created_at` (lain → `kode`); `search` mencocokkan `kode` atau `nama` |
| TC-REF-02 | Daftar merk & kategori dengan `activeOnly` untuk dropdown | Positif | `GET /products/merk?activeOnly=1` dan `GET /products/kategori?activeOnly=true` | ada 1 referensi `isActive:false` | `200`; hanya entri `isActive === true` yang dikembalikan saat `activeOnly=1`/`true`; tanpa parameter itu, entri nonaktif ikut tampil |
| TC-REF-03 | Buat satuan baru, kode otomatis & `jumlahUnit` tersimpan | Positif | `POST /api/backoffice-sudirja/products/satuan` | `{nama:"Karton", jumlahUnit:24}` | `201` `{ok:true,data:SatuanDTO}`; `kode` cocok pola `SAT-\d{3}` dan lebih besar dari kode terakhir; `jumlahUnit === 24`; `isActive === true` |
| TC-REF-04 | Buat merk dan kategori baru | Positif | `POST /products/merk` dan `POST /products/kategori` | `{nama:"Merk Uji <uid>"}` / `{nama:"Kategori Uji <uid>"}` | Masing-masing `201`; `kode` cocok pola `MRK-\d{3}` dan `KAT-\d{3}`; `jumlahUnit` tidak ada pada DTO merk/kategori |
| TC-REF-05 | Update nama & status aktif referensi | Positif | `PATCH /products/satuan/[kode]`, `PATCH /products/merk/[kode]`, `PATCH /products/kategori/[kode]` | `{nama:"Karton Besar", isActive:false}` | `200` DTO terbaru; `isActive === false` dan `jumlahUnit` satuan tidak berubah bila tidak dikirim; perubahan terlihat pada `GET` list |
| TC-REF-06 | Hapus referensi yang tidak dipakai produk | Positif | `DELETE /products/satuan/[kode]` (satuan baru yang belum dipakai) | `kode` dari TC-REF-03 | `200` `{ok:true,data:{message:"Satuan SAT-0xx berhasil dihapus."}}`; `GET` list tidak lagi memuat kode tsb |
| TC-REF-07 | Dropdown referensi kosong tetap valid | Positif | `GET /products/kategori?search=TIDAKADA&page=1&pageSize=10` | `search` tak cocok | `200` `items: []`, `pagination.total === 0`, `totalPages === 1` (bukan `0`) |
| TC-REF-08 | Tanpa sesi ditolak | Negatif | `GET`/`POST /products/satuan`, `/merk`, `/kategori`, `PATCH`/`DELETE …/[kode]` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-REF-09 | Validasi nama & jumlahUnit ditolak | Negatif | `POST /products/satuan`, `POST /products/merk` | (a) `{nama:""}`; (b) `{nama:"Satuan X", jumlahUnit:0}`; (c) `{nama:"Satuan X", jumlahUnit:1000001}`; (d) `{nama:"x".repeat(101)}` | (a) `422` `message:"Data satuan tidak valid."` dengan `details.nama === "Nama wajib diisi (maks 100 karakter)."`; (b)/(c) `details.jumlahUnit === "Jumlah unit wajib angka bulat >= 1."`; (d) `details.nama` sama; merk memakai `message:"Data merk tidak valid."` |
| TC-REF-10 | Nama referensi duplikat ditolak (409) | Negatif | `POST /products/satuan`, `/merk`, `/kategori` (2× nama sama) | `nama` sama persis, juga uji beda kapitalisasi (`"karton"` vs `"Karton"`) | Panggilan kedua `409` `code:"DUPLICATE_NAME"` dengan pesan `"Nama satuan sudah ada."` / `"Nama merk sudah ada."` / `"Nama kategori sudah ada."`; pengecekan tidak peka kapitalisasi (`LOWER(nama)`) |
| TC-REF-11 | Update ke nama yang sudah dipakai referensi lain ditolak | Negatif | `PATCH /products/satuan/[kode]` | ubah `nama` satuan B menjadi nama satuan A | `409` `code:"DUPLICATE_NAME"`, `message:"Nama satuan sudah ada."`; data satuan B tidak berubah |
| TC-REF-12 | Referensi tidak ditemukan untuk update/hapus | Negatif | `PATCH`/`DELETE /products/satuan/[kode]`, `/merk/[kode]`, `/kategori/[kode]` | `kode:"SAT-999"` / `"MRK-999"` / `"KAT-999"` | `404` `code:"NOT_FOUND"` dengan pesan `"Satuan SAT-999 tidak ditemukan."` / `"Merk MRK-999 tidak ditemukan."` / `"Kategori KAT-999 tidak ditemukan."` |
| TC-REF-13 | Hapus referensi yang masih dipakai ditolak (409 `IN_USE`) | Negatif | `DELETE /products/satuan/[kode]`, `/merk/[kode]`, `/kategori/[kode]` | satuan/merk/kategori yang dipakai ≥ 1 produk | `409` `code:"IN_USE"`; satuan → `message:"Satuan <kode> dipakai oleh <n> konfigurasi harga produk dan tidak dapat dihapus."` + `details.count === n`; merk → `"Merk <kode> dipakai oleh <n> produk dan tidak dapat dihapus."`; kategori → `"Kategori <kode> dipakai oleh <n> produk dan tidak dapat dihapus."` |
| TC-REF-14 | `isActive` bukan boolean & body JSON rusak ditolak | Negatif | `PATCH /products/satuan/[kode]`, `POST /products/kategori` | (a) `{isActive:"ya"}`; (b) body `"{"` | (a) `422` `message:"Data satuan tidak valid."`, `details.isActive === "isActive wajib boolean."`; (b) `400` `code:"VALIDATION_ERROR"`, `message:"Body request bukan JSON yang valid."` |

---

## Stok

Stok per (produk × satuan), mutasi, riwayat, dan bulk update. Sumber:
`src/lib/stok-service.ts`, `src/app/api/backoffice-sudirja/stok/**`.

`isLow = (batasBawah !== null && qty <= batasBawah)` per satuan, dan `isLow` produk
adalah OR dari seluruh satuannya. `stok_history` hanya ditulis bila `qty` benar-benar
berubah (`tipe: "in"` untuk delta positif, `"out"` untuk negatif). `totalQty`/`totalBuffer`
adalah jumlah seluruh satuan produk.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-STOK-01 | Daftar stok teragregasi per produk + filter & sort | Positif | `GET /api/backoffice-sudirja/stok?page=&pageSize=&search=&kategoriKode=&merkKode=&status=&lowOnly=&sortBy=&sortOrder=` | `?search=kopi`, `?lowOnly=1`, `?sortBy=totalQty&sortOrder=desc`, `?status=active` | `200` `{ok:true,data:{items,pagination}}`; satu `StokDTO` per produk dengan `satuan[]`; `totalQty === Σ satuan[].qty`; `sortBy` ∈ `sku,nama,kategori,totalQty,totalBuffer` (lain → `nama`); `sortOrder` default `asc` |
| TC-STOK-02 | `lowOnly=1` hanya menampilkan produk stok menipis | Positif | `GET /stok?lowOnly=1` | produk A punya satuan `qty <= batasBawah`; produk B tidak | `200`; `items` hanya memuat produk dengan `isLow === true`; tiap `satuan[].isLow` sesuai `qty <= batasBawah`; produk tanpa `batasBawah` (null) selalu `isLow:false` |
| TC-STOK-03 | Detail stok per SKU | Positif | `GET /api/backoffice-sudirja/stok/[sku]` | `sku` yang punya ≥ 2 satuan | `200` `StokDTO`; `satuan[]` berisi `satuanKode,satuanNama,jumlahUnit,kodeItem,harga,qty,bufferStok,batasBawah,isLow`; `totalBuffer === Σ bufferStok` |
| TC-STOK-04 | Mutasi stok menulis `stok_history` | Positif | `PATCH /api/backoffice-sudirja/stok/[sku]` | `{catatan:"Restock dari supplier", satuan:[{satuanKode:"SAT-001", qty:25}]}` (sebelumnya 10) | `200` `StokDTO` dengan `qty:25`; `GET /stok/[sku]/history` memuat baris baru `tipe:"in"`, `qtyDelta:15`, `qtySebelum:10`, `qtySesudah:25`, `catatan:"Restock dari supplier"`, `sku`,`nama`,`satuanNama`,`kodeItem` terisi |
| TC-STOK-05 | Update buffer & batas bawah, `batasBawah:null` diperbolehkan | Positif | `PATCH /stok/[sku]` | `{satuan:[{satuanKode:"SAT-001", bufferStok:5, batasBawah:null}]}` | `200`; `bufferStok === 5`, `batasBawah === null`, `isLow === false`; **tidak** ada `stok_history` baru karena `qty` tidak dikirim |
| TC-STOK-06 | Riwayat mutasi terurut terbaru dulu + `limit` di-clamp | Positif | `GET /api/backoffice-sudirja/stok/[sku]/history?limit=` | `?limit=1`, `?limit=9999`, `?limit=0` | `200` `data` array `StokHistoryDTO` urut `id` menurun; `limit=1` → 1 elemen; `limit=9999` di-clamp ke 500; `limit=0`/kosong → default 50 |
| TC-STOK-07 | Bulk update stok banyak SKU | Positif | `POST /api/backoffice-sudirja/stok/bulk` | `{rows:[{sku:"SKU-A",qty:50,catatan:"Opname"},{sku:"SKU-B",qty:20,satuan:"Pcs"}]}` | `200` `{ok:true,data:{success:2, failures:[]}}`; stok tiap SKU berubah dan `stok_history` tercatat; baris tanpa kolom `satuan` memakai satuan pertama produk |
| TC-STOK-08 | Tanpa sesi ditolak | Negatif | `GET /stok`, `GET /stok/[sku]`, `PATCH /stok/[sku]`, `GET /stok/[sku]/history`, `POST /stok/bulk` | tanpa cookie | `401` `code:"UNAUTHORIZED"`; `GET /stok` & `GET /stok/[sku]` memakai `message:"Sesi tidak valid atau API key POS tidak sah."`, sisanya `"Sesi tidak valid atau sudah berakhir."` |
| TC-STOK-09 | Mutasi stok negatif / bukan bilangan bulat ditolak | Negatif | `PATCH /stok/[sku]` | (a) `{satuan:[{satuanKode:"SAT-001", qty:-1}]}`; (b) `qty:1.5`; (c) `bufferStok:-1`; (d) `batasBawah:-1` | `422` `code:"VALIDATION_ERROR"`, `message:"Data stok tidak valid."`; (a)/(b) → `details["satuan[0].qty"] === "Stok wajib angka bulat >= 0."`; (c) → `details["satuan[0].bufferStok"] === "Stok cadangan wajib angka bulat >= 0."`; (d) → `details["satuan[0].batasBawah"] === "Batas bawah wajib angka bulat >= 0."`; stok tidak berubah |
| TC-STOK-10 | Payload mutasi tanpa satuan / tanpa `satuanKode` ditolak | Negatif | `PATCH /stok/[sku]` | (a) `{satuan:[]}`; (b) `{satuan:[{}]}` | (a) `422` `message:"Minimal satu satuan harus dikirim."`; (b) `422` `message:"Data stok tidak valid."` dengan `details["satuan[0]"] === "Satuan wajib dipilih."` |
| TC-STOK-11 | SKU tidak ditemukan | Negatif | `GET /stok/[sku]`, `PATCH /stok/[sku]` | `sku:"SKU-TIDAKADA"` | `404` `code:"NOT_FOUND"`, `message:"Stok untuk produk SKU-TIDAKADA tidak ditemukan."` |
| TC-STOK-12 | Bulk stok: SKU tak ada, satuan tak ada, dan input tidak valid | Negatif | `POST /stok/bulk` | (a) `{rows:[]}`; (b) `{rows:[{sku:"",qty:5}]}`; (c) `{rows:[{sku:"SKU-TIDAKADA",qty:5}]}`; (d) `{rows:[{sku:"SKU-A",qty:5,satuan:"Renceng"}]}` | (a) `422` `message:"Tidak ada baris untuk diproses."`; (b) `422` `message:"Data bulk stok tidak valid."` dengan `details["rows[0]"] === "SKU wajib diisi."`; (c) `200` dengan `success:0` dan `failures[0].message === "Produk tidak ditemukan — stok tidak dapat dibuat untuk SKU yang belum ada. Buat produknya terlebih dahulu."`; (d) `200` dengan `failures[0].message` cocok pola `Satuan "Renceng" tidak ada pada produk ini. Satuan tersedia: ….` |
| TC-STOK-13 | Edge perilaku aktual: `catatan` tidak wajib & history SKU tak dikenal 200 kosong | Negatif | `PATCH /stok/[sku]`, `GET /stok/[sku]/history` | (a) `{satuan:[{satuanKode:"SAT-001",qty:30}]}` tanpa `catatan`; (b) `GET /stok/SKU-TIDAKADA/history` | (a) `200` — mutasi diterima dan `stok_history.catatan === null` (validasi "catatan wajib" di `stok-types.ts` **tidak** ditegakkan di kode); (b) `200` dengan `data: []` (bukan `404`) |

---

## Promo

CRUD promo/voucher + validasi voucher. Sumber: `src/lib/promo-service.ts`,
`src/app/api/backoffice-sudirja/promo/**`.

Tipe promo: `Diskon Ongkir | Diskon Nominal | Diskon %`. Diskon `%` =
`floor(subtotal × nilai / 100)` dibatasi `maksimalDiskon`; dua tipe lain = potongan flat
`nilaiDiskon` (juga dibatasi `maksimalDiskon` bila diisi). `GET /promo/validate`
**selalu** `200` untuk kode apa pun.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-PROMO-01 | Daftar promo dengan search, filter tipe, sort, pagination | Positif | `GET /api/backoffice-sudirja/promo?page=&pageSize=&search=&tipe=&sortBy=&sortOrder=` | `?search=HEMAT`, `?tipe=Diskon %`, `?sortBy=kode&sortOrder=asc` | `200` `{ok:true,data:{items,pagination}}`; tiap `PromoDTO` lengkap `{id,kode,nama,tipe,deskripsi,nilaiDiskon,minimalBelanja,maksimalDiskon,tanggalMulai,tanggalBerakhir,batasKuota,jumlahDigunakan,syaratKetentuan,isActive,createdAt}`; `sortBy` ∈ `id,kode,nama,tipe,created_at`; `search` juga cocokkan `id` numerik |
| TC-PROMO-02 | Buat promo Diskon % baru | Positif | `POST /api/backoffice-sudirja/promo` | `{kode:"HEMAT10<uid>", nama:"Hemat 10%", tipe:"Diskon %", nilaiDiskon:10, minimalBelanja:50000, maksimalDiskon:25000, tanggalMulai:<kemarin>, tanggalBerakhir:<besok>, batasKuota:100, syaratKetentuan:["Berlaku untuk semua produk"], isActive:true}` | `201` `PromoDTO`; `jumlahDigunakan === 0`; `syaratKetentuan` array string; `tanggalMulai`/`tanggalBerakhir` ISO |
| TC-PROMO-03 | Detail, update parsial, dan hapus promo | Positif | `GET`/`PATCH`/`DELETE /api/backoffice-sudirja/promo/[id]` | `PATCH {nama:"Hemat 12%", nilaiDiskon:12}` lalu `DELETE` | `GET` `200` `PromoDTO`; `PATCH` `200` dengan field lain tetap utuh dan `nilaiDiskon === 12`; `DELETE` `200` `{ok:true,data:{message:"Promo berhasil dihapus."}}`; `GET` sesudahnya `404` |
| TC-PROMO-04 | Validasi voucher valid menghasilkan nominal diskon benar | Positif | `GET /api/backoffice-sudirja/promo/validate?kode=&subtotal=` | promo Diskon % `nilaiDiskon:10`, `maksimalDiskon:25000`; `?kode=HEMAT10<subtotal>=500000>` dan `?subtotal=1000000` | `200` `{ok:true,data:{valid:true, message:"Voucher berlaku.", promo}}`; `subtotal=500000` → `diskonAmount === 25000` (kena cap `maksimalDiskon`); `subtotal=1000000` → `diskonAmount === 25000`; `subtotal=100000` → `diskonAmount === 10000` |
| TC-PROMO-05 | Diskon Nominal & Diskon Ongkir dihitung sebagai potongan flat | Positif | `GET /promo/validate?kode=&subtotal=` | promo `Diskon Nominal` `nilaiDiskon:20000` tanpa `maksimalDiskon`; dan promo `Diskon Ongkir` `nilaiDiskon:15000` | Masing-masing `200` `valid:true`; `diskonAmount === 20000` dan `=== 15000` berapa pun `subtotal ≥ minimalBelanja` |
| TC-PROMO-06 | Bulk create promo | Positif | `POST /api/backoffice-sudirja/promo/bulk` | `{rows:[promo valid 1, promo valid 2]}` | `200` `{ok:true,data:{success:2, failures:[]}}` |
| TC-PROMO-07 | Tanpa sesi ditolak | Negatif | `GET /promo`, `POST /promo`, `GET`/`PATCH`/`DELETE /promo/[id]`, `POST /promo/bulk`, `GET /promo/validate` | tanpa cookie | `401` `code:"UNAUTHORIZED"`; `GET /promo` memakai `message:"Sesi tidak valid atau API key POS tidak sah."`, lainnya `"Sesi tidak valid atau sudah berakhir."` |
| TC-PROMO-08 | Validasi field promo ditolak dengan pesan literal | Negatif | `POST /promo` | `{kode:"a", nama:"", tipe:"Diskon Aneh", nilaiDiskon:0, batasKuota:0, tanggalMulai:"bukan-tanggal", tanggalBerakhir:"", syaratKetentuan:"bukan array", isActive:"ya"}` | `422` `code:"VALIDATION_ERROR"`, `message:"Data promo tidak valid."`; `details.kode === "Kode 2-50 karakter (huruf, angka, _ atau -)."`, `details.nama === "Nama wajib diisi (maksimal 200 karakter)."`, `details.tipe === "Tipe promo tidak valid."`, `details.nilaiDiskon === "Nilai tidak valid."`, `details.batasKuota === "Nilai tidak valid."`, `details.tanggalMulai === "Tanggal tidak valid."`, `details.tanggalBerakhir === "Tanggal tidak valid."`, `details.syaratKetentuan === "Syarat harus berupa array teks."`, `details.isActive === "Status harus boolean."` |
| TC-PROMO-09 | Kode promo duplikat ditolak (409) | Negatif | `POST /promo` (2×) | `kode` sama | Panggilan kedua `409` `code:"DUPLICATE_CODE"`, `message:"Kode promo sudah digunakan."` |
| TC-PROMO-10 | Promo tidak ditemukan & ID tidak valid | Negatif | `GET`/`PATCH`/`DELETE /promo/[id]` | (a) `id:999999`; (b) `id:"abc"` pada `GET` | (a) `404` `code:"NOT_FOUND"`, `message:"Promo tidak ditemukan."`; (b) `422` `message:"ID promo tidak valid."` |
| TC-PROMO-11 | Voucher tidak valid pada `validate` tetap `200` dengan `valid:false` | Negatif | `GET /promo/validate?kode=&subtotal=` | (a) `kode=""`; (b) `kode:"TIDAKADA"`; (c) promo `isActive:false`; (d) promo `tanggalMulai` di masa depan; (e) promo `tanggalBerakhir` di masa lalu; (f) `jumlahDigunakan >= batasKuota`; (g) `subtotal` < `minimalBelanja` | Semuanya `200` `{ok:true,data:{valid:false,message}}` (bukan `4xx`), dengan pesan literal berturut-turut: `"Kode voucher kosong."`, `"Kode voucher tidak ditemukan."`, `"Voucher sedang nonaktif."`, `"Voucher belum berlaku."`, `"Voucher sudah kedaluwarsa."`, `"Kuota voucher sudah habis."`, `Minimal belanja Rp <n> untuk memakai voucher ini.` |
| TC-PROMO-12 | `subtotal` tidak valid & bulk kosong/terlalu besar ditolak | Negatif | `GET /promo/validate?subtotal=-1`, `POST /promo/bulk` | (a) `?kode=HEMAT10&subtotal=-1`; (b) `?subtotal=abc`; (c) `{rows:[]}`; (d) `{rows:[…1001 baris]}` | (a)/(b) `422` `code:"VALIDATION_ERROR"`, `message:"Subtotal tidak valid."`; (c) `422` `message:"Tidak ada baris untuk diproses."`; (d) `422` `message:"Maksimal 1000 baris per unggahan."` |

---

## User

CRUD user = **akun login (`admins`) + profil (`users`)** dalam satu transaksi, plus bulk.
Sumber: `src/lib/user-service.ts`, `src/app/api/backoffice-sudirja/users/**`.

`role` user bebas (kode role dinamis) dan **harus sudah ada** di tabel `roles`;
`admins.role` selalu diisi `'superadmin'` sedangkan ACL diambil dari `users.role`.
`roleLabel` berasal dari `roles.label` (`COALESCE(r.label, u.role)`).

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-USER-01 | Daftar user dengan search, filter role, sort, pagination | Positif | `GET /api/backoffice-sudirja/users?page=&pageSize=&search=&role=&sortBy=&sortOrder=` | `?search=kasir`, `?role=kurir`, `?sortBy=username&sortOrder=asc` | `200` `{ok:true,data:{items,pagination}}`; tiap `UserDTO` `{id,adminId,username,fullName,role,roleLabel,phone,email,isActive,createdAt}`; `search` mencocokkan `username`, `full_name`, atau `id` numerik; `sortBy` ∈ `id,username,full_name,role,created_at` (lain → `created_at`) |
| TC-USER-02 | Buat user baru (akun login + profil) dalam satu transaksi | Positif | `POST /api/backoffice-sudirja/users` | `{username:"kasir<uid>", password:"Rahasia123", fullName:"Kasir Satu", role:"kasir", phone:"08123456789", email:"kasir<uid>@itest.local", isActive:true}` | `201` `UserDTO`; `adminId` terisi (bukan null); `role:"kasir"`, `roleLabel` = label role `kasir`; `isActive === true`; user bisa langsung `POST /auth/login` dengan kredensial tsb (`200`) |
| TC-USER-03 | Detail, update parsial, dan hapus user | Positif | `GET`/`PATCH`/`DELETE /api/backoffice-sudirja/users/[id]` | `PATCH {fullName:"Kasir Satu Baru", phone:null, role:"kurir"}` lalu `DELETE` | `GET` `200` `UserDTO`; `PATCH` `200` dengan `fullName`/`role` berubah dan `roleLabel` ikut label role baru, `email`/`isActive` tetap; `DELETE` `200` `{ok:true,data:{message:"User berhasil dihapus."}}` dan login user tsb sesudahnya `401` |
| TC-USER-04 | Update password & status nonaktif berlaku untuk login | Positif | `PATCH /users/[id]` → `POST /auth/login` | `{password:"RahasiaBaru1"}`, lalu `{isActive:false}` | `PATCH` `200`; login dengan password lama `401 INVALID_CREDENTIALS`, dengan password baru `200`; setelah `isActive:false`, login `403 ACCOUNT_DISABLED` |
| TC-USER-05 | Bulk create user | Positif | `POST /api/backoffice-sudirja/users/bulk` | `{rows:[{username:"b1<uid>",password:"Rahasia123",fullName:"Bulk Satu",role:"kasir"},{username:"b2<uid>",password:"Rahasia123",fullName:"Bulk Dua",role:"kurir",isActive:false}]}` | `200` `{ok:true,data:{success:2, failures:[]}}`; user kedua tersimpan dengan `isActive === false` (kolom `Status` bulk dihormati) |
| TC-USER-06 | Tanpa sesi ditolak | Negatif | `GET /users`, `POST /users`, `GET`/`PATCH`/`DELETE /users/[id]`, `POST /users/bulk` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-USER-07 | Validasi field user ditolak dengan pesan literal | Negatif | `POST /users` | `{username:"ab", password:"pendek", fullName:"X", role:"ROLE TIDAK VALID!", phone:"abc", email:"bukan-email"}` | `422` `code:"VALIDATION_ERROR"`, `message:"Data user tidak valid."`; `details.username === "Username 3-50 karakter, hanya huruf, angka, titik, underscore."`, `details.password === "Password minimal 8 karakter dan mengandung huruf serta angka."`, `details.fullName === "Nama lengkap wajib diisi (2-100 karakter)."`, `details.role === "Role tidak valid."`, `details.phone === "Nomor HP tidak valid."`, `details.email === "Format email tidak valid."` |
| TC-USER-08 | Username duplikat ditolak (409) | Negatif | `POST /users` (2×) | `username` sama, `email` berbeda | Panggilan kedua `409` `code:"USERNAME_TAKEN"`, `message:"Username sudah digunakan."` |
| TC-USER-09 | ID tidak valid / user tidak ditemukan | Negatif | `GET`/`PATCH`/`DELETE /users/[id]` | (a) `id:"abc"` pada `GET`; (b) `id:999999` | (a) `422` `message:"ID user tidak valid."`; (b) `404` `code:"NOT_FOUND"`, `message:"User tidak ditemukan."` (termasuk `DELETE`) |
| TC-USER-10 | Role tidak terdaftar ditolak `422` `ROLE_NOT_FOUND`, dan edge bulk ditolak | Negatif | `POST /users`, `POST /users/bulk` | (a) `{username:"r<uid>",password:"Rahasia123",fullName:"Role Aneh",role:"roleyangtidakada"}`; (b) `{rows:[]}`; (c) `{rows:[…1001 baris]}`; (d) baris bulk dengan `role` tak terdaftar | (a) `422` `code:"ROLE_NOT_FOUND"`, `message:"Role tidak ditemukan."` (diperbaiki saat pengujian — sebelumnya `500` karena `ROLE_NOT_FOUND` tidak dipetakan route); (b) `422` `message:"Tidak ada baris untuk diproses."`; (c) `422` `message:"Maksimal 1000 baris per unggahan."`; (d) `200` dengan `success:0` dan `failures[0].message === "Role tidak ditemukan."` |

---

## Role & Akses (ACL)

Role dinamis (`roles`) + daftar `permissions` (kode fitur). Sumber:
`src/lib/user-service.ts` (`listRoles`, `createRole`, `updateRole`, `deleteRole`),
`src/lib/user-types.ts` (`FEATURE_CODES`), `src/app/api/backoffice-sudirja/roles/**`.

Kode role cocok `^[a-z][a-z0-9_-]{1,49}$` (dinormalisasi huruf kecil). Kode sistem yang
dilindungi saat pembuatan: `superadmin, supervisor, kasir, kurir, gudang, owner`.
Urutan `GET /roles`: `is_system DESC, id ASC`.

> **Catatan akurasi (lihat 1.6 butir 1):** `permissions` **tidak** ditegakkan di lapisan
> API. Route backoffice hanya memeriksa sesi admin. Penegakan per fitur terjadi di
> client (sidebar + guard URL `AdminSidebar.tsx`).

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-ROLE-01 | Daftar role terurut sistem dulu | Positif | `GET /api/backoffice-sudirja/roles` | sesi admin | `200` `data` array `RoleDTO` `{id,name,label,permissions[],isSystem}`; role `isSystem:true` tampil lebih dulu; tiap `permissions` berupa array string (kolom DB dipisah koma) |
| TC-ROLE-02 | Buat role baru dengan permissions | Positif | `POST /api/backoffice-sudirja/roles` | `{name:"gudang2", label:"Staf Gudang 2", permissions:["stok","produk"]}` | `201` `RoleDTO`; `name === "gudang2"` (huruf kecil), `isSystem === false`, `permissions` berisi `["stok","produk"]` |
| TC-ROLE-03 | Ubah label & permissions role | Positif | `PATCH /api/backoffice-sudirja/roles/[name]` | `{label:"Staf Gudang", permissions:["stok"]}` | `200` `RoleDTO` dengan `label` & `permissions` baru; `isSystem` tidak berubah; perubahan tercermin pada `GET /roles/[name]` |
| TC-ROLE-04 | Detail role & hapus role non-system yang tidak dipakai | Positif | `GET /roles/[name]`, `DELETE /roles/[name]` | role dari TC-ROLE-02, belum dipakai user mana pun | `GET` `200` `RoleDTO`; `DELETE` `200` `{ok:true,data:{message:"Role berhasil dihapus."}}`; `GET /roles/<name>` sesudahnya `404` |
| TC-ROLE-05 | Tanpa sesi ditolak | Negatif | `GET`/`POST /roles`, `GET`/`PATCH`/`DELETE /roles/[name]` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-ROLE-06 | Validasi pembuatan role (perilaku nyata — dikoreksi saat pengujian) | Negatif | `POST /roles` | (a) `{name:"AB", label:"X"}`; (b) `{name:"Role X", label:"X"}`; (c) `{name:"kasir", label:"Kasir Palsu"}`; (d) `{name:" baru1 ", label:""}` | (a) `422` `message:"Data role tidak valid."` dengan `details.name === "Kode role huruf kecil, angka, _ atau - (2-50)."` — **diperbaiki saat pengujian** (sebelumnya `"AB"` dinormalkan lalu diterima sebagai `"ab"`); (b) `422` dengan `details.name` yang sama; (c) → `details.name === "Kode role sudah dipakai sistem."`; (d) → `details.label === "Label role wajib diisi."` |
| TC-ROLE-07 | Kode role duplikat ditolak (409 `ROLE_NAME_TAKEN`) | Negatif | `POST /roles` (2×) | `name:"gudang2"` yang sudah ada | Panggilan kedua `409` dengan `error.code:"ROLE_NAME_TAKEN"` dan `message:"Kode role sudah digunakan."` (kode jujur; diperbaiki saat pengujian — sebelumnya `VALIDATION_ERROR`) |
| TC-ROLE-08 | Role tidak ditemukan & permissions bukan array string | Negatif | `GET`/`PATCH`/`DELETE /roles/[name]` | (a) `name:"tidakada"`; (b) `PATCH {permissions:"stok"}` | (a) `404` `code:"NOT_FOUND"`, `message:"Role tidak ditemukan."`; (b) `422` `message:"Data role tidak valid."` dengan `details.permissions === "Permissions harus array string."` |
| TC-ROLE-09 | Aturan hapus role: role sistem & role yang masih dipakai ditolak | Negatif | `DELETE /roles/[name]` | (a) `name:"superadmin"` (atau role lain `isSystem:true`); (b) role non-system yang dipakai ≥ 1 user | Keduanya `422` `code:"VALIDATION_ERROR"`: (a) `message:"Role sistem tidak dapat dihapus."`; (b) `message:"Role masih dipakai user, tidak dapat dihapus."` |
| TC-ROLE-10 | ACL kini ditegakkan di API (diperbaiki saat pengujian) | Negatif | (a) `GET /products/produk` dengan sesi admin ber-role yang `permissions`-nya **tidak** memuat `"produk"`; (b) UI `AdminSidebar.tsx` + akses langsung `/backoffice-sudirja/produk` | user dengan role `hanya-stok` (`permissions:["stok"]`) | (a) **`403`** `code:"UNAUTHORIZED"`, `message:"Anda tidak memiliki akses ke fitur ini."` (sebelumnya `200` — API tidak menegakkan izin); (b) menu `Produk` tidak tampil di sidebar dan akses URL langsung di-redirect ke `firstAllowedPath()` — pengujian ini dilakukan di level UI/E2E |
| TC-ROLE-11 | Superadmin lolos semua fitur; izin spesifik membuka fiturnya (any-of lintas layar) | Positif | `GET` beberapa endpoint sebagai (a) superadmin; (b) user ber-izin `["pesanan"]`; (c) user ber-izin `["hutang"]` | sesi admin; user role khusus berizin | (a) `200` di semua fitur; (b) `GET /pesanan` → `200`; (c) `GET /pembelian?metodeBayar=Kredit` → `200` (kode `hutang` termasuk any-of route `/pembelian`) sedangkan `GET /products/produk` → `403` |
| TC-ROLE-12 | Izin kosong tidak membuka fitur apa pun; tanpa sesi tetap 401; izin tidak bocor antar fitur | Negatif | (a) user ber-izin `[]` → `GET /pesanan`, `/pembelian`, `/stok`; (b) tanpa sesi → `GET /pesanan`; (c) user ber-izin `["stok"]` → `GET /promo` | role `izin-kosong` (`permissions:[]`) & role `hanya-stok` | (a) semua `403` `message:"Anda tidak memiliki akses ke fitur ini."`; (b) `401` `code:"UNAUTHORIZED"` (bukan `403`); (c) `403` — izin `stok` tidak membuka `promo` |


---

## Komisi

Setting komisi per role + rekap & detail transaksi komisi. Sumber:
`src/lib/komisi-service.ts`, `src/app/api/backoffice-sudirja/komisi/**`.

Komisi dicatat otomatis saat `POST /pesanan` bila kasir yang login punya akun user
dengan `username` sama **dan** role-nya punya `komisi_settings` `aktif = 1` dengan
`persen_komisi > 0`. `dasarKomisi` = `subtotal` pesanan; `nominalKomisi = round2(dasar × persen / 100)`;
status awal `'terhitung'`.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-KOMISI-01 | Daftar setting komisi per role | Positif | `GET /api/backoffice-sudirja/komisi/settings` | sesi admin | `200` `data` array `{role,roleLabel,persenKomisi,aktif}`; `roleLabel` dari `roles.label`; `aktif` boolean; mencakup semua role yang punya baris `komisi_settings` |
| TC-KOMISI-02 | Update setting komisi (upsert) | Positif | `PATCH /api/backoffice-sudirja/komisi/settings` | `{role:"kasir", persenKomisi:2.5, aktif:true}` | `200` `{ok:true,data:{role:"kasir",roleLabel:"Kasir",persenKomisi:2.5,aktif:true}}`; perubahan terlihat pada `GET /komisi/settings`; `aktif` default `true` bila tidak dikirim |
| TC-KOMISI-03 | Rekap komisi per user | Positif | `GET /api/backoffice-sudirja/komisi?page=&pageSize=&search=&role=` | `?role=kasir`, `?search=kasir` | `200` `{ok:true,data:{items,pagination}}`; tiap item `{userId,userName,role,roleLabel,totalTransaksi,totalNominal,totalDibayar,totalBelumDibayar}`; urut `total_nominal` menurun; user tanpa komisi tetap tampil dengan angka `0` |
| TC-KOMISI-04 | Detail transaksi komisi per user | Positif | `GET /api/backoffice-sudirja/komisi?userId=&page=&pageSize=` | `userId` user yang punya komisi tercatat | `200` `{ok:true,data:{items,pagination}}`; tiap item `{id,userId,userName,userRole,noPesanan,dasarKomisi,persenKomisi,nominalKomisi,status,createdAt}`; `status` ∈ `terhitung\|dibayar`; urut terbaru dulu; `pagination.total` = jumlah transaksi user tsb |
| TC-KOMISI-05 | Komisi tercatat otomatis saat pesanan dibuat | Positif | `PATCH /komisi/settings` → `POST /pesanan` → `GET /komisi?userId=` | role kasir diset `persenKomisi:5, aktif:true`; login sebagai user ber-role kasir; buat pesanan `subtotal` 200.000 | `POST /pesanan` `201`; `GET /komisi?userId=<id kasir>` memuat 1 transaksi baru dengan `dasarKomisi === 200000`, `persenKomisi === 5`, `nominalKomisi === 10000`, `status === "terhitung"`; rekap `totalNominal` bertambah `10000` |
| TC-KOMISI-06 | Tanpa sesi ditolak | Negatif | `GET /komisi`, `GET`/`PATCH /komisi/settings` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-KOMISI-07 | Role tidak valid pada update setting komisi | Negatif | `PATCH /komisi/settings` | (a) `{persenKomisi:5}` tanpa `role`; (b) `{role:"roletidakada", persenKomisi:5}` | Keduanya `422` `code:"VALIDATION_ERROR"`, `message:"Role tidak valid."` |
| TC-KOMISI-08 | Persen komisi di luar 0–100 ditolak | Negatif | `PATCH /komisi/settings` | `{role:"kasir", persenKomisi:101}`, `{role:"kasir", persenKomisi:-1}`, `{role:"kasir", persenKomisi:"abc"}` | `422` `code:"VALIDATION_ERROR"`, `message:"Persen komisi harus 0-100."`, `details.persenKomisi === "Persen komisi harus 0-100."` |
| TC-KOMISI-09 | Perilaku aktual: role baru belum punya baris komisi & komisi tidak dicatat bila nonaktif/0% | Negatif | `POST /roles` → `GET /komisi/settings`; dan `POST /pesanan` dengan setting nonaktif/0% | (a) role baru `stafbaru`; (b) role kasir diset `aktif:false` atau `persenKomisi:0`, lalu buat pesanan | (a) role baru **belum** muncul di `GET /komisi/settings` sampai `PATCH /komisi/settings` dipanggil (tidak ada trigger DB untuk `komisi_settings`); (b) pesanan tetap `201` tetapi **tidak** ada baris `komisi_transaksi` baru (role nonaktif atau persen ≤ 0 dilewati) |

---

## Pembelian

Pembelian dari supplier (menambah stok), termasuk **repack/pecahan** dan **bahan kebutuhan
repack**, bulk, dan hapus. Sumber: `src/lib/pembelian-service.ts`,
`src/app/api/backoffice-sudirja/pembelian/**`.

Aturan penting: nomor `PO-YYYYMMDD-NNN` (dari `MAX+1`, bukan `COUNT`, agar penghapusan
tidak menghasilkan nomor duplikat); `supplierId` harus supplier **aktif**;
`metodeBayar` default `"Tunai"`; **Kredit wajib `periodeKredit`** salah satu dari
`Bayar Bulan Depan | Cicil 3 Bulan | Cicil 6 Bulan | Cicil 12 Bulan`, dan `jatuh_tempo`
= tanggal + 1/3/6/12 bulan (tanggal 29–31 dipatok ke hari terakhir bulan target);
pembelian **Tunai** selalu `statusHutang:"Lunas"`, `sisaHutang:0`,
`totalDibayar === grandTotal`.

**Pecahan/repack**: bila `pecahan[]` diisi, stok masuk ke tiap satuan pecahan dan
**tidak** ke satuan beli; harga beli item (setelah diskon) + biaya bahan dialokasikan
proporsional `(isiBase || 1) × qty`; nilai `hargaBeliAlokasi` manual dihormati.
**Bahan repack** menambah biaya pembelian tetapi **tidak** menambah stok.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-PEMBELIAN-01 | Daftar pembelian dengan search, filter tanggal/metode, sort | Positif | `GET /api/backoffice-sudirja/pembelian?page=&pageSize=&search=&dateFrom=&dateTo=&metodeBayar=&sortBy=&sortOrder=` | `?search=SUP`, `?metodeBayar=Kredit`, `?sortBy=tanggal&sortOrder=asc`, `?dateFrom=&dateTo=` | `200` `{ok:true,data:{items,pagination}}`; tiap `PembelianDTO` memuat `totalPembelian,totalPpn,grandTotal,estimasiLaba,metodeBayar,periodeKredit,jatuhTempo,totalDibayar,sisaHutang,statusHutang`; `search` mencocokkan `no_pembelian`, nama, atau kode supplier; `sortBy` ∈ `created_at,tanggal,no_pembelian,supplier` (lain → `created_at`) |
| TC-PEMBELIAN-02 | Buat pembelian Tunai menambah stok | Positif | `POST /api/backoffice-sudirja/pembelian` | `{tanggal:"<hari ini>", supplierId:<aktif>, ppn:11, metodeBayar:"Tunai", items:[{sku:"SKU-A", produkSatuanId:<id>, namaProduk:"Kopi", qty:10, hargaBeli:10000, hargaJual:15000, diskon:0}]}` | `201` `PembelianDTO`; `noPembelian` cocok pola `PO-\d{8}-\d{3}`; `totalPembelian === 100000`, `totalPpn === 11000`, `grandTotal === 111000`; `metodeBayar:"Tunai"`, `statusHutang:"Lunas"`, `sisaHutang === 0`, `totalDibayar === grandTotal`; stok satuan bertambah 10 + `stok_history` tipe `"in"` |
| TC-PEMBELIAN-03 | Pembelian Kredit menghitung jatuh tempo & sisa hutang | Positif | `POST /pembelian` | `metodeBayar:"Kredit"`, `periodeKredit:"Cicil 3 Bulan"`, `tanggal:"2026-01-31"`, 1 item | `201`; `metodeBayar:"Kredit"`, `periodeKredit:"Cicil 3 Bulan"`, `jatuhTempo === "2026-04-30"` (31 Jan + 3 bulan → dipatok akhir bulan), `totalDibayar === 0`, `sisaHutang === grandTotal`, `statusHutang:"Belum Lunas"` |
| TC-PEMBELIAN-04 | Pembelian dengan diskon per baris dihitung benar | Positif | `POST /pembelian` | item `qty:5, hargaBeli:20000, diskon:10` | `201`; `items[0].subtotal === 90000` (= `20000 × 5 × 0.9`); `totalPembelian === 90000` (tanpa PPN) |
| TC-PEMBELIAN-05 | Pembelian dengan pecahan/repack menambah stok ke satuan pecahan saja | Positif | `POST /pembelian` | item satuan beli `Ball` `qty:1, hargaBeli:100000`, `pecahan:[{produkSatuanId:<250gr>,qty:4,isiBase:250},{produkSatuanId:<500gr>,qty:2,isiBase:500}]` | `201`; `items[0].pecahan.length === 2`; `hargaBeliAlokasi` proporsional terhadap `isiBase × qty` dan `Σ subtotalAlokasi === 100000` (bila tidak ada nilai manual); stok satuan **pecahan** bertambah sesuai `qty` masing-masing, stok satuan **beli** (`Ball`) **tidak** bertambah |
| TC-PEMBELIAN-06 | Bahan kebutuhan repack menambah biaya tanpa menambah stok | Positif | `POST /pembelian` | item `qty:2, hargaBeli:10000, hargaJual:15000`, `isRepack:true, jumlahRepack:2, bahan:[{namaBarang:"Plastik",biaya:5000}]` | `201`; `items[0].biayaRepack === 5000`; `totalBiayaRepack === 5000`; `totalPembelian === 25000` (`20000 + 5000`); `grandTotal` mengikuti PPN; stok satuan hanya bertambah 2 (bahan tidak menambah stok) |
| TC-PEMBELIAN-07 | Detail pembelian menyertakan riwayat angsuran | Positif | `GET /api/backoffice-sudirja/pembelian/[id]` | `id` pembelian Kredit yang punya ≥ 1 angsuran | `200` `PembelianDTO` dengan `pembayaran[]` terisi `{id,jumlah,catatan,dicatatOleh,createdAt}` urut naik; `totalDibayar === Σ pembayaran.jumlah`; `sisaHutang === grandTotal − totalDibayar` |
| TC-PEMBELIAN-08 | Hapus pembelian mengembalikan stok (termasuk pecahan) | Positif | `DELETE /api/backoffice-sudirja/pembelian/[id]` | `id` pembelian yang punya item berpecahan | `200` `{ok:true,data:{message:"Pembelian berhasil dihapus (stok dikembalikan)."}}`; stok tiap satuan pecahan berkurang sesuai `qty`-nya (stok kembali ke nilai sebelum pembelian), `stok_history` tipe `"out"` dengan catatan memuat `noPembelian`; `GET /pembelian/[id]` sesudahnya `404` |
| TC-PEMBELIAN-09 | Bulk create pembelian | Positif | `POST /api/backoffice-sudirja/pembelian/bulk` | `{rows:[pembelian valid 1, pembelian valid 2]}` | `201` `{ok:true,data:{success:2, failures:[]}}` (status `201`, bukan `200`) |
| TC-PEMBELIAN-10 | Tanpa sesi ditolak | Negatif | `GET /pembelian`, `POST /pembelian`, `GET`/`DELETE /pembelian/[id]`, `POST /pembelian/[id]/bayar`, `POST /pembelian/bulk` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-PEMBELIAN-11 | Validasi header pembelian ditolak dengan pesan literal | Negatif | `POST /pembelian` | `{tanggal:"bukan-tanggal", supplierId:0, ppn:101, items:[]}` | `422` `code:"VALIDATION_ERROR"`, `message:"Data pembelian tidak valid."`; `details.tanggal === "Tanggal wajib diisi dan valid."`, `details.supplierId === "Supplier wajib dipilih."`, `details.ppn === "PPn harus 0-100%."`, `details.items === "Minimal 1 produk harus ditambahkan."` |
| TC-PEMBELIAN-12 | Validasi item pembelian ditolak (qty, harga, diskon) | Negatif | `POST /pembelian` | item `qty:0`, `hargaBeli:-1`, `hargaJual:-1`, `diskon:101`, serta item tanpa `sku`/`namaProduk` | `422` `message:"Data pembelian tidak valid."`; `details["items[i]"]` berturut-turut `"Qty wajib angka bulat > 0."`, `"Harga beli wajib angka >= 0."`, `"Harga jual wajib angka >= 0."`, `"Diskon harus 0-100%."`, dan `"Produk tidak valid."` |
| TC-PEMBELIAN-13 | Pembelian Kredit tanpa / dengan periode kredit tidak sah ditolak | Negatif | `POST /pembelian` | (a) `metodeBayar:"Kredit"` tanpa `periodeKredit`; (b) `periodeKredit:"Cicil 2 Bulan"`; (c) `metodeBayar:"Tempo"` | (a)/(b) `422` `message:"Data pembelian tidak valid."`, `details.periodeKredit === "Periode kredit wajib dipilih: Bayar Bulan Depan, Cicil 3 Bulan, Cicil 6 Bulan, atau Cicil 12 Bulan."`; (c) `details.metodeBayar === "Metode bayar harus Tunai atau Kredit."` |
| TC-PEMBELIAN-14 | Supplier tidak ditemukan / nonaktif ditolak | Negatif | `POST /pembelian` | (a) `supplierId:999999`; (b) `supplierId` supplier dengan `is_active = 0` | `422` `code:"SUPPLIER_NOT_FOUND"`, `message:"Supplier tidak ditemukan."` |
| TC-PEMBELIAN-15 | Satuan item tidak wajib/tidak cocok ditolak | Negatif | `POST /pembelian` | (a) item `sku:"SKU-TIDAKADA"` tanpa `produkSatuanId`; (b) `produkSatuanId` milik produk lain | (a) `422` `code:"VALIDATION_ERROR"`, `message:"Satuan produk wajib dipilih."`; (b) `422` `message:"Satuan produk tidak sesuai dengan produk/sku."` |
| TC-PEMBELIAN-16 | Validasi pecahan & bahan repack ditolak | Negatif | `POST /pembelian` | `pecahan:[{produkSatuanId:0,qty:1},{produkSatuanId:<id>,qty:1},{produkSatuanId:<id>,qty:1}]`, dan `bahan:[{namaBarang:"",biaya:100}]` | `422` `message:"Data pembelian tidak valid."`; `details` memuat `"Satuan pecahan wajib dipilih."`, `"Satuan pecahan tidak boleh duplikat."`, dan `"Nama bahan repack wajib diisi."`; `qty` pecahan ≤ 0 → `"Qty pecahan wajib angka bulat > 0."`; `biaya` negatif → `"Biaya bahan repack wajib angka >= 0."` |
| TC-PEMBELIAN-17 | Pembelian tidak ditemukan & ID tidak valid | Negatif | `GET`/`DELETE /pembelian/[id]`, `POST /pembelian/[id]/bayar` | (a) `id:999999`; (b) `id:"abc"` pada `GET` dan `POST .../bayar` | (a) `404` `code:"NOT_FOUND"`, `message:"Pembelian tidak ditemukan."` (termasuk `DELETE` dan `bayar`); (b) `422` `message:"ID pembelian tidak valid."` |
| TC-PEMBELIAN-18 | Bulk pembelian melebihi batas / kosong & baris gagal dilaporkan per baris | Negatif | `POST /pembelian/bulk` | (a) `{rows:[]}`; (b) `{rows:[…501 baris]}`; (c) `{rows:[{…valid},{tanggal:"rusak",supplierId:1,items:[]}]}` | (a) `422` `message:"Tidak ada baris untuk diproses."`; (b) `422` `message:"Maksimal 500 baris per unggahan."`; (c) `201` dengan `success:1` dan `failures:[{row:2,noPembelian:"",message:"Tanggal wajib diisi dan valid."}]` — satu baris gagal tidak membatalkan baris lain |

---

## Hutang (Pembelian Kredit & Angsuran)

Hutang usaha ke supplier = pembelian dengan `metodeBayar:"Kredit"` — **tidak ada entitas
terpisah**. Sumber: `src/lib/pembelian-service.ts` (`hitungPosisiHutang`,
`validateBayarPembelian`, `bayarPembelian`),
`src/app/api/backoffice-sudirja/pembelian/[id]/bayar/route.ts`, `src/app/backoffice-sudirja/hutang/`.

Daftar hutang dibaca dari `GET /pembelian?metodeBayar=Kredit`.
`sisaHutang = grandTotal − Σ pembelian_bayar.jumlah`; `statusHutang:"Lunas"` bila `sisaHutang ≤ 0`.
Pembelian **Tunai** selalu `Lunas` dengan `sisaHutang = 0`. Pembayaran dicatat lewat
`POST /pembelian/[id]/bayar` dengan `0 < jumlah ≤ sisa`.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-HUTANG-01 | Daftar hutang = pembelian Kredit | Positif | `GET /api/backoffice-sudirja/pembelian?metodeBayar=Kredit&page=&pageSize=` | sesi admin; ada 1 pembelian Kredit + 1 pembelian Tunai | `200` `items` hanya memuat `metodeBayar:"Kredit"`; tiap baris punya `jatuhTempo` (`YYYY-MM-DD`), `totalDibayar`, `sisaHutang`, `statusHutang`, `periodeKredit` |
| TC-HUTANG-02 | Catat angsuran hutang sebagian | Positif | `POST /api/backoffice-sudirja/pembelian/[id]/bayar` | `{jumlah:200000, catatan:"Angsuran ke-1"}` pada hutang `sisaHutang:1.000.000` | `200` `PembelianDTO`; `totalDibayar === 200000`; `sisaHutang === 800000`; `statusHutang:"Belum Lunas"`; `pembayaran[]` bertambah 1 dengan `dicatatOleh` = nama lengkap admin sesi |
| TC-HUTANG-03 | Pelunasan penuh mengubah status jadi `Lunas` | Positif | `POST /pembelian/[id]/bayar` | `{jumlah:<sisaHutang persis>}` | `200`; `sisaHutang === 0`, `statusHutang === "Lunas"`, `totalDibayar === grandTotal`; `pembayaran[]` memuat angsuran terakhir |
| TC-HUTANG-04 | Angsuran dicatat berulang dan terakumulasi benar | Positif | `POST /pembelian/[id]/bayar` (3×) | `jumlah` 100.000, 150.000, 250.000 pada hutang 1.000.000 | Setiap panggilan `200`; `totalDibayar` bertahap `100000 → 250000 → 500000`; `sisaHutang` `900000 → 750000 → 500000`; `pembayaran.length === 3` |
| TC-HUTANG-05 | Jatuh tempo dihitung dari tanggal pembelian + periode | Positif | `POST /pembelian` lalu `GET /pembelian/[id]` | `tanggal:"2026-01-15"` dengan `Bayar Bulan Depan`, `Cicil 3 Bulan`, `Cicil 6 Bulan`, `Cicil 12 Bulan`; dan `tanggal:"2026-01-31"` dengan `Bayar Bulan Depan` | `jatuhTempo` berturut-turut `"2026-02-15"`, `"2026-04-15"`, `"2026-07-15"`, `"2027-01-15"`; kasus 31 Jan → `"2026-02-28"` (tahun kabisat 2028 → `"2028-02-29"`) |
| TC-HUTANG-06 | Tanpa sesi ditolak | Negatif | `POST /pembelian/[id]/bayar`, `GET /pembelian?metodeBayar=Kredit` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-HUTANG-07 | Angsuran pada pembelian Tunai ditolak (aturan bisnis) | Negatif | `POST /pembelian/[id]/bayar` | `id` pembelian `metodeBayar:"Tunai"`, body `{jumlah:10000}` | `422` `code:"VALIDATION_ERROR"`, `message:"Pembayaran angsuran hanya dapat dicatat untuk pembelian dengan metode Kredit."` |
| TC-HUTANG-08 | Angsuran melebihi sisa hutang ditolak | Negatif | `POST /pembelian/[id]/bayar` | `{jumlah:<sisaHutang + 1>}` | `422` `code:"VALIDATION_ERROR"`, `message:"Jumlah pembayaran melebihi sisa hutang (Rp <angka>)."`, `details.jumlah === "Maksimal Rp <angka>."`; **tidak** ada baris `pembelian_bayar` baru |
| TC-HUTANG-09 | Jumlah angsuran ≤ 0 / bukan angka / body rusak ditolak | Negatif | `POST /pembelian/[id]/bayar` | `{jumlah:0}`, `{jumlah:-5000}`, `{jumlah:"abc"}`, `{}` | Untuk jumlah tidak sah: `422` `message:"Data pembayaran tidak valid."` dengan `details.jumlah === "Jumlah pembayaran harus lebih dari Rp 0."`; body bukan JSON: `400` `message:"Body request bukan JSON yang valid."` |
| TC-HUTANG-10 | Hutang sudah lunas → angsuran berikutnya & id tidak ada ditolak | Negatif | `POST /pembelian/[id]/bayar` | (a) hutang `sisaHutang === 0`, body `{jumlah:1}`; (b) `id:999999` | (a) `422` `message:"Jumlah pembayaran melebihi sisa hutang (Rp 0)."`; (b) `404` `code:"NOT_FOUND"`, `message:"Pembelian tidak ditemukan."` |

---

## Konsinyasi

Titipan barang supplier (menambah stok), pengembalian ke supplier, penyelesaian, hapus, dan bulk.
Sumber: `src/lib/konsinyasi-service.ts`, `src/app/api/backoffice-sudirja/konsinyasi/**`.

Nomor `KON-YYYYMMDD-NNN`; status `aktif | selesai`. `POST` menambah stok ke satuan
terpilih **dan** memperbarui `produk_satuan.harga` bila `hargaJual > 0`.
`PATCH {status:"selesai"}` menarik sisa (yang belum terjual & belum dikembalikan) dari stok
dan menambah `qty_dikembalikan`. `DELETE` menarik sisa dari stok lalu menghapus.
Filter tanggal memakai batas hari **WIB (UTC+7)**.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-KONSINYASI-01 | Daftar konsinyasi dengan search, filter status/tanggal, sort | Positif | `GET /api/backoffice-sudirja/konsinyasi?page=&pageSize=&search=&status=&dateFrom=&dateTo=&sortBy=&sortOrder=` | `?status=aktif`, `?search=SUP`, `?sortBy=tanggal&sortOrder=asc`, `?dateFrom=&dateTo=` | `200` `{ok:true,data:{items,pagination}}`; tiap `KonsinyasiDTO` memuat `items[]` `{produkSatuanId,satuanNama,qtyKonsinyasi,qtyTerjual,qtyDikembalikan,hargaBeli,hargaJual}`; `search` mencocokkan `no_konsinyasi`, nama, atau kode supplier; `sortBy` ∈ `created_at,tanggal,no_konsinyasi,supplier,status` |
| TC-KONSINYASI-02 | Buat konsinyasi menambah stok & memperbarui harga jual | Positif | `POST /api/backoffice-sudirja/konsinyasi` | `{tanggal:"<hari ini>", supplierId:<aktif>, catatan:"Titipan", items:[{produkSatuanId:<id>, sku:"SKU-A", namaProduk:"Kopi", qtyKonsinyasi:20, hargaBeli:9000, hargaJual:16000}]}` | `201` `KonsinyasiDTO`; `noKonsinyasi` cocok pola `KON-\d{8}-\d{3}`; `status:"aktif"`; `qtyTerjual === 0`, `qtyDikembalikan === 0`; stok satuan bertambah 20 (`stok_history` tipe `"in"`); `GET /products/produk/<sku>` menunjukkan `harga` satuan menjadi `16000` |
| TC-KONSINYASI-03 | Detail konsinyasi | Positif | `GET /api/backoffice-sudirja/konsinyasi/[id]` | `id` dari TC-KONSINYASI-02 | `200` `KonsinyasiDTO` dengan `supplier` `{id,kode,nama,kota,telepon}` ter-join dan `items[]` lengkap |
| TC-KONSINYASI-04 | Retur sebagian ke supplier mengurangi stok & menambah `qtyDikembalikan` | Positif | `POST /api/backoffice-sudirja/konsinyasi/[id]/retur` | `{items:[{id:<konsinyasi_item.id>, qtyReturn:5}]}` (dari `qtyKonsinyasi:20`, `qtyTerjual:0`) | `200` `KonsinyasiDTO`; `items[0].qtyDikembalikan === 5`; stok satuan berkurang 5 (`stok_history` tipe `"out"`); `status` tetap `"aktif"` bila belum tuntas |
| TC-KONSINYASI-05 | Penyelesaian (`status:"selesai"`) menarik sisa dari stok | Positif | `PATCH /api/backoffice-sudirja/konsinyasi/[id]` | `{status:"selesai"}` pada konsinyasi bersisa 15 | `200` `KonsinyasiDTO`; `status === "selesai"`; `items[0].qtyDikembalikan` bertambah 15 sehingga `qtyKonsinyasi === qtyTerjual + qtyDikembalikan`; stok satuan berkurang 15 |
| TC-KONSINYASI-06 | Bulk create konsinyasi | Positif | `POST /api/backoffice-sudirja/konsinyasi/bulk` | `{rows:[konsinyasi valid 1, konsinyasi valid 2]}` | `200` `{ok:true,data:{success:2, failures:[]}}`; baris tanpa `produkSatuanId` memakai satuan pertama produk berdasarkan `sku` |
| TC-KONSINYASI-07 | Tanpa sesi ditolak | Negatif | `GET`/`POST /konsinyasi`, `GET`/`PATCH`/`DELETE /konsinyasi/[id]`, `POST /konsinyasi/[id]/retur`, `POST /konsinyasi/bulk` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-KONSINYASI-08 | Validasi header & item konsinyasi ditolak | Negatif | `POST /konsinyasi` | `{tanggal:"rusak", supplierId:0, items:[]}`; lalu item `qtyKonsinyasi:0`, `hargaBeli:-1`, `hargaJual:-1` | `422` `code:"VALIDATION_ERROR"`, `message:"Data konsinyasi tidak valid."`; `details.tanggal === "Tanggal wajib diisi dan valid."`, `details.supplierId === "Supplier wajib dipilih."`, `details.items === "Minimal 1 produk harus ditambahkan."`; per item: `details["items[i]"]` = `"Qty konsinyasi wajib angka bulat > 0."` / `"Harga beli wajib angka >= 0."` / `"Harga jual wajib angka >= 0."` |
| TC-KONSINYASI-09 | Supplier tidak ditemukan & satuan tidak cocok ditolak | Negatif | `POST /konsinyasi` | (a) `supplierId:999999` atau supplier nonaktif; (b) item `sku:"SKU-TIDAKADA"` tanpa `produkSatuanId`; (c) `produkSatuanId` milik produk lain | (a) `422` `code:"SUPPLIER_NOT_FOUND"`, `message:"Supplier tidak ditemukan."`; (b) `422` `message:"Satuan produk wajib dipilih."`; (c) `422` `message:"Satuan produk tidak sesuai dengan produk/sku."` |
| TC-KONSINYASI-10 | Retur melebihi sisa / qty tidak valid / sudah selesai ditolak | Negatif | `POST /konsinyasi/[id]/retur` | (a) `qtyReturn:<sisa + 1>`; (b) `qtyReturn:0`; (c) `id:<item.id tak ada>`; (d) pada konsinyasi `status:"selesai"`; (e) `{items:[]}` | `422` `code:"VALIDATION_ERROR"` berturut-turut dengan pesan literal: `"Qty pengembalian melebihi sisa konsinyasi."`, `"Qty pengembalian tidak valid."`, `"Item konsinyasi tidak ditemukan."`, `"Konsinyasi sudah selesai."`, dan untuk (e) `"Minimal 1 item pengembalian."` |
| TC-KONSINYASI-11 | Status PATCH tidak sah & ID tidak valid/tidak ada | Negatif | `PATCH /konsinyasi/[id]`, `GET`/`DELETE /konsinyasi/[id]` | (a) `{status:"batal"}`; (b) `id:"abc"` pada `GET` dan `POST .../retur`; (c) `id:999999` | (a) `422` `message:"Status harus aktif atau selesai."`; (b) `422` `message:"ID konsinyasi tidak valid."`; (c) `404` `code:"NOT_FOUND"`, `message:"Konsinyasi tidak ditemukan."` (termasuk `DELETE`) |
| TC-KONSINYASI-12 | Hapus konsinyasi menarik sisa stok, dan bulk edge ditolak | Negatif | `DELETE /konsinyasi/[id]`, `POST /konsinyasi/bulk` | (a) hapus konsinyasi aktif bersisa 15; (b) `{rows:[]}`; (c) `{rows:[…1001 baris]}` | (a) `200` `{ok:true,data:{message:"Konsinyasi berhasil dihapus."}}`; stok satuan berkurang 15 (`stok_history` tipe `"out"`), `GET /konsinyasi/[id]` sesudahnya `404`; (b) `422` `message:"Tidak ada baris untuk diproses."`; (c) `422` `message:"Maksimal 1000 baris per unggahan."` |

---

## Pengiriman

Pengiriman pesanan **commerce** (1 baris per pesanan, lazy-backfill idempoten) + aksi
`kirim` / `selesai` / `alih-kurir`. Sumber: `src/lib/pengiriman-service.ts`,
`src/app/api/backoffice-sudirja/pengiriman/**`.

Status **tidak** disimpan di tabel `pengiriman` — selalu mengikuti `pesanan.status_pengiriman`:
`Menunggu Kurir → "Siap Dikirim"`, `Diantar → "Dalam Perjalanan"`, `Selesai → "Terkirim"`.
Nomor `DLV-YYYYMMDD-NNN` (`MAX+1`). Setiap aksi menulis `pengiriman_event`.
`statusPembayaran` awal: `Tunai → "Tagih di Tempat"`, selain itu `"Lunas"`;
aksi `selesai` mengubahnya menjadi `"Lunas"`.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-PENGIRIMAN-01 | Daftar pengiriman otomatis terisi untuk pesanan commerce (idempoten) | Positif | `GET /api/backoffice-sudirja/pengiriman` | DB berisi ≥ 1 pesanan commerce yang belum punya baris pengiriman; panggil 2× berturut-turut | `200` `{ok:true,data:{items}}`; baris pengiriman dibuat otomatis dengan `noPengiriman` cocok pola `DLV-\d{8}-\d{3}`, `noPesanan`, `penerimaNama`, `alamat`, `area`, `ongkir`, `statusPembayaran`, `metodeBayar`, `orderTotal`, `items[]`, `events[]` (event awal `"Pesanan siap dikirim"`); panggilan kedua **tidak** menduplikasi baris (UNIQUE `pesanan_id`) |
| TC-PENGIRIMAN-02 | Filter search / status / tanggal pada daftar pengiriman | Positif | `GET /pengiriman?search=&status=&dateFrom=&dateTo=` | `?status=Siap Dikirim`, `?status=Dalam Perjalanan`, `?search=<noPesanan atau nama penerima>`, `?dateFrom=&dateTo=` | `200`; `status` hanya menerima `Siap Dikirim \| Dalam Perjalanan \| Terkirim` (nilai lain diabaikan → semua); `search` mencocokkan `no_pengiriman`, `no_pesanan`, `penerima_nama`, `full_name` kurir, atau `area`; urut `jadwal_kirim` menurun; filter tanggal memakai batas hari WIB |
| TC-PENGIRIMAN-03 | Aksi `kirim` mengubah status jadi Dalam Perjalanan | Positif | `PATCH /api/backoffice-sudirja/pengiriman/[id]` | `{aksi:"kirim"}` pada pengiriman berstatus `Siap Dikirim` | `200` `PengirimanDTO`; `status === "Dalam Perjalanan"`; `pesanan.status_pengiriman === "Diantar"`; `dikirim_at` terisi; `events` bertambah baris berjudul `"Pengiriman dimulai"`; `statusPembayaran` tidak berubah |
| TC-PENGIRIMAN-04 | Aksi `selesai` mengirim barang & melunasi COD | Positif | `PATCH /pengiriman/[id]` | `{aksi:"selesai"}` pada status `Dalam Perjalanan` dengan `statusPembayaran:"Tagih di Tempat"` | `200`; `status === "Terkirim"`; `pesanan.status_pengiriman === "Selesai"`, `selesai_at` terisi; `statusPembayaran === "Lunas"`; `events` bertambah baris `"Pengiriman terkirim"` |
| TC-PENGIRIMAN-05 | Aksi `alih-kurir` mencatat alasan & event | Positif | `PATCH /pengiriman/[id]` | `{aksi:"alih-kurir", kurirId:<id kurir aktif lain>, alasan:"Kurir sakit, dialihkan ke rekan"}` (alasan 10+ karakter) | `200`; `kurir.fullName` = kurir baru; `events` bertambah baris `"Kurir dialihkan"` yang deskripsinya memuat nama kurir lama, nama kurir baru, dan alasan; status pengiriman tidak berubah |
| TC-PENGIRIMAN-06 | Tanpa sesi ditolak | Negatif | `GET /pengiriman`, `PATCH /pengiriman/[id]` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-PENGIRIMAN-07 | Transisi status tidak sah ditolak (state machine) | Negatif | `PATCH /pengiriman/[id]` | (a) `{aksi:"kirim"}` pada status `Dalam Perjalanan` atau `Terkirim`; (b) `{aksi:"selesai"}` pada status `Siap Dikirim` atau `Terkirim`; (c) `{aksi:"alih-kurir",…}` pada status `Terkirim` | Semuanya `422` `code:"VALIDATION_ERROR"`: (a) `message:"Pengiriman hanya dapat dikirim dari status Siap Dikirim."`; (b) `message:"Pengiriman hanya dapat diselesaikan dari status Dalam Perjalanan."`; (c) `message:"Pengiriman yang sudah Terkirim tidak dapat dialihkan kurirnya."`; tidak ada `pengiriman_event` baru |
| TC-PENGIRIMAN-08 | Aksi tidak dikenal & body JSON rusak ditolak | Negatif | `PATCH /pengiriman/[id]` | (a) `{aksi:"antar"}`; (b) `{}`; (c) body `"{"` | (a)/(b) `422` `message:"Aksi harus kirim, selesai, atau alih-kurir."`, `details.aksi === "Aksi tidak dikenal."`; (c) `400` `message:"Body request bukan JSON yang valid."` |
| TC-PENGIRIMAN-09 | `alih-kurir` tanpa kurir / alasan terlalu pendek ditolak | Negatif | `PATCH /pengiriman/[id]` | (a) `{aksi:"alih-kurir", alasan:"alasan cukup panjang"}` tanpa `kurirId`; (b) `{aksi:"alih-kurir", kurirId:<valid>, alasan:"pendek"}`; (c) `alasan:"          "` (spasi saja) | `422` `code:"VALIDATION_ERROR"`: (a) `message:"Kurir pengganti wajib dipilih."` + `details.kurirId`; (b)/(c) `message:"Alasan pengalihan wajib diisi minimal 10 karakter."` + `details.alasan`; tidak ada perubahan `kurir_id` |
| TC-PENGIRIMAN-10 | Kurir pengganti bukan user role kurir aktif ditolak | Negatif | `PATCH /pengiriman/[id]` | `{aksi:"alih-kurir", kurirId:<id user role kasir / nonaktif>, alasan:"alasan lebih dari sepuluh karakter"}` | `422` `code:"VALIDATION_ERROR"`, `message:"Kurir pengganti tidak ditemukan atau tidak aktif."`; `kurir_id` pesanan tidak berubah |
| TC-PENGIRIMAN-11 | Pengiriman tidak ditemukan & ID tidak valid | Negatif | `PATCH /pengiriman/[id]` | (a) `id:999999`; (b) `id:"abc"`; (c) `id:0` | (a) `404` `code:"NOT_FOUND"`, `message:"Pengiriman tidak ditemukan."`; (b)/(c) `422` `message:"ID pengiriman tidak valid."`, `details.id === "ID pengiriman tidak valid."` |
| TC-PENGIRIMAN-12 | Edge: pesanan non-commerce tidak punya baris pengiriman; daftar kosong | Negatif | `GET /pengiriman`, `PATCH /pengiriman/[id]` | (a) DB hanya berisi pesanan `asal:"offline"`; (b) `?status=Terkirim&search=TIDAKADA` pada DB yang hanya punya 1 pengiriman `Siap Dikirim` | (a) `200` `data.items === []` — lazy-backfill hanya membuat baris untuk `asal_pesanan='commerce'` dengan `status_pengiriman IS NOT NULL`; (b) `200` `data.items === []` (bukan error) |

---

## Laporan Keuangan

Generate laporan real-time + rincian per seksi + ekspor PDF. Sumber:
`src/lib/laporan-service.ts`, `src/lib/laporan-types.ts`,
`src/app/api/backoffice-sudirja/laporan/route.ts`,
`src/app/backoffice-sudirja/components/laporan-pdf.ts`.

Tipe: `daily | monthly | yearly | custom`. Semua batas hari memakai **WIB (UTC+7)**;
`daily` `dateFrom=YYYY-MM-DD`, `monthly` `YYYY-MM`, `yearly` `YYYY` (kompatibel mundur ke
`YYYY-MM-DD`); `custom` memakai `dateFrom` + `dateTo`.
Definisi ringkasan: **Pemasukan** = penjualan offline + penjualan online + cash in;
**Pengeluaran** = pembelian (grand total incl. PPN) + konsinyasi dibayar ke supplier +
cash out + pengeluaran pribadi (prive); **labaBersih = totalPemasukan − totalPengeluaran**.
Pesanan `Dibatalkan` dikeluarkan; pesanan `Dikembalikan` **tetap** dihitung tetapi nilai
retur memotong `total` baris penjualan (`total = p.total − Σ retur_item.subtotal`).

> **Catatan implementasi posisi aset.** `generateLaporan()` **sudah merangkai** posisi aset
> (diverifikasi pada kode saat dokumen ini ditulis): `summary` memuat
> `totalModalAwal`, `totalPemasukanKumulatif`, `totalPengeluaranKumulatif`, `aset`,
> `totalHutang`, `totalPiutang`; `rincian` memuat `modalAwal`, `hutang`, `piutang`.
> Ketiganya dihitung **kumulatif dari awal waktu s.d. akhir periode** (`AWAL_WAKTU =
> "1970-01-01 00:00:00"`), bukan hanya dalam rentang periode laporan, sehingga
> `periodeMulai` tidak membatasi entri modal awal/hutang/piutang yang tampil.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-LAPORAN-01 | Laporan harian default (`tipe=daily`) | Positif | `GET /api/backoffice-sudirja/laporan` | sesi admin; ada transaksi hari ini | `200` `LaporanDTO`; `tipe === "daily"`; `id` cocok pola `LAP-\d{8}-\d{6}`; `periodeMulai` & `periodeAkhir` ISO UTC mewakili 00:00:00–23:59:59 WIB hari ini; `tanggalPembuatan` ISO |
| TC-LAPORAN-02 | Empat tipe periode menghasilkan rentang benar | Positif | `GET /laporan?tipe=` | `?tipe=daily&dateFrom=2026-03-15`, `?tipe=monthly&dateFrom=2026-03`, `?tipe=yearly&dateFrom=2026`, `?tipe=custom&dateFrom=2026-03-01&dateTo=2026-03-31` | `200` untuk keempatnya; `periodeMulai`/`periodeAkhir` tepat: daily = 15 Mar 00:00–23:59 WIB, monthly = 1 Mar–31 Mar WIB, yearly = 1 Jan–31 Des WIB, custom = 1 Mar–31 Mar WIB; `data.tipe` sesuai parameter |
| TC-LAPORAN-03 | `summary` dihitung dari data transaksi nyata | Positif | `GET /laporan?tipe=daily&dateFrom=<hari ini>` | 1 pesanan offline `Selesai` total 100.000 dengan `cashIn:5000`, `cashOut:2000`; 1 pembelian Tunai `grandTotal` 50.000; 1 pengeluaran 10.000 | `200`; `totalPenjualanOffline === 100000`, `totalPenjualanOnline === 0`, `totalPenjualan === 100000`, `totalCashIn === 5000`, `totalPemasukan === 105000`; `totalPembelian === 50000`, `totalCashOut === 2000`, `totalPengeluaran === 62000` (50.000 + 0 konsinyasi + 2.000 cash out + 10.000 prive); `labaBersih === 43000`; `jumlahTransaksi === 1` |
| TC-LAPORAN-04 | Rincian penjualan memisahkan offline & online | Positif | `GET /laporan?tipe=daily&dateFrom=<hari ini>` | 1 pesanan offline + 1 pesanan commerce (dengan `pelangganId`) | `200`; `rincian.penjualan.length === 2`; baris punya `{noPesanan,tanggal,asal,kasir,namaPelanggan,metodeBayar,subtotal,diskon,total}`; baris commerce punya `namaPelanggan` terisi, baris offline `null`; `totalPenjualanOffline` & `totalPenjualanOnline` terpisah sesuai `asal` |
| TC-LAPORAN-05 | Retur memotong nilai penjualan pada laporan | Positif | `POST /pesanan/[no]/retur` → `GET /laporan` | pesanan total 100.000 diretur sebagian 1 item senilai 40.000 | `200`; baris `rincian.penjualan` untuk pesanan tsb tetap ada dengan `total === 60000` (= `100000 − 40000`); `summary.totalPenjualan` ikut berkurang 40.000 |
| TC-LAPORAN-06 | Pembelian dengan bahan repack muncul di rincian pembelian | Positif | `GET /laporan?tipe=daily&dateFrom=<hari ini>` | 1 pembelian dengan item ber-`bahan` `biaya:5000` dan `ppn:11` | `200`; `rincian.pembelian[0]` punya `{noPembelian,tanggal,supplier,totalPembelian,biayaRepack,ppn,grandTotal,estimasiLaba}`; `biayaRepack === 5000`; `totalPembelian` sudah memuat biaya repack; `estimasiLaba` tidak dikurangi biaya repack dua kali untuk item berpecahan |
| TC-LAPORAN-07 | Konsinyasi muncul dengan nilai, dibayar, dan dikembalikan | Positif | `GET /laporan?tipe=daily&dateFrom=<hari ini>` | 1 konsinyasi `qtyKonsinyasi:10, hargaBeli:9000` dengan `qtyTerjual:4` | `200`; `rincian.konsinyasi[0]` `{noKonsinyasi,tanggal,supplier,totalNilaiKonsinyasi:90000,totalDibayar:36000,totalDikembalikan:0}`; `summary.totalKonsinyasiDibayar === 36000` |
| TC-LAPORAN-08 | Cash in / cash out pesanan masuk `cashFlow` dan summary | Positif | `GET /laporan?tipe=daily&dateFrom=<hari ini>` | pesanan dengan `cashIn:5000, cashOut:2000` | `200`; `rincian.cashFlow` memuat 2 baris `{tanggal,noPesanan,tipe,jumlah,keterangan}` dengan `tipe:"in"` (`keterangan:"Cash in (pesanan ORD-…)"`) dan `tipe:"out"` (`"Cash out (pesanan ORD-…)"`), terurut tanggal naik; `totalCashIn === 5000`, `totalCashOut === 2000` |
| TC-LAPORAN-09 | Pengeluaran pribadi (prive) masuk Laporan, Tarik Tunai tidak | Positif | `POST /pengeluaran` → `POST /tarik-tunai` → `GET /laporan` | 1 pengeluaran 10.000 dan 1 tarik tunai 500.000 pada hari yang sama | `200`; `rincian.pengeluaran` memuat baris `{noPengeluaran,tanggal,keterangan,jumlah}` dengan `jumlah === 10000`; `summary.totalPengeluaran` bertambah 10.000; nominal tarik tunai **tidak** muncul di seksi mana pun dan tidak mengubah `totalPengeluaran`/`labaBersih` |
| TC-LAPORAN-10 | Ekspor PDF laporan (aksi UI) | Positif | UI `Laporan` → `Lihat` → `Unduh` (ekivalen `exportLaporanPdf(report)` dari `laporan-pdf.ts`) | laporan hasil `GET /laporan` untuk periode berisi data | File PDF terunduh tanpa error console; header memuat "Laporan Keuangan", `id` laporan, teks periode, dan tanggal cetak; tersedia seksi `Ringkasan Total`, `Posisi Aset`, dan tabel rincian; angka rupiah diformat `Rp …` (`id-ID`); untuk `dataKosong:true`, seksi kosong menampilkan teks pengganti "Tidak ada data" |
| TC-LAPORAN-11 | Posisi aset = modal awal + pemasukan kumulatif − pengeluaran kumulatif | Positif | `POST /modal-awal` → `GET /laporan?tipe=daily&dateFrom=<hari ini>` | modal awal 5.000.000 pada bulan berjalan; pemasukan kumulatif 1.000.000; pengeluaran kumulatif 400.000 | `200`; `summary.totalModalAwal === 5000000`, `summary.totalPemasukanKumulatif === 1000000`, `summary.totalPengeluaranKumulatif === 4000000`, `summary.aset === 5600000`; `rincian.modalAwal` memuat entri `{tanggal:"YYYY-MM-DD", keterangan, jumlah}` untuk semua `modal_awal` dengan `tanggal <= akhir periode` (**kumulatif dari awal waktu**, bukan hanya dalam rentang laporan); `totalPemasukanKumulatif` = Σ (`total − nilai_retur`) + Σ `cash_in` sejak awal waktu |
| TC-LAPORAN-12 | Hutang & piutang hanya informasi posisi (tanpa double counting) | Positif | `GET /laporan` | ada 1 pembelian Kredit belum lunas (sisa 1.000.000) dan 1 pesanan Kredit belum lunas (sisa 300.000) | `200`; `rincian.hutang[]` berisi `{noPembelian,tanggal,supplier,jatuhTempo,grandTotal,totalDibayar,sisaHutang}` untuk pembelian `metode_bayar='Kredit'` dengan `tanggal <= akhir periode`; `rincian.piutang[]` berisi `{noPesanan,tanggal,pelanggan,total,totalDibayar,sisaPiutang}` untuk pesanan `metode_bayar LIKE 'Kredit%'` dan `status <> 'Dibatalkan'`; **baris dengan `sisaHutang <= 0` / `sisaPiutang <= 0` tidak ikut** (sudah lunas disaring); `grandTotal` hutang dihitung `subtotal + biaya repack + PPN`; `summary.totalHutang === 1000000`, `summary.totalPiutang === 300000`; **`aset` tidak berkurang oleh `totalHutang` dan tidak bertambah oleh `totalPiutang`** |
| TC-LAPORAN-13 | Fungsi murni posisi aset dapat diuji tanpa DB (unit) | Positif | `pnpm test` (`hitungAset`, `hitungPosisiAset`, `hitungSisaHutangPiutang`, `hitungGrandTotalPembelian`) | `modalAwal:5_000_000, pemasukanKumulatif:1_000_000, pengeluaranKumulatif:400_000, hutang:[{sisaHutang:1_000_000}], piutang:[{sisaPiutang:300_000}]` | `hitungAset(...) === 5600000`; `hitungPosisiAset(...)` mengembalikan `aset:5600000, totalHutang:1000000, totalPiutang:300000` — `totalHutang`/`totalPiutang` tidak mengubah `aset`; `hitungSisaHutangPiutang(1000000, 250000) === 750000`; `hitungGrandTotalPembelian({subtotal:100000,biayaRepack:5000,ppn:11}) === 116550` |
| TC-LAPORAN-19 | Periode sepi tetapi ada modal awal/hutang/piutang → laporan tetap ditampilkan | Positif | `POST /modal-awal` → `GET /laporan?tipe=custom&dateFrom=<2026-11-01>&dateTo=<2026-11-30>` (periode tanpa transaksi) | modal awal 5.000.000 tercatat sebelum akhir periode; tidak ada penjualan/pembelian/konsinyasi/pengeluaran pada November | `200`; `summary` periode `0` dan `labaBersih === 0`, **tetapi** `data.dataKosong === false` karena `modalAwal.length > 0` (kode: posisi aset tidak boleh disembunyikan hanya karena periodenya sepi); `summary.totalModalAwal === 5000000` dan `summary.aset === 5000000`; `rincian.modalAwal` tetap terisi |
| TC-LAPORAN-14 | Tanpa sesi ditolak | Negatif | `GET /api/backoffice-sudirja/laporan` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-LAPORAN-15 | Periode tanpa transaksi menghasilkan laporan kosong yang wajar | Negatif | `GET /laporan?tipe=custom&dateFrom=2000-01-01&dateTo=2000-01-31` | periode jauh di masa lalu tanpa data apa pun | `200` (bukan `404`/`422`); `summary` seluruhnya `0` termasuk `totalModalAwal/totalHutang/totalPiutang/aset`, `labaBersih === 0`, `jumlahTransaksi === 0`; seluruh array `rincian` kosong; `data.dataKosong === true` — syaratnya kini **tujuh** daftar kosong sekaligus: `penjualan`, `pembelian`, `konsinyasi`, `pengeluaran`, `modalAwal`, `hutang`, `piutang` (lihat `TC-LAPORAN-19` untuk kasus kebalikannya) |
| TC-LAPORAN-16 | Edge: parameter tanggal tidak valid & `dateTo` lebih kecil dari `dateFrom` | Negatif | `GET /laporan?tipe=daily&dateFrom=bukan-tanggal`, `?tipe=aneh`, `?tipe=custom&dateFrom=2026-03-31&dateTo=2026-03-01` | parameter seperti di kolom kiri | `tipe=aneh` → `422` `code:"VALIDATION_ERROR"` `message:"Tipe laporan harus daily, monthly, yearly, atau custom."`; `dateFrom=bukan-tanggal` → `422` `code:"VALIDATION_ERROR"` `message:"Tanggal laporan tidak valid."` (keduanya diperbaiki saat pengujian — sebelumnya jatuh diam-diam ke default); kasus `dateTo < dateFrom` menghasilkan rentang terbalik sehingga `rincian` kosong dan `summary` 0, tanpa `500` |
| TC-LAPORAN-17 | Laporan bersifat generate real-time, tidak ada resource per ID (perilaku aktual) | Negatif | `GET /api/backoffice-sudirja/laporan/LAP-20261226-101500` | sesi admin; `id` diambil dari hasil `GET /laporan` | `404` — route hanya mengekspor `GET` di `/laporan`, tidak ada handler `[id]`; `GET /laporan` dua kali berturut-turut menghasilkan `id` berbeda (timestamp berbeda) dan `data.tanggalPembuatan` berubah, menegaskan laporan tidak disimpan di server (riwayat disimpan di `localStorage` `sudirja_laporan_history` oleh UI) |
| TC-LAPORAN-18 | Edge: diskon melebihi subtotal menghasilkan nilai negatif yang tidak boleh jadi `NaN` | Negatif | `POST /pesanan` dengan voucher `Diskon Nominal` `nilaiDiskon` > `subtotal`, lalu `GET /laporan?tipe=daily&dateFrom=<hari ini>` | promo `DISKONBESAR` `Diskon Nominal` `nilaiDiskon:500000` pada pesanan `subtotal` 10.000 | `POST /pesanan` `201` dengan `total` negatif (nilai apa adanya dari `subtotal − diskonAmount`); `GET /laporan` tetap `200` (bukan `500`) dan **tidak** ada `NaN`/`null` pada `summary.totalPenjualan`, `totalPemasukan`, maupun `labaBersih` — nilai negatif diteruskan apa adanya sesuai perilaku kode |

---

## Modal Awal

Catatan setoran modal toko (boleh lebih dari satu entri) + kontribusinya pada posisi aset
Laporan. Sumber: `src/lib/modal-awal-service.ts`, `src/lib/modal-awal-types.ts`,
`src/app/api/backoffice-sudirja/modal-awal/**`, migrasi
`db/migrations/20261226000000_modal_awal_dan_laporan_aset.sql`.

Kontrak: `GET /modal-awal` → `{items, totalModalAwal, jumlahEntri}` (urut tanggal menurun);
`POST /modal-awal` body `{tanggal:"YYYY-MM-DD", jumlah, keterangan?}` → `201` `ModalAwalDTO`;
`DELETE /modal-awal/[id]` → `200` `{message}`. **Tidak ada endpoint edit** (koreksi = hapus
lalu input ulang). Pesan validasi literal:
`"Tanggal modal wajib diisi dan valid."`, `"Jumlah modal harus lebih dari Rp 0."`,
`"Keterangan maksimal 255 karakter."`.
`jumlah` disimpan `DECIMAL(14,2)` (dibulatkan 2 desimal, maks `999999999999.99`).

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-MODALAWAL-01 | Catat setoran modal awal pertama | Positif | `POST /api/backoffice-sudirja/modal-awal` | `{tanggal:"2026-12-19", jumlah:5000000, keterangan:"Setoran modal awal pembukaan toko"}` | `201` `{ok:true,data:ModalAwalDTO}`; `tanggal === "2026-12-19"` (string DATE, tanpa geser zona), `jumlah === 5000000`, `keterangan` tersimpan ter-trim, `dicatatOleh` = nama lengkap admin sesi, `dicatatOlehUsername` = username admin, `createdAt` ISO |
| TC-MODALAWAL-02 | Entri kedua (setoran modal tambahan) diakumulasi | Positif | `POST /modal-awal` (2×) lalu `GET /modal-awal` | entri 1 `2026-12-19` 5.000.000; entri 2 `2026-12-26` 1.500.000 | Keduanya `201`; `GET /modal-awal` `200` `{items, totalModalAwal, jumlahEntri}` dengan `jumlahEntri === 2` dan `totalModalAwal === 6500000`; `items` urut `tanggal` menurun (2026-12-26 lebih dulu) |
| TC-MODALAWAL-03 | Daftar modal awal kosong yang wajar | Positif | `GET /api/backoffice-sudirja/modal-awal` | tabel `modal_awal` tanpa baris | `200` `{ok:true,data:{items:[], totalModalAwal:0, jumlahEntri:0}}` (bukan `404`/`422`) |
| TC-MODALAWAL-04 | `keterangan` opsional & dinormalisasi | Positif | `POST /modal-awal` | (a) `{tanggal:"2026-12-19", jumlah:1000}` tanpa `keterangan`; (b) `keterangan:"   "`; (c) `keterangan:"  Setoran tambahan  "` | Semuanya `201`; (a) & (b) `data.keterangan === null`; (c) `data.keterangan === "Setoran tambahan"` (di-trim) |
| TC-MODALAWAL-05 | `jumlah` desimal & string numerik diterima, dibulatkan 2 desimal | Positif | `POST /modal-awal` | (a) `jumlah:1234.567`; (b) `jumlah:"750000.5"` | (a) `201` `data.jumlah === 1234.57`; (b) `201` `data.jumlah === 750000.5` |
| TC-MODALAWAL-06 | Hapus entri modal awal | Positif | `DELETE /api/backoffice-sudirja/modal-awal/[id]` | `id` dari TC-MODALAWAL-02 entri 2 | `200` `{ok:true,data:{message:"Catatan modal awal berhasil dihapus."}}`; `GET /modal-awal` sesudahnya `jumlahEntri === 1` dan `totalModalAwal === 5000000`; entri terhapus tidak lagi muncul |
| TC-MODALAWAL-07 | Unit: validasi, penjumlahan, dan konversi tanggal fungsi murni | Positif | `pnpm test` (`tests/modal-awal.test.ts`) | input sah + variasi batas | `validateModalAwal` menormalkan `keterangan` (trim), membulatkan `jumlah` 2 desimal, dan menerima tanggal kabisat `2028-02-29`; `hitungTotalModalAwal([]) === 0`; `tanggalYmd(new Date("2026-12-19T00:00:00.000Z")) === "2026-12-19"` (tanpa geser hari) |
| TC-MODALAWAL-08 | Tanpa sesi ditolak | Negatif | `GET /modal-awal`, `POST /modal-awal`, `DELETE /modal-awal/[id]` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-MODALAWAL-09 | Tanggal tidak valid ditolak (pesan literal) | Negatif | `POST /modal-awal` | `tanggal` = `""`, `"   "`, `"19-12-2026"`, `"2026/12/19"`, `"2026-12-19T00:00:00Z"`, `"20261219"`, `20261219`, `"2026-02-30"`, `"2026-13-01"`, `"2026-04-31"` | `422` `code:"VALIDATION_ERROR"`, `message:"Tanggal modal wajib diisi dan valid."`, `details.tanggal === "Tanggal modal wajib diisi dan valid."`; tidak ada baris baru |
| TC-MODALAWAL-10 | Jumlah ≤ 0 / bukan angka / melebihi kapasitas ditolak | Negatif | `POST /modal-awal` | `jumlah` = `0`, `-1`, `-500000`, `"abc"`, `""`, `null`, `{}`, `[]`, `1000000000000` (melebihi `DECIMAL(14,2)`) | `422` `code:"VALIDATION_ERROR"`, `message:"Jumlah modal harus lebih dari Rp 0."`, `details.jumlah === "Jumlah modal harus lebih dari Rp 0."` |
| TC-MODALAWAL-11 | `keterangan` lebih dari 255 karakter atau bukan string ditolak | Negatif | `POST /modal-awal` | (a) `keterangan:"x".repeat(256)`; (b) `keterangan:123`; (c) `keterangan:"x".repeat(255)` (batas, positif kontrol) | (a) & (b) `422` `message:"Keterangan maksimal 255 karakter."`, `details.keterangan === "Keterangan maksimal 255 karakter."`; (c) `201` dengan `data.keterangan.length === 255` |
| TC-MODALAWAL-12 | Body bukan JSON & beberapa field salah sekaligus | Negatif | `POST /modal-awal` | (a) body `"{"`; (b) `{tanggal:"salah", jumlah:-5, keterangan:"x".repeat(300)}` | (a) `400` `message:"Body request bukan JSON yang valid."`; (b) `422` dengan `details` memuat ketiga pesan literal dan `message` = pesan pertama sesuai urutan aturan (`"Tanggal modal wajib diisi dan valid."`) |
| TC-MODALAWAL-13 | Hapus entri tidak ada & ID tidak valid | Negatif | `DELETE /modal-awal/[id]` | (a) `id:999999`; (b) `id:"abc"`; (c) `id:0`; (d) `id:-1` | (a) `404` `code:"NOT_FOUND"`, `message:"Catatan modal awal tidak ditemukan."`; (b)–(d) `422` `code:"VALIDATION_ERROR"`, `message:"ID modal awal tidak valid."` |
| TC-MODALAWAL-14 | Endpoint edit memang tidak tersedia (perilaku aktual) | Negatif | `PATCH /api/backoffice-sudirja/modal-awal/[id]` | `{jumlah:999999}` | `405` Method Not Allowed dari Next.js route handler (tidak ada ekspor `PATCH`); `ok` envelope tidak ada — koreksi salah input dilakukan dengan `DELETE` lalu `POST` ulang |

---

## Pelanggan

CRUD master pelanggan + bulk; dipakai pesanan **commerce** (wajib `pelangganId`).
Sumber: `src/lib/pelanggan-service.ts`, `src/app/api/backoffice-sudirja/pelanggan/**`.

Kode otomatis `CUST-xxx` (3 digit, berbasis `MAX+1` + retry — diperbaiki saat pengujian, sebelumnya `COUNT(*) + 1` yang bentrok setelah delete). DTO menyertakan statistik
`totalTransaksi` & `totalBelanja` dari pesanan ber-`asal_pesanan='commerce'`.
`isMember` default `false`, `isActive` default `true`.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-PELANGGAN-01 | Daftar pelanggan dengan statistik, search, sort, pagination | Positif | `GET /api/backoffice-sudirja/pelanggan?page=&pageSize=&search=&sortBy=&sortOrder=` | `?search=Budi`, `?sortBy=nama&sortOrder=asc`, `?sortBy=kecamatan`, `?page=2&pageSize=5` | `200` `{ok:true,data:{items,pagination}}`; tiap `PelangganDTO` menyertakan `totalTransaksi` & `totalBelanja` (hanya dari pesanan `asal_pesanan='commerce'`); `search` mencocokkan `kode`, `nama`, `telepon`, `email`, atau `id` numerik; `sortBy` ∈ `id,kode,nama,created_at,kecamatan` |
| TC-PELANGGAN-02 | Buat pelanggan baru (kode otomatis & manual) | Positif | `POST /api/backoffice-sudirja/pelanggan` | (a) `{nama:"Budi Santoso", email:"budi@contoh.id", telepon:"081234567890", alamat:"Jl. Mawar 1", kecamatan:"Coblong", isMember:true}`; (b) `{kode:"CUST-X1", nama:"Pelanggan Kode Manual"}` | `201` `PelangganDTO`; (a) `kode` cocok pola `CUST-\d{3}`, `isMember === true`, `isActive === true`, `email` disimpan huruf kecil; (b) `kode === "CUST-X1"` |
| TC-PELANGGAN-03 | Detail pelanggan menyertakan statistik commerce | Positif | `GET /api/backoffice-sudirja/pelanggan/[id]` | `id` pelanggan yang punya 2 pesanan commerce (total 250.000) | `200` `PelangganDTO`; `totalTransaksi === 2`, `totalBelanja === 250000`; pelanggan tanpa pesanan → keduanya `0` |
| TC-PELANGGAN-04 | Update parsial & hapus pelanggan | Positif | `PATCH`/`DELETE /api/backoffice-sudirja/pelanggan/[id]` | `PATCH {nama:"Budi S.", kecamatan:null, isActive:false}` lalu `DELETE` | `PATCH` `200` dengan field lain tetap utuh (`email`, `telepon`, `alamat`) dan `isActive === false`; `DELETE` `200` `{ok:true,data:{message:"Pelanggan berhasil dihapus."}}`; `GET` sesudahnya `404` |
| TC-PELANGGAN-05 | Bulk create pelanggan | Positif | `POST /api/backoffice-sudirja/pelanggan/bulk` | `{rows:[{nama:"Andi", telepon:"081200000001", isActive:false},{nama:"Citra", email:"citra@contoh.id"}]}` | `200` `{ok:true,data:{success:2, failures:[]}}`; baris pertama tersimpan dengan `isActive === false` (kolom `Status` bulk dihormati, tidak di-hardcode `1`) |
| TC-PELANGGAN-06 | Tanpa sesi ditolak | Negatif | `GET`/`POST /pelanggan`, `GET`/`PATCH`/`DELETE /pelanggan/[id]`, `POST /pelanggan/bulk` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-PELANGGAN-07 | Validasi field pelanggan ditolak dengan pesan literal | Negatif | `POST /pelanggan` | `{nama:"", kode:"a", email:"bukan-email", telepon:"abc", alamat:"x".repeat(256), kecamatan:"y".repeat(101)}` | `422` `code:"VALIDATION_ERROR"`, `message:"Data pelanggan tidak valid."`; `details.nama === "Nama pelanggan wajib diisi (maksimal 100 karakter)."`, `details.kode === "Kode 2-20 karakter (huruf, angka, _ atau -)."`, `details.email === "Format email tidak valid."`, `details.telepon === "Nomor telepon tidak valid."`, `details.alamat === "Alamat maksimal 255 karakter."`, `details.kecamatan === "Kecamatan maksimal 100 karakter."` |
| TC-PELANGGAN-08 | Kode pelanggan duplikat ditolak (409) | Negatif | `POST /pelanggan` (2×) | `kode:"CUST-X1"` dua kali | Panggilan kedua `409` `code:"DUPLICATE_KODE"`, `message:"Kode pelanggan sudah digunakan."` |
| TC-PELANGGAN-09 | ID tidak valid / pelanggan tidak ditemukan | Negatif | `GET`/`PATCH`/`DELETE /pelanggan/[id]` | (a) `id:"abc"` pada `GET`; (b) `id:999999` | (a) `422` `message:"ID pelanggan tidak valid."`; (b) `404` `code:"NOT_FOUND"`, `message:"Pelanggan tidak ditemukan."` (termasuk `DELETE`) |
| TC-PELANGGAN-10 | Bulk kosong / melebihi batas & baris gagal dilaporkan | Negatif | `POST /pelanggan/bulk` | (a) `{rows:[]}`; (b) `{rows:[…1001 baris]}`; (c) `{rows:[{nama:"Valid"},{nama:""}]}` | (a) `422` `message:"Tidak ada baris untuk diproses."`; (b) `422` `message:"Maksimal 1000 baris per unggahan."`; (c) `200` dengan `success:1` dan `failures:[{row:2,nama:"",message:"Nama pelanggan wajib diisi (maksimal 100 karakter)."}]` |

---

## Supplier

CRUD master supplier + bulk; dipakai pembelian & konsinyasi (wajib supplier aktif).
Sumber: `src/lib/supplier-service.ts`, `src/app/api/backoffice-sudirja/supplier/**`.

Kode otomatis `SUP-xxx` (`MAX+1` + retry — diperbaiki saat pengujian, sebelumnya `COUNT(*) + 1` yang membuat create gagal 409 setelah delete). `negara` default `"Indonesia"`.
Field yang divalidasi: `nama` (≤150), `kode`, `email`, `kodepos` (`^[0-9]{4,6}$`),
`telepon` (≤30), `norek` (≤50).

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-SUPPLIER-01 | Daftar supplier dengan search, sort, pagination | Positif | `GET /api/backoffice-sudirja/supplier?page=&pageSize=&search=&sortBy=&sortOrder=` | `?search=Bandung`, `?sortBy=kota&sortOrder=asc`, `?sortBy=kode` | `200` `{ok:true,data:{items,pagination}}`; `search` mencocokkan `kode`, `nama`, `kota`, `telepon`, atau `id` numerik; `sortBy` ∈ `id,kode,nama,kota,created_at` (lain → `nama`); `sortOrder` default `desc` |
| TC-SUPPLIER-02 | Buat supplier lengkap | Positif | `POST /api/backoffice-sudirja/supplier` | `{nama:"PT Sumber Kopi", alamat:"Jl. Industri 3", kota:"Bandung", provinsi:"Jawa Barat", negara:"Indonesia", kodepos:"40123", telepon:"022123456", bank:"BCA", norek:"1234567890", atasnama:"PT Sumber Kopi", kontak:"Pak Ahmad", email:"supplier@contoh.id"}` | `201` `SupplierDTO`; `kode` cocok pola `SUP-\d{3}`; `isActive === true`; `email` disimpan huruf kecil; seluruh field tersimpan |
| TC-SUPPLIER-03 | `negara` default & field opsional kosong | Positif | `POST /supplier` | `{nama:"CV Minimal"}` tanpa `negara`/field lain | `201`; `negara === "Indonesia"`; field opsional lain `null`; `isActive === true` |
| TC-SUPPLIER-04 | Detail, update parsial, dan hapus supplier | Positif | `GET`/`PATCH`/`DELETE /api/backoffice-sudirja/supplier/[id]` | `PATCH {kota:"Cimahi", isActive:false}` lalu `DELETE` | `GET` `200` `SupplierDTO`; `PATCH` `200` dengan `kota` & `isActive` berubah dan field lain tetap; `DELETE` `200` `{ok:true,data:{message:"Supplier berhasil dihapus."}}`; `GET` sesudahnya `404` |
| TC-SUPPLIER-05 | Bulk create supplier | Positif | `POST /api/backoffice-sudirja/supplier/bulk` | `{rows:[{nama:"Supplier A", kota:"Solo", isActive:false},{nama:"Supplier B", kode:"SUP-X9"}]}` | `200` `{ok:true,data:{success:2, failures:[]}}`; baris pertama `isActive === false`; baris kedua memakai kode manual `SUP-X9` |
| TC-SUPPLIER-06 | Tanpa sesi ditolak | Negatif | `GET`/`POST /supplier`, `GET`/`PATCH`/`DELETE /supplier/[id]`, `POST /supplier/bulk` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-SUPPLIER-07 | Validasi field supplier ditolak dengan pesan literal | Negatif | `POST /supplier` | `{nama:"", kode:"a", email:"bukan-email", kodepos:"12", telepon:"x".repeat(31), norek:"y".repeat(51)}` | `422` `code:"VALIDATION_ERROR"`, `message:"Data supplier tidak valid."`; `details.nama === "Nama supplier wajib diisi (maksimal 150 karakter)."`, `details.kode === "Kode 2-20 karakter (huruf, angka, _ atau -)."`, `details.email === "Format email tidak valid."`, `details.kodepos === "Kode pos 4-6 digit angka."`, `details.telepon === "Telepon maksimal 30 karakter."`, `details.norek === "No. rekening maksimal 50 karakter."` |
| TC-SUPPLIER-08 | Kode supplier duplikat ditolak (409) | Negatif | `POST /supplier` (2×) | `kode:"SUP-X9"` dua kali | Panggilan kedua `409` `code:"DUPLICATE_KODE"`, `message:"Kode supplier sudah digunakan."` |
| TC-SUPPLIER-09 | ID tidak valid / supplier tidak ditemukan | Negatif | `GET`/`PATCH`/`DELETE /supplier/[id]` | (a) `id:"abc"` pada `GET`; (b) `id:999999` | (a) `422` `message:"ID supplier tidak valid."`; (b) `404` `code:"NOT_FOUND"`, `message:"Supplier tidak ditemukan."` (termasuk `DELETE`) |
| TC-SUPPLIER-10 | Bulk edge & supplier nonaktif tidak bisa dipakai transaksi | Negatif | `POST /supplier/bulk`, `POST /pembelian` | (a) `{rows:[]}`; (b) `{rows:[…1001 baris]}`; (c) buat supplier `isActive:false` lalu buat pembelian dengan supplier tsb | (a) `422` `message:"Tidak ada baris untuk diproses."`; (b) `422` `message:"Maksimal 1000 baris per unggahan."`; (c) `POST /pembelian` → `422` `code:"SUPPLIER_NOT_FOUND"`, `message:"Supplier tidak ditemukan."` (hanya supplier `is_active = 1` yang sah) |

---

## Commerce (Pesanan Online + Kurir)

Halaman `/commerce` menampilkan pesanan `asal:"commerce"` dan memproses kurir.
Sumber: `src/app/backoffice-sudirja/components/Commerce.tsx`, `src/lib/pesanan-api.ts`,
endpoint `GET /pesanan?asal=commerce`, `GET /kurir`, `PATCH /pesanan/[no]`.

Aksi UI yang setara API: **Pilih Kurir (N)** → `PATCH /pesanan/[no] {kurirId, statusPengiriman:"Diantar"}`;
**Selesaikan (N)** → `PATCH /pesanan/[no] {statusPengiriman:"Selesai"}` (dijalankan sekuensial
per pesanan). `GET /kurir` hanya mengembalikan user `role = 'kurir' AND is_active = 1`.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-COMMERCE-01 | Daftar pesanan online terfilter per asal & status pengiriman | Positif | `GET /api/backoffice-sudirja/pesanan?asal=commerce&pageSize=&search=&statusPengiriman=&dateFrom=&dateTo=` | `?asal=commerce&statusPengiriman=Menunggu Kurir`, lalu `?statusPengiriman=Diantar`, `?search=<nama pelanggan>` | `200`; semua item `asal:"commerce"`; `statusPengiriman` sesuai filter (`Menunggu Kurir\|Diantar\|Selesai`); `pelanggan` ter-join; `search` mencocokkan nama pelanggan; pesanan offline tidak ikut |
| TC-COMMERCE-02 | Daftar kurir aktif untuk dipilih | Positif | `GET /api/backoffice-sudirja/kurir` | ada 2 user `role:'kurir'` (1 aktif, 1 nonaktif) + 1 user `role:'kasir'` | `200` `data` array `KurirDTO` `{id,username,fullName,phone,role}`; hanya kurir `is_active = 1` yang muncul (user nonaktif & role lain tidak ikut); urut `full_name` naik |
| TC-COMMERCE-03 | Pilih Kurir pada pesanan `Menunggu Kurir` | Positif | UI Commerce → `Pilih Kurir` (ekivalen `PATCH /pesanan/[no] {kurirId, statusPengiriman:"Diantar"}`) | pesanan commerce `statusPengiriman:"Menunggu Kurir"`, `kurirId` kurir aktif | `200` `PesananDTO`; `statusPengiriman === "Diantar"`, `status === "Diproses"`, `dikirimAt` terisi ISO, `kurir.fullName` sesuai pilihan |
| TC-COMMERCE-04 | Selesaikan pengiriman pada pesanan `Diantar` | Positif | UI Commerce → `Selesaikan Pengiriman` (ekivalen `PATCH /pesanan/[no] {statusPengiriman:"Selesai"}`) | pesanan commerce `statusPengiriman:"Diantar"` | `200`; `statusPengiriman === "Selesai"`, `status === "Selesai"`, `selesaiAt` terisi ISO |
| TC-COMMERCE-05 | Bulk "Pilih Kurir (N)" dan "Selesaikan (N)" | Positif | UI Commerce → pilih checkbox beberapa baris → `Pilih Kurir (N)` / `Selesaikan (N)` | 2 pesanan `Menunggu Kurir` + 2 pesanan `Diantar`; pilih keempatnya | Aksi `Pilih Kurir` hanya berlaku untuk baris `Menunggu Kurir`, `Selesaikan` hanya untuk baris `Diantar`; jumlah sukses ditampilkan; bila ada yang gagal, UI menampilkan pesan `Pilih Kurir: <x> pesanan ditugaskan, <y> gagal (<daftar noPesanan>)` / `Bulk Selesaikan: <x> pesanan selesai, <y> gagal (<daftar noPesanan>)` dan daftar dimuat ulang |
| TC-COMMERCE-06 | Export data commerce ke CSV (aksi UI) | Positif | UI Commerce → `Export Data` | daftar pesanan commerce tampil | Berkas CSV terunduh berisi kolom `No Pesanan, Tanggal, Pelanggan, Telepon, Alamat, Metode Bayar, Status Pengiriman, Kurir, Subtotal, Diskon, Total`; pemisahan nilai memakai koma dengan escaping |
| TC-COMMERCE-07 | Tanpa sesi ditolak | Negatif | `GET /kurir`, `GET /pesanan?asal=commerce`, `PATCH /pesanan/[no]` | tanpa cookie | `401` `code:"UNAUTHORIZED"`; `GET /kurir` memakai `message:"Sesi tidak valid atau sudah berakhir."`, `GET /pesanan` memakai `"Sesi tidak valid atau API key POS tidak sah."` |
| TC-COMMERCE-08 | Assign kurir tidak valid / bukan role kurir ditolak | Negatif | `PATCH /pesanan/[no]` | (a) `{kurirId:999999}`; (b) `{kurirId:<id user role kasir>}`; (c) `{kurirId:0}` | (a)/(b) `422` `code:"VALIDATION_ERROR"`, `message:"Kurir tidak valid atau bukan role kurir."`; (c) `422` `message:"kurirId tidak valid."`; `kurir_id` pesanan tidak berubah |
| TC-COMMERCE-09 | Aksi pengiriman pada pesanan offline ditolak | Negatif | `PATCH /pesanan/[no]` | `no` pesanan `asal:"offline"`, body `{statusPengiriman:"Diantar"}` | `422` `code:"VALIDATION_ERROR"`, `message:"Pesanan bukan dari commerce."`; `status_pengiriman` tetap `null` |
| TC-COMMERCE-10 | Edge: tanpa kurir aktif & daftar kosong | Negatif | `GET /kurir`, `GET /pesanan?asal=commerce&statusPengiriman=Selesai` | (a) semua user `role:'kurir'` nonaktif; (b) tidak ada pesanan commerce | (a) `200` dengan `data: []` (UI menampilkan pilihan kurir kosong, bukan error); (b) `200` dengan `items: []` dan `pagination.total === 0` |

---

## Pemetaan & Ongkir

CRUD pemetaan kecamatan → biaya ongkir + bulk. Sumber: `src/lib/ongkir-service.ts`,
`src/app/api/backoffice-sudirja/ongkir/**`.

`kode` wajib diisi (2–20 karakter, huruf/angka/`_`/`-`) — **tidak** digenerate otomatis.
`ongkir` dibulatkan ke bilangan bulat (`Math.round`) dan wajib `>= 0`.
`kecamatan` harus unik (`DUPLICATE_KECAMATAN` / `DUPLICATE_CODE`).
Data ini dipakai saat lazy-backfill baris pengiriman (`ongkir` dari kecamatan pelanggan,
`0` bila tidak ditemukan) dan sebagai pilihan `Kecamatan` di form Pelanggan.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-ONGKIR-01 | Daftar pemetaan ongkir dengan search, sort, pagination | Positif | `GET /api/backoffice-sudirja/ongkir?page=&pageSize=&search=&sortBy=&sortOrder=` | `?search=Coblong`, `?sortBy=ongkir&sortOrder=asc`, `?sortBy=kode` | `200` `{ok:true,data:{items,pagination}}`; tiap `OngkirDTO` `{id,kode,kecamatan,ongkir,isActive,createdAt}`; `search` mencocokkan `kode`, `kecamatan`, atau `id` numerik; `sortBy` ∈ `id,kode,kecamatan,ongkir,created_at` (lain → `kecamatan`); `sortOrder` default `desc` |
| TC-ONGKIR-02 | Buat pemetaan ongkir baru | Positif | `POST /api/backoffice-sudirja/ongkir` | `{kode:"ONG-CBL", kecamatan:"Coblong", ongkir:15000}` | `201` `OngkirDTO`; `ongkir === 15000`; `isActive === true`; `ongkir` desimal dibulatkan (uji `ongkir:15000.6` → `15001`) |
| TC-ONGKIR-03 | Detail, update parsial, dan hapus pemetaan | Positif | `GET`/`PATCH`/`DELETE /api/backoffice-sudirja/ongkir/[kode]` | `PATCH {ongkir:17500, kecamatan:"Coblong Dalam"}` lalu `DELETE` | `GET` `200` `OngkirDTO`; `PATCH` `200` dengan `ongkir`/`kecamatan` baru, `kode` & `isActive` tetap; `DELETE` `200` `{ok:true,data:{message:"Data ongkir berhasil dihapus."}}`; `GET` sesudahnya `404` |
| TC-ONGKIR-04 | Ongkir dipakai otomatis pada pengiriman pesanan commerce | Positif | `POST /ongkir` → buat pelanggan dengan `kecamatan` sama → `POST /pesanan` (`asal:"commerce"`) → `GET /pengiriman` | ongkir `Coblong` 15.000; pelanggan berkecamatan `Coblong` | `GET /pengiriman` `200` dan baris baru untuk pesanan tsb punya `area === "Coblong"` serta `ongkir === 15000` (diambil dari `ongkir_kecamatan` aktif) |
| TC-ONGKIR-05 | Bulk create ongkir | Positif | `POST /api/backoffice-sudirja/ongkir/bulk` | `{rows:[{kode:"ONG-A",kecamatan:"Area A",ongkir:10000,isActive:false},{kode:"ONG-B",kecamatan:"Area B",ongkir:20000}]}` | `200` `{ok:true,data:{success:2, failures:[]}}`; baris pertama tersimpan `isActive === false` (kolom `Status` bulk dihormati) |
| TC-ONGKIR-06 | Tanpa sesi ditolak | Negatif | `GET`/`POST /ongkir`, `GET`/`PATCH`/`DELETE /ongkir/[kode]`, `POST /ongkir/bulk` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-ONGKIR-07 | Validasi field ongkir ditolak dengan pesan literal | Negatif | `POST /ongkir` | `{kode:"a", kecamatan:"", ongkir:-1}` | `422` `code:"VALIDATION_ERROR"`, `message:"Data ongkir tidak valid."`; `details.kode === "Kode 2-20 karakter (huruf, angka, _ atau -)."`, `details.kecamatan === "Nama kecamatan wajib diisi (maksimal 100 karakter)."`, `details.ongkir === "Ongkir wajib angka >= 0."` |
| TC-ONGKIR-08 | Kecamatan & kode duplikat ditolak (409) | Negatif | `POST /ongkir` (2×) | (a) `kecamatan` sama; (b) `kode` sama | (a) `409` `code:"DUPLICATE_KECAMATAN"`, `message:"Kecamatan sudah terdaftar."`; (b) `409` `code:"DUPLICATE_CODE"`, `message:"Kode atau kecamatan sudah digunakan."` |
| TC-ONGKIR-09 | Update ke kecamatan yang sudah dipakai ditolak; data tidak ditemukan | Negatif | `PATCH /ongkir/[kode]`, `GET`/`DELETE /ongkir/[kode]` | (a) ubah `kecamatan` baris B menjadi kecamatan baris A; (b) `kode:"ONG-TIDAKADA"` | (a) `409` `code:"DUPLICATE_KECAMATAN"`, `message:"Kecamatan sudah terdaftar."`; (b) `404` `code:"NOT_FOUND"`, `message:"Data ongkir tidak ditemukan."` (termasuk `DELETE`) |
| TC-ONGKIR-10 | Bulk edge & perilaku ongkir 0 untuk kecamatan tak terdaftar | Negatif | `POST /ongkir/bulk`, `POST /pesanan` (`asal:"commerce"`) | (a) `{rows:[]}`; (b) `{rows:[…1001 baris]}`; (c) pelanggan berkecamatan `"Tak Terdaftar"` | (a) `422` `message:"Tidak ada baris untuk diproses."`; (b) `422` `message:"Maksimal 1000 baris per unggahan."`; (c) pesanan `201` dan baris pengiriman dibuat dengan `ongkir === 0` (fallback `0` bila kecamatan tidak ada/tidak aktif), bukan error |

---

## Tarik Tunai

Catatan penarikan kas dengan rincian nominal — **create + read (+ export CSV di UI) saja**,
tanpa edit/hapus. Sumber: `src/lib/tarik-tunai-service.ts`,
`src/app/api/backoffice-sudirja/tarik-tunai/route.ts`.

Nomor server-generated `TT-YYYYMMDD-NNN` (urut per hari, `MAX+1` dalam transaksi yang sama).
`tanggal` (`YYYY-MM-DD`) + `waktu` (`HH:mm`) diinput sebagai **WIB (UTC+7)** lalu disimpan
sebagai UTC. Pencatat diambil dari sesi admin, bukan dari body.
Entitas mandiri: **tidak** memengaruhi kas shift maupun Laporan keuangan.
Pesan validasi literal desain: `"Tanggal dan waktu penarikan wajib diisi."`,
`"Setiap rincian wajib memiliki nominal lebih dari 0 dan keterangan."`,
`"Keterangan umum wajib diisi."`.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-TARIKTUNAI-01 | Daftar tarik tunai urut tanggal terbaru | Positif | `GET /api/backoffice-sudirja/tarik-tunai` | ada ≥ 2 catatan pada tanggal berbeda | `200` `{ok:true,data:{items}}` (tanpa pagination); urut `tanggal` menurun; tiap `TarikTunaiDTO` memuat `{id,noTarik,tanggal,kategori,sumberKas,referensi,keterangan,dicatatOleh,dicatatOlehUsername,createdAt,details[],total}`; `total === Σ details[].jumlah` |
| TC-TARIKTUNAI-02 | Catat tarik tunai dengan beberapa rincian | Positif | `POST /api/backoffice-sudirja/tarik-tunai` | `{tanggal:"2026-12-26", waktu:"14:30", kategori:"Setoran Bank", sumberKas:"Kas Utama", referensi:"TRF-001", keterangan:"Setoran harian", rincian:[{jumlah:500000,keterangan:"Setoran BCA"},{jumlah:250000,keterangan:"Setoran BRI"}]}` | `201` `TarikTunaiDTO`; `noTarik` cocok pola `TT-20261226-\d{3}`; `total === 750000`; `details.length === 2`; `dicatatOleh` = `full_name` admin sesi, `dicatatOlehUsername` = username admin; `tanggal` ISO UTC setara `2026-12-26T14:30:00+07:00` |
| TC-TARIKTUNAI-03 | Nomor urut per hari & mulai `001` lagi di hari berikutnya | Positif | `POST /tarik-tunai` (3× pada 2 tanggal) | 2 catatan tanggal `2026-12-26`, 1 catatan tanggal `2026-12-27` | `noTarik` berurutan `TT-20261226-001`, `TT-20261226-002`, dan `TT-20261227-001` (nomor di-scope per hari) |
| TC-TARIKTUNAI-04 | Kategori & sumber kas sesuai daftar desain, `referensi` opsional | Positif | `POST /tarik-tunai` | tiap kombinasi `kategori` ∈ `Setoran Bank \| Operasional Toko \| Kas Kecil \| Lainnya` dan `sumberKas` ∈ `Kas Utama \| Kasir 01 \| Kasir 02 \| Kas Kecil`, tanpa `referensi` | Semuanya `201`; `referensi === null` bila tidak dikirim atau string kosong; `details[0].jumlah` sesuai input |
| TC-TARIKTUNAI-05 | Tanpa sesi ditolak | Negatif | `GET /tarik-tunai`, `POST /tarik-tunai` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-TARIKTUNAI-06 | Tanggal/waktu penarikan tidak valid ditolak (pesan literal) | Negatif | `POST /tarik-tunai` | (a) `tanggal:""`; (b) `tanggal:"26-12-2026"`; (c) `waktu:"25:00"`; (d) `waktu:"7:5"` | `422` `code:"VALIDATION_ERROR"`, `message:"Tanggal dan waktu penarikan wajib diisi."`, `details.tanggal === "Tanggal dan waktu penarikan wajib diisi."` |
| TC-TARIKTUNAI-07 | Rincian tidak valid / kosong ditolak | Negatif | `POST /tarik-tunai` | (a) `rincian:[]`; (b) `rincian:[{jumlah:0,keterangan:"x"}]`; (c) `rincian:[{jumlah:-100,keterangan:"x"}]`; (d) `rincian:[{jumlah:1000,keterangan:""}]`; (e) `keterangan` rincian 201 karakter | (a) `422` `message:"Minimal satu rincian nominal wajib diisi."`; (b)–(d) `422` `message:"Setiap rincian wajib memiliki nominal lebih dari 0 dan keterangan."`, `details["rincian[0]"]` sama; (e) `details["rincian[0]"] === "Keterangan rincian maksimal 200 karakter."` |
| TC-TARIKTUNAI-08 | Keterangan umum / kategori / sumber kas / referensi tidak valid ditolak | Negatif | `POST /tarik-tunai` | (a) `keterangan:""`; (b) `keterangan` 501 karakter; (c) `kategori:"Lainnya Sekali"`; (d) `sumberKas:"Kasir 99"`; (e) `referensi` 51 karakter | `422` `code:"VALIDATION_ERROR"` dengan `details` berturut-turut: `"Keterangan umum wajib diisi."`, `"Keterangan umum maksimal 500 karakter."`, `"Kategori tidak valid."`, `"Sumber kas tidak valid."`, `"Nomor referensi maksimal 50 karakter."`; `message` = pesan pertama yang gagal |
| TC-TARIKTUNAI-09 | Perilaku aktual: tidak ada endpoint edit/hapus, dan tidak memengaruhi Laporan | Negatif | `PATCH`/`DELETE /api/backoffice-sudirja/tarik-tunai/[id]`; dan `POST /tarik-tunai` → `GET /laporan` | (a) panggil method yang tidak disediakan; (b) catat tarik tunai 500.000 hari ini lalu generate laporan harian | (a) `404`/`405` — route hanya mengekspor `GET` dan `POST`, sehingga `PATCH`/`DELETE` tidak tersedia; (b) `GET /laporan` `200` tetapi nominal tarik tunai **tidak** mengubah `totalPengeluaran`, `totalPemasukan`, maupun `labaBersih` |

---

## Pengeluaran

Pengeluaran pribadi toko (prive) — **create + read saja**, tanpa edit/hapus, dan otomatis
masuk hitungan Laporan. Sumber: `src/lib/pengeluaran-service.ts`,
`src/app/api/backoffice-sudirja/pengeluaran/route.ts`.

Nomor server-generated `EXP-YYYYMMDD-XXXXXXXX` (tanggal hari ini **WIB** + 8 karakter acak
`A-Z0-9`, retry maksimal 5× bila tabrakan UNIQUE). `tanggal` disimpan sebagai `YYYY-MM-DD`
apa adanya (kolom DATE, tanpa konversi zona). Pesan validasi literal desain:
`"Keterangan pengeluaran wajib diisi"`, `"Tanggal pengeluaran tidak valid"`,
`"Nominal harus berupa rupiah bulat lebih dari 0"` (tanpa tanda titik di akhir).

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-PENGELUARAN-01 | Daftar pengeluaran urut tanggal terbaru | Positif | `GET /api/backoffice-sudirja/pengeluaran` | ada ≥ 2 pengeluaran pada tanggal berbeda | `200` `{ok:true,data:{items}}` (tanpa pagination); urut `tanggal` menurun lalu `id` menurun; tiap `PengeluaranDTO` `{id,noPengeluaran,tanggal,keterangan,catatan,jumlah,dicatatOleh,dicatatOlehUsername,createdAt}`; `tanggal` selalu `"YYYY-MM-DD"` |
| TC-PENGELUARAN-02 | Catat pengeluaran baru dengan nomor server-generated | Positif | `POST /api/backoffice-sudirja/pengeluaran` | `{tanggal:"2026-12-26", keterangan:"Bayar listrik", jumlah:350000, catatan:"Token Desember"}` | `201` `PengeluaranDTO`; `noPengeluaran` cocok pola `EXP-\d{8}-[A-Z0-9]{8}`; `tanggal === "2026-12-26"`; `jumlah === 350000`; `dicatatOleh` = `full_name` admin sesi, `dicatatOlehUsername` = username admin; `createdAt` ISO |
| TC-PENGELUARAN-03 | `catatan` opsional & teks dinormalisasi/dipotong | Positif | `POST /pengeluaran` | (a) tanpa `catatan`; (b) `keterangan:"  Bayar air  "`, `catatan:"  catatan  "`; (c) `keterangan` 250 karakter, `catatan` 600 karakter | (a) `201` `catatan === null`; (b) `keterangan === "Bayar air"`, `catatan === "catatan"`; (c) `201` dengan `keterangan.length === 200` dan `catatan.length === 500` (dipotong otomatis, bukan error) |
| TC-PENGELUARAN-04 | Pengeluaran otomatis masuk hitungan Laporan | Positif | `POST /pengeluaran` → `GET /laporan?tipe=daily&dateFrom=<hari ini>` | pengeluaran 150.000 pada hari ini | `201`; `GET /laporan` `200` dan `rincian.pengeluaran` memuat `{noPengeluaran,tanggal,keterangan,jumlah:150000}`; `summary.totalPengeluaran` bertambah 150000 dan `labaBersih` berkurang 150000 |
| TC-PENGELUARAN-05 | Tanpa sesi ditolak | Negatif | `GET /pengeluaran`, `POST /pengeluaran` | tanpa cookie | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-PENGELUARAN-06 | Keterangan kosong ditolak (pesan literal desain) | Negatif | `POST /pengeluaran` | `{tanggal:"2026-12-26", keterangan:"", jumlah:1000}`; dan `{keterangan:"   "}` | `422` `code:"VALIDATION_ERROR"`, `message:"Keterangan pengeluaran wajib diisi"`, `details.keterangan === "Keterangan pengeluaran wajib diisi"` |
| TC-PENGELUARAN-07 | Tanggal tidak valid ditolak (pesan literal desain) | Negatif | `POST /pengeluaran` | `tanggal` = `""`, `"26-12-2026"`, `"2026/12/26"`, `"2026-02-30"`, `"2026-13-01"`, `"2026-12-26T10:00:00Z"` | `422` `code:"VALIDATION_ERROR"`, `message:"Tanggal pengeluaran tidak valid"`, `details.tanggal === "Tanggal pengeluaran tidak valid"` |
| TC-PENGELUARAN-08 | Nominal bukan rupiah bulat > 0 ditolak | Negatif | `POST /pengeluaran` | `jumlah` = `0`, `-1000`, `1500.5`, `"abc"`, `""`, `null` | `422` `code:"VALIDATION_ERROR"`, `message:"Nominal harus berupa rupiah bulat lebih dari 0"`, `details.jumlah === "Nominal harus berupa rupiah bulat lebih dari 0"` |
| TC-PENGELUARAN-09 | Body rusak, beberapa field salah, dan tidak ada edit/hapus (perilaku aktual) | Negatif | `POST /pengeluaran`, `PATCH`/`DELETE /pengeluaran/[id]` | (a) body `"{"`; (b) `{tanggal:"salah", keterangan:"", jumlah:0}`; (c) `PATCH`/`DELETE` ke endpoint yang tidak disediakan | (a) `400` `message:"Body request bukan JSON yang valid."`; (b) `422` dengan `details` memuat ketiga pesan literal dan `message:"Keterangan pengeluaran wajib diisi"` (urutan aturan: keterangan → tanggal → nominal); (c) `404`/`405` — route hanya mengekspor `GET` dan `POST` |

---

## Settings (API Key POS)

Mode online toko + API key untuk aplikasi POS. **Hanya superadmin.** Sumber:
`src/lib/settings-service.ts`, `src/lib/settings-types.ts`,
`src/app/api/backoffice-sudirja/settings/route.ts`.

Baris tunggal `app_settings` dengan `id = 1` (dibuat otomatis `is_online = 0` bila hilang).
API key berformat `sk_pos_<64 hex>`; DB hanya menyimpan `sha256(key)` + `hint`
(`4 karakter pertama + "…"` → `"sk_p…"`). Key plaintext ditampilkan **sekali saja** saat
`regenerate`. `verifyPosApiKey` hanya sah bila `is_online = 1` **dan** hash cocok
(perbandingan constant-time).

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-SETTINGS-01 | Baca status settings (tanpa key penuh) | Positif | `GET /api/backoffice-sudirja/settings` | sesi superadmin | `200` `{ok:true,data:SettingsDTO}` dengan `{isOnline, apiKeyHint, hasApiKey, updatedAt}`; `apiKeyHint` `null` atau cocok pola `.{4}…` (mis. `"sk_p…"`); **tidak ada** field berisi key penuh maupun hash |
| TC-SETTINGS-02 | Toggle mode online / offline | Positif | `PATCH /api/backoffice-sudirja/settings` | `{isOnline:true}` lalu `{isOnline:false}` | `200` `SettingsDTO`; `isOnline` mengikuti nilai yang dikirim; `apiKeyHint`/`hasApiKey` tidak berubah; `updatedAt` berubah |
| TC-SETTINGS-03 | Regenerate API key menampilkan key sekali | Positif | `PATCH /api/backoffice-sudirja/settings` | `{regenerate:true}` | `200` `{ok:true,data:{apiKey,hint}}`; `apiKey` cocok pola `^sk_pos_[0-9a-f]{64}$`; `hint` cocok pola `.{4}…`; panggilan `GET /settings` sesudahnya menunjukkan `hasApiKey === true` dan `apiKeyHint` baru **tanpa** menampilkan `apiKey` lagi |
| TC-SETTINGS-04 | API key baru dipakai POS dan key lama ditolak | Positif | `PATCH /settings` (regenerate) → `POST /pesanan` dengan header `X-API-Key` | `isOnline:true`; `X-API-Key: <key baru>`; lalu `X-API-Key: <key lama>` | Dengan key baru: `POST /pesanan` `201` (identitas kasir dari body `kasirNama`/`kasirUsername`, fallback `"POS"`/`"pos"`); dengan key lama: `401` `code:"UNAUTHORIZED"`, `message:"API key tidak valid atau mode online nonaktif."` |
| TC-SETTINGS-05 | Tanpa sesi ditolak | Negatif | `GET /settings`, `PATCH /settings` | tanpa cookie (dengan atau tanpa `X-API-Key`) | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau sudah berakhir."` |
| TC-SETTINGS-06 | Admin non-superadmin ditolak (role tanpa izin) | Negatif | `GET /settings`, `PATCH /settings` | login sebagai user ber-role `kasir` (`isSuperadmin:false`) | `403` dengan `error.code:"UNAUTHORIZED"`, `message:"Hanya superadmin yang dapat mengakses settings API key."` (`GET`) dan `"Hanya superadmin yang dapat mengubah settings API key."` (`PATCH`) — satu-satunya endpoint yang menegakkan role di lapisan API |
| TC-SETTINGS-07 | `isOnline` bukan boolean ditolak | Negatif | `PATCH /settings` | `{isOnline:"ya"}`, `{isOnline:1}`, `{isOnline:null}` | `422` `code:"VALIDATION_ERROR"`, `message:"isOnline harus boolean."` |
| TC-SETTINGS-08 | Body tanpa perubahan & body bukan JSON ditolak | Negatif | `PATCH /settings` | (a) `{}`; (b) `{isOnline:false, regenerate:false}`; (c) body `"{"` | (a)/(b) `422` `code:"VALIDATION_ERROR"`, `message:"Tidak ada perubahan yang dikirim."`; (c) `400` `message:"Body request bukan JSON yang valid."` |
| TC-SETTINGS-09 | Mode offline menolak API key POS, dan key salah ditolak | Negatif | `PATCH /settings {isOnline:false}` → `POST /pesanan` dengan `X-API-Key` | (a) mode offline + key yang sah; (b) mode online + `X-API-Key: "sk_pos_palsu"`; (c) tanpa `X-API-Key` & tanpa sesi admin | (a)/(b)/(c) `401` `code:"UNAUTHORIZED"`; (a)/(b) memakai `message:"API key tidak valid atau mode online nonaktif."`; (c) memakai pesan yang sama pada `POST /pesanan` dan `"Sesi tidak valid atau API key POS tidak sah."` pada `GET` |

---

## POS & Sync (pelengkap)

Endpoint untuk aplikasi POS (Tauri) dan sinkronisasi. Cakupan ringkas 6 kasus; prioritas
utama tetap fitur backoffice di atas. Sumber: `src/lib/pos-service.ts`,
`src/lib/sync-service.ts`, `src/lib/device-service.ts`, `src/app/api/backoffice-sudirja/{pos,sync}/**`.

Autentikasi: cookie admin **atau** header `X-API-Key` (key global `sk_pos_…` saat mode
online aktif, atau token perangkat `dev_…`). Endpoint manajemen perangkat
(`/pos/device*`) **hanya** menerima cookie admin.

| ID | Skenario | Jenis | Endpoint/Aksi | Data Uji | Ekspektasi |
|----|----------|-------|---------------|----------|------------|
| TC-POSSYNC-01 | Login kasir POS | Positif | `POST /api/backoffice-sudirja/pos/auth/login` | user `role:'kasir'` aktif, `{username:"kasir1", password:"Rahasia123"}` | `200` `{ok:true,data:{user}}` dengan `PosUserDTO` `{id,username,fullName,role,roleLabel,isActive}`; **tidak** ada `Set-Cookie` sesi |
| TC-POSSYNC-02 | Meta & delta pull sinkronisasi POS | Positif | `GET /api/backoffice-sudirja/sync/meta`, `GET /api/backoffice-sudirja/sync/pull?since=&limit=` | `X-API-Key` sah; `?since=<ISO-8601 valid>&limit=100`; dan tanpa `since` | `meta` `200` `{serverTime, entities:["produk","produkSatuan","stok","promo"], schemaVersion:1}`; `pull` `200` dengan `{next,since,counts,truncated,produk,produkSatuan,stok,promo}` — tanpa `since` berarti tarik seluruh data (bootstrap); `next` dipakai sebagai `since` berikutnya |
| TC-POSSYNC-03 | Push batch transaksi POS idempoten | Positif | `POST /api/backoffice-sudirja/pos/sync/push` | `{pesanan:[{noPesanan:"POS-<uid>", items:[…], metodeBayar:"Tunai", kasirNama:"Kasir 1"}]}` (kirim 2× dengan payload sama) | `200`; hasil per item dilaporkan (`key,status:"ok",duplicate,id,message`); push kedua menghasilkan `duplicate: true` dan **tidak** membuat baris pesanan ganda; satu item gagal tidak membatalkan item lain |
| TC-POSSYNC-04 | Akses endpoint POS/sync tanpa autentikasi ditolak | Negatif | `GET /pos/users`, `GET /sync/meta`, `GET /sync/pull`, `POST /pos/sync/push` | tanpa cookie & tanpa `X-API-Key` | `401` `code:"UNAUTHORIZED"`, `message:"Sesi tidak valid atau API key POS tidak sah."` |
| TC-POSSYNC-05 | Validasi login POS & parameter `since` ditolak | Negatif | `POST /pos/auth/login`, `GET /sync/pull?since=bukan-waktu` | (a) `{username:"",password:""}`; (b) password salah; (c) user `role:'kurir'`; (d) `?since=bukan-waktu` | (a) `422` `message:"Username dan password wajib diisi."`; (b) `401` `code:"INVALID_CREDENTIALS"`, `message:"Username atau password salah."`; (c) `403` `code:"ROLE_NOT_ALLOWED"` dengan pesan `Role "kurir" tidak berwenang untuk aksi ini.` atau `"Akun ini belum terhubung ke data user. Hubungi superadmin."`; (d) `422` `code:"VALIDATION_ERROR"`, `message:"Parameter \`since\` bukan waktu ISO-8601 yang valid."` |
| TC-POSSYNC-06 | Push batch kosong & pendaftaran perangkat dengan token POS ditolak | Negatif | `POST /pos/sync/push`, `POST /pos/device/register` | (a) `{}` (tanpa `pesanan`/`retur`/`kreditPembayaran`/`approval`); (b) header `X-API-Key: dev_<token sah>` tanpa cookie admin | (a) `422` `code:"VALIDATION_ERROR"`, `message:"Tidak ada isi batch yang bisa dikirim."`, `details.isi === "pesanan / retur / kreditPembayaran / approval"`; (b) `401` `message:"Hanya admin backoffice yang boleh mendaftarkan perangkat."` — token perangkat tidak boleh mendaftarkan perangkat lain |
| TC-POSSYNC-07 | Pendaftaran & daftar perangkat POS oleh admin backoffice | Positif | `POST /api/backoffice-sudirja/pos/device/register`, `GET /api/backoffice-sudirja/pos/device` | sesi admin; `{deviceId:"kasir-01", nama:"Kasir 1"}` | `register` `201` dengan token plaintext berformat `dev_<64 hex>` **sekali saja**; `GET /pos/device` `200` `{ok:true,data:{devices:[…]}}` berisi metadata saja — `hint` berpola `dev_xxxx…`, `isActive`, "terakhir terlihat" — **tanpa** token plaintext; memanggil `register` ulang dengan `deviceId` sama mengeluarkan token baru dan menonaktifkan yang lama |
| TC-POSSYNC-08 | Validasi `deviceId` & revoke perangkat tak terdaftar ditolak | Negatif | `POST /pos/device/register`, `POST /pos/device/revoke` | (a) `{deviceId:"KASIR 01", nama:"Kasir"}` (huruf besar + spasi); (b) `{deviceId:"kasir-01", nama:""}`; (c) `revoke` `{deviceId:"tidak-terdaftar"}`; (d) `revoke` `{deviceId:""}` | (a) `422` `message:"deviceId wajib 1–32 karakter (huruf kecil, angka, - atau _)."`, `details.deviceId === "mis. kasir-01"`; (b) `422` `message:"Nama perangkat wajib diisi (maks. 100 karakter)."`; (c) `404` dengan `error.code:"VALIDATION_ERROR"` dan ``message:"Perangkat tidak-terdaftar tidak terdaftar."``; (d) `422` `message:"deviceId wajib diisi."`; revoke perangkat yang sudah dicabut tetap `200` (idempoten) |

---

## Lampiran A — Daftar Error Code Global

Envelope gagal selalu `{ "ok": false, "error": { "code", "message", "details?" } }`
(`src/lib/api-helpers.ts`). Tabel berikut merangkum pemetaan status HTTP → kode →
pesan yang benar-benar dipakai kode.

| Status | `error.code` | Pesan literal yang umum dipakai | Kapan muncul |
|--------|--------------|--------------------------------|--------------|
| `400` | `VALIDATION_ERROR` | `"Body request bukan JSON yang valid."` | Body request gagal di-`JSON.parse` — dipakai di hampir semua endpoint `POST`/`PATCH`. |
| `401` | `UNAUTHORIZED` | `"Sesi tidak valid atau sudah berakhir."` | Cookie `sudirja_admin_session` tidak ada / panjang bukan 64 / tidak ditemukan di `admin_sessions` / kedaluwarsa / admin `is_active != 1`. |
| `401` | `UNAUTHORIZED` | `"Sesi tidak valid atau API key POS tidak sah."` | Endpoint ber-guard ganda (`requireAdminOrPosKey` / `isPosRequest`) pada `GET /pesanan`, `GET /pesanan/[no]`, `GET /pesanan/kredit`, `GET /pesanan/retur`, `GET /pesanan/[no]/retur`, `GET /pesanan/kredit/[no]`, `POST /pesanan/[no]/retur`, `GET /products/produk`, `GET /stok`, `GET /stok/[sku]`, `GET /promo`, `/pos/*`, `/sync/*`. |
| `401` | `UNAUTHORIZED` | `"API key tidak valid atau mode online nonaktif."` | `POST /pesanan` tanpa sesi admin dan `X-API-Key` tidak sah / `is_online = 0`. |
| `401` | `INVALID_CREDENTIALS` | `"Username atau password salah."` | `POST /auth/login` (password salah **atau** username tidak ada — pesan sama, tanpa enumerasi) dan `POST /pos/auth/login`. |
| `403` | `ACCOUNT_DISABLED` | `"Akun ini dinonaktifkan. Hubungi superadmin."` | Login admin/POS dengan `is_active != 1`. |
| `403` | `UNAUTHORIZED` | `"Hanya superadmin yang dapat mengakses settings API key."` / `"Hanya superadmin yang dapat mengubah settings API key."` | `GET` / `PATCH /settings` oleh admin non-superadmin. |
| `403` | `ROLE_NOT_ALLOWED` | `` `Role "<role>" tidak berwenang untuk aksi ini.` `` atau `"Akun ini belum terhubung ke data user. Hubungi superadmin."` | `POST /pos/auth/login` dan `POST /pos/approval/verify`. |
| `404` | `NOT_FOUND` | Pola `"<Resource> <identifier> tidak ditemukan."` — mis. `"Pesanan ORD-… tidak ditemukan."`, `"Produk SKU-… tidak ditemukan."`, `"Promo tidak ditemukan."`, `"Pelanggan tidak ditemukan."`, `"Supplier tidak ditemukan."`, `"Pembelian tidak ditemukan."`, `"Konsinyasi tidak ditemukan."`, `"Pengiriman tidak ditemukan."`, `"User tidak ditemukan."`, `"Role tidak ditemukan."`, `"Stok untuk produk … tidak ditemukan."`, `"Data ongkir tidak ditemukan."`, `"Catatan modal awal tidak ditemukan."`, `` `Pesanan kredit … tidak ditemukan.` `` | Resource dengan identifier di path tidak ada. |
| `404` | `VALIDATION_ERROR` | `` `Perangkat <deviceId> tidak terdaftar.` `` | `POST /pos/device/revoke` untuk perangkat tak dikenal. |
| `405` | *(tanpa envelope)* | — | Method HTTP tidak diekspor oleh route handler — mis. `PATCH /modal-awal/[id]`, `DELETE /pengeluaran/[id]`, `PATCH /tarik-tunai/[id]`. |
| `409` | `USERNAME_TAKEN` / `EMAIL_TAKEN` | `"Username sudah digunakan."` / `"Email sudah terdaftar."` | `POST /auth/register`, `POST /users`, `PATCH /users/[id]` (bentrok kredensial di `admins`/`users`). |
| `409` | `SKU_TAKEN` / `KODE_ITEM_TAKEN` | `` `SKU <sku> sudah digunakan produk lain.` `` / `` `Kode item <kode> sudah digunakan.` `` | `POST`/`PATCH /products/produk*`. |
| `409` | `DUPLICATE_NAME` / `DUPLICATE_CODE` / `DUPLICATE_KODE` / `DUPLICATE_KECAMATAN` | `"Nama satuan sudah ada."`, `"Kode promo sudah digunakan."`, `"Kode pelanggan sudah digunakan."`, `"Kecamatan sudah terdaftar."` | Referensi satuan/merk/kategori, promo, pelanggan, supplier, ongkir (bentrok `UNIQUE`). |
| `409` | `IN_USE` | `` `Satuan <kode> dipakai oleh <n> konfigurasi harga produk dan tidak dapat dihapus.` `` | `DELETE /products/{satuan,merk,kategori}/[kode]` yang masih direferensikan. |
| `409` | `VALIDATION_ERROR` | `"Kode role sudah digunakan."` | `POST /roles` duplikat — **status 409 tetapi `code` tetap `VALIDATION_ERROR`** (perilaku aktual). |
| `422` | `VALIDATION_ERROR` | Pesan literal per modul, mis. `"Data registrasi tidak valid."`, `"Data pesanan tidak valid."`, `"Data produk tidak valid."`, `"Data stok tidak valid."`, `"Data promo tidak valid."`, `"Data user tidak valid."`, `"Data role tidak valid."`, `"Data pembelian tidak valid."`, `"Data konsinyasi tidak valid."`, `"Data ongkir tidak valid."`, `"Data pelanggan tidak valid."`, `"Data supplier tidak valid."`, `"Data retur tidak valid."`, `"Data pembayaran tidak valid."`, `"Data bulk stok tidak valid."`, `"Data tarik tunai tidak valid."`, `"Data modal awal tidak valid."`, `"Tidak ada perubahan yang dikirim."`, `"Tidak ada baris untuk diproses."`, `"Maksimal 1000 baris per unggahan."`, `"ID … tidak valid."` | Validasi input gagal, pelanggaran aturan bisnis, atau transisi status tidak sah. `details` berisi peta `field → pesan` bila tersedia. |
| `422` | `INVALID_VOUCHER` | `"Kode voucher tidak ditemukan."`, `"Voucher sedang nonaktif."`, `"Voucher belum berlaku."`, `"Voucher sudah kedaluwarsa."`, `"Kuota voucher sudah habis."`, `` `Minimal belanja Rp <n> untuk memakai voucher ini.` `` | `POST /pesanan` dengan `voucher` tidak sah. |
| `422` | `SUPPLIER_NOT_FOUND` | `"Supplier tidak ditemukan."` | `POST /pembelian` & `POST /konsinyasi` dengan supplier tidak ada / nonaktif. |
| `422` | `NEGATIVE_STOCK` | `` `Stok tidak boleh negatif untuk satuan <kode>.` `` | `PATCH /stok/[sku]` — praktiknya jarang muncul karena boundary sudah menolak `qty < 0` sebagai `VALIDATION_ERROR`; kode ini dipetakan dari `StokValidationError`. |
| `500` | `INTERNAL_ERROR` | `"Terjadi kesalahan server. Coba lagi nanti."` (mayoritas route) atau `"Terjadi kesalahan server."` (`/dashboard`, `/promo`, `/users`, `/roles`, `/komisi`, `/pelanggan`, `/supplier`, `/ongkir`, `/pembelian`, `/konsinyasi`, `/laporan`, `/settings`, `/modal-awal`) | Kegagalan tak terduga: DB tak terjangkau, pelanggaran FK tak tertangani, atau `Error` tanpa pemetaan khusus (mis. `ROLE_NOT_FOUND` pada `POST /users`). |

**Kode spesifik per modul** (tipe di `src/lib/*-types.ts`, merupakan bagian dari `ApiErrorCode`
gabungan di `src/lib/api-helpers.ts`): `INVALID_CREDENTIALS`, `ACCOUNT_DISABLED`,
`USERNAME_TAKEN`, `EMAIL_TAKEN`, `RATE_LIMITED` *(Auth)*; `DUPLICATE_NAME`, `SKU_TAKEN`,
`KODE_ITEM_TAKEN`, `IN_USE` *(Product)*; `NEGATIVE_STOCK` *(Stok)*; `DUPLICATE_CODE` *(Promo)*;
`INVALID_VOUCHER` *(Pesanan)*; `ROLE_NOT_FOUND` *(User)*; `DUPLICATE_KODE` *(Pelanggan/Supplier)*;
`DUPLICATE_KECAMATAN` *(Ongkir)*; `SUPPLIER_NOT_FOUND` *(Pembelian/Konsinyasi)*;
`ROLE_NOT_ALLOWED` *(POS)*.

---

## Lampiran B — Data Uji Minimal yang Perlu Di-seed

Kasus di dokumen ini memakai variabel standar berikut. Semua nama/kode di bawah boleh
diganti, tetapi **relasi dan statusnya** harus sama agar ekspektasi terpenuhi.
Gunakan prefix unik (mis. `ITEST-`) dan helper `uid()` di `tests/integration/harness.mjs`
agar run berulang tidak bentrok.

> **Prasyarat skema.** Repo hanya memuat 2 migrasi tambahan
> (`db/migrations/20261219000000_fitur_hutang_pengiriman_tarik_tunai_pengeluaran.sql` dan
> `20261226000000_modal_awal_dan_laporan_aset.sql`). Skema dasar (`admins`, `admin_sessions`,
> `users`, `roles`, `satuan`, `merk`, `kategori`, `produk`, `produk_satuan`, `stok`,
> `stok_history`, `promo`, `pesanan`, `pesanan_item`, `retur_pesanan`, `retur_item`,
> `kredit_pembayaran`, `komisi_settings`, `komisi_transaksi`, `pembelian`, `pembelian_item`,
> `konsinyasi`, `konsinyasi_item`, `pelanggan`, `supplier`, `ongkir_kecamatan`,
> `pengiriman`, `pengiriman_event`, `app_settings`, `approval_log`, `pos_devices`)
> **tidak ada di repo** — siapkan dulu di DB uji sebelum menjalankan integration suite.

### B.1 Akun & role

| Variabel | Data uji minimal | Dipakai oleh |
|----------|------------------|--------------|
| `ADMIN_USER` / `ADMIN_PASS` | 1 admin aktif `itest` / `Itest12345` (dibuat lewat `POST /auth/register` bila belum ada) | Hampir semua kasus (sesi default) |
| Superadmin | Admin yang punya baris `users` ber-`role:'superadmin'` → `isSuperadmin:true` | `TC-SETTINGS-*`, `TC-ROLE-*` |
| Admin non-superadmin | User ber-`role:'kasir'`, `isSuperadmin:false`, `permissions` **tidak** memuat `"settings"` | `TC-SETTINGS-06`, `TC-ROLE-10` |
| Admin dinonaktifkan | Admin dengan `admins.is_active = 0` (atau `PATCH /users/[id] {isActive:false}`) | `TC-AUTH-11` |
| Role sistem | `roles` berisi minimal `superadmin`, `kasir`, `kurir` dengan `label` masing-masing; `is_system = 1` untuk `superadmin` | `TC-ROLE-*`, `TC-USER-*`, `TC-KOMISI-*` |
| Role terbatas | Role `hanya-stok` dengan `permissions = "stok"` | `TC-ROLE-10` |
| Kurir aktif | ≥ 2 user `role:'kurir'` (1 `is_active = 1`, 1 `is_active = 0`) + 1 user `role:'kasir'` | `TC-COMMERCE-02`, `TC-PENGIRIMAN-05`, `TC-PESANAN-10` |
| Kasir dengan komisi | User `role:'kasir'` dengan `komisi_settings (role='kasir', persen_komisi=5, aktif=1)` dan `username` sama dengan admin yang login | `TC-KOMISI-05` |
| Kasir POS | User `role:'kasir'` aktif untuk `POST /pos/auth/login`; user `role:'kurir'` untuk kasus `ROLE_NOT_ALLOWED` | `TC-POSSYNC-01`, `TC-POSSYNC-05` |

### B.2 Master produk & stok

| Variabel | Data uji minimal | Dipakai oleh |
|----------|------------------|--------------|
| Satuan | `SAT-001` "Pcs" (`jumlah_unit` 1), `SAT-002` "Box" (`jumlah_unit` 12) | `TC-PRODUK-*`, `TC-REF-*`, `TC-STOK-*` |
| Merk | `MRK-001` "Merk Uji" | `TC-PRODUK-*`, `TC-REF-*` |
| Kategori | `KAT-001` "Kategori Uji" | `TC-PRODUK-*`, `TC-REF-*` |
| Produk A | `SKU-A` "Kopi Bubuk", `status:'active'`, 2 satuan, stok awal `qty:10` (`SAT-001`) dan `qty:5` (`SAT-002`), `batasBawah:3` pada `SAT-001` | `TC-STOK-*`, `TC-PEMBELIAN-*`, `TC-KONSINYASI-*` |
| Produk B (stok 0) | `SKU-B` dengan seluruh satuan `qty:0` | `TC-PESANAN-15` |
| Produk aktif lain | `SKU-C` "Teh Celup", `status:'active'`, stok > 0 | `TC-PESANAN-03`, `TC-PESANAN-08` |
| Produk nonaktif | `SKU-D` `status:'inactive'` | `TC-PRODUK-06` |
| Stok menipis | Satuan dengan `qty <= batasBawah` | `TC-STOK-02` |

### B.3 Partner, promo & ongkir

| Variabel | Data uji minimal | Dipakai oleh |
|----------|------------------|--------------|
| Supplier aktif | `SUP-001` "PT Sumber Kopi" `is_active = 1` | `TC-PEMBELIAN-*`, `TC-KONSINYASI-*`, `TC-SUPPLIER-*` |
| Supplier nonaktif | Supplier `is_active = 0` | `TC-SUPPLIER-10`, `TC-PEMBELIAN-14` |
| Pelanggan | `CUST-001` "Budi Santoso", `kecamatan:"Coblong"`, `is_active = 1` | `TC-PELANGGAN-*`, `TC-PESANAN-06`, `TC-COMMERCE-*` |
| Ongkir | `ONG-CBL` → `kecamatan:"Coblong"`, `ongkir:15000`, `is_active = 1` | `TC-ONGKIR-*`, `TC-PENGIRIMAN-01` |
| Promo aktif | `HEMAT10` `Diskon %` `nilaiDiskon:10`, `minimalBelanja:50000`, `maksimalDiskon:25000`, `tanggalMulai` lampau, `tanggalBerakhir` mendatang, `batasKuota:100`, `jumlahDigunakan:0`, `is_active = 1` | `TC-PROMO-04`, `TC-PESANAN-04`, `TC-PESANAN-16` |
| Promo bermasalah | Masing-masing: `is_active = 0`; belum berlaku; kedaluwarsa; `jumlah_digunakan >= batas_kuota`; `Diskon Nominal 20000`; `Diskon Ongkir 15000` | `TC-PROMO-05`, `TC-PROMO-11` |

### B.4 Transaksi, settings & periode

| Variabel | Data uji minimal | Dipakai oleh |
|----------|------------------|--------------|
| Pesanan offline `Selesai` | 1 pesanan hari ini `total` 100.000, `cashIn:5000`, `cashOut:2000` | `TC-LAPORAN-03`, `TC-DASH-04` |
| Pesanan `Dibatalkan` | 1 pesanan hari ini `total` 500.000 | `TC-DASH-04` |
| Pesanan commerce | 1 pesanan `asal:'commerce'`, `status:'Diproses'`, `status_pengiriman:'Menunggu Kurir'`, `pelanggan_id` terisi, `metode_bayar:'Tunai'` | `TC-COMMERCE-*`, `TC-PENGIRIMAN-*`, `TC-PESANAN-10` |
| Pesanan kredit | 1 pesanan `metode_bayar:'Kredit'`, `periode_kredit:'Cicil 6 Bulan'`, `status:'Diproses'`, `total` > 0, + ≥ 1 `kredit_pembayaran` | `TC-PESANKREDIT-*`, `TC-LAPORAN-12` |
| Pembelian Tunai & Kredit | 1 pembelian `Tunai` + 1 pembelian `Kredit` (`Cicil 3 Bulan`) dengan `grandTotal` > 0 | `TC-PEMBELIAN-*`, `TC-HUTANG-*`, `TC-LAPORAN-03/12` |
| Konsinyasi aktif | 1 konsinyasi `status:'aktif'` dengan item `qtyKonsinyasi:20, qtyTerjual:0, qtyDikembalikan:0` | `TC-KONSINYASI-*`, `TC-LAPORAN-07` |
| Pengeluaran & tarik tunai | 1 pengeluaran 10.000 dan 1 tarik tunai 500.000 bertanggal hari ini | `TC-PENGELUARAN-04`, `TC-LAPORAN-09` |
| Modal awal | 2 entri `modal_awal` (`2026-12-19` 5.000.000 dan `2026-12-26` 1.500.000) — migrasi `20261226000000_modal_awal_dan_laporan_aset.sql` wajib dijalankan | `TC-MODALAWAL-*`, `TC-LAPORAN-11` |
| Settings | Baris `app_settings (id=1, is_online=0)` — dibuat otomatis oleh `GET /settings` bila belum ada | `TC-SETTINGS-*`, `TC-POSSYNC-*` |
| API key POS | Hasil `PATCH /settings {regenerate:true}`; perlu `isOnline:true` agar `X-API-Key` diterima | `TC-SETTINGS-04`, `TC-POSSYNC-02/03` |
| Token perangkat POS | Hasil `POST /pos/device/register {deviceId:"kasir-01", nama:"Kasir 1"}` (format `dev_<64 hex>`) | `TC-POSSYNC-06` |
| Periode tanggal | `hari ini` dan tanggal tetap `2026-01-15`, `2026-01-31`, `2026-03-15` untuk menguji `jatuhTempo` dan rentang laporan | `TC-HUTANG-05`, `TC-LAPORAN-02` |

### B.5 Konstanta validasi yang dipakai ekspektasi

| Konstanta | Nilai | Lokasi |
|-----------|-------|--------|
| `SESSION_COOKIE_NAME` | `sudirja_admin_session` | `src/lib/auth.ts` |
| `SESSION_TTL_SECONDS` | `28800` (8 jam) | `src/lib/auth.ts` |
| `USERNAME_RE` | `/^[a-zA-Z0-9._]{3,50}$/` | `src/lib/auth.ts`, `src/lib/user-service.ts` |
| `PASSWORD_MIN` | `8` (wajib huruf **dan** angka) | `src/lib/auth.ts`, `src/lib/user-service.ts` |
| `SKU_RE` | `/^[A-Za-z0-9_-]{1,50}$/` | `src/lib/products-service.ts` |
| `KODE_ITEM_RE` | `/^[A-Za-z0-9_-]{1,64}$/` | `src/lib/products-service.ts` |
| `HARGA_MAX` | `99_999_999_999` (`DECIMAL(12,2)`) | `src/lib/products-service.ts` |
| `NAMA_MAX` (referensi) | `100` | `src/lib/products-service.ts` |
| `KETERANGAN_MAX` (modal awal) | `255` | `src/lib/modal-awal-service.ts` |
| `JUMLAH_MAKS` (modal awal) | `999999999999.99` (`DECIMAL(14,2)`) | `src/lib/modal-awal-service.ts` |
| `MIN_ALASAN_ALIH_KURIR` | `10` | `src/lib/pengiriman-service.ts` |
| `PERIODE_KREDIT_BULAN` | `Bayar Bulan Depan:1, Cicil 3 Bulan:3, Cicil 6 Bulan:6, Cicil 12 Bulan:12` | `src/lib/pembelian-service.ts` |
| `ALFABET_NOMOR` | `A-Z0-9` (8 karakter suffix nomor pengeluaran) | `src/lib/pengeluaran-service.ts` |
| `DEFAULT_LIMIT` (sync pull) | lihat `src/lib/sync-service.ts`; `truncated` berisi entitas yang mencapai batas | `src/lib/sync-service.ts` |

---

## Lampiran C — Catatan Implementasi & Known Gap

Daftar ini disusun agar QA tidak salah mengira perilaku di bawah sebagai bug test:

1. ~~**ACL per fitur tidak ditegakkan di API**~~ — **SUDAH DIPERBAIKI** saat pengujian:
   `tolakTanpaIzin` kini terpasang di seluruh route (401 tanpa sesi / 403 tanpa izin;
   superadmin lolos; jalur POS ber-API-key tetap lolos). (`TC-ROLE-10…12`, suite `acl.test.ts`)
2. **Posisi aset Laporan dihitung kumulatif, bukan per periode.** `rincian.modalAwal`,
   `hutang`, dan `piutang` diambil `WHERE … <= akhir periode` (kumulatif dari
   `1970-01-01 00:00:00`), sehingga entri yang **lebih lama** dari `periodeMulai` tetap
   muncul di laporan. Selain itu `hutang` dan `piutang` **disaring** hanya baris dengan
   `sisa > 0`. Akibatnya `dataKosong` bernilai `false` untuk periode tanpa transaksi bila
   masih ada modal awal/hutang/piutang — posisi aset sengaja tidak disembunyikan.
   (`TC-LAPORAN-11`, `TC-LAPORAN-12`, `TC-LAPORAN-15`, `TC-LAPORAN-19`)
3. ~~**`POST /users` dengan role tidak terdaftar → `500 INTERNAL_ERROR`**~~ — **SUDAH
   DIPERBAIKI** saat pengujian: kini `422 ROLE_NOT_FOUND`. (`TC-USER-10`)
4. ~~**`POST /roles` duplikat → `error.code = "VALIDATION_ERROR"`**~~ — **SUDAH DIPERBAIKI**
   saat pengujian: kini `409 ROLE_NAME_TAKEN`. (`TC-ROLE-07`)
5. **Validasi `catatan` pada mutasi stok tidak ditegakkan** meski `stok-types.ts`
   menyebutnya wajib saat `qty` berubah → `200` dengan `stok_history.catatan = null`.
   (`TC-STOK-13`)
6. **`GET /stok/[sku]/history` untuk SKU tak dikenal → `200` `[]`**, bukan `404`.
   (`TC-STOK-13`)
7. **`POST /products/produk` sukses → `201` dengan `data.message`**, bukan `ProdukDTO`.
   (`TC-PRODUK-02`)
8. **`GET /promo/validate` selalu `200`**; ketidakvalidan disampaikan lewat `data.valid:false`.
   (`TC-PROMO-11`)
9. **`POST /pembelian/bulk` sukses → `201`**, sedangkan bulk modul lain
   (`users`, `pelanggan`, `supplier`, `ongkir`, `konsinyasi`, `promo`, `produk`) → `200`.
10. **Role baru belum punya baris `komisi_settings`** (tidak ada trigger DB), sehingga baru
    muncul di `GET /komisi/settings` setelah `PATCH /komisi/settings`. (`TC-KOMISI-09`)
11. **Tidak ada endpoint edit/hapus** untuk Modal Awal (edit) dan untuk Pengeluaran serta
    Tarik Tunai (edit maupun hapus) — sesuai desain, bukan bug. (`TC-MODALAWAL-14`,
    `TC-PENGELUARAN-09`, `TC-TARIKTUNAI-09`)
12. **Filter tanggal terbalik** (`dateTo < dateFrom`) pada `GET /pesanan` dan
    `GET /pesanan/kredit` tidak menghasilkan error: filter diabaikan dan seluruh data
    dikembalikan; flag `dateRangeInvalid` yang dikembalikan parser **tidak diekspos** di
    response. (`TC-PESANKREDIT-10`, `TC-PESANAN-02`)
13. **Laporan memakai batas hari WIB (UTC+7)** sementara kolom `DATETIME` disimpan UTC;
    ekspektasi `periodeMulai`/`periodeAkhir` adalah ISO UTC hasil konversi WIB.
14. **Skema dasar DB tidak ada di repo** (lihat Lampiran B) — integration suite memerlukan
    DB uji yang sudah berisi skema + role sistem.

---

*Akhir dokumen. Setiap baris tabel di atas dirancang untuk bisa langsung dipetakan menjadi
satu test otomatis: `ID` → nama test, `Endpoint/Aksi` → pemanggilan API/UI, `Data Uji` →
payload, `Ekspektasi` → assertion status + envelope + pesan.*


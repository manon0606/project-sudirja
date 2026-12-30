import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, assert, uid, resetSession } from "./harness.mjs";

/**
 * Integration test: Supplier (CRUD + bulk).
 * Memetakan ke kasus TC-SUPPLIER-01..10 di docs/TEST_CASES.md + kasus batas tambahan.
 *
 * CATATAN LINGKUNGAN: suite paralel memakai server/DB yang sama — semua nama & kode
 * supplier dibuat unik dengan `uid(...)`.
 *
 * KONTRAK ERROR (TC-SUPPLIER-11/13): create tanpa kode → 201 dengan kode `SUP-NNN`
 * (generator kini MAX+1 dengan retry — create setelah delete tetap 201); id non-angka
 * pada GET/PATCH/DELETE → 422 "ID supplier tidak valid." dengan envelope JSON.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

/** Kode supplier unik & sah: 2-20 karakter (huruf, angka, _ atau -). */
function kodeUnik(prefix = "SUP") {
  return `${prefix}_${uid("k").toUpperCase()}`.slice(0, 20);
}

/** Baris respons API — hanya field yang dipakai assert (harness mengembalikan JSON tanpa tipe). */
type BarisSupplier = { id?: number; kode?: string; nama?: string; isActive?: boolean };

before(async () => {


  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);
});

async function balikKeAdmin() {
  await login(ADMIN_USER, ADMIN_PASS);
}

test("TC-SUPPLIER-01 daftar supplier dengan search, sort, pagination", async () => {
  const token = uid("supcari");
  const kodeA = kodeUnik("S");
  const kodeB = kodeUnik("S");
  expectOk(await api("POST", "/supplier", { kode: kodeA, nama: `PT ${token} Alpha`, kota: "Bandung", telepon: `08${Date.now().toString().slice(-10)}` }), 201, "create supplier A");
  expectOk(await api("POST", "/supplier", { kode: kodeB, nama: `PT ${token} Beta`, kota: "Surabaya" }), 201, "create supplier B");

  const cari = expectOk(await api("GET", `/supplier?search=${encodeURIComponent(token)}&pageSize=50`), 200, "search by nama");
  assert.ok(cari.items.some((s: BarisSupplier) => s.kode === kodeA), "search nama memuat supplier A");
  assert.ok(cari.items.some((s: BarisSupplier) => s.kode === kodeB), "search nama memuat supplier B");
  const dto = cari.items[0];
  for (const key of ["id", "kode", "nama", "kota", "negara", "isActive", "createdAt"]) {
    assert.ok(key in dto, `SupplierDTO memuat field ${key}`);
  }
  assert.ok(cari.pagination && typeof cari.pagination.total === "number", "pagination.total terisi");
  assert.equal(typeof cari.pagination.totalPages, "number", "pagination.totalPages terisi");

  const perKota = expectOk(await api("GET", `/supplier?search=Bandung&pageSize=100`), 200, "search by kota");
  assert.ok(perKota.items.some((s: BarisSupplier) => s.kode === kodeA), "search kota memuat supplier Bandung");

  const urut = expectOk(await api("GET", `/supplier?search=${encodeURIComponent(token)}&sortBy=kode&sortOrder=asc&pageSize=50`), 200, "sort kode asc");
  const kodeUrut = urut.items.map((s: BarisSupplier) => s.kode);
  assert.deepEqual(kodeUrut, [...kodeUrut].sort(), "kode terurut menaik");
});

test("TC-SUPPLIER-02 buat supplier lengkap (semua field tersimpan)", async () => {
  const kode = kodeUnik("S");
  const email = `Supplier.${uid("email")}@Contoh.ID`;
  const r = await api("POST", "/supplier", {
    kode,
    nama: `PT Sumber Kopi ${uid("lengkap")}`,
    alamat: "Jl. Industri 3",
    kota: "Bandung",
    provinsi: "Jawa Barat",
    negara: "Indonesia",
    kodepos: "40123",
    telepon: "022123456",
    bank: "BCA",
    norek: "1234567890",
    atasnama: "PT Sumber Kopi",
    kontak: "Pak Ahmad",
    email,
  });
  const data = expectOk(r, 201, "create supplier lengkap");
  assert.equal(data.kode, kode);
  assert.match(data.kode, /^[A-Za-z0-9_-]{2,20}$/, "kode sah sesuai pola");
  assert.equal(data.alamat, "Jl. Industri 3");
  assert.equal(data.kota, "Bandung");
  assert.equal(data.provinsi, "Jawa Barat");
  assert.equal(data.negara, "Indonesia");
  assert.equal(data.kodepos, "40123");
  assert.equal(data.telepon, "022123456");
  assert.equal(data.bank, "BCA");
  assert.equal(data.norek, "1234567890");
  assert.equal(data.atasnama, "PT Sumber Kopi");
  assert.equal(data.kontak, "Pak Ahmad");
  assert.equal(data.email, email.toLowerCase(), "email disimpan huruf kecil");
  assert.equal(data.isActive, true);
});

test("TC-SUPPLIER-03 negara default & field opsional kosong", async () => {
  const kode = kodeUnik("S");
  const data = expectOk(await api("POST", "/supplier", { kode, nama: `CV Minimal ${uid("min")}` }), 201, "create supplier minimal");
  assert.equal(data.negara, "Indonesia", "negara default Indonesia");
  for (const field of ["alamat", "kota", "provinsi", "kodepos", "telepon", "fax", "bank", "norek", "atasnama", "kontak", "email", "keterangan"]) {
    assert.equal(data[field], null, `field opsional ${field} bernilai null`);
  }
  assert.equal(data.isActive, true);
});

test("TC-SUPPLIER-04 detail, update parsial, dan hapus supplier", async () => {
  const kode = kodeUnik("S");
  const dibuat = expectOk(await api("POST", "/supplier", {
    kode, nama: `PT Ubah ${uid("ubah")}`, kota: "Bandung", telepon: "022111222",
  }), 201, "create supplier");
  const id = dibuat.id;

  const detail = expectOk(await api("GET", `/supplier/${id}`), 200, "GET detail supplier");
  assert.equal(detail.kode, kode);
  assert.equal(detail.kota, "Bandung");

  const diubah = expectOk(await api("PATCH", `/supplier/${id}`, { kota: "Cimahi", isActive: false }), 200, "PATCH supplier");
  assert.equal(diubah.kota, "Cimahi");
  assert.equal(diubah.isActive, false);
  assert.equal(diubah.nama, dibuat.nama, "field lain tidak berubah");
  assert.equal(diubah.telepon, "022111222", "telepon tetap");

  const hapus = expectOk(await api("DELETE", `/supplier/${id}`), 200, "DELETE supplier");
  assert.equal(hapus.message, "Supplier berhasil dihapus.");
  expectFail(await api("GET", `/supplier/${id}`), 404, "NOT_FOUND", "GET supplier setelah dihapus");
});

test("TC-SUPPLIER-05 bulk create supplier", async () => {
  const token = uid("bulksup");
  const kodeManual = kodeUnik("M");
  const r = await api("POST", "/supplier/bulk", {
    rows: [
      { kode: kodeUnik("S"), nama: `Supplier A ${token}`, kota: "Solo", isActive: false },
      { kode: kodeManual, nama: `Supplier B ${token}` },
    ],
  });
  const data = expectOk(r, 200, "bulk create supplier");
  assert.equal(data.success, 2, "dua baris sukses");
  assert.deepEqual(data.failures, [], "tidak ada kegagalan");

  const cari = expectOk(await api("GET", `/supplier?search=${encodeURIComponent(kodeManual)}&pageSize=50`), 200, "cari supplier hasil bulk");
  const b = cari.items.find((s: BarisSupplier) => s.kode === kodeManual);
  assert.ok(b, "supplier berkode manual tersimpan");
  assert.equal(b.nama, `Supplier B ${token}`);
  const cariA = expectOk(await api("GET", `/supplier?search=${encodeURIComponent(token)}&pageSize=50`), 200, "cari semua hasil bulk");
  const a = cariA.items.find((s: BarisSupplier) => s.nama === `Supplier A ${token}`);
  assert.ok(a, "supplier A tersimpan");
  assert.equal(a.isActive, false, "isActive:false pada bulk dihormati");
});

test("TC-SUPPLIER-06 tanpa sesi ditolak (401)", async () => {
  const { id } = expectOk(await api("POST", "/supplier", { kode: kodeUnik("S"), nama: `PT Sesi ${uid("sesi")}` }), 201, "create supplier utk uji sesi");
  resetSession();
  const cek = async (method: string, path: string, body?: unknown) => expectFail(await api(method, path, body), 401, "UNAUTHORIZED", `${method} ${path} tanpa sesi`);
  await cek("GET", "/supplier");
  await cek("POST", "/supplier", { nama: "Tanpa Sesi" });
  await cek("GET", `/supplier/${id}`);
  await cek("PATCH", `/supplier/${id}`, { nama: "Tanpa Sesi" });
  await cek("DELETE", `/supplier/${id}`);
  await cek("POST", "/supplier/bulk", { rows: [{ nama: "Tanpa Sesi" }] });
  assert.equal((await api("GET", "/supplier")).json?.error?.message, "Sesi tidak valid atau sudah berakhir.");
  await balikKeAdmin();
});

test("TC-SUPPLIER-07 validasi field supplier ditolak dengan pesan literal", async () => {
  const r = await api("POST", "/supplier", {
    nama: "",
    kode: "a",
    email: "bukan-email",
    kodepos: "12",
    telepon: "x".repeat(31),
    norek: "y".repeat(51),
  });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "validasi field supplier");
  assert.equal(err.message, "Data supplier tidak valid.");
  assert.equal(err.details?.nama, "Nama supplier wajib diisi (maksimal 150 karakter).");
  assert.equal(err.details?.kode, "Kode 2-20 karakter (huruf, angka, _ atau -).");
  assert.equal(err.details?.email, "Format email tidak valid.");
  assert.equal(err.details?.kodepos, "Kode pos 4-6 digit angka.");
  assert.equal(err.details?.telepon, "Telepon maksimal 30 karakter.");
  assert.equal(err.details?.norek, "No. rekening maksimal 50 karakter.");
});

test("TC-SUPPLIER-08 kode supplier duplikat ditolak (409)", async () => {
  const kode = kodeUnik("D");
  expectOk(await api("POST", "/supplier", { kode, nama: `PT Duplikat ${uid("dup")}` }), 201, "create supplier pertama");
  const kedua = await api("POST", "/supplier", { kode, nama: `PT Duplikat Dua ${uid("dup")}` });
  const err = expectFail(kedua, 409, "DUPLICATE_KODE", "kode supplier duplikat");
  assert.equal(err.message, "Kode supplier sudah digunakan.");
});

test("TC-SUPPLIER-09 ID tidak valid / supplier tidak ditemukan", async () => {
  const nonAngka = await api("GET", "/supplier/abc");
  const errId = expectFail(nonAngka, 422, "VALIDATION_ERROR", "GET id non-angka");
  assert.equal(errId.message, "ID supplier tidak valid.");

  const takAda = 999999;
  expectFail(await api("GET", `/supplier/${takAda}`), 404, "NOT_FOUND", "GET supplier tak ada");
  expectFail(await api("PATCH", `/supplier/${takAda}`, { nama: "Tidak Ada" }), 404, "NOT_FOUND", "PATCH supplier tak ada");
  const hapus = await api("DELETE", `/supplier/${takAda}`);
  const errHapus = expectFail(hapus, 404, "NOT_FOUND", "DELETE supplier tak ada");
  assert.equal(errHapus.message, "Supplier tidak ditemukan.");
});

test("TC-SUPPLIER-10 bulk edge: rows kosong & lebih dari 1000 baris ditolak", async () => {
  const kosong = await api("POST", "/supplier/bulk", { rows: [] });
  const errKosong = expectFail(kosong, 422, "VALIDATION_ERROR", "bulk rows kosong");
  assert.equal(errKosong.message, "Tidak ada baris untuk diproses.");

  const bukanArray = await api("POST", "/supplier/bulk", { rows: "bukan-array" });
  const errBukan = expectFail(bukanArray, 422, "VALIDATION_ERROR", "bulk rows bukan array");
  assert.equal(errBukan.message, "Tidak ada baris untuk diproses.");

  const kebanyakan = await api("POST", "/supplier/bulk", {
    rows: Array.from({ length: 1001 }, (_, i) => ({ kode: `${kodeUnik("X").slice(0, 16)}${i}`, nama: `Supplier ${i}` })),
  });
  const errBanyak = expectFail(kebanyakan, 422, "VALIDATION_ERROR", "bulk 1001 baris");
  assert.equal(errBanyak.message, "Maksimal 1000 baris per unggahan.");
});

test("TC-SUPPLIER-11 create tanpa kode → kode otomatis SUP-NNN (201), termasuk setelah delete", async () => {
  const r = await api("POST", "/supplier", { nama: `PT Otomatis ${uid("auto")}` });
  const data = expectOk(r, 201, "create supplier tanpa kode");
  assert.match(data.kode, /^SUP-\d{3,}$/, "kode otomatis berpola SUP-NNN");
  assert.equal(data.negara, "Indonesia");
  assert.equal(data.isActive, true);

  // Regresi: setelah satu supplier dihapus, create berikutnya tanpa kode tetap 201
  // (generator kini MAX+1 dengan retry, bukan COUNT(*)+1 yang dulu bentrok → 409).
  expectOk(await api("DELETE", `/supplier/${data.id}`), 200, "hapus supplier otomatis pertama");
  const lagi = await api("POST", "/supplier", { nama: `PT Otomatis Kedua ${uid("auto")}` });
  const dataKedua = expectOk(lagi, 201, "create tanpa kode setelah delete");
  assert.match(dataKedua.kode, /^SUP-\d{3,}$/, "kode otomatis tetap berpola SUP-NNN");
});

test("TC-SUPPLIER-12 bulk dengan baris invalid → kegagalan per baris (batas)", async () => {
  const token = uid("bulkmix");
  const kodeValid = kodeUnik("V");
  const r = await api("POST", "/supplier/bulk", {
    rows: [
      { nama: "" },
      { kode: kodeValid, nama: `Supplier Valid ${token}` },
      { nama: `Supplier Email Salah ${token}`, email: "bukan-email" },
    ],
  });
  const data = expectOk(r, 200, "bulk dengan baris campuran");
  assert.equal(data.success, 1, "hanya satu baris yang sah tersimpan");
  assert.equal(data.failures.length, 2, "dua baris gagal dilaporkan");
  assert.equal(data.failures[0].row, 1);
  assert.equal(data.failures[0].message, "Nama supplier wajib diisi (maksimal 150 karakter).");
  assert.equal(data.failures[1].row, 3);
  assert.equal(data.failures[1].message, "Format email tidak valid.");
});

test("TC-SUPPLIER-13 id non-angka pada GET/PATCH/DELETE ditolak (422, pesan literal)", async () => {
  const hapus = await api("DELETE", "/supplier/abc");
  const errHapus = expectFail(hapus, 422, "VALIDATION_ERROR", "DELETE id non-angka");
  assert.equal(errHapus.message, "ID supplier tidak valid.");

  const patch = await api("PATCH", "/supplier/abc", { nama: "X Y" });
  const errPatch = expectFail(patch, 422, "VALIDATION_ERROR", "PATCH id non-angka");
  assert.equal(errPatch.message, "ID supplier tidak valid.");

  const nol = await api("DELETE", "/supplier/0");
  const errNol = expectFail(nol, 422, "VALIDATION_ERROR", "DELETE id=0");
  assert.equal(errNol.message, "ID supplier tidak valid.");
});

test("TC-SUPPLIER-14 bulk create supplier setelah delete → sukses (generator MAX+1 + retry)", async () => {
  // Regresi gabungan: delete supplier membuat generator lama (COUNT(*)+1)
  // bentrok; kini bulk create sesudahnya harus tetap menyimpan semua baris.
  const awal = expectOk(await api("POST", "/supplier", { nama: `PT Bulk Awal ${uid("blk")}` }), 201, "supplier awal");
  expectOk(await api("DELETE", `/supplier/${awal.id}`), 200, "hapus supplier awal");

  const token = uid("blk2");
  const r = await api("POST", "/supplier/bulk", {
    rows: [
      { nama: `PT Bulk Satu ${token}` },
      { nama: `PT Bulk Dua ${token}`, kota: "Bandung" },
      { nama: `PT Bulk Tiga ${token}`, telepon: "081200000123" },
    ],
  });
  const data = expectOk(r, 200, "bulk create setelah delete");
  assert.equal(data.success, 3, `3 baris tersimpan (dapat ${data.success}, failures: ${JSON.stringify(data.failures)})`);
  assert.equal(data.failures.length, 0, "tidak ada baris gagal");
});

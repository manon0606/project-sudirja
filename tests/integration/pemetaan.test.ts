import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, assert, uid, resetSession } from "./harness.mjs";

/**
 * Integration test: Pemetaan & Ongkir (CRUD + bulk).
 * Memetakan ke kasus TC-ONGKIR-01, 02, 03, 05..10 di docs/TEST_CASES.md + kasus batas tambahan.
 *
 * CATATAN LINGKUNGAN: suite paralel memakai server/DB yang sama — setiap kode &
 * kecamatan dibuat unik dengan `uid(...)` (kedua kolom UNIQUE di DB).
 *
 * CATATAN LINGKUP: TC-ONGKIR-04 (ongkir dipakai otomatis saat pesanan commerce dibuat)
 * dan TC-ONGKIR-10(c) (ongkir 0 untuk kecamatan tak terdaftar pada pengiriman) bersifat
 * lintas fitur (`pesanan` + `pengiriman`) — tidak diuji di sini agar suite ini fokus pada
 * kontrak `/ongkir`; lihat laporan akhir.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

/** Kode ongkir unik & sah: 2-20 karakter (huruf, angka, _ atau -). */
function kodeUnik(prefix = "ONG") {
  return `${prefix}_${uid("k").toUpperCase()}`.slice(0, 20);
}

/** Nama kecamatan unik (maks 100 karakter). */
function kecamatanUnik(prefix = "Kec") {
  return `${prefix} ${uid("kec")}`;
}

/** Baris respons API — hanya field yang dipakai assert (harness mengembalikan JSON tanpa tipe). */
type BarisOngkir = { id?: number; kode: string; kecamatan: string; ongkir: number; isActive: boolean };

before(async () => {


  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);
});

async function balikKeAdmin() {
  await login(ADMIN_USER, ADMIN_PASS);
}

test("TC-ONGKIR-01 daftar pemetaan ongkir dengan search, sort, pagination", async () => {
  const token = uid("ongcari");
  const kodeA = kodeUnik("O");
  const kodeB = kodeUnik("O");
  expectOk(await api("POST", "/ongkir", { kode: kodeA, kecamatan: `${token} Utara`, ongkir: 15000 }), 201, "create ongkir A");
  expectOk(await api("POST", "/ongkir", { kode: kodeB, kecamatan: `${token} Selatan`, ongkir: 20000 }), 201, "create ongkir B");

  const cari = expectOk(await api("GET", `/ongkir?search=${encodeURIComponent(token)}&pageSize=50`), 200, "search by kecamatan");
  assert.ok(cari.items.some((o: BarisOngkir) => o.kode === kodeA), "search kecamatan memuat baris A");
  assert.ok(cari.items.some((o: BarisOngkir) => o.kode === kodeB), "search kecamatan memuat baris B");
  const dto = cari.items[0];
  for (const key of ["id", "kode", "kecamatan", "ongkir", "isActive", "createdAt"]) {
    assert.ok(key in dto, `OngkirDTO memuat field ${key}`);
  }
  assert.ok(cari.pagination && typeof cari.pagination.total === "number", "pagination.total terisi");
  assert.equal(typeof cari.pagination.totalPages, "number", "pagination.totalPages terisi");

  const cariKode = expectOk(await api("GET", `/ongkir?search=${encodeURIComponent(kodeA)}&pageSize=50`), 200, "search by kode");
  assert.ok(cariKode.items.some((o: BarisOngkir) => o.kode === kodeA), "search kode memuat baris A");

  const urut = expectOk(await api("GET", `/ongkir?search=${encodeURIComponent(token)}&sortBy=ongkir&sortOrder=asc&pageSize=50`), 200, "sort ongkir asc");
  const nilai = urut.items.map((o: BarisOngkir) => o.ongkir);
  assert.deepEqual(nilai, [...nilai].sort((a, b) => a - b), "ongkir terurut menaik");
});

test("TC-ONGKIR-02 buat pemetaan ongkir baru (desimal dibulatkan)", async () => {
  const kode = kodeUnik("O");
  const kecamatan = kecamatanUnik("Coblong");
  const r = await api("POST", "/ongkir", { kode, kecamatan, ongkir: 15000 });
  const data = expectOk(r, 201, "create ongkir");
  assert.equal(data.kode, kode);
  assert.equal(data.kecamatan, kecamatan);
  assert.equal(data.ongkir, 15000);
  assert.equal(data.isActive, true);

  const desimal = expectOk(await api("POST", "/ongkir", {
    kode: kodeUnik("O"), kecamatan: kecamatanUnik("Desimal"), ongkir: 15000.6,
  }), 201, "create ongkir desimal");
  assert.equal(desimal.ongkir, 15001, "ongkir desimal dibulatkan (Math.round)");
});

test("TC-ONGKIR-03 detail, update parsial, dan hapus pemetaan", async () => {
  const kode = kodeUnik("O");
  const kecamatan = kecamatanUnik("Asal");
  const dibuat = expectOk(await api("POST", "/ongkir", { kode, kecamatan, ongkir: 12000 }), 201, "create ongkir");
  assert.equal(dibuat.kode, kode);

  const detail = expectOk(await api("GET", `/ongkir/${kode}`), 200, "GET detail ongkir");
  assert.equal(detail.kecamatan, kecamatan);
  assert.equal(detail.ongkir, 12000);

  const kecamatanBaru = kecamatanUnik("Tujuan");
  const diubah = expectOk(await api("PATCH", `/ongkir/${kode}`, { ongkir: 17500, kecamatan: kecamatanBaru }), 200, "PATCH ongkir");
  assert.equal(diubah.ongkir, 17500);
  assert.equal(diubah.kecamatan, kecamatanBaru);
  assert.equal(diubah.kode, kode, "kode tidak berubah");
  assert.equal(diubah.isActive, true, "isActive tetap");

  const hapus = expectOk(await api("DELETE", `/ongkir/${kode}`), 200, "DELETE ongkir");
  assert.equal(hapus.message, "Data ongkir berhasil dihapus.");
  expectFail(await api("GET", `/ongkir/${kode}`), 404, "NOT_FOUND", "GET ongkir setelah dihapus");
});

test("TC-ONGKIR-04 ongkir 0 diperbolehkan (batas bawah, tanpa minimum)", async () => {
  const data = expectOk(await api("POST", "/ongkir", {
    kode: kodeUnik("O"), kecamatan: kecamatanUnik("Nol"), ongkir: 0,
  }), 201, "create ongkir dengan ongkir 0");
  assert.equal(data.ongkir, 0, "ongkir 0 diterima");
  assert.equal(data.isActive, true);
});

test("TC-ONGKIR-05 bulk create ongkir", async () => {
  const token = uid("bulkong");
  const kodeA = kodeUnik("B");
  const kodeB = kodeUnik("B");
  const r = await api("POST", "/ongkir/bulk", {
    rows: [
      { kode: kodeA, kecamatan: `${token} A`, ongkir: 10000, isActive: false },
      { kode: kodeB, kecamatan: `${token} B`, ongkir: 20000 },
    ],
  });
  const data = expectOk(r, 200, "bulk create ongkir");
  assert.equal(data.success, 2, "dua baris sukses");
  assert.deepEqual(data.failures, [], "tidak ada kegagalan");

  const cari = expectOk(await api("GET", `/ongkir?search=${encodeURIComponent(token)}&pageSize=50`), 200, "cari hasil bulk");
  const a = cari.items.find((o: BarisOngkir) => o.kode === kodeA);
  const b = cari.items.find((o: BarisOngkir) => o.kode === kodeB);
  assert.ok(a, "baris A tersimpan");
  assert.equal(a.isActive, false, "isActive:false pada bulk dihormati");
  assert.ok(b, "baris B tersimpan");
  assert.equal(b.isActive, true, "isActive default true");
  assert.equal(b.ongkir, 20000);
});

test("TC-ONGKIR-06 tanpa sesi ditolak (401)", async () => {
  const kode = kodeUnik("O");
  expectOk(await api("POST", "/ongkir", { kode, kecamatan: kecamatanUnik("Sesi"), ongkir: 1000 }), 201, "create ongkir utk uji sesi");
  resetSession();
  const cek = async (method: string, path: string, body?: unknown) => expectFail(await api(method, path, body), 401, "UNAUTHORIZED", `${method} ${path} tanpa sesi`);
  await cek("GET", "/ongkir");
  await cek("POST", "/ongkir", { kode: kodeUnik("O"), kecamatan: kecamatanUnik("Sesi"), ongkir: 1 });
  await cek("GET", `/ongkir/${kode}`);
  await cek("PATCH", `/ongkir/${kode}`, { ongkir: 2000 });
  await cek("DELETE", `/ongkir/${kode}`);
  await cek("POST", "/ongkir/bulk", { rows: [{ kode: kodeUnik("O"), kecamatan: kecamatanUnik("Sesi"), ongkir: 1 }] });
  assert.equal((await api("GET", "/ongkir")).json?.error?.message, "Sesi tidak valid atau sudah berakhir.");
  await balikKeAdmin();
});

test("TC-ONGKIR-07 validasi field ongkir ditolak dengan pesan literal", async () => {
  const r = await api("POST", "/ongkir", { kode: "a", kecamatan: "", ongkir: -1 });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "validasi field ongkir");
  assert.equal(err.message, "Data ongkir tidak valid.");
  assert.equal(err.details?.kode, "Kode 2-20 karakter (huruf, angka, _ atau -).");
  assert.equal(err.details?.kecamatan, "Nama kecamatan wajib diisi (maksimal 100 karakter).");
  assert.equal(err.details?.ongkir, "Ongkir wajib angka >= 0.");

  // Non-angka, field yang hilang (undefined), dan null semuanya ditolak dengan
  // pesan literal (dulu `Number(null) === 0` sehingga null diterima sebagai 0).
  for (const ongkir of ["abc", undefined, null, ""]) {
    const salah = await api("POST", "/ongkir", { kode: kodeUnik("O"), kecamatan: kecamatanUnik("Salah"), ongkir });
    const errSalah = expectFail(salah, 422, "VALIDATION_ERROR", `ongkir=${JSON.stringify(ongkir)}`);
    assert.equal(errSalah.details?.ongkir, "Ongkir wajib angka >= 0.");
  }
});

test("TC-ONGKIR-13 PATCH ongkir null ditolak (422, pesan literal)", async () => {
  const kode = kodeUnik("O");
  expectOk(await api("POST", "/ongkir", { kode, kecamatan: kecamatanUnik("PatchNull"), ongkir: 5000 }), 201, "create ongkir");
  const r = await api("PATCH", `/ongkir/${kode}`, { ongkir: null });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "PATCH ongkir null");
  assert.equal(err.details?.ongkir, "Ongkir wajib angka >= 0.");
});

test("TC-ONGKIR-08 kecamatan & kode duplikat ditolak (409)", async () => {
  const kode = kodeUnik("O");
  const kecamatan = kecamatanUnik("Dobel");
  expectOk(await api("POST", "/ongkir", { kode, kecamatan, ongkir: 5000 }), 201, "create ongkir pertama");

  const dupKecamatan = await api("POST", "/ongkir", { kode: kodeUnik("O"), kecamatan, ongkir: 6000 });
  const errKecamatan = expectFail(dupKecamatan, 409, "DUPLICATE_KECAMATAN", "kecamatan duplikat");
  assert.equal(errKecamatan.message, "Kecamatan sudah terdaftar.");

  const dupKode = await api("POST", "/ongkir", { kode, kecamatan: kecamatanUnik("Lain"), ongkir: 7000 });
  const errKode = expectFail(dupKode, 409, "DUPLICATE_CODE", "kode duplikat");
  assert.equal(errKode.message, "Kode atau kecamatan sudah digunakan.");
});

test("TC-ONGKIR-09 update ke kecamatan terpakai ditolak; kode tidak ditemukan", async () => {
  const kodeA = kodeUnik("A");
  const kodeB = kodeUnik("B");
  const kecA = kecamatanUnik("Dipakai");
  const kecB = kecamatanUnik("MilikSendiri");
  expectOk(await api("POST", "/ongkir", { kode: kodeA, kecamatan: kecA, ongkir: 1000 }), 201, "create ongkir A");
  expectOk(await api("POST", "/ongkir", { kode: kodeB, kecamatan: kecB, ongkir: 2000 }), 201, "create ongkir B");

  const bentrok = await api("PATCH", `/ongkir/${kodeB}`, { kecamatan: kecA });
  const err = expectFail(bentrok, 409, "DUPLICATE_KECAMATAN", "update ke kecamatan yang sudah dipakai");
  assert.equal(err.message, "Kecamatan sudah terdaftar.");

  // Mengirim kecamatan milik baris sendiri bukan duplikat (excludeKode bekerja).
  const sendiri = expectOk(await api("PATCH", `/ongkir/${kodeB}`, { kecamatan: kecB }), 200, "update ke kecamatan sendiri");
  assert.equal(sendiri.kecamatan, kecB, "kecamatan sendiri tetap diterima");

  const takAda = "ONG_TIDAKADA";
  expectFail(await api("GET", `/ongkir/${takAda}`), 404, "NOT_FOUND", "GET kode tak ada");
  expectFail(await api("PATCH", `/ongkir/${takAda}`, { ongkir: 1000 }), 404, "NOT_FOUND", "PATCH kode tak ada");
  const hapus = await api("DELETE", `/ongkir/${takAda}`);
  const errHapus = expectFail(hapus, 404, "NOT_FOUND", "DELETE kode tak ada");
  assert.equal(errHapus.message, "Data ongkir tidak ditemukan.");
});

test("TC-ONGKIR-10 bulk edge: rows kosong & lebih dari 1000 baris ditolak", async () => {
  const kosong = await api("POST", "/ongkir/bulk", { rows: [] });
  const errKosong = expectFail(kosong, 422, "VALIDATION_ERROR", "bulk rows kosong");
  assert.equal(errKosong.message, "Tidak ada baris untuk diproses.");

  const bukanArray = await api("POST", "/ongkir/bulk", { rows: "bukan-array" });
  const errBukan = expectFail(bukanArray, 422, "VALIDATION_ERROR", "bulk rows bukan array");
  assert.equal(errBukan.message, "Tidak ada baris untuk diproses.");

  const kebanyakan = await api("POST", "/ongkir/bulk", {
    rows: Array.from({ length: 1001 }, (_, i) => ({ kode: `${kodeUnik("Y").slice(0, 15)}${i}`, kecamatan: `Kecamatan ${uid("b")}-${i}`, ongkir: 1 })),
  });
  const errBanyak = expectFail(kebanyakan, 422, "VALIDATION_ERROR", "bulk 1001 baris");
  assert.equal(errBanyak.message, "Maksimal 1000 baris per unggahan.");
});

test("TC-ONGKIR-11 batas panjang kode: 20 karakter diterima, 21 ditolak", async () => {
  const kode20 = `${uid("batas").toUpperCase()}${"X".repeat(20)}`.slice(0, 20);
  assert.equal(kode20.length, 20, "kode uji tepat 20 karakter");
  const ok20 = expectOk(await api("POST", "/ongkir", { kode: kode20, kecamatan: kecamatanUnik("DuaPuluh"), ongkir: 100 }), 201, "kode 20 karakter (batas atas)");
  assert.equal(ok20.kode, kode20);

  const kode21 = `${kode20}X`;
  const lewat = await api("POST", "/ongkir", { kode: kode21, kecamatan: kecamatanUnik("DuaSatu"), ongkir: 100 });
  const err = expectFail(lewat, 422, "VALIDATION_ERROR", "kode 21 karakter (lewat batas)");
  assert.equal(err.details?.kode, "Kode 2-20 karakter (huruf, angka, _ atau -).");
});

test("TC-ONGKIR-12 ongkir desimal negatif & non-angka pada update ditolak (batas)", async () => {
  const kode = kodeUnik("O");
  expectOk(await api("POST", "/ongkir", { kode, kecamatan: kecamatanUnik("Batas"), ongkir: 1000 }), 201, "create ongkir");
  for (const ongkir of [-5, "abc"]) {
    const r = await api("PATCH", `/ongkir/${kode}`, { ongkir });
    const err = expectFail(r, 422, "VALIDATION_ERROR", `PATCH ongkir=${ongkir}`);
    assert.equal(err.message, "Data ongkir tidak valid.");
    assert.equal(err.details?.ongkir, "Ongkir wajib angka >= 0.");
  }
  const bulat = expectOk(await api("PATCH", `/ongkir/${kode}`, { ongkir: 1500.4 }), 200, "PATCH ongkir desimal");
  assert.equal(bulat.ongkir, 1500, "ongkir desimal dibulatkan ke bawah untuk .4");
});

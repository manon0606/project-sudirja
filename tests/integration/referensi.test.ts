import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, assert, uid } from "./harness.mjs";

/**
 * Integration test: Referensi produk (Satuan, Merk, Kategori).
 * Memetakan ke kasus TC-REFERENSI-*.
 *
 * Catatan kontrak (dari kode route/service):
 *  - kode DIGENERATE server (SAT-001 / MRK-001 / KAT-001) — `kode` di body diabaikan.
 *  - nama duplikat → 409 DUPLICATE_NAME ("Nama satuan sudah ada.").
 *  - hapus referensi yang masih dipakai → 409 IN_USE.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);
});

/** Buat referensi; retry 409 hanya untuk balapan generator kode antar suite paralel. */
async function buatRef(jenis: string, body: unknown) {
  for (let i = 0; i < 3; i++) {
    const r = await api("POST", `/products/${jenis}`, body);
    if (r.status !== 409) return r;
  }
  return api("POST", `/products/${jenis}`, body);
}

const REF = {
  satuan: () => ({ nama: `Satuan ${uid("st")}`, jumlahUnit: 1 }),
  merk: () => ({ nama: `Merk ${uid("mk")}` }),
  kategori: () => ({ nama: `Kategori ${uid("kt")}` }),
};

test("TC-REFERENSI-01 create satuan valid (201, kode otomatis SAT-NNN)", async () => {
  const r = await buatRef("satuan", { nama: `Satuan ${uid("st")}`, jumlahUnit: 12 });
  const data = expectOk(r, 201, "create satuan");
  assert.match(data.kode, /^SAT-\d{3,}$/, "kode satuan berformat SAT-NNN");
  assert.equal(data.jumlahUnit, 12);
  assert.equal(data.isActive, true);
  assert.ok(data.createdAt, "createdAt terisi");
});

test("TC-REFERENSI-02 create merk valid (201, kode otomatis MRK-NNN)", async () => {
  const r = await buatRef("merk", { nama: `Merk ${uid("mk")}` });
  const data = expectOk(r, 201, "create merk");
  assert.match(data.kode, /^MRK-\d{3,}$/, "kode merk berformat MRK-NNN");
  assert.equal(data.isActive, true);
});

test("TC-REFERENSI-03 create kategori valid (201, kode otomatis KAT-NNN)", async () => {
  const r = await buatRef("kategori", { nama: `Kategori ${uid("kt")}` });
  const data = expectOk(r, 201, "create kategori");
  assert.match(data.kode, /^KAT-\d{3,}$/, "kode kategori berformat KAT-NNN");
  assert.equal(data.isActive, true);
});

test("TC-REFERENSI-04 list satuan/merk/kategori memuat data + pagination", async () => {
  for (const jenis of ["satuan", "merk", "kategori"]) {
    const data = expectOk(await api("GET", `/products/${jenis}?pageSize=100`), 200, `list ${jenis}`);
    assert.ok(Array.isArray(data.items), `${jenis}: items berupa array`);
    assert.ok(data.items.length >= 1, `${jenis}: minimal 1 entri`);
    assert.ok(data.pagination, `${jenis}: ada objek pagination`);
    assert.equal(typeof data.pagination.total, "number", `${jenis}: pagination.total angka`);
  }
});

test("TC-REFERENSI-05 update satuan (PATCH [kode]) mengubah nama & jumlahUnit", async () => {
  const created = expectOk(await buatRef("satuan", REF.satuan()), 201, "buat satuan");
  const namaBaru = `Satuan Baru ${uid("st")}`;
  const r = await api("PATCH", `/products/satuan/${created.kode}`, { nama: namaBaru, jumlahUnit: 5, isActive: false });
  const data = expectOk(r, 200, "update satuan");
  assert.equal(data.nama, namaBaru);
  assert.equal(data.jumlahUnit, 5);
  assert.equal(data.isActive, false);
});

test("TC-REFERENSI-06 update merk & kategori (PATCH [kode])", async () => {
  const merk = expectOk(await buatRef("merk", REF.merk()), 201, "buat merk");
  const namaMerkBaru = `Merk Baru ${uid("mk")}`;
  const rMerk = expectOk(await api("PATCH", `/products/merk/${merk.kode}`, { nama: namaMerkBaru }), 200, "update merk");
  assert.equal(rMerk.nama, namaMerkBaru);

  const kategori = expectOk(await buatRef("kategori", REF.kategori()), 201, "buat kategori");
  const namaKatBaru = `Kategori Baru ${uid("kt")}`;
  const rKat = expectOk(await api("PATCH", `/products/kategori/${kategori.kode}`, { nama: namaKatBaru }), 200, "update kategori");
  assert.equal(rKat.nama, namaKatBaru);
});

test("TC-REFERENSI-07 hapus referensi yang tidak dipakai (200 + GET 404)", async () => {
  for (const [jenis, kode] of [
    ["satuan", expectOk(await buatRef("satuan", REF.satuan()), 201, "buat satuan").kode],
    ["merk", expectOk(await buatRef("merk", REF.merk()), 201, "buat merk").kode],
    ["kategori", expectOk(await buatRef("kategori", REF.kategori()), 201, "buat kategori").kode],
  ]) {
    const r = await api("DELETE", `/products/${jenis}/${kode}`);
    const data = expectOk(r, 200, `hapus ${jenis} ${kode}`);
    assert.match(data.message, /berhasil dihapus\./, "pesan hapus memuat 'berhasil dihapus.'");
    const list = expectOk(await api("GET", `/products/${jenis}?pageSize=100`), 200, `list ${jenis} sesudah hapus`);
    assert.ok(!list.items.some((x: { kode: string }) => x.kode === kode), `${jenis} ${kode} tidak lagi di list`);
  }
});

test("TC-REFERENSI-08 tanpa sesi ditolak (401) untuk GET & POST", async () => {
  resetSession();
  expectFail(await api("GET", "/products/satuan"), 401, "UNAUTHORIZED", "list satuan tanpa sesi");
  expectFail(await api("POST", "/products/merk", { nama: "Tanpa Sesi" }), 401, "UNAUTHORIZED", "create merk tanpa sesi");
  expectFail(await api("PATCH", "/products/kategori/KAT-001", { nama: "x" }), 401, "UNAUTHORIZED", "update kategori tanpa sesi");
  expectFail(await api("DELETE", "/products/satuan/SAT-001"), 401, "UNAUTHORIZED", "hapus satuan tanpa sesi");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-REFERENSI-09 nama kosong ditolak dengan pesan literal (422)", async () => {
  const r = await api("POST", "/products/satuan", { nama: "   ", jumlahUnit: 1 });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "nama satuan kosong");
  assert.equal(err.message, "Data satuan tidak valid.");
  assert.equal(err.details?.nama, "Nama wajib diisi (maks 100 karakter).", "detail pesan nama");
});

test("TC-REFERENSI-10 hapus kode yang tidak ada ditolak (404)", async () => {
  const kode = `ZZZ-${uid("no")}`;
  const r = await api("DELETE", `/products/satuan/${kode}`);
  const err = expectFail(r, 404, "NOT_FOUND", "hapus satuan tak ada");
  assert.equal(err.message, `Satuan ${kode} tidak ditemukan.`);
  expectFail(await api("DELETE", `/products/merk/${kode}`), 404, "NOT_FOUND", "hapus merk tak ada");
  expectFail(await api("DELETE", `/products/kategori/${kode}`), 404, "NOT_FOUND", "hapus kategori tak ada");
});

test("TC-REFERENSI-11 nama duplikat ditolak (409 DUPLICATE_NAME, pesan literal)", async () => {
  const nama = `Satuan Duplikat ${uid("dup")}`;
  expectOk(await buatRef("satuan", { nama, jumlahUnit: 1 }), 201, "create pertama");
  const lagi = await api("POST", "/products/satuan", { nama, jumlahUnit: 1 });
  const err = expectFail(lagi, 409, "DUPLICATE_NAME", "nama satuan duplikat");
  assert.equal(err.message, "Nama satuan sudah ada.");

  const namaMerk = `Merk Duplikat ${uid("dup")}`;
  expectOk(await buatRef("merk", { nama: namaMerk }), 201, "create merk pertama");
  const lagiMerk = await api("POST", "/products/merk", { nama: namaMerk });
  const errMerk = expectFail(lagiMerk, 409, "DUPLICATE_NAME", "nama merk duplikat");
  assert.equal(errMerk.message, "Nama merk sudah ada.");
});

test("TC-REFERENSI-12 kode di body diabaikan (kode selalu hasil generator server)", async () => {
  const r = await buatRef("satuan", { nama: `Satuan Kode Bebas ${uid("sk")}`, kode: "SAT-999", jumlahUnit: 1 });
  const data = expectOk(r, 201, "create dengan kode manual");
  assert.notEqual(data.kode, "SAT-999", "kode dari body tidak dipakai");
  assert.match(data.kode, /^SAT-\d{3,}$/, "kode tetap hasil generator");
});

test("TC-REFERENSI-13 batas panjang nama 100 karakter diterima, 101 ditolak (batas)", async () => {
  // Nama harus unik antar run DAN tepat 100 karakter: awalan uid + padding, dipotong 100.
  const dasar = uid("bts");
  const nama100 = `S${dasar}${"x".repeat(120)}`.slice(0, 100);
  assert.equal(nama100.length, 100, "prasyarat uji: nama tepat 100 karakter");
  const okR = await buatRef("satuan", { nama: nama100, jumlahUnit: 1 });
  expectOk(okR, 201, "nama tepat 100 karakter");
  const nama101 = `${nama100}y`;
  const errR = await api("POST", "/products/satuan", { nama: nama101, jumlahUnit: 1 });
  const err = expectFail(errR, 422, "VALIDATION_ERROR", "nama 101 karakter");
  assert.equal(err.details?.nama, "Nama wajib diisi (maks 100 karakter).");
});

test("TC-REFERENSI-14 jumlahUnit tidak valid ditolak (422) dan PATCH kode tak ada 404", async () => {
  for (const jumlahUnit of [0, -3, 1.5, "abc"]) {
    const r = await api("POST", "/products/satuan", { nama: `Satuan Unit ${uid("ju")}`, jumlahUnit });
    const err = expectFail(r, 422, "VALIDATION_ERROR", `jumlahUnit ${jumlahUnit}`);
    assert.equal(err.details?.jumlahUnit, "Jumlah unit wajib angka bulat >= 1.");
  }
  const kode = `ZZZ-${uid("no")}`;
  const r = await api("PATCH", `/products/satuan/${kode}`, { nama: "Apa Saja" });
  const err = expectFail(r, 404, "NOT_FOUND", "update satuan tak ada");
  assert.equal(err.message, `Satuan ${kode} tidak ditemukan.`);
});

test("TC-REFERENSI-15 create referensi paralel (nama unik) → semua 201 tanpa 409 palsu", async () => {
  // Regresi balapan generator kode SAT-/MRK-/KAT-: dulu tabrakan KODE antar
  // request bersamaan dijawab 409 "Nama satuan sudah ada." padahal nama berbeda.
  // Service kini retry atas tabrakan kode → semuanya harus 201.
  for (const [jenis, prefix] of [["satuan", "SAT"], ["merk", "MRK"], ["kategori", "KAT"]] as const) {
    const hasil = await Promise.all(
      Array.from({ length: 6 }, (_, i) => api("POST", `/products/${jenis}`, { nama: `${jenis} paralel ${i} ${uid("par")}`, ...(jenis === "satuan" ? { jumlahUnit: 1 } : {}) })),
    );
    hasil.forEach((r, i) => {
      assert.equal(r.status, 201, `${jenis} paralel #${i + 1} harus 201, dapat ${r.status} :: ${JSON.stringify(r.json?.error ?? "")}`);
      assert.match(r.json?.data?.kode ?? "", new RegExp(`^${prefix}-\\d{3,}$`), `${jenis} paralel #${i + 1} format kode`);
    });
  }
});

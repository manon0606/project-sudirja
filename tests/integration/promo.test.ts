import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, assert, uid } from "./harness.mjs";

/**
 * Integration test: Promo (`/promo` CRUD + `GET /promo/validate`).
 * Memetakan ke kasus TC-PROMO-*.
 *
 * Catatan kontrak (dari kode route/service):
 *  - Kode unik → 409 DUPLICATE_CODE "Kode promo sudah digunakan."
 *  - `GET /promo/validate` SELALU 200 dengan `{ valid, message, promo? }` untuk
 *    kasus bisnis (kode tak ada, kedaluwarsa, kuota habis, min belanja) — bukan error.
 *  - Urutan tanggal (berakhir sebelum mulai) kini divalidasi → 422 (TC-PROMO-12);
 *    kode promo > 50 karakter juga 422 "Kode promo maksimal 50 karakter." (TC-PROMO-14).
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);
});

function kodeUnik(prefix = "PRM") {
  return uid(prefix).toUpperCase();
}

function tanggal(offsetHari: number) {
  return new Date(Date.now() + offsetHari * 86400000).toISOString();
}

function payloadPromo(overrides: { kode?: string } & Record<string, unknown> = {}) {
  const kode = overrides.kode ?? kodeUnik();
  return {
    kode,
    nama: `Promo Uji ${kode}`,
    tipe: "Diskon Nominal",
    deskripsi: "Dibuat oleh integration test",
    nilaiDiskon: 5000,
    minimalBelanja: 0,
    tanggalMulai: tanggal(-1),
    tanggalBerakhir: tanggal(1),
    batasKuota: 100,
    isActive: true,
    ...overrides,
  };
}

async function buatPromo(overrides = {}) {
  const body = payloadPromo(overrides);
  const r = await api("POST", "/promo", body);
  return { body, r };
}

test("TC-PROMO-01 create promo Diskon Nominal valid (201, DTO lengkap)", async () => {
  const { body, r } = await buatPromo({ nilaiDiskon: 7500, minimalBelanja: 20000, batasKuota: 50 });
  const data = expectOk(r, 201, "create promo");
  assert.ok(Number.isInteger(data.id) && data.id > 0, "id promo terisi");
  assert.equal(data.kode, body.kode);
  assert.equal(data.nama, body.nama);
  assert.equal(data.tipe, "Diskon Nominal");
  assert.equal(data.nilaiDiskon, 7500);
  assert.equal(data.minimalBelanja, 20000);
  assert.equal(data.batasKuota, 50);
  assert.equal(data.jumlahDigunakan, 0);
  assert.equal(data.isActive, true);
  assert.ok(data.tanggalMulai && data.tanggalBerakhir, "tanggal terisi");
});

test("TC-PROMO-02 create promo Diskon % dan Diskon Ongkir valid (201)", async () => {
  for (const tipe of ["Diskon %", "Diskon Ongkir"]) {
    const { r } = await buatPromo({ tipe, nilaiDiskon: tipe === "Diskon %" ? 10 : 3000 });
    const data = expectOk(r, 201, `create promo ${tipe}`);
    assert.equal(data.tipe, tipe);
    assert.equal(data.nilaiDiskon, tipe === "Diskon %" ? 10 : 3000);
  }
});

test("TC-PROMO-03 list + filter tipe + search + pagination", async () => {
  const { body } = await buatPromo({ tipe: "Diskon %", nama: `Promo Cari ${uid("src")}` });
  const bySearch = expectOk(await api("GET", `/promo?search=${body.kode}&page=1&pageSize=10`), 200, "list search");
  assert.ok(bySearch.items.some((x: { kode: string }) => x.kode === body.kode), "promo ditemukan lewat search kode");
  assert.equal(bySearch.pagination.page, 1);
  assert.equal(bySearch.pagination.pageSize, 10);
  assert.ok(bySearch.pagination.total >= 1, "pagination.total >= 1");

  const byTipe = expectOk(await api("GET", "/promo?tipe=Diskon%20%&pageSize=100"), 200, "list filter tipe");
  assert.ok(byTipe.items.length >= 1, "ada promo bertipe Diskon %");
  assert.ok(byTipe.items.every((x: { tipe: string }) => x.tipe === "Diskon %"), "semua hasil sesuai filter tipe");
});

test("TC-PROMO-04 update promo (PATCH [id]) mengubah nama & nilaiDiskon", async () => {
  const { body } = await buatPromo();
  const list = expectOk(await api("GET", `/promo?search=${body.kode}`), 200, "cari promo");
  const id = list.items[0].id;
  const r = await api("PATCH", `/promo/${id}`, { nama: `Promo Diubah ${body.kode}`, nilaiDiskon: 12345 });
  const data = expectOk(r, 200, "update promo");
  assert.equal(data.nama, `Promo Diubah ${body.kode}`);
  assert.equal(data.nilaiDiskon, 12345);
});

test("TC-PROMO-05 detail [id] cocok + id non-angka ditolak (422)", async () => {
  const { body } = await buatPromo();
  const list = expectOk(await api("GET", `/promo?search=${body.kode}`), 200, "cari promo");
  const id = list.items[0].id;
  const detail = expectOk(await api("GET", `/promo/${id}`), 200, "detail promo");
  assert.equal(detail.kode, body.kode);
  const salah = expectFail(await api("GET", "/promo/bukan-angka"), 422, "VALIDATION_ERROR", "id non-angka");
  assert.equal(salah.message, "ID promo tidak valid.");
});

test("TC-PROMO-06 hapus promo (200, pesan literal) lalu detail & delete ulang 404", async () => {
  const { body } = await buatPromo();
  const list = expectOk(await api("GET", `/promo?search=${body.kode}`), 200, "cari promo");
  const id = list.items[0].id;
  const del = await api("DELETE", `/promo/${id}`);
  const data = expectOk(del, 200, "hapus promo");
  assert.equal(data.message, "Promo berhasil dihapus.");
  expectFail(await api("GET", `/promo/${id}`), 404, "NOT_FOUND", "detail sesudah hapus");
  const lagi = expectFail(await api("DELETE", `/promo/${id}`), 404, "NOT_FOUND", "hapus ulang");
  assert.equal(lagi.message, "Promo tidak ditemukan.");
});

test("TC-PROMO-07 tanpa sesi ditolak (401) untuk GET/POST/validate", async () => {
  resetSession();
  const list = expectFail(await api("GET", "/promo"), 401, "UNAUTHORIZED", "list tanpa sesi");
  assert.equal(list.message, "Sesi tidak valid atau API key POS tidak sah.");
  const create = expectFail(await api("POST", "/promo", payloadPromo()), 401, "UNAUTHORIZED", "create tanpa sesi");
  assert.equal(create.message, "Sesi tidak valid atau sudah berakhir.");
  const validate = expectFail(await api("GET", "/promo/validate?kode=X&subtotal=100"), 401, "UNAUTHORIZED", "validate tanpa sesi");
  assert.equal(validate.message, "Sesi tidak valid atau sudah berakhir.");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-PROMO-08 kode duplikat ditolak (409 DUPLICATE_CODE, pesan literal)", async () => {
  const { body } = await buatPromo();
  const lagi = await api("POST", "/promo", payloadPromo({ kode: body.kode }));
  const err = expectFail(lagi, 409, "DUPLICATE_CODE", "kode duplikat");
  assert.equal(err.message, "Kode promo sudah digunakan.");
});

test("TC-PROMO-09 tipe tidak dikenal ditolak (422, pesan literal)", async () => {
  const r = await api("POST", "/promo", payloadPromo({ tipe: "Diskon Ajaib" }));
  const err = expectFail(r, 422, "VALIDATION_ERROR", "tipe tidak valid");
  assert.equal(err.message, "Data promo tidak valid.");
  assert.equal(err.details?.tipe, "Tipe promo tidak valid.");
});

test("TC-PROMO-10 kode tidak sah & nama kosong ditolak (422, pesan literal)", async () => {
  for (const kode of ["A", "kode spasi!", ""]) {
    const r = await api("POST", "/promo", payloadPromo({ kode }));
    const err = expectFail(r, 422, "VALIDATION_ERROR", `kode ${JSON.stringify(kode)}`);
    assert.equal(err.details?.kode, "Kode 2-50 karakter (huruf, angka, _ atau -).");
  }
  const rNama = await api("POST", "/promo", payloadPromo({ nama: "   " }));
  const errNama = expectFail(rNama, 422, "VALIDATION_ERROR", "nama kosong");
  assert.equal(errNama.details?.nama, "Nama wajib diisi (maksimal 200 karakter).");
});

test("TC-PROMO-11 tanggal tidak valid ditolak (422, pesan literal)", async () => {
  const r = await api("POST", "/promo", payloadPromo({ tanggalMulai: "31-12-2026" }));
  const err = expectFail(r, 422, "VALIDATION_ERROR", "tanggalMulai tidak valid");
  assert.equal(err.details?.tanggalMulai, "Tanggal tidak valid.");
  const r2 = await api("POST", "/promo", payloadPromo({ tanggalBerakhir: "bukan tanggal" }));
  const err2 = expectFail(r2, 422, "VALIDATION_ERROR", "tanggalBerakhir tidak valid");
  assert.equal(err2.details?.tanggalBerakhir, "Tanggal tidak valid.");
});

test("TC-PROMO-12 tanggal berakhir sebelum mulai ditolak (422, pesan literal)", async () => {
  const r = await api("POST", "/promo", payloadPromo({ tanggalMulai: tanggal(5), tanggalBerakhir: tanggal(-5) }));
  const err = expectFail(r, 422, "VALIDATION_ERROR", "berakhir sebelum mulai");
  assert.equal(err.message, "Data promo tidak valid.");
  assert.equal(err.details?.tanggalBerakhir, "Tanggal berakhir tidak boleh sebelum tanggal mulai.");
});

test("TC-PROMO-14 kode lebih dari 50 karakter ditolak (422, pesan literal)", async () => {
  const r = await api("POST", "/promo", payloadPromo({ kode: "K".repeat(51) }));
  const err = expectFail(r, 422, "VALIDATION_ERROR", "kode 51 karakter");
  assert.equal(err.details?.kode, "Kode promo maksimal 50 karakter.");
});

test("TC-PROMO-15 PATCH urutan tanggal terbalik ditolak (422) & id non-angka ditolak (422)", async () => {
  const { body } = await buatPromo();
  const list = expectOk(await api("GET", `/promo?search=${body.kode}`), 200, "cari promo");
  const id = list.items[0].id;
  // PATCH hanya tanggalBerakhir yang lebih awal dari tanggalMulai tersimpan → 422.
  const terbalik = await api("PATCH", `/promo/${id}`, { tanggalBerakhir: tanggal(-3650) });
  const err = expectFail(terbalik, 422, "VALIDATION_ERROR", "PATCH tanggal terbalik");
  assert.equal(err.details?.tanggalBerakhir, "Tanggal berakhir tidak boleh sebelum tanggal mulai.");

  for (const salah of ["bukan-angka", "0", "-2"]) {
    const errGet = expectFail(await api("GET", `/promo/${salah}`), 422, "VALIDATION_ERROR", `GET id=${salah}`);
    assert.equal(errGet.message, "ID promo tidak valid.");
    const errPatch = expectFail(await api("PATCH", `/promo/${salah}`, { nama: "X Y" }), 422, "VALIDATION_ERROR", `PATCH id=${salah}`);
    assert.equal(errPatch.message, "ID promo tidak valid.");
    const errHapus = expectFail(await api("DELETE", `/promo/${salah}`), 422, "VALIDATION_ERROR", `DELETE id=${salah}`);
    assert.equal(errHapus.message, "ID promo tidak valid.");
  }
});

test("TC-PROMO-13 validate voucher: valid (nominal & persen), tak ada, min belanja", async () => {
  const nominal = (await buatPromo({ nilaiDiskon: 7500, minimalBelanja: 0 })).body;
  const v1 = expectOk(await api("GET", `/promo/validate?kode=${nominal.kode}&subtotal=100000`), 200, "validate nominal");
  assert.equal(v1.valid, true);
  assert.equal(v1.message, "Voucher berlaku.");
  assert.equal(v1.promo.diskonAmount, 7500, "diskon nominal flat");

  const persen = (await buatPromo({ tipe: "Diskon %", nilaiDiskon: 10, minimalBelanja: 0 })).body;
  const v2 = expectOk(await api("GET", `/promo/validate?kode=${persen.kode}&subtotal=100000`), 200, "validate persen");
  assert.equal(v2.valid, true);
  assert.equal(v2.promo.diskonAmount, 10000, "diskon 10% dari 100.000 = 10.000");

  const hilang = expectOk(await api("GET", `/promo/validate?kode=${kodeUnik("NOPE")}&subtotal=100000`), 200, "validate kode tak ada");
  assert.equal(hilang.valid, false, "kode tak ada → valid:false (bukan error)");
  assert.equal(hilang.message, "Kode voucher tidak ditemukan.");

  const minBelanja = (await buatPromo({ nilaiDiskon: 5000, minimalBelanja: 50000 })).body;
  const v3 = expectOk(await api("GET", `/promo/validate?kode=${minBelanja.kode}&subtotal=10000`), 200, "validate kurang min belanja");
  assert.equal(v3.valid, false);
  assert.equal(v3.message, "Minimal belanja Rp 50.000 untuk memakai voucher ini.");
});

test("TC-PROMO-14 validate: subtotal negatif 422; subtotal 0 200; voucher kedaluwarsa/belum berlaku", async () => {
  const { body } = await buatPromo({ nilaiDiskon: 5000, minimalBelanja: 0 });
  const neg = expectFail(await api("GET", `/promo/validate?kode=${body.kode}&subtotal=-100`), 422, "VALIDATION_ERROR", "subtotal negatif");
  assert.equal(neg.message, "Subtotal tidak valid.");

  const nol = expectOk(await api("GET", `/promo/validate?kode=${body.kode}&subtotal=0`), 200, "subtotal 0 diproses (perilaku nyata)");
  assert.equal(typeof nol.valid, "boolean", "tetap 200 dengan hasil validasi");

  const kadaluarsa = (await buatPromo({ tanggalMulai: tanggal(-10), tanggalBerakhir: tanggal(-2) })).body;
  const vKad = expectOk(await api("GET", `/promo/validate?kode=${kadaluarsa.kode}&subtotal=100000`), 200, "validate kedaluwarsa");
  assert.equal(vKad.valid, false);
  assert.equal(vKad.message, "Voucher sudah kedaluwarsa.");

  const belum = (await buatPromo({ tanggalMulai: tanggal(5), tanggalBerakhir: tanggal(10) })).body;
  const vBelum = expectOk(await api("GET", `/promo/validate?kode=${belum.kode}&subtotal=100000`), 200, "validate belum berlaku");
  assert.equal(vBelum.valid, false);
  assert.equal(vBelum.message, "Voucher belum berlaku.");
});

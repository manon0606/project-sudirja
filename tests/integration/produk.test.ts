import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, assert, uid } from "./harness.mjs";

/**
 * Integration test: Produk (`/products/produk`, `[sku]`, `/bulk`).
 * Memetakan ke kasus TC-PRODUK-*.
 *
 * Catatan kontrak (dari kode route/service):
 *  - POST create → 201 dengan `{ message }` (bukan DTO); detail diambil via GET [sku].
 *  - harga satuan: aturan nyata "Harga wajib angka >= 0." → harga 0 DITERIMA,
 *    hanya negatif/non-angka yang 422 (perilaku nyata, dicatat di laporan).
 *  - GET list mengizinkan sesi admin ATAU API key POS → pesan 401-nya berbeda.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

let kategoriKode = "";
let merkKode = "";
let satuanKode = "";

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);
  kategoriKode = (await buatRef("kategori", { nama: `Kategori Prod ${uid("kp")}` })).json.data.kode;
  merkKode = (await buatRef("merk", { nama: `Merk Prod ${uid("mp")}` })).json.data.kode;
  satuanKode = (await buatRef("satuan", { nama: `Satuan Prod ${uid("sp")}`, jumlahUnit: 1 })).json.data.kode;
});

/** Buat referensi; retry 409 hanya untuk balapan generator kode antar suite paralel. */
async function buatRef(jenis: string, body: unknown) {
  let r = await api("POST", `/products/${jenis}`, body);
  for (let i = 0; i < 3 && r.status === 409; i++) r = await api("POST", `/products/${jenis}`, body);
  assert.equal(r.status, 201, `setup referensi ${jenis} harus 201, dapat ${r.status} ${JSON.stringify(r.json?.error ?? "")}`);
  return r;
}

function payloadProduk(overrides: { sku?: string; satuan?: unknown } & Record<string, unknown> = {}) {
  const sku = overrides.sku ?? `PRD-${uid("p")}`.toUpperCase();
  return {
    sku,
    nama: `Produk Uji ${sku}`,
    deskripsi: "Dibuat oleh integration test",
    status: "active",
    kategoriKode,
    merkKode,
    satuan: [{ satuanKode, kodeItem: `${sku}-IT`, harga: 15000 }],
    ...overrides,
  };
}

async function buatProduk(overrides = {}) {
  const body = payloadProduk(overrides);
  const r = await api("POST", "/products/produk", body);
  return { sku: body.sku, r };
}

test("TC-PRODUK-01 create produk valid (201) + detail memuat satuan[] dengan id", async () => {
  const { sku, r } = await buatProduk();
  const data = expectOk(r, 201, "create produk");
  assert.equal(data.message, `Produk ${sku} berhasil dibuat.`);

  const detail = expectOk(await api("GET", `/products/produk/${sku}`), 200, "detail produk");
  assert.equal(detail.sku, sku);
  assert.equal(detail.nama, `Produk Uji ${sku}`);
  assert.equal(detail.status, "active");
  assert.ok(Array.isArray(detail.satuan) && detail.satuan.length === 1, "satuan[] berisi 1 baris");
  const s = detail.satuan[0];
  assert.equal(typeof s.id, "number", "satuan[].id = produk_satuan.id (number)");
  assert.ok(s.id > 0, "satuan[].id positif");
  assert.equal(s.satuanKode, satuanKode);
  assert.equal(s.kodeItem, `${sku}-IT`);
  assert.equal(s.harga, 15000);
});

test("TC-PRODUK-02 list + search + pagination memuat produk uji", async () => {
  const { sku } = await buatProduk();
  const data = expectOk(await api("GET", `/products/produk?search=${sku}&page=1&pageSize=10`), 200, "list produk");
  assert.ok(Array.isArray(data.items), "items berupa array");
  assert.ok((data.items as Array<{ sku: string }>).some((x) => x.sku === sku), "produk uji muncul di hasil search");
  assert.equal(data.pagination.page, 1);
  assert.equal(data.pagination.pageSize, 10);
  assert.ok(data.pagination.total >= 1, "pagination.total >= 1");
  assert.ok(data.pagination.totalPages >= 1, "pagination.totalPages >= 1");
});

test("TC-PRODUK-03 update produk (PATCH [sku]) mengubah nama & harga satuan", async () => {
  const { sku } = await buatProduk();
  const namaBaru = `Produk Diubah ${sku}`;
  const r = await api("PATCH", `/products/produk/${sku}`, {
    nama: namaBaru,
    satuan: [{ satuanKode, kodeItem: `${sku}-IT`, harga: 22000 }],
  });
  const data = expectOk(r, 200, "update produk");
  assert.equal(data.nama, namaBaru);
  assert.equal(data.satuan[0].harga, 22000);
  assert.equal(data.satuan[0].kodeItem, `${sku}-IT`);
});

test("TC-PRODUK-04 PATCH parsial hanya status tidak menghapus field lain (edge)", async () => {
  const { sku } = await buatProduk();
  const r = await api("PATCH", `/products/produk/${sku}`, { status: "inactive" });
  const data = expectOk(r, 200, "update status saja");
  assert.equal(data.status, "inactive");
  assert.equal(data.nama, `Produk Uji ${sku}`, "nama tidak berubah");
  assert.equal(data.deskripsi, "Dibuat oleh integration test", "deskripsi tidak berubah");
  assert.equal(data.satuan.length, 1, "satuan tidak terhapus");
});

test("TC-PRODUK-05 bulk upsert 2 baris (1 baru + 1 existing) → success 2", async () => {
  const existing = await buatProduk();
  const baru = payloadProduk();
  const r = await api("POST", "/products/produk/bulk", { rows: [baru, payloadProduk({ sku: existing.sku, nama: `Produk Bulk ${existing.sku}` })] });
  const data = expectOk(r, 200, "bulk upsert");
  assert.equal(data.success, 2, "dua produk unik ter-upsert");
  assert.deepEqual(data.failures, [], "tidak ada baris gagal");
  expectOk(await api("GET", `/products/produk/${baru.sku}`), 200, "produk bulk baru terbaca");
  const upd = expectOk(await api("GET", `/products/produk/${existing.sku}`), 200, "produk bulk existing ter-update");
  assert.equal(upd.nama, `Produk Bulk ${existing.sku}`);
});

test("TC-PRODUK-06 tanpa sesi ditolak (401) dengan pesan per route", async () => {
  resetSession();
  const list = expectFail(await api("GET", "/products/produk"), 401, "UNAUTHORIZED", "list tanpa sesi");
  assert.equal(list.message, "Sesi tidak valid atau API key POS tidak sah.");
  const create = expectFail(await api("POST", "/products/produk", payloadProduk()), 401, "UNAUTHORIZED", "create tanpa sesi");
  assert.equal(create.message, "Sesi tidak valid atau sudah berakhir.");
  expectFail(await api("GET", "/products/produk/APA-ADA"), 401, "UNAUTHORIZED", "detail tanpa sesi");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-PRODUK-07 SKU duplikat ditolak (409 SKU_TAKEN, pesan literal)", async () => {
  const { sku } = await buatProduk();
  const r = await api("POST", "/products/produk", payloadProduk({ sku }));
  const err = expectFail(r, 409, "SKU_TAKEN", "SKU duplikat");
  assert.equal(err.message, `SKU ${sku} sudah digunakan produk lain.`);
});

test("TC-PRODUK-08 tanpa satuan ditolak (422, pesan literal)", async () => {
  const body = payloadProduk();
  delete (body as { satuan?: unknown }).satuan;
  const r = await api("POST", "/products/produk", body);
  const err = expectFail(r, 422, "VALIDATION_ERROR", "tanpa satuan");
  assert.equal(err.message, "Data produk tidak valid.");
  assert.equal(err.details?.satuan, "Tambahkan minimal 1 satuan dengan kode item dan harga.");
});

test("TC-PRODUK-09 satuan tanpa kodeItem ditolak (422, pesan literal)", async () => {
  const body = payloadProduk({ satuan: [{ satuanKode, harga: 1000 }] });
  const r = await api("POST", "/products/produk", body);
  const err = expectFail(r, 422, "VALIDATION_ERROR", "kodeItem kosong");
  assert.equal(err.details?.["satuan[0]"], "Kode item wajib diisi (huruf/angka/-/_ , maks 64).");
});

test("TC-PRODUK-10 harga negatif ditolak 422; harga 0 diterima (aturan nyata)", async () => {
  const bodyNeg = payloadProduk({ satuan: [{ satuanKode, kodeItem: `NEG-${uid("n")}`.toUpperCase(), harga: -500 }] });
  const rNeg = await api("POST", "/products/produk", bodyNeg);
  const err = expectFail(rNeg, 422, "VALIDATION_ERROR", "harga negatif");
  assert.equal(err.details?.["satuan[0]"], "Harga wajib angka >= 0.");

  // Aturan nyata di kode: "Harga wajib angka >= 0." → 0 sah (brief menyebut 0 ditolak).
  const bodyNol = payloadProduk({ satuan: [{ satuanKode, kodeItem: `NOL-${uid("n")}`.toUpperCase(), harga: 0 }] });
  expectOk(await api("POST", "/products/produk", bodyNol), 201, "harga 0 diterima sesuai aturan >= 0");
});

test("TC-PRODUK-11 [sku] & delete yang tidak ada ditolak (404, pesan literal)", async () => {
  const sku = `NOPE-${uid("nf")}`.toUpperCase();
  const detail = expectFail(await api("GET", `/products/produk/${sku}`), 404, "NOT_FOUND", "detail tak ada");
  assert.equal(detail.message, `Produk ${sku} tidak ditemukan.`);
  const del = expectFail(await api("DELETE", `/products/produk/${sku}`), 404, "NOT_FOUND", "hapus tak ada");
  assert.equal(del.message, `Produk ${sku} tidak ditemukan.`);
});

test("TC-PRODUK-12 delete produk berhasil (200) lalu detail 404", async () => {
  const { sku } = await buatProduk();
  const r = await api("DELETE", `/products/produk/${sku}`);
  const data = expectOk(r, 200, "hapus produk");
  assert.equal(data.message, `Produk ${sku} berhasil dihapus.`);
  expectFail(await api("GET", `/products/produk/${sku}`), 404, "NOT_FOUND", "detail sesudah hapus");
});

test("TC-PRODUK-13 kode item duplikat ditolak (409 KODE_ITEM_TAKEN, pesan literal)", async () => {
  const pertama = await buatProduk();
  const kodeItem = `${pertama.sku}-IT`;
  const r = await api("POST", "/products/produk", payloadProduk({ satuan: [{ satuanKode, kodeItem, harga: 5000 }] }));
  const err = expectFail(r, 409, "KODE_ITEM_TAKEN", "kode item duplikat");
  assert.equal(err.message, `Kode item ${kodeItem} sudah digunakan.`);
});

test("TC-PRODUK-14 status tidak dikenal ditolak (422, pesan literal) + bulk kosong 422", async () => {
  const r = await api("POST", "/products/produk", payloadProduk({ status: "aktif" }));
  const err = expectFail(r, 422, "VALIDATION_ERROR", "status tidak valid");
  assert.equal(err.details?.status, "Status wajib 'active' atau 'inactive'.");

  const bulkKosong = await api("POST", "/products/produk/bulk", { rows: [] });
  const errBulk = expectFail(bulkKosong, 422, "VALIDATION_ERROR", "bulk kosong");
  assert.equal(errBulk.message, "Tidak ada baris untuk diproses.");
});

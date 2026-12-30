import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, assert, uid } from "./harness.mjs";

/**
 * Integration test: Stok (`/stok`, `PATCH /stok/[sku]`, `/stok/[sku]/history`, `/stok/bulk`).
 * Memetakan ke kasus TC-STOK-*.
 *
 * Catatan kontrak (dari kode route/service):
 *  - PATCH [sku] bersifat ABSOLUT (bukan delta) dan mencatat `stok_history` setiap
 *    qty berubah (tipe "in" bila naik, "out" bila turun); qty sama → TANPA history baru.
 *  - GET [sku] mengembalikan StokDTO langsung; history berupa ARRAY (terbaru dulu).
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

let kategoriKode = "";
let merkKode = "";
let satuanKode = "";

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);
  kategoriKode = (await buatRef("kategori", { nama: `Kategori Stok ${uid("ks")}` })).json.data.kode;
  merkKode = (await buatRef("merk", { nama: `Merk Stok ${uid("ms")}` })).json.data.kode;
  satuanKode = (await buatRef("satuan", { nama: `Satuan Stok ${uid("ss")}`, jumlahUnit: 1 })).json.data.kode;
});

async function buatRef(jenis: string, body: unknown) {
  let r = await api("POST", `/products/${jenis}`, body);
  for (let i = 0; i < 3 && r.status === 409; i++) r = await api("POST", `/products/${jenis}`, body);
  assert.equal(r.status, 201, `setup referensi ${jenis} harus 201, dapat ${r.status} ${JSON.stringify(r.json?.error ?? "")}`);
  return r;
}

/** Buat produk dengan 1 satuan (baris stok ikut terbentuk) → { sku }. */
async function buatProdukStok() {
  const sku = `STK-${uid("s")}`.toUpperCase();
  const r = await api("POST", "/products/produk", {
    sku,
    nama: `Produk Stok ${sku}`,
    status: "active",
    kategoriKode,
    merkKode,
    satuan: [{ satuanKode, kodeItem: `${sku}-IT`, harga: 10000 }],
  });
  expectOk(r, 201, "setup produk stok");
  return sku;
}

async function setQty(sku: string, qty: number, catatan?: string | null) {
  return api("PATCH", `/stok/${sku}`, { catatan, satuan: [{ satuanKode, qty }] });
}

async function history(sku: string, limit?: number) {
  const q = limit ? `?limit=${limit}` : "";
  return expectOk(await api("GET", `/stok/${sku}/history${q}`), 200, "ambil history");
}

test("TC-STOK-01 GET /stok memuat produk uji dengan pagination", async () => {
  const sku = await buatProdukStok();
  const data = expectOk(await api("GET", `/stok?search=${sku}&pageSize=10`), 200, "list stok");
  assert.ok(Array.isArray(data.items), "items berupa array");
  const item = (data.items as Array<{ sku: string; totalQty: number; satuan: Array<{ satuanKode: string }> }>).find((x) => x.sku === sku);
  assert.ok(item, "produk uji ada di list stok");
  assert.ok(Array.isArray(item.satuan) && item.satuan.length === 1, "satuan[] ikut dalam item");
  assert.equal(item.satuan[0].satuanKode, satuanKode);
  assert.equal(typeof item.totalQty, "number", "totalQty angka");
  assert.ok(data.pagination, "ada pagination");
});

test("TC-STOK-02 PATCH stok bersifat absolut → nilai berubah persis", async () => {
  const sku = await buatProdukStok();
  expectOk(await setQty(sku, 25, "Stok awal"), 200, "set stok 25");
  const stok = expectOk(await api("GET", `/stok/${sku}`), 200, "detail stok");
  assert.equal(stok.sku, sku);
  assert.equal(stok.satuan[0].qty, 25, "qty = 25 (absolut)");
  assert.equal(stok.totalQty, 25, "totalQty ikut berubah");

  // Set ke nilai baru (bukan delta): 25 → 7 berarti hasilnya tepat 7.
  expectOk(await setQty(sku, 7, "Koreksi"), 200, "set stok 7");
  const stok2 = expectOk(await api("GET", `/stok/${sku}`), 200, "detail stok kedua");
  assert.equal(stok2.satuan[0].qty, 7, "qty tepat 7, bukan 25-7");
});

test("TC-STOK-03 mutasi naik mencatat history tipe 'in' dengan delta benar", async () => {
  const sku = await buatProdukStok();
  expectOk(await setQty(sku, 10, "Stok masuk"), 200, "set 10");
  const riwayat = await history(sku);
  assert.ok(riwayat.length >= 1, "minimal 1 baris history");
  const baris = riwayat[0];
  assert.equal(baris.tipe, "in", "tipe 'in' untuk penambahan");
  assert.equal(baris.qtyDelta, 10, "delta +10");
  assert.equal(baris.qtySebelum, 0, "sebelum 0");
  assert.equal(baris.qtySesudah, 10, "sesudah 10");
  assert.equal(baris.catatan, "Stok masuk", "catatan tersimpan");
  assert.equal(baris.satuanNama.length > 0, true, "satuanNama terisi");
});

test("TC-STOK-04 mutasi turun mencatat history tipe 'out' dengan delta negatif", async () => {
  const sku = await buatProdukStok();
  expectOk(await setQty(sku, 10), 200, "set 10");
  expectOk(await setQty(sku, 4, "Penyesuaian"), 200, "set 4");
  const riwayat = await history(sku);
  const baris = riwayat[0];
  assert.equal(baris.tipe, "out", "tipe 'out' untuk pengurangan");
  assert.equal(baris.qtyDelta, -6, "delta -6");
  assert.equal(baris.qtySebelum, 10, "sebelum 10");
  assert.equal(baris.qtySesudah, 4, "sesudah 4");
});

test("TC-STOK-05 set ke nilai yang sama tidak menambah history (edge)", async () => {
  const sku = await buatProdukStok();
  expectOk(await setQty(sku, 8), 200, "set 8");
  const sebelum = (await history(sku)).length;
  expectOk(await setQty(sku, 8, "Tidak berubah"), 200, "set 8 lagi");
  const sesudah = (await history(sku)).length;
  assert.equal(sesudah, sebelum, "qty sama → tidak ada baris history baru");
});

test("TC-STOK-06 bulk update 2 baris (1 valid + 1 SKU tak ada) → success 1 + failures", async () => {
  const sku = await buatProdukStok();
  const skuHilang = `NOPE-${uid("nf")}`.toUpperCase();
  const r = await api("POST", "/stok/bulk", { rows: [{ sku, qty: 33 }, { sku: skuHilang, qty: 5 }] });
  const data = expectOk(r, 200, "bulk stok");
  assert.equal(data.success, 1, "satu baris sukses");
  assert.equal(data.failures.length, 1, "satu baris gagal");
  assert.equal(data.failures[0].row, 2, "nomor baris gagal = 2");
  assert.equal(
    data.failures[0].message,
    "Produk tidak ditemukan — stok tidak dapat dibuat untuk SKU yang belum ada. Buat produknya terlebih dahulu.",
    "pesan kegagalan bulk literal",
  );
  const stok = expectOk(await api("GET", `/stok/${sku}`), 200, "stok sesudah bulk");
  assert.equal(stok.satuan[0].qty, 33, "baris valid benar-benar berubah");
});

test("TC-STOK-07 tanpa sesi ditolak (401) dengan pesan per route", async () => {
  resetSession();
  const list = expectFail(await api("GET", "/stok"), 401, "UNAUTHORIZED", "list stok tanpa sesi");
  assert.equal(list.message, "Sesi tidak valid atau API key POS tidak sah.");
  const patch = expectFail(await api("PATCH", "/stok/APA-ADA", { satuan: [{ satuanKode: "SAT-001", qty: 1 }] }), 401, "UNAUTHORIZED", "patch tanpa sesi");
  assert.equal(patch.message, "Sesi tidak valid atau sudah berakhir.");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-STOK-08 PATCH & GET untuk SKU tak ada ditolak (404, pesan literal)", async () => {
  const sku = `NOPE-${uid("nf")}`.toUpperCase();
  const patch = expectFail(await api("PATCH", `/stok/${sku}`, { satuan: [{ satuanKode, qty: 5 }] }), 404, "NOT_FOUND", "patch sku tak ada");
  assert.equal(patch.message, `Stok untuk produk ${sku} tidak ditemukan.`);
  const get = expectFail(await api("GET", `/stok/${sku}`), 404, "NOT_FOUND", "detail sku tak ada");
  assert.equal(get.message, `Stok untuk produk ${sku} tidak ditemukan.`);
});

test("TC-STOK-09 qty negatif & non-angka ditolak (422, pesan literal)", async () => {
  const sku = await buatProdukStok();
  for (const qty of [-1, 1.5, "abc"]) {
    const r = await api("PATCH", `/stok/${sku}`, { satuan: [{ satuanKode, qty }] });
    const err = expectFail(r, 422, "VALIDATION_ERROR", `qty ${qty}`);
    assert.equal(err.message, "Data stok tidak valid.");
    assert.equal(err.details?.["satuan[0].qty"], "Stok wajib angka bulat >= 0.");
  }
});

test("TC-STOK-10 tanpa array satuan ditolak (422, pesan literal)", async () => {
  const sku = await buatProdukStok();
  const r1 = await api("PATCH", `/stok/${sku}`, { satuan: [] });
  const err1 = expectFail(r1, 422, "VALIDATION_ERROR", "satuan kosong");
  assert.equal(err1.message, "Minimal satu satuan harus dikirim.");
  const r2 = await api("PATCH", `/stok/${sku}`, {});
  const err2 = expectFail(r2, 422, "VALIDATION_ERROR", "tanpa satuan");
  assert.equal(err2.message, "Minimal satu satuan harus dikirim.");
});

test("TC-STOK-11 bulk kosong ditolak (422, pesan literal) + qty negatif bulk 422", async () => {
  const kosong = await api("POST", "/stok/bulk", { rows: [] });
  const err = expectFail(kosong, 422, "VALIDATION_ERROR", "bulk kosong");
  assert.equal(err.message, "Tidak ada baris untuk diproses.");

  const sku = await buatProdukStok();
  const negatif = await api("POST", "/stok/bulk", { rows: [{ sku, qty: -5 }] });
  const errNeg = expectFail(negatif, 422, "VALIDATION_ERROR", "bulk qty negatif");
  assert.equal(errNeg.message, "Data bulk stok tidak valid.");
  assert.equal(errNeg.details?.["rows[0]"], "Stok baru wajib angka bulat >= 0.");
});

test("TC-STOK-12 history menghormati parameter limit dan terurut terbaru dulu", async () => {
  const sku = await buatProdukStok();
  for (const qty of [1, 2, 3, 4]) expectOk(await setQty(sku, qty), 200, `set ${qty}`);
  const dua = await history(sku, 2);
  assert.ok(dua.length <= 2, "limit 2 dipatuhi");
  assert.ok(dua.length === 2, "ada 2 baris history untuk limit 2");
  assert.ok(dua[0].id >= dua[1].id, "terbaru dulu (id menurun)");
  assert.equal(dua[0].qtySesudah, 4, "baris terbaru = mutasi terakhir");
});

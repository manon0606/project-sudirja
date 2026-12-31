import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, assert, uid } from "./harness.mjs";

/**
 * Integration test: Commerce (pesanan online + pengelolaan kurir) & daftar kurir.
 * Memetakan ke kasus TC-COMMERCE-* di docs/TEST_CASES.md.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

let satuanId = 0;
let pelangganId = 0;
let kurirId = 0;
const sku = uid("CMR").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);
  await api("POST", "/products/satuan", { nama: `Pcs ${uid("sat")}`, jumlahUnit: 1 });
  await api("POST", "/products/merk", { nama: `Merk ${uid("mrk")}` });
  await api("POST", "/products/kategori", { nama: `Kategori ${uid("kat")}` });
  const satuanKode = (await api("GET", "/products/satuan")).json?.data?.items?.slice(-1)[0]?.kode;
  const merkKode = (await api("GET", "/products/merk")).json?.data?.items?.slice(-1)[0]?.kode;
  const kategoriKode = (await api("GET", "/products/kategori")).json?.data?.items?.slice(-1)[0]?.kode;
  await api("POST", "/products/produk", {
    sku, nama: `Barang Commerce ${sku}`, status: "active", kategoriKode, merkKode,
    satuan: [{ satuanKode, kodeItem: `${sku}-PCS`, harga: 20000 }],
  });
  satuanId = (await api("GET", `/products/produk/${sku}`)).json?.data?.satuan?.[0]?.id ?? 0;
  expectOk(await api("PATCH", `/stok/${sku}`, { satuan: [{ satuanKode, qty: 1000 }] }), 200, "stok awal");
  pelangganId = (await api("POST", "/pelanggan", { nama: `Pelanggan Commerce ${uid("plg")}`, telepon: "081234567890", alamat: "Jl. Commerce 1", kecamatan: "Sukamaju" })).json?.data?.id;
  const ku = await api("POST", "/users", { username: uid("kurir"), password: "Kurir12345", fullName: "Kurir Uji", role: "kurir", isActive: true });
  kurirId = ku.json?.data?.id ?? ((await api("GET", "/kurir")).json?.data?.[0]?.id ?? 0);
});

test("TC-COMMERCE-01 daftar kurir aktif (200, berisi kurir uji)", async () => {
  const r = await api("GET", "/kurir");
  const data = expectOk(r, 200, "list kurir");
  const items = Array.isArray(data) ? data : data.items ?? [];
  assert.ok(items.length >= 1, "minimal 1 kurir aktif");
  assert.ok((items as Array<{ role?: string }>).every((k) => k.role === "kurir"), "semua entitas berperan sebagai kurir");
});

test("TC-COMMERCE-02 pesanan commerce lahir dengan status pengiriran Menunggu Kurir", async () => {
  const r = await api("POST", "/pesanan", {
    items: [{ produkSatuanId: satuanId, namaProduk: `Barang Commerce ${sku}`, qty: 2, harga: 20000 }],
    metodeBayar: "QRIS", asal: "commerce", pelangganId,
  });
  const d = expectOk(r, 201, "create pesanan commerce");
  assert.equal(d.asalPesanan ?? d.asal, "commerce");
  assert.equal(d.statusPengiriman, "Menunggu Kurir", "status pengiriman awal");
  assert.equal(d.status, "Diproses", "status pesanan commerce");
});

test("TC-COMMERCE-03 tugaskan kurir + status Diantar (PATCH /pesanan/[no])", async () => {
  const pesanan = expectOk(await api("POST", "/pesanan", {
    items: [{ produkSatuanId: satuanId, namaProduk: `Barang Commerce ${sku}`, qty: 1, harga: 20000 }],
    metodeBayar: "Tunai", asal: "commerce", pelangganId,
  }), 201, "create");
  const r = await api("PATCH", `/pesanan/${pesanan.noPesanan}`, { kurirId, statusPengiriman: "Diantar" });
  const d = expectOk(r, 200, "update pengiriman");
  assert.equal(d.statusPengiriman, "Diantar");
  assert.ok(d.kurir?.id === kurirId || d.kurirId === kurirId, "kurir terpasang");
});

test("TC-COMMERCE-04 selesaikan pengiriman → Selesai", async () => {
  const pesanan = expectOk(await api("POST", "/pesanan", {
    items: [{ produkSatuanId: satuanId, namaProduk: `Barang Commerce ${sku}`, qty: 1, harga: 20000 }],
    metodeBayar: "Tunai", asal: "commerce", pelangganId,
  }), 201, "create");
  await api("PATCH", `/pesanan/${pesanan.noPesanan}`, { kurirId, statusPengiriman: "Diantar" });
  const r = await api("PATCH", `/pesanan/${pesanan.noPesanan}`, { statusPengiriman: "Selesai" });
  const d = expectOk(r, 200, "selesaikan pengiriman");
  assert.equal(d.statusPengiriman, "Selesai");
});

test("TC-COMMERCE-05 list pesanan bisa difilter asal=commerce", async () => {
  const r = await api("GET", "/pesanan?asal=commerce&pageSize=10");
  const data = expectOk(r, 200, "list commerce");
  assert.ok(((data.items ?? []) as Array<{ asalPesanan?: string; asal?: string }>).every((p) => (p.asalPesanan ?? p.asal) === "commerce"), "semua baris ber-asal commerce");
});

test("TC-COMMERCE-06 tanpa sesi ditolak (401)", async () => {
  const { resetSession } = await import("./harness.mjs");
  resetSession();
  expectFail(await api("GET", "/kurir"), 401, "UNAUTHORIZED", "list kurir tanpa sesi");
  expectFail(await api("PATCH", "/pesanan/XXX", { statusPengiriman: "Diantar" }), 401, "UNAUTHORIZED", "patch tanpa sesi");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-COMMERCE-07 update pengiriman pada pesanan tidak ada → 404", async () => {
  expectFail(await api("PATCH", "/pesanan/TIDAK-ADA-XYZ", { statusPengiriman: "Diantar" }), 404, "NOT_FOUND", "pesanan tak ada");
});

test("TC-COMMERCE-08 statusPengiriman tidak dikenal ditolak (422)", async () => {
  const pesanan = expectOk(await api("POST", "/pesanan", {
    items: [{ produkSatuanId: satuanId, namaProduk: `Barang Commerce ${sku}`, qty: 1, harga: 20000 }],
    metodeBayar: "Tunai", asal: "commerce", pelangganId,
  }), 201, "create");
  const r = await api("PATCH", `/pesanan/${pesanan.noPesanan}`, { statusPengiriman: "Terbang" });
  assert.ok([400, 422].includes(r.status), `status tidak sah harus 400/422, dapat ${r.status} :: ${JSON.stringify(r.json)}`);
});

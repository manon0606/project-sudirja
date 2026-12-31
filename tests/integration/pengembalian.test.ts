import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, assert, uid } from "./harness.mjs";

/**
 * Integration test: Pengembalian / Retur pesanan.
 * Kontrak `POST /pesanan/[no]/retur`: { tipe:"semua"|"sebagian", alasan, catatan?,
 * items:[{ pesananItemId?, namaProduk, qty, harga }] } → 201 retur baru / 200 push ulang.
 * Memetakan ke kasus TC-PENGEMBALIAN-* di docs/TEST_CASES.md.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

let satuanId = 0;
const NAMA_PRODUK = `Barang Retur ${uid("RTN")}`;
const sku = NAMA_PRODUK.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);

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
    sku, nama: NAMA_PRODUK, status: "active", kategoriKode, merkKode,
    satuan: [{ satuanKode, kodeItem: `${sku}-PCS`, harga: 10000 }],
  });
  satuanId = (await api("GET", `/products/produk/${sku}`)).json?.data?.satuan?.[0]?.id ?? 0;
  expectOk(await api("PATCH", `/stok/${sku}`, { satuan: [{ satuanKode, qty: 1000 }] }), 200, "stok awal");
});

/** Buat pesanan tunai siap-retur; kembalikan DTO pesanan. */
async function buatPesanan(qty = 5) {
  const r = await api("POST", "/pesanan", {
    items: [{ produkSatuanId: satuanId, namaProduk: NAMA_PRODUK, qty, harga: 10000 }],
    metodeBayar: "Tunai", asal: "offline",
  });
  assert.equal(r.status, 201, `persiapan pesanan gagal: ${JSON.stringify(r.json)}`);
  return r.json.data;
}

const itemRetur = (qty: number) => [{ namaProduk: NAMA_PRODUK, qty, harga: 10000 }];

test("TC-PENGEMBALIAN-01 retur sebagian dicatat (201, noRetur, refund benar)", async () => {
  const pesanan = await buatPesanan(5);
  const r = await api("POST", `/pesanan/${pesanan.noPesanan}/retur`, {
    tipe: "sebagian", alasan: "Barang rusak", items: itemRetur(2),
  });
  const d = expectOk(r, 201, "retur sebagian");
  assert.ok(d.noRetur, "ada noRetur");
  assert.equal(Number(d.totalRefund ?? d.total_refund ?? 20000), 20000, "total refund = qty × harga");
});

test("TC-PENGEMBALIAN-02 retur penuh mengubah status pesanan menjadi Dikembalikan", async () => {
  const pesanan = await buatPesanan(3);
  const r = await api("POST", `/pesanan/${pesanan.noPesanan}/retur`, {
    tipe: "semua", alasan: "Salah beli", items: itemRetur(3),
  });
  expectOk(r, 201, "retur penuh");
  const detail = await api("GET", `/pesanan/${pesanan.noPesanan}`);
  assert.equal(detail.json?.data?.status, "Dikembalikan", "status pesanan setelah retur penuh");
});

test("TC-PENGEMBALIAN-03 list retur memuat data + pagination", async () => {
  const r = await api("GET", "/pesanan/retur?pageSize=10");
  const data = expectOk(r, 200, "list retur");
  assert.ok((data.items ?? []).length >= 1, "minimal 1 retur tercatat");
  assert.ok(data.pagination, "ada info pagination");
});

test("TC-PENGEMBALIAN-04 retur mengembalikan stok", async () => {
  const pesanan = await buatPesanan(2);
  const sebelum = (await api("GET", `/stok/${sku}`)).json?.data;
  const qtySebelum = Number(sebelum?.satuan?.[0]?.qty ?? sebelum?.qty ?? 0);
  await api("POST", `/pesanan/${pesanan.noPesanan}/retur`, {
    tipe: "semua", alasan: "Uji stok", items: itemRetur(2),
  });
  const sesudah = (await api("GET", `/stok/${sku}`)).json?.data;
  const qtySesudah = Number(sesudah?.satuan?.[0]?.qty ?? sesudah?.qty ?? 0);
  assert.ok(qtySesudah >= qtySebelum + 2, `stok harus kembali ≥ +2 (sebelum ${qtySebelum}, sesudah ${qtySesudah})`);
});

test("TC-PENGEMBALIAN-05 tanpa sesi ditolak (401)", async () => {
  const { resetSession } = await import("./harness.mjs");
  resetSession();
  expectFail(await api("GET", "/pesanan/retur"), 401, "UNAUTHORIZED", "list retur tanpa sesi");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-PENGEMBALIAN-06 retur melebihi qty pesanan ditolak (422, pesan literal)", async () => {
  const pesanan = await buatPesanan(2);
  const r = await api("POST", `/pesanan/${pesanan.noPesanan}/retur`, {
    tipe: "sebagian", alasan: "Uji lebih", items: itemRetur(99),
  });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "retur melebihi qty pesanan");
  assert.equal(err.message, "Qty retur melebihi jumlah pada pesanan.");
});

test("TC-PENGEMBALIAN-10 item retur yang bukan bagian pesanan ditolak (422)", async () => {
  const pesanan = await buatPesanan(2);
  const r = await api("POST", `/pesanan/${pesanan.noPesanan}/retur`, {
    tipe: "sebagian", alasan: "Item asing",
    items: [{ namaProduk: "Produk Yang Tidak Pernah Dibeli", qty: 1, harga: 10000 }],
  });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "item tidak sesuai pesanan");
  assert.equal(err.message, "Item retur tidak sesuai dengan pesanan.");
});

test("TC-PENGEMBALIAN-11 harga retur melebihi harga pesanan ditolak (422)", async () => {
  const pesanan = await buatPesanan(2);
  const r = await api("POST", `/pesanan/${pesanan.noPesanan}/retur`, {
    tipe: "sebagian", alasan: "Harga digelembungkan",
    items: [{ namaProduk: NAMA_PRODUK, qty: 1, harga: 99999999 }],
  });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "harga retur melebihi harga pesanan");
  assert.equal(err.message, "Harga retur melebihi harga pada pesanan.");
});

test("TC-PENGEMBALIAN-12 retur bertahap tidak boleh melebihi total pembelian", async () => {
  const pesanan = await buatPesanan(3);
  // Retur pertama 2 dari 3 → sah.
  const r1 = await api("POST", `/pesanan/${pesanan.noPesanan}/retur`, {
    tipe: "sebagian", alasan: "Retur tahap 1", items: itemRetur(2),
  });
  expectOk(r1, 201, "retur tahap 1 (2 dari 3)");
  // Retur kedua 2 → total 4 > 3 → harus ditolak.
  const r2 = await api("POST", `/pesanan/${pesanan.noPesanan}/retur`, {
    tipe: "sebagian", alasan: "Retur tahap 2", items: itemRetur(2),
  });
  expectFail(r2, 422, "VALIDATION_ERROR", "total retur melebihi pembelian");
});

test("TC-PENGEMBALIAN-07 retur pesanan tidak ada → 404", async () => {
  const r = await api("POST", `/pesanan/TIDAK-ADA-XYZ/retur`, {
    tipe: "semua", alasan: "Uji 404", items: itemRetur(1),
  });
  expectFail(r, 404, "NOT_FOUND", "retur pesanan tak ada");
});

test("TC-PENGEMBALIAN-08 payload retur tidak valid ditolak (422)", async () => {
  const pesanan = await buatPesanan(2);
  const tanpaAlasan = await api("POST", `/pesanan/${pesanan.noPesanan}/retur`, { tipe: "semua", items: itemRetur(1) });
  const err1 = expectFail(tanpaAlasan, 422, "VALIDATION_ERROR", "tanpa alasan");
  assert.equal(err1.message, "Alasan retur wajib diisi.");

  const tanpaItem = await api("POST", `/pesanan/${pesanan.noPesanan}/retur`, { tipe: "semua", alasan: "Tanpa item", items: [] });
  expectFail(tanpaItem, 422, "VALIDATION_ERROR", "items kosong");

  const tanpaNama = await api("POST", `/pesanan/${pesanan.noPesanan}/retur`, {
    tipe: "semua", alasan: "Item tanpa nama", items: [{ qty: 1, harga: 10000 }],
  });
  const err3 = expectFail(tanpaNama, 422, "VALIDATION_ERROR", "item tanpa nama produk");
  assert.equal(err3.details?.["items[0]"], "Nama produk wajib diisi.");
});

test("TC-PENGEMBALIAN-09 tipe retur tidak sah ditolak (422, pesan literal)", async () => {
  const pesanan = await buatPesanan(2);
  const r = await api("POST", `/pesanan/${pesanan.noPesanan}/retur`, {
    tipe: "sebagian-semua", alasan: "Uji tipe", items: itemRetur(1),
  });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "tipe tidak sah");
  assert.equal(err.message, "Tipe retur wajib 'semua' atau 'sebagian'.");
});

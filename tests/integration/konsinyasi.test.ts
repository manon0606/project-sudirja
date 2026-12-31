import type { KonsinyasiDTO } from "../../src/lib/konsinyasi-types.ts";
import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, getBaseUrl, getSessionCookie, assert, uid } from "./harness.mjs";

/**
 * Integration test: Konsinyasi (create, list, status, retur, delete).
 * Memetakan ke kasus TC-KONSINYASI-* (positif + negatif, termasuk batas/edge).
 *
 * Kontrak sumber: src/lib/konsinyasi-service.ts + route konsinyasi.
 *  - create MENAMBAH stok satuan terpilih; retur/PATCH selesai/delete MENGURANGI stok.
 *  - item tanpa produkSatuanId + SKU valid → fallback satuan pertama (201);
 *    satuan tak ter-resolve → 422 "Satuan produk wajib dipilih."
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

const ctx = { supplierId: 0, sku: "", namaProduk: "", produkSatuanId: 0, dusSatuanId: 0 };

const tidur = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Buat master data dengan balapan kode auto-generate antar suite paralel:
 * coba ulang saat 409/422, lalu ambil dari list berdasarkan nama unik (uid),
 * dan terakhir pakai entitas mana pun yang tersedia (hanya perlu referensi valid).
 */
async function seedMaster(
  buat: () => ReturnType<typeof api>,
  listPath: string,
  kunci: string,
  nilai: string,
) {
  const cariDiList = async () => {
    const list = await api("GET", listPath);
    return (list.json?.data?.items ?? []).find((x: Record<string, unknown>) => x[kunci] === nilai) ?? null;
  };
  for (let i = 0; i < 5; i++) {
    const r = await buat();
    if (r.status === 201) return r.json?.data;
    if (r.status !== 409 && r.status !== 422) break;
    const ada = await cariDiList();
    if (ada) return ada;
    await tidur(150 * (i + 1));
  }
  const ada = await cariDiList();
  if (ada) return ada;
  const list = await api("GET", listPath);
  const pertama = (list.json?.data?.items ?? [])[0];
  if (pertama) return pertama;
  throw new Error(`seed ${listPath} gagal: tidak ada entitas yang bisa dipakai`);
}


before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);

  const namaSat = `Satuan ${uid("sat")}`;
  const namaDus = `Dus ${uid("dus")}`;
  const namaMrk = `Merk ${uid("mrk")}`;
  const namaKat = `Kategori ${uid("kat")}`;
  const sat = await seedMaster(() => api("POST", "/products/satuan", { nama: namaSat, jumlahUnit: 1 }), "/products/satuan?pageSize=100", "nama", namaSat);
  const satDus = await seedMaster(() => api("POST", "/products/satuan", { nama: namaDus, jumlahUnit: 12 }), "/products/satuan?pageSize=100", "nama", namaDus);
  const mrk = await seedMaster(() => api("POST", "/products/merk", { nama: namaMrk }), "/products/merk?pageSize=100", "nama", namaMrk);
  const kat = await seedMaster(() => api("POST", "/products/kategori", { nama: namaKat }), "/products/kategori?pageSize=100", "nama", namaKat);
  assert.ok(sat?.kode && satDus?.kode && mrk?.kode && kat?.kode, "seed satuan/merk/kategori");

  ctx.sku = `SKU${uid("kon").toUpperCase().replace(/[^A-Z0-9]/g, "")}`;
  ctx.namaProduk = `Produk Konsinyasi ${ctx.sku}`;
  const prod = await api("POST", "/products/produk", {
    sku: ctx.sku,
    nama: ctx.namaProduk,
    status: "active",
    kategoriKode: kat.kode,
    merkKode: mrk.kode,
    satuan: [
      { satuanKode: sat.kode, kodeItem: `${ctx.sku}-PCS`, harga: 10000 },
      { satuanKode: satDus.kode, kodeItem: `${ctx.sku}-DUS`, harga: 110000 },
    ],
  });
  assert.equal(prod.status, 201, `seed produk: ${JSON.stringify(prod.json?.error ?? prod.json?.data)}`);
  const detail = await api("GET", `/products/produk/${ctx.sku}`);
  const satuanRows = detail.json?.data?.satuan ?? [];
  assert.equal(satuanRows.length, 2, "produk uji punya 2 satuan (pcs + dus)");
  ctx.produkSatuanId = satuanRows[0]?.id;
  ctx.dusSatuanId = satuanRows[1]?.id;

  const namaSup = `PT Supplier ${uid("sup")}`;
  const kodeSup = uid("SUP").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20);
  const sup = await seedMaster(
    () => api("POST", "/supplier", { kode: kodeSup, nama: namaSup, kota: "Bandung", telepon: "0221234567", isActive: true }),
    "/supplier?pageSize=100",
    "nama",
    namaSup,
  );
  assert.ok(sup?.id, "seed supplier");
  ctx.supplierId = sup.id;
});

/** Total stok produk uji saat ini (0 bila baris stok belum ada). */
async function stokSekarang(): Promise<number> {
  const r = await api("GET", `/stok/${ctx.sku}`);
  if (r.status === 404) return 0;
  expectOk(r, 200, "cek stok");
  return Number(r.json?.data?.totalQty ?? 0);
}

/** Buat konsinyasi baru dengan item standar (qty 5). */
async function buatKonsinyasi(over = {}) {
  const payload = {
    tanggal: "2026-03-15",
    supplierId: ctx.supplierId,
    items: [{
      produkSatuanId: ctx.produkSatuanId,
      sku: ctx.sku,
      namaProduk: ctx.namaProduk,
      qtyKonsinyasi: 5,
      hargaBeli: 4000,
      hargaJual: 8000,
    }],
    ...over,
  };
  let r = await api("POST", "/konsinyasi", payload);
  if (r.status === 500) {
    // Jaring pengaman terakhir terhadap gangguan suite paralel (bukan lagi
    // karena generator nomor — kini MAX+1 dengan retry di sisi service).
    r = await api("POST", "/konsinyasi", payload);
  }
  return expectOk(r, 201, "buat konsinyasi");
}

// ---------------------------------------------------------------------------
// Positif
// ---------------------------------------------------------------------------

test("TC-KONSINYASI-01 create konsinyasi (201, nomor KON-, status aktif, item terisi)", async () => {
  const data = await buatKonsinyasi({ catatan: `Uji konsinyasi ${uid("kon")}` });
  assert.match(data.noKonsinyasi, /^KON-\d{8}-\d{3,}$/, "format nomor KON-YYYYMMDD-NNN");
  assert.equal(data.status, "aktif", "status awal aktif");
  assert.equal(data.supplier.id, ctx.supplierId, "supplier ter-join dari master");
  assert.equal(data.items.length, 1);
  assert.equal(data.items[0].qtyKonsinyasi, 5);
  assert.equal(data.items[0].qtyTerjual, 0);
  assert.equal(data.items[0].qtyDikembalikan, 0);
  assert.equal(data.items[0].hargaBeli, 4000);
  assert.equal(data.items[0].hargaJual, 8000);
});

test("TC-KONSINYASI-02 create menambah stok sesuai qtyKonsinyasi", async () => {
  const sebelum = await stokSekarang();
  await buatKonsinyasi({ items: [{ produkSatuanId: ctx.produkSatuanId, sku: ctx.sku, namaProduk: ctx.namaProduk, qtyKonsinyasi: 7, hargaBeli: 100, hargaJual: 200 }] });
  const sesudah = await stokSekarang();
  assert.equal(sesudah, sebelum + 7, "stok bertambah 7");
});

test("TC-KONSINYASI-03 list + filter status & search noKonsinyasi", async () => {
  const dibuat = await buatKonsinyasi();
  const list = expectOk(await api("GET", "/konsinyasi?status=aktif&pageSize=100"), 200, "list aktif");
  assert.ok(list.items.every((k: KonsinyasiDTO) => k.status === "aktif"), "semua hasil filter berstatus aktif");
  assert.ok(list.items.some((k: KonsinyasiDTO) => k.id === dibuat.id), "konsinyasi baru tampil di daftar");

  const cari = expectOk(await api("GET", `/konsinyasi?search=${encodeURIComponent(dibuat.noKonsinyasi)}&pageSize=10`), 200, "search noKonsinyasi");
  assert.ok(cari.items.some((k: KonsinyasiDTO) => k.id === dibuat.id), "search noKonsinyasi menemukan data");
  assert.ok(cari.items.every((k: KonsinyasiDTO) => k.noKonsinyasi === dibuat.noKonsinyasi), "hasil search tersaring ke nomor tsb");

  const detail = expectOk(await api("GET", `/konsinyasi/${dibuat.id}`), 200, "detail konsinyasi");
  assert.equal(detail.noKonsinyasi, dibuat.noKonsinyasi);
});

test("TC-KONSINYASI-04 PATCH status selesai → sisa dikembalikan ke stok, qtyDikembalikan bertambah", async () => {
  const sebelumBuat = await stokSekarang();
  const dibuat = await buatKonsinyasi(); // +5 stok
  assert.equal(await stokSekarang(), sebelumBuat + 5, "stok naik 5 setelah create");

  const sebelumSelesai = await stokSekarang();
  const r = await api("PATCH", `/konsinyasi/${dibuat.id}`, { status: "selesai" });
  const data = expectOk(r, 200, "patch status selesai");
  assert.equal(data.status, "selesai");
  assert.equal(data.items[0].qtyDikembalikan, 5, "sisa (5) dianggap dikembalikan ke supplier");
  assert.equal(await stokSekarang(), sebelumSelesai - 5, "stok dikurangi sebesar sisa");
  assert.equal(await stokSekarang(), sebelumBuat, "stok kembali ke posisi semula");
});

test("TC-KONSINYASI-05 retur sebagian → qtyDikembalikan bertambah & stok berkurang", async () => {
  const dibuat = await buatKonsinyasi(); // qty 5
  const sebelumRetur = await stokSekarang();
  const r = await api("POST", `/konsinyasi/${dibuat.id}/retur`, { items: [{ id: dibuat.items[0].id, qtyReturn: 2 }] });
  const data = expectOk(r, 200, "retur sebagian");
  assert.equal(data.items[0].qtyDikembalikan, 2, "qtyDikembalikan = qtyReturn");
  assert.equal(data.status, "aktif", "status tetap aktif karena belum tuntas");
  assert.equal(await stokSekarang(), sebelumRetur - 2, "stok berkurang 2");
});

test("TC-KONSINYASI-06 retur penuh → status otomatis selesai", async () => {
  const dibuat = await buatKonsinyasi(); // qty 5
  const sebelumRetur = await stokSekarang();
  const r = await api("POST", `/konsinyasi/${dibuat.id}/retur`, { items: [{ id: dibuat.items[0].id, qtyReturn: 5 }] });
  const data = expectOk(r, 200, "retur penuh");
  assert.equal(data.items[0].qtyDikembalikan, 5);
  assert.equal(data.status, "selesai", "tuntas → status otomatis selesai");
  assert.equal(await stokSekarang(), sebelumRetur - 5, "stok dikurangi seluruh sisa");
});

test("TC-KONSINYASI-07 create 2 item dengan SKU sama & satuan berbeda", async () => {
  const sebelum = await stokSekarang();
  const r = await api("POST", "/konsinyasi", {
    tanggal: "2026-03-15",
    supplierId: ctx.supplierId,
    items: [
      { produkSatuanId: ctx.produkSatuanId, sku: ctx.sku, namaProduk: ctx.namaProduk, qtyKonsinyasi: 2, hargaBeli: 100, hargaJual: 200 },
      { produkSatuanId: ctx.dusSatuanId, sku: ctx.sku, namaProduk: ctx.namaProduk, qtyKonsinyasi: 3, hargaBeli: 1000, hargaJual: 2000 },
    ],
  });
  const data = expectOk(r, 201, "create 2 item satuan berbeda");
  assert.equal(data.items.length, 2, "dua baris item tersimpan");
  assert.equal(data.items[0].produkSatuanId, ctx.produkSatuanId);
  assert.equal(data.items[1].produkSatuanId, ctx.dusSatuanId);
  assert.equal(await stokSekarang(), sebelum + 5, "total stok bertambah 2 + 3");
});

// ---------------------------------------------------------------------------
// Negatif
// ---------------------------------------------------------------------------

test("TC-KONSINYASI-08 tanpa sesi ditolak (401) untuk GET/POST/PATCH/DELETE", async () => {
  resetSession();
  expectFail(await api("GET", "/konsinyasi"), 401, "UNAUTHORIZED", "list tanpa sesi");
  expectFail(await api("POST", "/konsinyasi", { tanggal: "2026-03-15", supplierId: ctx.supplierId, items: [] }), 401, "UNAUTHORIZED", "create tanpa sesi");
  expectFail(await api("PATCH", "/konsinyasi/1", { status: "selesai" }), 401, "UNAUTHORIZED", "patch tanpa sesi");
  expectFail(await api("DELETE", "/konsinyasi/1"), 401, "UNAUTHORIZED", "delete tanpa sesi");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-KONSINYASI-09 supplier tidak ditemukan ditolak (422 SUPPLIER_NOT_FOUND)", async () => {
  const r = await api("POST", "/konsinyasi", {
    tanggal: "2026-03-15",
    supplierId: 99999999,
    items: [{ produkSatuanId: ctx.produkSatuanId, sku: ctx.sku, namaProduk: ctx.namaProduk, qtyKonsinyasi: 1, hargaBeli: 1, hargaJual: 2 }],
  });
  expectFail(r, 422, "SUPPLIER_NOT_FOUND", "supplierId tak ada");
  assert.equal(r.json?.error?.message, "Supplier tidak ditemukan.");
});

test("TC-KONSINYASI-10 item tidak valid / satuan tak ter-resolve ditolak (422)", async () => {
  const skuKosong = await api("POST", "/konsinyasi", {
    tanggal: "2026-03-15",
    supplierId: ctx.supplierId,
    items: [{ produkSatuanId: ctx.produkSatuanId, sku: "", namaProduk: "X", qtyKonsinyasi: 1, hargaBeli: 1, hargaJual: 2 }],
  });
  const errKosong = expectFail(skuKosong, 422, "VALIDATION_ERROR", "sku kosong");
  assert.equal(errKosong.details?.["items[0]"], "Produk tidak valid.");

  // produkSatuanId kosong + SKU tak dikenal → satuan tak bisa di-resolve → 422.
  const satuanTakAda = await api("POST", "/konsinyasi", {
    tanggal: "2026-03-15",
    supplierId: ctx.supplierId,
    items: [{ sku: `TAKADA${uid("x").toUpperCase().replace(/[^A-Z0-9]/g, "")}`, namaProduk: "Tidak Ada", qtyKonsinyasi: 1, hargaBeli: 1, hargaJual: 2 }],
  });
  const errSatuan = expectFail(satuanTakAda, 422, "VALIDATION_ERROR", "satuan tak ter-resolve");
  assert.equal(errSatuan.message, "Satuan produk wajib dipilih.");

  // Catatan kontrak: produkSatuanId kosong + SKU VALID → 201 (fallback satuan pertama).
  const fallback = await api("POST", "/konsinyasi", {
    tanggal: "2026-03-15",
    supplierId: ctx.supplierId,
    items: [{ sku: ctx.sku, namaProduk: ctx.namaProduk, qtyKonsinyasi: 1, hargaBeli: 1, hargaJual: 2 }],
  });
  const data = expectOk(fallback, 201, "produkSatuanId kosong + sku valid → fallback satuan pertama");
  assert.equal(data.items[0].produkSatuanId, ctx.produkSatuanId);
});

test("TC-KONSINYASI-11 qty ≤ 0 ditolak (422, pesan literal)", async () => {
  for (const qtyKonsinyasi of [0, -2, 1.5]) {
    const r = await api("POST", "/konsinyasi", {
      tanggal: "2026-03-15",
      supplierId: ctx.supplierId,
      items: [{ produkSatuanId: ctx.produkSatuanId, sku: ctx.sku, namaProduk: ctx.namaProduk, qtyKonsinyasi, hargaBeli: 1, hargaJual: 2 }],
    });
    const err = expectFail(r, 422, "VALIDATION_ERROR", `qty ${qtyKonsinyasi}`);
    assert.equal(err.details?.["items[0]"], "Qty konsinyasi wajib angka bulat > 0.");
  }
});

test("TC-KONSINYASI-12 id tak ada → 404 (GET/PATCH/retur/DELETE) & status ngawur 422", async () => {
  const get = await api("GET", "/konsinyasi/99999999");
  expectFail(get, 404, "NOT_FOUND", "detail id tak ada");
  assert.equal(get.json?.error?.message, "Konsinyasi tidak ditemukan.");

  const patch = await api("PATCH", "/konsinyasi/99999999", { status: "selesai" });
  expectFail(patch, 404, "NOT_FOUND", "patch id tak ada");

  const retur = await api("POST", "/konsinyasi/99999999/retur", { items: [{ id: 1, qtyReturn: 1 }] });
  expectFail(retur, 404, "NOT_FOUND", "retur id tak ada");

  const del = await api("DELETE", "/konsinyasi/99999999");
  expectFail(del, 404, "NOT_FOUND", "delete id tak ada");

  const dibuat = await buatKonsinyasi();
  const statusNgawur = await api("PATCH", `/konsinyasi/${dibuat.id}`, { status: "hilang" });
  const errStatus = expectFail(statusNgawur, 422, "VALIDATION_ERROR", "status di luar aktif|selesai");
  assert.equal(errStatus.message, "Status harus aktif atau selesai.");
});

test("TC-KONSINYASI-13 retur tidak valid ditolak (422, pesan literal)", async () => {
  const dibuat = await buatKonsinyasi(); // qty 5
  const itemId = dibuat.items[0].id;

  const melebihi = await api("POST", `/konsinyasi/${dibuat.id}/retur`, { items: [{ id: itemId, qtyReturn: 6 }] });
  const errLebih = expectFail(melebihi, 422, "VALIDATION_ERROR", "retur melebihi sisa");
  assert.equal(errLebih.message, "Qty pengembalian melebihi sisa konsinyasi.");

  for (const qtyReturn of [0, -1]) {
    const r = await api("POST", `/konsinyasi/${dibuat.id}/retur`, { items: [{ id: itemId, qtyReturn }] });
    const err = expectFail(r, 422, "VALIDATION_ERROR", `retur qtyReturn ${qtyReturn}`);
    assert.equal(err.message, "Qty pengembalian tidak valid.");
  }

  const itemTakAda = await api("POST", `/konsinyasi/${dibuat.id}/retur`, { items: [{ id: 99999999, qtyReturn: 1 }] });
  const errItem = expectFail(itemTakAda, 422, "VALIDATION_ERROR", "item retur tak ada");
  assert.equal(errItem.message, "Item konsinyasi tidak ditemukan.");

  const kosong = await api("POST", `/konsinyasi/${dibuat.id}/retur`, { items: [] });
  const errKosong = expectFail(kosong, 422, "VALIDATION_ERROR", "items retur kosong");
  assert.equal(errKosong.message, "Minimal 1 item pengembalian.");

  // Retur pada konsinyasi yang sudah selesai → ditolak.
  expectOk(await api("PATCH", `/konsinyasi/${dibuat.id}`, { status: "selesai" }), 200, "selesaikan dulu");
  const sudahSelesai = await api("POST", `/konsinyasi/${dibuat.id}/retur`, { items: [{ id: itemId, qtyReturn: 1 }] });
  const errSelesai = expectFail(sudahSelesai, 422, "VALIDATION_ERROR", "retur konsinyasi selesai");
  assert.equal(errSelesai.message, "Konsinyasi sudah selesai.");
});

test("TC-KONSINYASI-14 delete sukses → stok ditarik kembali (200) + body bukan JSON (400)", async () => {
  const sebelum = await stokSekarang();
  const dibuat = await buatKonsinyasi(); // +5 stok
  assert.equal(await stokSekarang(), sebelum + 5, "stok naik 5");

  const del = await api("DELETE", `/konsinyasi/${dibuat.id}`);
  const data = expectOk(del, 200, "delete konsinyasi");
  assert.equal(data.message, "Konsinyasi berhasil dihapus.");
  assert.equal(await stokSekarang(), sebelum, "stok ditarik kembali setelah delete");

  const res = await fetch(`${getBaseUrl().replace(/\/$/, "")}/api/backoffice-sudirja/konsinyasi`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: getSessionCookie() },
    body: "{bukan json",
  });
  assert.equal(res.status, 400, "body bukan JSON harus 400");
  const body = await res.json();
  assert.equal(body?.error?.code, "VALIDATION_ERROR");
  assert.equal(body?.error?.message, "Body request bukan JSON yang valid.");
});

// Regresi: generator nomor KON- kini MAX(suffix)+1 (bukan COUNT(*)+1) dengan
// retry atas tabrakan — create setelah delete pada hari yang sama harus 201
// dengan nomor baru yang tidak duplikat.
test("TC-KONSINYASI-15 create-setelah-delete hari sama → 201 dengan nomor baru unik", async () => {
  const a = await buatKonsinyasi();
  const b = await buatKonsinyasi();
  try {
    expectOk(await api("DELETE", `/konsinyasi/${a.id}`), 200, "hapus konsinyasi pertama");
    const c = await api("POST", "/konsinyasi", {
      tanggal: "2026-03-15",
      supplierId: ctx.supplierId,
      items: [{ produkSatuanId: ctx.produkSatuanId, sku: ctx.sku, namaProduk: ctx.namaProduk, qtyKonsinyasi: 1, hargaBeli: 4000, hargaJual: 8000 }],
    });
    const data = expectOk(c, 201, "create-setelah-delete menghasilkan nomor baru");
    assert.notEqual(data.noKonsinyasi, b.noKonsinyasi, "nomor baru tidak boleh duplikat");
    assert.match(data.noKonsinyasi, /^KON-\d{8}-\d{3,}$/, "nomor baru berpola KON-YYYYMMDD-NNN");
  } finally {
    // Bersihkan baris sisa (LIFO) agar data uji tidak menumpuk.
    if (b?.id) await api("DELETE", `/konsinyasi/${b.id}`);
  }
});

test("TC-KONSINYASI-16 id non-angka pada GET/PATCH/retur/DELETE ditolak (422, pesan literal)", async () => {
  const get = await api("GET", "/konsinyasi/abc");
  const errGet = expectFail(get, 422, "VALIDATION_ERROR", "GET id non-angka");
  assert.equal(errGet.message, "ID konsinyasi tidak valid.");

  const patch = await api("PATCH", "/konsinyasi/abc", { status: "selesai" });
  const errPatch = expectFail(patch, 422, "VALIDATION_ERROR", "PATCH id non-angka");
  assert.equal(errPatch.message, "ID konsinyasi tidak valid.");

  const retur = await api("POST", "/konsinyasi/abc/retur", { items: [{ id: 1, qtyReturn: 1 }] });
  const errRetur = expectFail(retur, 422, "VALIDATION_ERROR", "retur id non-angka");
  assert.equal(errRetur.message, "ID konsinyasi tidak valid.");

  const hapus = await api("DELETE", "/konsinyasi/abc");
  const errHapus = expectFail(hapus, 422, "VALIDATION_ERROR", "DELETE id non-angka");
  assert.equal(errHapus.message, "ID konsinyasi tidak valid.");

  const nol = await api("DELETE", "/konsinyasi/0");
  const errNol = expectFail(nol, 422, "VALIDATION_ERROR", "DELETE id=0");
  assert.equal(errNol.message, "ID konsinyasi tidak valid.");
});

test("retur konsinyasi paralel dan baris ganda tidak melampaui sisa", async () => {
  const order = await buatKonsinyasi();
  const path = `/konsinyasi/${order.id}/retur`;
  const item = { id: order.items[0].id, qtyReturn: 3 };
  const awal = await stokSekarang();
  assert.equal((await api("POST", path, { items: [item, item] })).status, 422);
  const kirim = () => api("POST", path, { items: [item] });
  assert.deepEqual((await Promise.all([kirim(), kirim()])).map(r => r.status).sort(), [200, 422]);
  assert.equal(await stokSekarang(), awal - 3);
});

test("retur dua satuan bernama dan berharga sama memulihkan stok per satuan", async () => {
  await buatKonsinyasi({ items: [ctx.produkSatuanId, ctx.dusSatuanId].map(produkSatuanId => ({
    produkSatuanId, sku: ctx.sku, namaProduk: ctx.namaProduk, qtyKonsinyasi: 2, hargaBeli: 100, hargaJual: 200,
  })) });
  const stok = async () => expectOk(await api("GET", `/stok/${ctx.sku}`), 200, "stok").satuan.map((s: { qty: number }) => s.qty);
  const awal = await stok();
  const item = { namaProduk: ctx.namaProduk, qty: 1, harga: 200 };
  const order = expectOk(await api("POST", "/pesanan", {
    metodeBayar: "Tunai", items: [ctx.produkSatuanId, ctx.dusSatuanId].map(produkSatuanId => ({ ...item, produkSatuanId })),
  }), 201, "jual dua satuan");
  const kembali = (pesananItemId?: number) => api("POST", `/pesanan/${order.noPesanan}/retur`, {
    tipe: "sebagian", alasan: "uji satuan", items: [{ ...item, pesananItemId }],
  });
  assert.equal((await kembali()).status, 422);
  for (const baris of order.items) assert.equal((await kembali(baris.id)).status, 201);
  assert.deepEqual(await stok(), awal);
});

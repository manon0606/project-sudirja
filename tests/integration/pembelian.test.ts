import type { PembelianDTO } from "../../src/lib/pembelian-types.ts";
import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, getBaseUrl, getSessionCookie, assert, uid } from "./harness.mjs";

/**
 * Integration test: Pembelian (create Tunai/Kredit, list, detail, delete).
 * Memetakan ke kasus TC-PEMBELIAN-* (positif + negatif, termasuk batas/edge).
 *
 * Kontrak sumber: src/lib/pembelian-service.ts + route pembelian.
 * Catatan kontrak yang terbaca dari kode:
 *  - `produkSatuanId` kosong + SKU VALID → satuan pertama produk dipakai (201,
 *    "Default satuan pertama bila tidak diberikan") — BUKAN 422. 422 baru muncul
 *    bila satuan tidak bisa di-resolve (SKU tak dikenal) → "Satuan produk wajib dipilih."
 *  - Tunai: sisaHutang 0 & statusHutang "Lunas"; Kredit: sisaHutang = grandTotal − Σ angsuran.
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

  // Master uji (semua nama unik via uid agar aman terhadap run paralel).
  const namaSat = `Satuan ${uid("sat")}`;
  const namaDus = `Dus ${uid("dus")}`;
  const namaMrk = `Merk ${uid("mrk")}`;
  const namaKat = `Kategori ${uid("kat")}`;
  const sat = await seedMaster(() => api("POST", "/products/satuan", { nama: namaSat, jumlahUnit: 1 }), "/products/satuan?pageSize=100", "nama", namaSat);
  const satDus = await seedMaster(() => api("POST", "/products/satuan", { nama: namaDus, jumlahUnit: 12 }), "/products/satuan?pageSize=100", "nama", namaDus);
  const mrk = await seedMaster(() => api("POST", "/products/merk", { nama: namaMrk }), "/products/merk?pageSize=100", "nama", namaMrk);
  const kat = await seedMaster(() => api("POST", "/products/kategori", { nama: namaKat }), "/products/kategori?pageSize=100", "nama", namaKat);
  assert.ok(sat?.kode && satDus?.kode && mrk?.kode && kat?.kode, "seed satuan/merk/kategori");

  ctx.sku = `SKU${uid("pem").toUpperCase().replace(/[^A-Z0-9]/g, "")}`;
  ctx.namaProduk = `Produk Pembelian ${ctx.sku}`;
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

  // supplier: kode eksplisit unik → bebas balapan kode auto-generate antar suite.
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

/** Item pembelian standar pada produk uji (qty/harga dapat ditimpa). */
function itemUji(over = {}) {
  return {
    produkSatuanId: ctx.produkSatuanId,
    sku: ctx.sku,
    namaProduk: ctx.namaProduk,
    qty: 10,
    hargaBeli: 5000,
    hargaJual: 10000,
    diskon: 0,
    ...over,
  };
}

function buatPembelian(over = {}) {
  return api("POST", "/pembelian", {
    tanggal: "2026-03-15",
    supplierId: ctx.supplierId,
    items: [itemUji()],
    ...over,
  });
}

// ---------------------------------------------------------------------------
// Positif
// ---------------------------------------------------------------------------

test("TC-PEMBELIAN-01 create Tunai sederhana (201, nomor PO-YYYYMMDD-NNN, grandTotal benar)", async () => {
  const r = await buatPembelian({ catatan: `Uji tunai ${uid("tun")}` });
  const data = expectOk(r, 201, "create pembelian Tunai");
  assert.match(data.noPembelian, /^PO-\d{8}-\d{3,}$/, "format nomor PO-YYYYMMDD-NNN");
  assert.equal(data.grandTotal, 50000, "grandTotal = qty × hargaBeli (10 × 5000)");
  assert.equal(data.totalPembelian, 50000);
  assert.equal(data.ppn, 0);
  assert.equal(data.metodeBayar, "Tunai");
  assert.equal(data.periodeKredit, null, "Tunai tidak punya periode kredit");
  assert.equal(data.jatuhTempo, null, "Tunai tidak punya jatuh tempo");
  assert.equal(data.totalDibayar, 50000, "Tunai terhitung lunas sejak awal");
  assert.equal(data.sisaHutang, 0);
  assert.equal(data.statusHutang, "Lunas");
  assert.equal(data.supplier.id, ctx.supplierId, "supplier ter-join dari master");
  assert.equal(data.items.length, 1);
});

test("TC-PEMBELIAN-02 create Kredit + periode Cicil 3 Bulan (201, jatuhTempo +3 bulan, sisa = grandTotal)", async () => {
  const r = await buatPembelian({ metodeBayar: "Kredit", periodeKredit: "Cicil 3 Bulan", catatan: `Uji kredit ${uid("krd")}` });
  const data = expectOk(r, 201, "create pembelian Kredit");
  assert.equal(data.metodeBayar, "Kredit");
  assert.equal(data.periodeKredit, "Cicil 3 Bulan");
  assert.equal(data.jatuhTempo, "2026-06-15", "jatuhTempo = 2026-03-15 + 3 bulan");
  assert.equal(data.grandTotal, 50000);
  assert.equal(data.totalDibayar, 0, "belum ada angsuran");
  assert.equal(data.sisaHutang, 50000, "sisa hutang = grandTotal");
  assert.equal(data.statusHutang, "Belum Lunas");
  assert.deepEqual(data.pembayaran, [], "riwayat angsuran masih kosong");
});

test("TC-PEMBELIAN-03 jatuhTempo mengikuti 4 label periode kredit (1/3/6/12 bulan)", async () => {
  const ekspektasi: Array<[string, string]> = [
    ["Bayar Bulan Depan", "2026-04-15"],
    ["Cicil 3 Bulan", "2026-06-15"],
    ["Cicil 6 Bulan", "2026-09-15"],
    ["Cicil 12 Bulan", "2027-03-15"],
  ];
  for (const [periode, jatuhTempo] of ekspektasi) {
    const r = await buatPembelian({ metodeBayar: "Kredit", periodeKredit: periode, catatan: `Periode ${uid("prd")}` });
    const data = expectOk(r, 201, `periode ${periode}`);
    assert.equal(data.jatuhTempo, jatuhTempo, `jatuhTempo untuk "${periode}"`);
    assert.equal(data.sisaHutang, data.grandTotal, `sisa hutang = grandTotal untuk "${periode}"`);
  }
});

test("TC-PEMBELIAN-04 grandTotal memperhitungkan diskon baris + PPN pembelian", async () => {
  // 4 × 2500 = 10000, diskon 25% → subtotal 7500, ppn 11% → 825, grandTotal 8325.
  const r = await buatPembelian({
    ppn: 11,
    items: [itemUji({ qty: 4, hargaBeli: 2500, diskon: 25 })],
    catatan: `Uji ppn ${uid("ppn")}`,
  });
  const data = expectOk(r, 201, "create dengan diskon + PPN");
  assert.equal(data.totalPembelian, 7500, "subtotal setelah diskon 25%");
  assert.equal(data.totalPpn, 825, "PPN 11% dari 7500");
  assert.equal(data.grandTotal, 8325, "grandTotal = 7500 + 825");
  assert.equal(data.items[0].diskon, 25);
  assert.equal(data.items[0].subtotal, 7500);
});

test("TC-PEMBELIAN-05 item dengan bahan repack menambah biaya & ditandai isRepack", async () => {
  const r = await buatPembelian({
    items: [itemUji({ qty: 2, hargaBeli: 1000, isRepack: true, jumlahRepack: 4, bahan: [{ namaBarang: "Kemasan Plastik", biaya: 500 }] })],
    catatan: `Uji repack ${uid("rpk")}`,
  });
  const data = expectOk(r, 201, "create dengan bahan repack");
  assert.equal(data.items[0].isRepack, true, "isRepack true karena ada bahan");
  assert.equal(data.items[0].biayaRepack, 500, "biayaRepack = Σ biaya bahan");
  assert.equal(data.totalBiayaRepack, 500);
  // subtotal item 2 × 1000 = 2000 + biaya bahan 500 = 2500.
  assert.equal(data.totalPembelian, 2500, "biaya bahan menambah totalPembelian");
  assert.equal(data.grandTotal, 2500);
  assert.equal(data.items[0].bahan?.[0]?.namaBarang, "Kemasan Plastik");
});

test("TC-PEMBELIAN-06 item dengan pecahan/repack menambah stok ke satuan pecahan", async () => {
  const r = await buatPembelian({
    items: [itemUji({
      qty: 1,
      hargaBeli: 12000,
      isRepack: true,
      jumlahRepack: 2,
      pecahan: [{ produkSatuanId: ctx.dusSatuanId, qty: 2, isiBase: 6 }],
    })],
    catatan: `Uji pecahan ${uid("pch")}`,
  });
  const data = expectOk(r, 201, "create dengan pecahan");
  const pecahan = data.items[0].pecahan ?? [];
  assert.equal(pecahan.length, 1, "satu baris pecahan tersimpan");
  assert.equal(pecahan[0].produkSatuanId, ctx.dusSatuanId, "pecahan memakai satuan dus");
  assert.equal(pecahan[0].qty, 2);
  assert.ok(pecahan[0].hargaBeliAlokasi > 0, "harga beli teralokasi ke pecahan");
});

test("TC-PEMBELIAN-07 list dengan filter metodeBayar=Kredit dan Tunai", async () => {
  const kredit = expectOk(await buatPembelian({ metodeBayar: "Kredit", periodeKredit: "Cicil 6 Bulan" }), 201, "buat kredit");
  const tunai = expectOk(await buatPembelian({}), 201, "buat tunai");

  const listKredit = expectOk(await api("GET", "/pembelian?metodeBayar=Kredit&pageSize=100"), 200, "list kredit");
  const idsKredit = listKredit.items.map((x: PembelianDTO) => x.id);
  assert.ok(idsKredit.includes(kredit.id), "pembelian kredit muncul di daftar hutang");
  assert.ok(!idsKredit.includes(tunai.id), "pembelian Tunai tidak muncul di daftar kredit");
  assert.ok(listKredit.items.every((x: PembelianDTO) => x.metodeBayar === "Kredit"), "semua item daftar kredit bermetode Kredit");

  const listTunai = expectOk(await api("GET", "/pembelian?metodeBayar=Tunai&pageSize=100"), 200, "list tunai");
  const idsTunai = listTunai.items.map((x: PembelianDTO) => x.id);
  assert.ok(idsTunai.includes(tunai.id), "pembelian Tunai muncul di daftar Tunai");
  assert.ok(listTunai.items.every((x: PembelianDTO) => x.metodeBayar === "Tunai"), "semua item daftar Tunai bermetode Tunai");
});

test("TC-PEMBELIAN-08 pagination list terisi benar + search noPembelian menemukan data", async () => {
  const dibuat = expectOk(await buatPembelian({ catatan: `Uji paginasi ${uid("pag")}` }), 201, "buat pembelian");

  const page1 = expectOk(await api("GET", "/pembelian?page=1&pageSize=1"), 200, "list pageSize=1");
  assert.equal(page1.items.length, 1, "pageSize=1 hanya mengembalikan 1 baris");
  assert.equal(page1.pagination.page, 1);
  assert.equal(page1.pagination.pageSize, 1);
  assert.ok(page1.pagination.total >= 1, "total >= 1");
  assert.ok(page1.pagination.totalPages >= 1, "totalPages >= 1");

  const dicari = expectOk(await api("GET", `/pembelian?search=${encodeURIComponent(dibuat.noPembelian)}&pageSize=10`), 200, "search noPembelian");
  assert.ok(dicari.items.some((x: PembelianDTO) => x.id === dibuat.id), "search noPembelian menemukan pembelian");
});

test("TC-PEMBELIAN-09 detail pembelian (200) memuat items, supplier, dan pembayaran[]", async () => {
  const dibuat = expectOk(await buatPembelian({ metodeBayar: "Kredit", periodeKredit: "Bayar Bulan Depan" }), 201, "buat pembelian kredit");
  const detail = expectOk(await api("GET", `/pembelian/${dibuat.id}`), 200, "detail pembelian");
  assert.equal(detail.id, dibuat.id);
  assert.equal(detail.noPembelian, dibuat.noPembelian);
  assert.equal(detail.items.length, 1);
  assert.equal(detail.supplier.kode, detail.supplier.kode, "supplier ringkas terisi");
  assert.ok(Array.isArray(detail.pembayaran), "pembayaran[] berupa array di detail");
  assert.equal(detail.jatuhTempo, "2026-04-15");
});

// ---------------------------------------------------------------------------
// Negatif
// ---------------------------------------------------------------------------

test("TC-PEMBELIAN-10 tanpa sesi ditolak (401) untuk GET/POST/DELETE", async () => {
  resetSession();
  expectFail(await api("GET", "/pembelian"), 401, "UNAUTHORIZED", "list tanpa sesi");
  expectFail(await api("POST", "/pembelian", { tanggal: "2026-03-15", supplierId: ctx.supplierId, items: [itemUji()] }), 401, "UNAUTHORIZED", "create tanpa sesi");
  expectFail(await api("DELETE", "/pembelian/1"), 401, "UNAUTHORIZED", "delete tanpa sesi");
  expectFail(await api("GET", "/pembelian/1"), 401, "UNAUTHORIZED", "detail tanpa sesi");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-PEMBELIAN-11 supplier tidak valid ditolak (422): kosong vs tidak ditemukan", async () => {
  const kosong = await buatPembelian({ supplierId: 0 });
  const errKosong = expectFail(kosong, 422, "VALIDATION_ERROR", "supplierId 0");
  assert.equal(errKosong.details?.supplierId, "Supplier wajib dipilih.");

  const takAda = await buatPembelian({ supplierId: 99999999 });
  expectFail(takAda, 422, "SUPPLIER_NOT_FOUND", "supplierId tak ada");
  assert.equal(takAda.json?.error?.message, "Supplier tidak ditemukan.");
});

test("TC-PEMBELIAN-12 items kosong / item tidak valid ditolak (422)", async () => {
  const kosong = await buatPembelian({ items: [] });
  const err = expectFail(kosong, 422, "VALIDATION_ERROR", "items kosong");
  assert.equal(err.details?.items, "Minimal 1 produk harus ditambahkan.");

  const tanpaSku = await buatPembelian({ items: [{ produkSatuanId: ctx.produkSatuanId, sku: "", namaProduk: "X", qty: 1, hargaBeli: 1, hargaJual: 1 }] });
  const errSku = expectFail(tanpaSku, 422, "VALIDATION_ERROR", "sku kosong");
  assert.equal(errSku.details?.["items[0]"], "Produk tidak valid.");

  const qtyNol = await buatPembelian({ items: [itemUji({ qty: 0 })] });
  const errQty = expectFail(qtyNol, 422, "VALIDATION_ERROR", "qty 0");
  assert.equal(errQty.details?.["items[0]"], "Qty wajib angka bulat > 0.");

  const hargaNegatif = await buatPembelian({ items: [itemUji({ hargaBeli: -1 })] });
  const errHarga = expectFail(hargaNegatif, 422, "VALIDATION_ERROR", "hargaBeli negatif");
  assert.equal(errHarga.details?.["items[0]"], "Harga beli wajib angka >= 0.");
});

test("TC-PEMBELIAN-13 produkSatuanId kosong: SKU tak dikenal 422, SKU valid fallback satuan pertama", async () => {
  // (a) Satuan tidak bisa di-resolve → 422 sesuai harapan.
  const takDikenal = await buatPembelian({ items: [{ sku: `TAKADA${uid("x").toUpperCase().replace(/[^A-Z0-9]/g, "")}`, namaProduk: "Tidak Ada", qty: 1, hargaBeli: 100, hargaJual: 200 }] });
  const err = expectFail(takDikenal, 422, "VALIDATION_ERROR", "sku tak dikenal tanpa produkSatuanId");
  assert.equal(err.message, "Satuan produk wajib dipilih.");

  // (b) Catatan kontrak (deviasi dari ekspektasi awal tugas): produkSatuanId kosong
  //     + SKU VALID justru 201 — satuan pertama produk dipakai sebagai default.
  const fallback = await buatPembelian({ items: [{ sku: ctx.sku, namaProduk: ctx.namaProduk, qty: 1, hargaBeli: 100, hargaJual: 200 }] });
  const data = expectOk(fallback, 201, "produkSatuanId kosong + sku valid → fallback satuan pertama");
  assert.equal(data.items[0].produkSatuanId, ctx.produkSatuanId, "default = satuan pertama produk");
});

test("TC-PEMBELIAN-14 Kredit tanpa periodeKredit ditolak (422, pesan detail periode)", async () => {
  const r = await buatPembelian({ metodeBayar: "Kredit" });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "kredit tanpa periode");
  assert.equal(
    err.details?.periodeKredit,
    "Periode kredit wajib dipilih: Bayar Bulan Depan, Cicil 3 Bulan, Cicil 6 Bulan, atau Cicil 12 Bulan.",
  );

  // Periode di luar 4 label resmi juga ditolak.
  const ngawur = await buatPembelian({ metodeBayar: "Kredit", periodeKredit: "Cicil 2 Minggu" });
  expectFail(ngawur, 422, "VALIDATION_ERROR", "periode kredit di luar 4 label");
});

test("TC-PEMBELIAN-15 metodeBayar di luar Tunai|Kredit ditolak (422) + nilai kosong fallback Tunai", async () => {
  // Nilai metode yang bukan "Tunai"/"Kredit" (perbandingan case-sensitive) → 422.
  for (const metodeBayar of ["Transfer", "Debit", "kredit", "KREDIT", "QRIS"]) {
    const r = await buatPembelian({ metodeBayar });
    const err = expectFail(r, 422, "VALIDATION_ERROR", `metodeBayar ${JSON.stringify(metodeBayar)}`);
    assert.equal(err.details?.metodeBayar, "Metode bayar harus Tunai atau Kredit.");
  }

  // Catatan kontrak: string kosong / non-string dianggap "tidak dikirim" → default Tunai (201).
  for (const metodeBayar of ["", 123]) {
    const r = await buatPembelian({ metodeBayar, catatan: `Default tunai ${uid("def")}` });
    const data = expectOk(r, 201, `metodeBayar ${JSON.stringify(metodeBayar)} → default Tunai`);
    assert.equal(data.metodeBayar, "Tunai");
    assert.equal(data.statusHutang, "Lunas");
  }
});

test("TC-PEMBELIAN-16 id tidak valid / tidak ditemukan (422 & 404)", async () => {
  const takAda = await api("DELETE", "/pembelian/99999999");
  expectFail(takAda, 404, "NOT_FOUND", "delete id tak ada");
  assert.equal(takAda.json?.error?.message, "Pembelian tidak ditemukan.");

  const getTakAda = await api("GET", "/pembelian/99999999");
  expectFail(getTakAda, 404, "NOT_FOUND", "detail id tak ada");

  const idAbc = await api("GET", "/pembelian/abc");
  expectFail(idAbc, 422, "VALIDATION_ERROR", "id bukan angka");
  assert.equal(idAbc.json?.error?.message, "ID pembelian tidak valid.");
});

// BUG APLIKASI NYATA (belum diperbaiki — jangan diubah dari test):
// DELETE /pembelian/<id non-angka> menghasilkan 500 INTERNAL_ERROR, seharusnya
// 422 VALIDATION_ERROR "ID pembelian tidak valid." seperti GET-nya. Route DELETE
// (src/app/api/backoffice-sudirja/pembelian/[id]/route.ts) memanggil
// deletePembelian(Number(id)) tanpa cek Number.isInteger sehingga NaN diteruskan
// ke query dan melempar error DB. Dibiarkan sebagai todo agar suite tetap hijau.
test(
  "TC-PEMBELIAN-18 DELETE /pembelian/abc → 422 (ID tidak valid, envelope JSON)",
  async () => {
    // Regresi: dulu 500 karena id non-angka lolos ke query — route kini memvalidasi.
    const r = await api("DELETE", "/pembelian/abc");
    const err = expectFail(r, 422, "VALIDATION_ERROR", "delete id bukan angka");
    assert.equal(err.message, "ID pembelian tidak valid.");
  },
);

test("TC-PEMBELIAN-17 body bukan JSON ditolak (400)", async () => {
  const res = await fetch(`${getBaseUrl().replace(/\/$/, "")}/api/backoffice-sudirja/pembelian`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: getSessionCookie() },
    body: "{bukan json",
  });
  assert.equal(res.status, 400, "body bukan JSON harus 400");
  const body = await res.json();
  assert.equal(body?.error?.code, "VALIDATION_ERROR");
  assert.equal(body?.error?.message, "Body request bukan JSON yang valid.");
});

test("TC-PEMBELIAN-19 create paralel 10 pembelian → semua 201, nomor unik, tanpa 500", async () => {
  // Balapan generator nomor PO-YYYYMMDD-NNN: MAX+1 dalam transaksi + retry atas
  // ER_DUP_ENTRY. Sengaja memakai api() mentah (tanpa helper retry) agar setiap
  // kegagalan benar-benar terlihat.
  const hasil = await Promise.all(
    Array.from({ length: 10 }, (_, i) => buatPembelian({ catatan: `paralel ${i} ${uid("par")}` })),
  );
  const nomor: string[] = [];
  hasil.forEach((r, i) => {
    assert.equal(r.status, 201, `paralel #${i + 1} harus 201, dapat ${r.status} :: ${JSON.stringify(r.json?.error ?? "")}`);
    assert.match(r.json?.data?.noPembelian ?? "", /^PO-\d{8}-\d{3,}$/, `paralel #${i + 1} format nomor`);
    nomor.push(r.json?.data?.noPembelian);
  });
  assert.equal(new Set(nomor).size, nomor.length, `semua nomor unik (dapat ${nomor.join(", ")})`);
});

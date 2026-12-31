import type { PembelianDTO } from "../../src/lib/pembelian-types.ts";
import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, getBaseUrl, getSessionCookie, assert, uid } from "./harness.mjs";

/**
 * Integration test: Hutang (daftar pembelian Kredit + pembayaran/angsuran).
 * Memetakan ke kasus TC-HUTANG-* (positif + negatif, termasuk batas/edge).
 *
 * Kontrak sumber: src/lib/pembelian-service.ts (bayarPembelian, validateBayarPembelian,
 * hitungPosisiHutang) + route pembelian/[id]/bayar.
 *  - Daftar hutang = GET /pembelian?metodeBayar=Kredit.
 *  - Tunai: sisaHutang 0, statusHutang "Lunas"; Kredit: sisaHutang = grandTotal − Σ angsuran.
 *  - POST bayar → 200 (bukan 201), pencatat diambil dari sesi admin.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

const ctx = { supplierId: 0, sku: "", namaProduk: "", produkSatuanId: 0 };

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
  const namaMrk = `Merk ${uid("mrk")}`;
  const namaKat = `Kategori ${uid("kat")}`;
  const sat = await seedMaster(() => api("POST", "/products/satuan", { nama: namaSat, jumlahUnit: 1 }), "/products/satuan?pageSize=100", "nama", namaSat);
  const mrk = await seedMaster(() => api("POST", "/products/merk", { nama: namaMrk }), "/products/merk?pageSize=100", "nama", namaMrk);
  const kat = await seedMaster(() => api("POST", "/products/kategori", { nama: namaKat }), "/products/kategori?pageSize=100", "nama", namaKat);
  assert.ok(sat?.kode && mrk?.kode && kat?.kode, "seed satuan/merk/kategori");

  ctx.sku = `SKU${uid("hut").toUpperCase().replace(/[^A-Z0-9]/g, "")}`;
  ctx.namaProduk = `Produk Hutang ${ctx.sku}`;
  const prod = await api("POST", "/products/produk", {
    sku: ctx.sku,
    nama: ctx.namaProduk,
    status: "active",
    kategoriKode: kat.kode,
    merkKode: mrk.kode,
    satuan: [{ satuanKode: sat.kode, kodeItem: `${ctx.sku}-PCS`, harga: 10000 }],
  });
  assert.equal(prod.status, 201, `seed produk: ${JSON.stringify(prod.json?.error ?? prod.json?.data)}`);

  const detail = await api("GET", `/products/produk/${ctx.sku}`);
  ctx.produkSatuanId = detail.json?.data?.satuan?.[0]?.id;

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

/** Buat pembelian Kredit baru (grandTotal = qty × hargaBeli = 50000). */
async function buatHutang(over = {}) {
  const r = await api("POST", "/pembelian", {
    tanggal: "2026-03-15",
    supplierId: ctx.supplierId,
    metodeBayar: "Kredit",
    periodeKredit: "Cicil 3 Bulan",
    items: [{
      produkSatuanId: ctx.produkSatuanId,
      sku: ctx.sku,
      namaProduk: ctx.namaProduk,
      qty: 10,
      hargaBeli: 5000,
      hargaJual: 10000,
      diskon: 0,
    }],
    ...over,
  });
  return expectOk(r, 201, "buat pembelian Kredit");
}

async function bayar(id: number | string, body: Record<string, unknown>) {
  return api("POST", `/pembelian/${id}/bayar`, body);
}

// ---------------------------------------------------------------------------
// Positif
// ---------------------------------------------------------------------------

test("TC-HUTANG-01 daftar hutang = pembelian Kredit saja (Tunai tidak ikut)", async () => {
  const hutang = await buatHutang();
  const tunai = expectOk(await api("POST", "/pembelian", {
    tanggal: "2026-03-15",
    supplierId: ctx.supplierId,
    metodeBayar: "Tunai",
    items: [{ produkSatuanId: ctx.produkSatuanId, sku: ctx.sku, namaProduk: ctx.namaProduk, qty: 1, hargaBeli: 1000, hargaJual: 2000 }],
  }), 201, "buat pembelian Tunai");

  const list = expectOk(await api("GET", "/pembelian?metodeBayar=Kredit&pageSize=100"), 200, "daftar hutang");
  const ids = list.items.map((x: PembelianDTO) => x.id);
  assert.ok(ids.includes(hutang.id), "pembelian Kredit tampil di daftar hutang");
  assert.ok(!ids.includes(tunai.id), "pembelian Tunai tidak tampil di daftar hutang");
  assert.ok(list.items.every((x: PembelianDTO) => x.metodeBayar === "Kredit"), "semua baris bermetode Kredit");
  const baris = list.items.find((x: PembelianDTO) => x.id === hutang.id);
  assert.equal(baris.statusHutang, "Belum Lunas");
  assert.equal(baris.sisaHutang, baris.grandTotal);
  assert.equal(baris.totalDibayar, 0);
});

test("TC-HUTANG-02 bayar sebagian → totalDibayar & sisaHutang turun, pembayaran[] bertambah", async () => {
  const hutang = await buatHutang(); // grandTotal 50000
  const r = await bayar(hutang.id, { jumlah: 20000, catatan: "Angsuran pertama" });
  const data = expectOk(r, 200, "bayar sebagian");
  assert.equal(data.totalDibayar, 20000);
  assert.equal(data.sisaHutang, 30000, "sisaHutang = grandTotal − jumlah");
  assert.equal(data.statusHutang, "Belum Lunas");
  assert.equal(data.pembayaran.length, 1, "riwayat pembayaran bertambah 1");
  assert.equal(data.pembayaran[0].jumlah, 20000);
  assert.equal(data.pembayaran[0].catatan, "Angsuran pertama");
  assert.ok(data.pembayaran[0].dicatatOleh, "pencatat diambil dari sesi admin");
});

test("TC-HUTANG-03 bayar kedua → total terakumulasi & riwayat berurutan", async () => {
  const hutang = await buatHutang();
  expectOk(await bayar(hutang.id, { jumlah: 10000, catatan: "Angsuran 1" }), 200, "bayar 1");
  const data = expectOk(await bayar(hutang.id, { jumlah: 15000, catatan: "Angsuran 2" }), 200, "bayar 2");
  assert.equal(data.totalDibayar, 25000, "totalDibayar = Σ angsuran");
  assert.equal(data.sisaHutang, 25000);
  assert.equal(data.pembayaran.length, 2);
  assert.equal(data.pembayaran[0].jumlah, 10000, "riwayat urut ascending");
  assert.equal(data.pembayaran[1].jumlah, 15000);
  assert.ok(data.pembayaran[0].id < data.pembayaran[1].id, "id riwayat menaik");
});

test("TC-HUTANG-04 bayar pelunasan → statusHutang Lunas, sisaHutang 0", async () => {
  const hutang = await buatHutang();
  expectOk(await bayar(hutang.id, { jumlah: 20000 }), 200, "bayar sebagian");
  const lunas = expectOk(await bayar(hutang.id, { jumlah: 30000 }), 200, "pelunasan");
  assert.equal(lunas.totalDibayar, 50000);
  assert.equal(lunas.sisaHutang, 0);
  assert.equal(lunas.statusHutang, "Lunas");
  assert.equal(lunas.pembayaran.length, 2);
});

test("TC-HUTANG-05 detail pembelian konsisten setelah pembayaran (riwayat + totalDibayar)", async () => {
  const hutang = await buatHutang();
  const hasilBayar = expectOk(await bayar(hutang.id, { jumlah: 12500, catatan: "Cek konsistensi" }), 200, "bayar");
  const detail = expectOk(await api("GET", `/pembelian/${hutang.id}`), 200, "detail");
  assert.equal(detail.totalDibayar, hasilBayar.totalDibayar, "detail memuat totalDibayar yang sama");
  assert.equal(detail.sisaHutang, hasilBayar.sisaHutang);
  assert.equal(detail.pembayaran?.length, 1);
  assert.equal(detail.pembayaran?.[0]?.catatan, "Cek konsistensi");
  assert.equal(detail.statusHutang, "Belum Lunas");
});

test("TC-HUTANG-06 bayar tanpa catatan & dengan nominal desimal diterima", async () => {
  const hutang = await buatHutang();
  const data = expectOk(await bayar(hutang.id, { jumlah: 1250.5 }), 200, "bayar desimal tanpa catatan");
  assert.equal(data.totalDibayar, 1250.5, "nominal desimal diterima (bukan wajib integer)");
  assert.equal(data.pembayaran[0].catatan, null, "catatan opsional → null");
  assert.equal(data.sisaHutang, 48749.5);
});

// ---------------------------------------------------------------------------
// Negatif
// ---------------------------------------------------------------------------

test("TC-HUTANG-07 tanpa sesi ditolak (401) untuk daftar hutang & bayar", async () => {
  resetSession();
  expectFail(await api("GET", "/pembelian?metodeBayar=Kredit"), 401, "UNAUTHORIZED", "daftar hutang tanpa sesi");
  expectFail(await api("POST", "/pembelian/1/bayar", { jumlah: 1000 }), 401, "UNAUTHORIZED", "bayar tanpa sesi");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-HUTANG-08 jumlah ≤ 0 ditolak (422, pesan literal)", async () => {
  const hutang = await buatHutang();
  for (const jumlah of [0, -1, -5000]) {
    const r = await bayar(hutang.id, { jumlah });
    const err = expectFail(r, 422, "VALIDATION_ERROR", `jumlah ${jumlah}`);
    assert.equal(err.details?.jumlah, "Jumlah pembayaran harus lebih dari Rp 0.");
    assert.equal(err.message, "Data pembayaran tidak valid.");
  }
  const cek = expectOk(await api("GET", `/pembelian/${hutang.id}`), 200, "cek setelah ditolak");
  assert.equal(cek.totalDibayar, 0, "pembayaran ditolak tidak mengubah sisa hutang");
});

test("TC-HUTANG-09 jumlah melebihi sisa hutang ditolak (422, pesan menyebut sisa)", async () => {
  const hutang = await buatHutang();
  const r = await bayar(hutang.id, { jumlah: 50001 });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "jumlah > sisa");
  assert.equal(err.message, "Data pembayaran tidak valid.");
  assert.ok(
    /^Jumlah pembayaran melebihi sisa hutang \(Rp 50\.000\)\.$/.test(err.details?.jumlah ?? ""),
    `details.jumlah menyebut sisa hutang, dapat: ${err.details?.jumlah}`,
  );

  // Pas dengan sisa masih diterima (batas atas inklusif).
  const pas = await bayar(hutang.id, { jumlah: 50000 });
  expectOk(pas, 200, "bayar pas dengan sisa");
  assert.equal(pas.json?.data?.statusHutang, "Lunas");
});

test("TC-HUTANG-10 jumlah bukan angka ditolak (422)", async () => {
  const hutang = await buatHutang();
  for (const jumlah of ["abc", null, undefined, ""]) {
    const r = await bayar(hutang.id, { jumlah });
    expectFail(r, 422, "VALIDATION_ERROR", `jumlah ${JSON.stringify(jumlah)}`);
    assert.equal(r.json?.error?.details?.jumlah, "Jumlah pembayaran harus lebih dari Rp 0.");
  }
});

test("TC-HUTANG-11 bayar pada pembelian Tunai ditolak (422, pesan literal metode Kredit)", async () => {
  const tunai = expectOk(await api("POST", "/pembelian", {
    tanggal: "2026-03-15",
    supplierId: ctx.supplierId,
    metodeBayar: "Tunai",
    items: [{ produkSatuanId: ctx.produkSatuanId, sku: ctx.sku, namaProduk: ctx.namaProduk, qty: 1, hargaBeli: 1000, hargaJual: 2000 }],
  }), 201, "buat pembelian Tunai");
  const r = await bayar(tunai.id, { jumlah: 500 });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "bayar pembelian Tunai");
  assert.equal(err.message, "Pembayaran angsuran hanya dapat dicatat untuk pembelian dengan metode Kredit.");
});

test("TC-HUTANG-12 id tidak valid / tidak ditemukan (422 & 404)", async () => {
  const takAda = await bayar(99999999, { jumlah: 1000 });
  expectFail(takAda, 404, "NOT_FOUND", "bayar id tak ada");
  assert.equal(takAda.json?.error?.message, "Pembelian tidak ditemukan.");

  const idAbc = await bayar("abc", { jumlah: 1000 });
  expectFail(idAbc, 422, "VALIDATION_ERROR", "bayar id bukan angka");
  assert.equal(idAbc.json?.error?.message, "ID pembelian tidak valid.");
});

test("TC-HUTANG-13 body bukan JSON ditolak (400)", async () => {
  const hutang = await buatHutang();
  const res = await fetch(`${getBaseUrl().replace(/\/$/, "")}/api/backoffice-sudirja/pembelian/${hutang.id}/bayar`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: getSessionCookie() },
    body: "{bukan json",
  });
  assert.equal(res.status, 400, "body bukan JSON harus 400");
  const body = await res.json();
  assert.equal(body?.error?.code, "VALIDATION_ERROR");
  assert.equal(body?.error?.message, "Body request bukan JSON yang valid.");
});

test("dua pelunasan bersamaan hanya mendebit sisa hutang satu kali", async () => {
  const hutang = await buatHutang();
  const lunasi = () => bayar(hutang.id, { jumlah: hutang.sisaHutang });
  const hasil = await Promise.all([lunasi(), lunasi()]);
  assert.deepEqual(hasil.map(r => r.status).sort(), [200, 422]);
  const detail = expectOk(await api("GET", `/pembelian/${hutang.id}`), 200, "periksa saldo");
  assert.equal(detail.pembayaran.length, 1);
  assert.equal(detail.sisaHutang, 0);
  assert.equal(detail.totalDibayar, hutang.sisaHutang);
});

test("laporan sebelum tanggal bayar tidak berubah setelah pelunasan hutang", async () => {
  const hutang = await buatHutang({ tanggal: "2020-01-31T16:59:59Z" });
  const posisi = async (periode: string) => {
    const laporan = expectOk(await api("GET", "/laporan?" + periode), 200, "posisi hutang");
    return laporan.rincian.hutang.find((row: { noPembelian: string }) => row.noPembelian === hutang.noPembelian);
  };
  const januari = "tipe=monthly&dateFrom=2020-01";
  const awal = await posisi(januari);
  assert.equal(awal.sisaHutang, hutang.grandTotal);
  expectOk(await bayar(hutang.id, { jumlah: hutang.grandTotal }), 200, "pelunasan");
  assert.deepEqual(await posisi(januari), awal);
  assert.deepEqual(await posisi("tipe=daily&dateFrom=2020-01-31"), awal);
  assert.equal(await posisi("tipe=daily"), undefined);
});

import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, assert } from "./harness.mjs";

/**
 * Integration test: Laporan Keuangan (+ Aset / Modal Awal).
 * Memetakan ke kasus TC-LAPORAN-* di docs/TEST_CASES.md.
 *
 * Kontrak sumber: src/lib/laporan-types.ts + laporan-service.ts + route /laporan.
 *
 * PENTING — angka laporan bersifat KUMULATIF (seluruh isi DB uji terhitung, dan
 * suite lain menulis ke DB yang sama secara paralel). Karena itu suite ini TIDAK
 * pernah menguji angka global yang persis nol/persis sekian. Yang diuji:
 *  - struktur & tipe seluruh field summary/rincian;
 *  - invarian relasional yang selalu benar untuk data apa pun
 *    (aset = totalModalAwal + totalPemasukanKumulatif − totalPengeluaranKumulatif,
 *    labaBersih = totalPemasukan − totalPengeluaran, totalHutang/totalPiutang =
 *    Σ sisa rincian, totalX = Σ rincian.X, jumlahTransaksi = rincian.penjualan.length);
 *  - kontribusi data uji SENDIRI dicari lewat noPesanan/keterangan uid (bukan total global);
 *  - "bertambah sejumlah X" diuji sebagai DELTA antara rincian sebelum vs sesudah
 *    create — deterministik walau ada entri lain masuk di tengah test.
 *
 * Kontrak parameter laporan (TC-LAPORAN-16):
 *  - `tipe` tak dikenal / `dateFrom` atau `dateTo` tidak sah → 422 VALIDATION_ERROR
 *    ("Tipe laporan harus daily, monthly, yearly, atau custom." /
 *    "Tanggal laporan tidak valid.");
 *  - tanpa `tipe` → default daily; `custom` tanpa dateFrom → 200 (default bulan berjalan);
 *  - `dateTo < dateFrom` → 200 dgn rentang terbalik (rincian kosong, summary 0).
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

/**
 * Seed data master dgn RETRY pada 409/500. Kode referensi aplikasi (SAT-/MRK-/
 * KAT-/CUST-/SUP-) dibuat server-side dgn pola MAX+1 tanpa penguncian, sehingga
 * dua suite paralel bisa menghasilkan kode sama → ER_DUP_ENTRY. Route lalu
 * melaporkannya sebagai 409 DUPLICATE_NAME ("Nama satuan sudah ada.") walau yang
 * bentrok sebenarnya KODE — bug konkurensi nyata (lihat laporan suite).
 * Percobaan gagal tidak menulis baris apa pun, jadi retry aman.
 */
async function ulangSeed(label: string, fn: () => Promise<{ status: number; json: { data?: Record<string, unknown> } | null }>) {
  let r = await fn();
  for (let percobaan = 1; percobaan < 5 && (r.status === 409 || r.status === 500); percobaan++) {
    await new Promise((resolve) => setTimeout(resolve, 120 * percobaan + Math.floor(Math.random() * 120)));
    r = await fn();
  }
  assert.equal(r.status, 201, `${label} harus 201, dapat ${r.status} :: ${JSON.stringify(r.json?.data ?? r.json)}`);
  return r.json?.data as Record<string, never> & { kode: string; id: number };
}


/**
 * UID uji yang unik LINTAS PROSES. `uid()` harness memakai ms + random 3 digit —
 * dua suite yang berjalan paralel bisa menghasilkan nama yang sama (terbukti:
 * 409 DUPLICATE_NAME saat stress test). Versi ini menambah pid + random lebih
 * panjang sehingga tabrakan praktis mustahil.
 */
function uidUji(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${process.pid.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

const WIB_MS = 7 * 60 * 60 * 1000;

/** Tanggal "hari ini" menurut WIB — sama dengan resolveRange() di server. */
function hariIniWib(): string {
  return new Date(Date.now() + WIB_MS).toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" → [y, m0, d]. */
function pecahYmd(ymd: string): [number, number, number] {
  const [y, m, d] = ymd.split("-").map(Number);
  return [y, m - 1, d];
}

/** Instan UTC awal hari WIB (00:00:00.000 WIB) — cermin wibInstant() server. */
function awalWib(ymd: string): string {
  const [y, m, d] = pecahYmd(ymd);
  return new Date(Date.UTC(y, m, d) - WIB_MS).toISOString();
}

/** Instan UTC akhir hari WIB (23:59:59.999 WIB). */
function akhirWib(ymd: string): string {
  const [y, m, d] = pecahYmd(ymd);
  return new Date(Date.UTC(y, m, d, 23, 59, 59, 999) - WIB_MS).toISOString();
}

/** Generate laporan + pastikan 200; balikan data DTO. */
async function laporan(query: string, ctx = "laporan") {
  const r = await api("GET", `/laporan${query}`);
  const data = expectOk(r, 200, ctx);
  return data as Record<string, never> & {
    id: string; tipe: string; tanggalPembuatan: string; periodeMulai: string; periodeAkhir: string;
    dataKosong: boolean; summary: Record<string, number>; rincian: Record<string, unknown[]>;
  };
}

const KUNCI_SUMMARY = [
  "totalPenjualanOffline", "totalPenjualanOnline", "totalPenjualan", "totalCashIn", "totalPemasukan",
  "totalPembelian", "totalKonsinyasiDibayar", "totalCashOut", "totalPengeluaran", "labaBersih",
  "jumlahTransaksi", "totalModalAwal", "totalPemasukanKumulatif", "totalPengeluaranKumulatif",
  "aset", "totalHutang", "totalPiutang",
];
const KUNCI_RINCIAN = ["penjualan", "pembelian", "konsinyasi", "cashFlow", "pengeluaran", "modalAwal", "hutang", "piutang"];

/**
 * Invarian relasional yang HARUS benar untuk laporan apa pun (data DB boleh
 * kotor/paralel) — inilah "uji angka" yang aman di suite ini.
 */
function assertInvarian(data: { summary: Record<string, number>; rincian: Record<string, unknown[]> }, ctx: string) {
  const s = data.summary;
  for (const key of KUNCI_SUMMARY) {
    assert.equal(typeof s[key], "number", `${ctx}: summary.${key} harus number`);
    assert.ok(Number.isFinite(s[key]), `${ctx}: summary.${key} tidak boleh NaN/Infinity (dapat ${s[key]})`);
  }
  for (const key of KUNCI_RINCIAN) {
    assert.ok(Array.isArray(data.rincian[key]), `${ctx}: rincian.${key} harus array`);
  }
  // Penjumlahan inti.
  assert.equal(s.totalPenjualan, Math.round((s.totalPenjualanOffline + s.totalPenjualanOnline) * 100) / 100,
    `${ctx}: totalPenjualan = offline + online`);
  assert.equal(s.totalPemasukan, Math.round((s.totalPenjualan + s.totalCashIn) * 100) / 100,
    `${ctx}: totalPemasukan = penjualan + cashIn`);
  const pengeluaranRincian = (data.rincian.pengeluaran as Array<{ jumlah: number }>).reduce((a, r) => a + r.jumlah, 0);
  assert.equal(s.totalPengeluaran,
    Math.round((s.totalPembelian + s.totalKonsinyasiDibayar + s.totalCashOut + pengeluaranRincian) * 100) / 100,
    `${ctx}: totalPengeluaran = pembelian + konsinyasiDibayar + cashOut + Σ rincian.pengeluaran`);
  assert.equal(s.labaBersih, Math.round((s.totalPemasukan - s.totalPengeluaran) * 100) / 100,
    `${ctx}: labaBersih = totalPemasukan − totalPengeluaran`);
  assert.equal(s.jumlahTransaksi, (data.rincian.penjualan as unknown[]).length,
    `${ctx}: jumlahTransaksi = jumlah baris rincian.penjualan`);
  // Σ rincian ↔ summary: invarian penjumlahan yang selalu benar → perubahan
  // pada satu baris rincian pasti tercermin dengan nilai sama di summary.
  const totalRincianPenjualan = (data.rincian.penjualan as Array<{ total: number }>).reduce((a, r) => a + r.total, 0);
  assert.equal(s.totalPenjualan, Math.round(totalRincianPenjualan * 100) / 100,
    `${ctx}: totalPenjualan = Σ rincian.penjualan[].total`);
  const totalRincianPembelian = (data.rincian.pembelian as Array<{ grandTotal: number }>).reduce((a, r) => a + r.grandTotal, 0);
  assert.equal(s.totalPembelian, Math.round(totalRincianPembelian * 100) / 100,
    `${ctx}: totalPembelian = Σ rincian.pembelian[].grandTotal`);
  const totalRincianKonsinyasi = (data.rincian.konsinyasi as Array<{ totalDibayar: number }>).reduce((a, r) => a + r.totalDibayar, 0);
  assert.equal(s.totalKonsinyasiDibayar, Math.round(totalRincianKonsinyasi * 100) / 100,
    `${ctx}: totalKonsinyasiDibayar = Σ rincian.konsinyasi[].totalDibayar`);
  // Posisi aset (anti double counting — hutang/piutang TIDAK masuk rumus aset).
  assert.equal(s.aset,
    Math.round((s.totalModalAwal + s.totalPemasukanKumulatif - s.totalPengeluaranKumulatif) * 100) / 100,
    `${ctx}: aset = totalModalAwal + totalPemasukanKumulatif − totalPengeluaranKumulatif`);
  assert.equal(s.totalModalAwal,
    Math.round((data.rincian.modalAwal as Array<{ jumlah: number }>).reduce((a, r) => a + r.jumlah, 0) * 100) / 100,
    `${ctx}: totalModalAwal = Σ rincian.modalAwal`);
  const hutang = data.rincian.hutang as Array<{ sisaHutang: number }>;
  const piutang = data.rincian.piutang as Array<{ sisaPiutang: number }>;
  assert.equal(s.totalHutang, Math.round(hutang.reduce((a, r) => a + r.sisaHutang, 0) * 100) / 100,
    `${ctx}: totalHutang = Σ sisaHutang rincian.hutang`);
  assert.equal(s.totalPiutang, Math.round(piutang.reduce((a, r) => a + r.sisaPiutang, 0) * 100) / 100,
    `${ctx}: totalPiutang = Σ sisaPiutang rincian.piutang`);
  // Baris hutang/piutang yang tersaring hanya yang benar-benar masih bersisa.
  for (const h of hutang) assert.ok(h.sisaHutang > 0, `${ctx}: rincian.hutang hanya memuat sisaHutang > 0`);
  for (const p of piutang) assert.ok(p.sisaPiutang > 0, `${ctx}: rincian.piutang hanya memuat sisaPiutang > 0`);
}

// Master data uji khusus file ini (uid — tidak bentrok dgn suite paralel).
const ctx = { sku: "", namaProduk: "", produkSatuanId: 0, produkId: 0, pelangganId: 0, namaPelanggan: "" };

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);

  const sat = await ulangSeed("seed satuan", () => api("POST", "/products/satuan", { nama: `Sat ${uidUji("lps")}`, jumlahUnit: 1 }));
  const mrk = await ulangSeed("seed merk", () => api("POST", "/products/merk", { nama: `Mrk ${uidUji("lpm")}` }));
  const kat = await ulangSeed("seed kategori", () => api("POST", "/products/kategori", { nama: `Kat ${uidUji("lpk")}` }));

  ctx.sku = `SKU${uidUji("lap").toUpperCase().replace(/[^A-Z0-9]/g, "")}`;
  ctx.namaProduk = `Produk Laporan ${ctx.sku}`;
  await ulangSeed("seed produk", () => api("POST", "/products/produk", {
    sku: ctx.sku, nama: ctx.namaProduk, status: "active",
    kategoriKode: kat.kode, merkKode: mrk.kode,
    satuan: [{ satuanKode: sat.kode, kodeItem: `${ctx.sku}-PCS`, harga: 15000 }],
  }));
  const detail = await api("GET", `/products/produk/${ctx.sku}`);
  ctx.produkId = detail.json?.data?.id;
  ctx.produkSatuanId = detail.json?.data?.satuan?.[0]?.id;
  assert.ok(ctx.produkSatuanId, "produk uji punya satuan");

  // Stok awal besar supaya semua pesanan di file ini tidak pernah kehabisan.
  const stok = await api("PATCH", `/stok/${ctx.sku}`, { satuan: [{ satuanKode: detail.json?.data?.satuan?.[0]?.satuanKode, qty: 1000 }] });
  assert.equal(stok.status, 200, "seed stok");

  ctx.namaPelanggan = `Pelanggan Laporan ${uidUji("lpg")}`;
  const pel = await ulangSeed("seed pelanggan", () => api("POST", "/pelanggan", {
    nama: ctx.namaPelanggan, telepon: "081234567890", alamat: "Jl. Laporan No. 1", kecamatan: "Sukamaju", isActive: true,
  }));
  ctx.pelangganId = pel.id;
});

/** Buat pesanan cepat pada produk uji; balikan PesananDTO.
 *
 *  RETRY pada 500 INTERNAL_ERROR: generator nomor pesanan aplikasi memakai
 *  pola MAX+1 tanpa penguncian (BUG konkurensi nyata — lihat laporan suite).
 *  Dua proses yang create pesanan pada detik sama bisa menghasilkan nomor
 *  identik → UNIQUE uq_pesanan_no → 500. Transaksi yang gagal sudah di-rollback,
 *  jadi retry aman (stok tidak termutasi) dan suite tetap deterministik.
 */
async function buatPesanan(body: Record<string, unknown>, ctxName = "buat pesanan uji") {
  const payload = {
    items: [{ produkId: ctx.produkId, produkSatuanId: ctx.produkSatuanId, namaProduk: ctx.namaProduk, qty: 2, harga: 15000 }],
    metodeBayar: "Tunai",
    uangDiterima: 100000,
    ...body,
  };
  let r = await api("POST", "/pesanan", payload);
  for (let percobaan = 1; percobaan < 6 && r.status === 500 && r.json?.error?.code === "INTERNAL_ERROR"; percobaan++) {
    await new Promise((resolve) => setTimeout(resolve, 120 * percobaan + Math.floor(Math.random() * 200)));
    r = await api("POST", "/pesanan", payload);
  }
  return expectOk(r, 201, ctxName) as Record<string, never> & { noPesanan: string; total: number; status: string };
}

// ---------------------------------------------------------------------------
// POSITIF
// ---------------------------------------------------------------------------

test("TC-LAPORAN-01 laporan harian default (tipe=daily) lengkap & periode hari ini WIB", async () => {
  const data = await laporan("", "laporan default");
  assert.match(data.id, /^LAP-\d{8}-\d{6}$/, "id laporan pola LAP-YYYYMMDD-HHMMSS");
  assert.equal(data.tipe, "daily", "tipe default daily");
  assert.ok(!Number.isNaN(Date.parse(data.tanggalPembuatan)), "tanggalPembuatan ISO valid");
  assert.equal(new Date(data.periodeMulai).toISOString(), awalWib(hariIniWib()), "periodeMulai = 00:00:00 WIB hari ini");
  assert.equal(new Date(data.periodeAkhir).toISOString(), akhirWib(hariIniWib()), "periodeAkhir = 23:59:59.999 WIB hari ini");
  assert.equal(typeof data.dataKosong, "boolean", "dataKosong boolean");
  for (const key of KUNCI_SUMMARY) assert.ok(key in data.summary, `summary memuat ${key}`);
  for (const key of KUNCI_RINCIAN) assert.ok(key in data.rincian, `rincian memuat ${key}`);
  assertInvarian(data, "TC-LAPORAN-01");
});

test("TC-LAPORAN-02 empat tipe periode menghasilkan rentang UTC yang benar", async () => {
  // daily 2026-03-15 → 15 Mar 00:00–23:59 WIB.
  const harian = await laporan("?tipe=daily&dateFrom=2026-03-15", "daily 2026-03-15");
  assert.equal(harian.tipe, "daily");
  assert.equal(new Date(harian.periodeMulai).toISOString(), awalWib("2026-03-15"));
  assert.equal(new Date(harian.periodeAkhir).toISOString(), akhirWib("2026-03-15"));

  // monthly 2026-03 → 1 Mar 00:00 s.d. 31 Mar 23:59 WIB.
  const bulanan = await laporan("?tipe=monthly&dateFrom=2026-03", "monthly 2026-03");
  assert.equal(bulanan.tipe, "monthly");
  assert.equal(new Date(bulanan.periodeMulai).toISOString(), awalWib("2026-03-01"));
  assert.equal(new Date(bulanan.periodeAkhir).toISOString(), akhirWib("2026-03-31"));

  // yearly 2026 → 1 Jan s.d. 31 Des WIB.
  const tahunan = await laporan("?tipe=yearly&dateFrom=2026", "yearly 2026");
  assert.equal(tahunan.tipe, "yearly");
  assert.equal(new Date(tahunan.periodeMulai).toISOString(), awalWib("2026-01-01"));
  assert.equal(new Date(tahunan.periodeAkhir).toISOString(), akhirWib("2026-12-31"));

  // custom 2026-03-01..2026-03-31 → sama dgn rentang bulan Maret.
  const custom = await laporan("?tipe=custom&dateFrom=2026-03-01&dateTo=2026-03-31", "custom Maret");
  assert.equal(custom.tipe, "custom");
  assert.equal(new Date(custom.periodeMulai).toISOString(), awalWib("2026-03-01"));
  assert.equal(new Date(custom.periodeAkhir).toISOString(), akhirWib("2026-03-31"));

  for (const d of [harian, bulanan, tahunan, custom]) assertInvarian(d, "TC-LAPORAN-02");
});

test("TC-LAPORAN-03 summary dihitung dari transaksi nyata (delta rincian + invarian)", async () => {
  const hariIni = hariIniWib();
  const q = `?tipe=custom&dateFrom=${hariIni}&dateTo=${hariIni}`;
  // Snapshot SEBELUM create — dasar perhitungan delta (aman terhadap nilai global
  // DB uji yang bisa negatif akibat data suite lain).
  const sebelum = await laporan(q, "laporan sebelum transaksi uji");
  const totalPenjualanSebelum = sebelum.summary.totalPenjualan;
  const jumlahBarisPenjualanSebelum = (sebelum.rincian.penjualan as Array<{ total: number }>)
    .reduce((a, r) => a + r.total, 0);

  const noPesanan = await buatPesanan({ cashIn: 5000, cashOut: 2000, catatan: `uji laporan ${uidUji("l3")}` }, "pesanan uji TC-LAPORAN-03");
  const keteranganPg = `Pengeluaran laporan ${uidUji("l3")}`;
  const pg = await api("POST", "/pengeluaran", { tanggal: hariIni, keterangan: keteranganPg, jumlah: 10000 });
  expectOk(pg, 201, "pengeluaran uji");

  const data = await laporan(`?tipe=custom&dateFrom=${hariIni}&dateTo=${hariIni}`, "laporan hari ini");
  const barisPenjualan = (data.rincian.penjualan as Array<Record<string, never>>).find((r) => r.noPesanan === noPesanan.noPesanan);
  assert.ok(barisPenjualan, "pesanan uji sendiri muncul di rincian.penjualan");
  assert.equal(barisPenjualan!.total, noPesanan.total, "total baris penjualan = total pesanan");
  assert.equal(barisPenjualan!.asal, "offline");

  const cashFlow = data.rincian.cashFlow as Array<Record<string, never>>;
  const masuk = cashFlow.find((c) => c.noPesanan === noPesanan.noPesanan && c.tipe === "in");
  const keluar = cashFlow.find((c) => c.noPesanan === noPesanan.noPesanan && c.tipe === "out");
  assert.equal(masuk?.jumlah, 5000, "cashIn pesanan uji tercatat di cashFlow");
  assert.match(String(masuk?.keterangan), new RegExp(`Cash in \\(pesanan ${noPesanan.noPesanan}\\)`));
  assert.equal(keluar?.jumlah, 2000, "cashOut pesanan uji tercatat di cashFlow");
  assert.match(String(keluar?.keterangan), new RegExp(`Cash out \\(pesanan ${noPesanan.noPesanan}\\)`));

  const barisPg = (data.rincian.pengeluaran as Array<Record<string, never>>).find((r) => r.keterangan === keteranganPg);
  assert.ok(barisPg, "pengeluaran uji sendiri muncul di rincian.pengeluaran");
  assert.equal(barisPg!.jumlah, 10000);

  // DELTA terhadap snapshot: kontribusi sendiri masuk rincian → summary bergerak
  // sebesar yang sama (dikunci oleh invarian Σ rincian ↔ summary).
  const jumlahBarisPenjualanSesudah = (data.rincian.penjualan as Array<{ total: number }>)
    .reduce((a, r) => a + r.total, 0);
  const deltaBaris = Math.round((jumlahBarisPenjualanSesudah - jumlahBarisPenjualanSebelum) * 100) / 100;
  const deltaSummary = Math.round((data.summary.totalPenjualan - totalPenjualanSebelum) * 100) / 100;
  assert.ok(deltaBaris >= noPesanan.total, "delta rincian.penjualan minimal sebesar pesanan uji");
  assert.equal(deltaSummary, deltaBaris, "delta totalPenjualan sama dengan delta Σ rincian.penjualan");
  assertInvarian(sebelum, "TC-LAPORAN-03 sebelum");
  assertInvarian(data, "TC-LAPORAN-03 sesudah");
});

test("TC-LAPORAN-04 rincian penjualan memisahkan offline (pelanggan null) dan commerce (pelanggan terisi)", async () => {
  const offline = await buatPesanan({ catatan: `offline ${uidUji("l4")}` }, "pesanan offline");
  const online = await buatPesanan({ asal: "commerce", pelangganId: ctx.pelangganId, metodeBayar: "QRIS", uangDiterima: 0, catatan: `commerce ${uidUji("l4")}` }, "pesanan commerce");

  const data = await laporan(`?tipe=daily&dateFrom=${hariIniWib()}`, "laporan hari ini");
  const penjualan = data.rincian.penjualan as Array<Record<string, never>>;
  const barisOffline = penjualan.find((r) => r.noPesanan === offline.noPesanan);
  const barisOnline = penjualan.find((r) => r.noPesanan === online.noPesanan);
  assert.ok(barisOffline, "pesanan offline muncul di rincian.penjualan");
  assert.ok(barisOnline, "pesanan commerce muncul di rincian.penjualan");
  assert.equal(barisOffline!.asal, "offline");
  assert.equal(barisOffline!.namaPelanggan, null, "baris offline: namaPelanggan null");
  assert.equal(barisOnline!.asal, "commerce");
  assert.equal(barisOnline!.namaPelanggan, ctx.namaPelanggan, "baris commerce: namaPelanggan dari master");
  for (const kunci of ["noPesanan", "tanggal", "asal", "kasir", "namaPelanggan", "metodeBayar", "subtotal", "diskon", "total"]) {
    assert.ok(kunci in barisOffline!, `baris penjualan memuat ${kunci}`);
  }
  assertInvarian(data, "TC-LAPORAN-04");
});

test("TC-LAPORAN-05 retur memotong nilai penjualan pada baris laporan", async () => {
  const pesanan = await buatPesanan({ catatan: `retur ${uidUji("l5")}` }, "pesanan untuk retur");
  const detail = await api("GET", `/pesanan/${pesanan.noPesanan}`);
  const itemId = detail.json?.data?.items?.[0]?.id;
  assert.ok(itemId, "pesanan uji punya item");
  const q = `?tipe=daily&dateFrom=${hariIniWib()}`;
  const sebelum = await laporan(q, "laporan sebelum retur");
  const barisSebelum = (sebelum.rincian.penjualan as Array<Record<string, never>>).find((r) => r.noPesanan === pesanan.noPesanan);
  assert.equal(barisSebelum?.total, 30000, "sebelum retur: total baris = 30000");

  const retur = await api("POST", `/pesanan/${pesanan.noPesanan}/retur`, {
    tipe: "sebagian", alasan: `retur laporan ${uidUji("l5")}`,
    items: [{ pesananItemId: itemId, namaProduk: ctx.namaProduk, qty: 1, harga: 15000 }],
  });
  expectOk(retur, 201, "retur sebagian 1 item");

  const data = await laporan(q, "laporan sesudah retur");
  const baris = (data.rincian.penjualan as Array<Record<string, never>>).find((r) => r.noPesanan === pesanan.noPesanan);
  assert.ok(baris, "pesanan yang diretur tetap tampil di rincian.penjualan");
  assert.equal(baris!.total, 15000, "total baris = 30000 − nilai retur 15000");

  // Invarian Σ rincian ↔ summary: penurunan baris 15000 tercermin sama di summary.
  const jumlahSebelum = (sebelum.rincian.penjualan as Array<{ total: number }>).reduce((a, r) => a + r.total, 0);
  const jumlahSesudah = (data.rincian.penjualan as Array<{ total: number }>).reduce((a, r) => a + r.total, 0);
  assert.equal(
    Math.round((data.summary.totalPenjualan - sebelum.summary.totalPenjualan) * 100) / 100,
    Math.round((jumlahSesudah - jumlahSebelum) * 100) / 100,
    "penurunan totalPenjualan = penurunan Σ rincian.penjualan",
  );
  assertInvarian(sebelum, "TC-LAPORAN-05 sebelum");
  assertInvarian(data, "TC-LAPORAN-05 sesudah");
});

test("TC-LAPORAN-11 posisi aset = modal awal + pemasukan kumulatif − pengeluaran kumulatif (delta deterministik)", async () => {
  const hariIni = hariIniWib();
  const sebelum = await laporan(`?tipe=custom&dateFrom=${hariIni}&dateTo=${hariIni}`, "laporan sebelum modal awal");
  const kunci = (m: { tanggal: string; jumlah: number; keterangan: string | null }) => `${m.tanggal}|${m.jumlah}|${m.keterangan ?? ""}`;
  const sebelumKeys = new Set((sebelum.rincian.modalAwal as Array<{ tanggal: string; jumlah: number; keterangan: string | null }>).map(kunci));
  const totalSebelum = sebelum.summary.totalModalAwal;

  const keterangan = `Modal awal laporan ${uidUji("l11")}`;
  const jumlahUnik = 7654321.09;
  const dibuat = await api("POST", "/modal-awal", { tanggal: hariIni, jumlah: jumlahUnik, keterangan });
  expectOk(dibuat, 201, "create modal awal");

  const sesudah = await laporan(`?tipe=custom&dateFrom=${hariIni}&dateTo=${hariIni}`, "laporan sesudah modal awal");
  const sesudahBaris = sesudah.rincian.modalAwal as Array<{ tanggal: string; jumlah: number; keterangan: string | null }>;
  const entriSendiri = sesudahBaris.find((m) => m.keterangan === keterangan);
  assert.ok(entriSendiri, "entri modal awal sendiri muncul di rincian.modalAwal (kumulatif)");
  assert.equal(entriSendiri!.jumlah, jumlahUnik, "jumlah entri kembali apa adanya");
  assert.equal(entriSendiri!.tanggal, hariIni, "tanggal entri kembali apa adanya (YYYY-MM-DD)");

  // Delta dihitung dari selisih RINCIAN (deterministik) — bukan dari asumsi bahwa
  // hanya entri kita yang masuk (suite paralel bisa menambah modal_awal juga).
  const entriBaru = sesudahBaris.filter((m) => !sebelumKeys.has(kunci(m)));
  assert.ok(entriBaru.some((m) => m.keterangan === keterangan && m.jumlah === jumlahUnik), "entri unik termasuk dalam delta");
  const deltaRincian = Math.round(entriBaru.reduce((a, m) => a + m.jumlah, 0) * 100) / 100;
  const deltaTotal = Math.round((sesudah.summary.totalModalAwal - totalSebelum) * 100) / 100;
  assert.ok(deltaRincian >= jumlahUnik, "delta rincian minimal sebesar entri kita");
  assert.equal(deltaTotal, deltaRincian, "totalModalAwal bertambah tepat sebesar Σ entri baru (tidak dobel)");
  assert.ok(sesudah.summary.totalModalAwal >= jumlahUnik, "totalModalAwal ≥ jumlah entri sendiri");
  assertInvarian(sebelum, "TC-LAPORAN-11 sebelum");
  assertInvarian(sesudah, "TC-LAPORAN-11 sesudah");
});

test("TC-LAPORAN-12 hutang & piutang informasi posisi (Σ rincian) tanpa double counting pada aset", async () => {
  // Pesanan kredit pada hari ini → jadi baris rincian.piutang (belum ada angsuran).
  const kredit = await buatPesanan({ metodeBayar: "Kredit", periodeKredit: "Cicil 6 Bulan", uangDiterima: 0, catatan: `kredit laporan ${uidUji("l12")}` }, "pesanan kredit uji");

  const data = await laporan(`?tipe=custom&dateFrom=${hariIniWib()}&dateTo=${hariIniWib()}`, "laporan posisi aset");
  const piutang = data.rincian.piutang as Array<Record<string, never>>;
  const baris = piutang.find((p) => p.noPesanan === kredit.noPesanan);
  assert.ok(baris, "pesanan kredit uji muncul di rincian.piutang");
  assert.equal(baris!.sisaPiutang, kredit.total, "sisaPiutang = total pesanan (belum ada angsuran)");
  assert.equal(baris!.totalDibayar, 0, "totalDibayar = 0 untuk pesanan kredit baru");
  assert.equal(baris!.pelanggan, null, "pesanan kredit offline tanpa pelanggan → pelanggan null");

  const hutang = data.rincian.hutang as Array<Record<string, never>>;
  if (hutang.length > 0) {
    for (const kunci of ["noPembelian", "tanggal", "supplier", "jatuhTempo", "grandTotal", "totalDibayar", "sisaHutang"]) {
      assert.ok(kunci in hutang[0], `baris rincian.hutang memuat ${kunci}`);
    }
  }
  // Anti double counting: aset mengikuti rumus modal awal + kumulatif (invarian),
  // TIDAK dikurangi totalHutang / ditambah totalPiutang.
  const s = data.summary;
  assert.equal(s.aset, Math.round((s.totalModalAwal + s.totalPemasukanKumulatif - s.totalPengeluaranKumulatif) * 100) / 100,
    "aset tidak dipengaruhi totalHutang/totalPiutang (anti double counting)");
  assertInvarian(data, "TC-LAPORAN-12");
});

test("TC-LAPORAN-19 periode sepi tetapi ada modal awal → laporan tetap ditampilkan (dataKosong false)", async () => {
  const tanggalModal = "2026-11-15";
  const keterangan = `Modal sepi ${uidUji("l19")}`;
  const jumlahUnik = 1112223.44;
  const dibuat = await api("POST", "/modal-awal", { tanggal: tanggalModal, jumlah: jumlahUnik, keterangan });
  expectOk(dibuat, 201, "modal awal bertanggal lampau");

  const data = await laporan("?tipe=custom&dateFrom=2026-11-01&dateTo=2026-11-30", "laporan periode sepi");
  assert.equal(data.dataKosong, false, "periode sepi + ada posisi aset → bukan dataKosong");
  const modal = data.rincian.modalAwal as Array<Record<string, never>>;
  assert.ok(modal.some((m) => m.keterangan === keterangan && m.jumlah === jumlahUnik), "entri modal awal kumulatif tetap tampil");
  assert.ok(data.summary.totalModalAwal >= jumlahUnik, "totalModalAwal memuat entri tersebut");
  // Asersi "periode sepi": bila tidak ada transaksi pada periode itu, pos periode = 0
  // (invarian arah-jika sehingga tidak rapuh terhadap data suite paralel).
  for (const kunci of ["penjualan", "pembelian", "konsinyasi", "pengeluaran"] as const) {
    if ((data.rincian[kunci] as unknown[]).length === 0) {
      const nama = { penjualan: "totalPenjualan", pembelian: "totalPembelian", konsinyasi: "totalKonsinyasiDibayar", pengeluaran: "totalPengeluaran" }[kunci];
      assert.equal(data.summary[nama], 0, `rincian.${kunci} kosong → ${nama} periode harus 0`);
    }
  }
  assertInvarian(data, "TC-LAPORAN-19");
});

test("TC-LAPORAN-08 cash in/out pesanan masuk rincian.cashFlow dan summary", async () => {
  const pesanan = await buatPesanan({ cashIn: 5000, cashOut: 2000, catatan: `cashflow ${uidUji("l8")}` }, "pesanan cashflow");
  const data = await laporan(`?tipe=daily&dateFrom=${hariIniWib()}`, "laporan harian");
  const cashFlow = data.rincian.cashFlow as Array<Record<string, never>>;
  const baris = cashFlow.filter((c) => c.noPesanan === pesanan.noPesanan);
  assert.equal(baris.length, 2, "cashFlow punya 2 baris untuk pesanan dgn cashIn & cashOut");
  assert.equal(baris.find((c) => c.tipe === "in")?.jumlah, 5000, "baris tipe in bernilai 5000");
  assert.equal(baris.find((c) => c.tipe === "out")?.jumlah, 2000, "baris tipe out bernilai 2000");
  assert.ok(data.summary.totalCashIn >= 5000, "totalCashIn memuat kontribusi uji");
  assert.ok(data.summary.totalCashOut >= 2000, "totalCashOut memuat kontribusi uji");
  assertInvarian(data, "TC-LAPORAN-08");
});

test("TC-LAPORAN-09 pengeluaran pribadi masuk laporan; tarik tunai TIDAK ikut", async () => {
  const hariIni = hariIniWib();
  const keteranganPg = `Prive laporan ${uidUji("l9")}`;
  const pg = await api("POST", "/pengeluaran", { tanggal: hariIni, keterangan: keteranganPg, jumlah: 10000 });
  expectOk(pg, 201, "pengeluaran uji");

  const referensiTt = `REF${uidUji("l9").toUpperCase().replace(/[^A-Z0-9]/g, "")}`;
  const tt = await api("POST", "/tarik-tunai", {
    tanggal: hariIni, waktu: "10:00", kategori: "Setoran Bank", sumberKas: "Kas Utama",
    referensi: referensiTt, keterangan: `Tarik tunai laporan ${uidUji("l9")}`,
    rincian: [{ jumlah: 500000, keterangan: "Setoran hasil penjualan tunai" }],
  });
  expectOk(tt, 201, "tarik tunai uji");

  const data = await laporan(`?tipe=daily&dateFrom=${hariIni}`, "laporan harian");
  const barisPg = (data.rincian.pengeluaran as Array<Record<string, never>>).find((r) => r.keterangan === keteranganPg);
  assert.ok(barisPg, "pengeluaran pribadi muncul di rincian.pengeluaran");
  assert.equal(barisPg!.jumlah, 10000);
  assert.ok(data.summary.totalPengeluaran >= 10000, "totalPengeluaran memuat pengeluaran pribadi");

  // Tarik tunai tidak boleh muncul di seksi mana pun pada rincian.
  assert.ok(!JSON.stringify(data.rincian).includes(referensiTt), "referensi tarik tunai tidak muncul di rincian laporan");
  assert.ok(!JSON.stringify(data.rincian.pengeluaran).includes("Setoran hasil penjualan tunai"),
    "nominal/keterangan tarik tunai tidak masuk rincian.pengeluaran");
  assertInvarian(data, "TC-LAPORAN-09");
});

// ---------------------------------------------------------------------------
// NEGATIF & EDGE
// ---------------------------------------------------------------------------

test("TC-LAPORAN-14 tanpa sesi ditolak (401) dengan pesan literal", async () => {
  resetSession();
  const r = await api("GET", "/laporan");
  const err = expectFail(r, 401, "UNAUTHORIZED", "laporan tanpa sesi");
  assert.equal(err.message, "Sesi tidak valid atau sudah berakhir.");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-LAPORAN-15 periode tanpa transaksi (Januari 2000) → 200, summary 0, dataKosong true", async () => {
  const data = await laporan("?tipe=custom&dateFrom=2000-01-01&dateTo=2000-01-31", "periode 2000");
  for (const key of KUNCI_SUMMARY) {
    assert.equal(data.summary[key], 0, `summary.${key} harus 0 pada periode tanpa data`);
  }
  assert.equal(data.dataKosong, true, "dataKosong true pada periode tanpa transaksi");
  for (const key of ["penjualan", "pembelian", "konsinyasi", "pengeluaran"] as const) {
    assert.equal((data.rincian[key] as unknown[]).length, 0, `rincian.${key} kosong`);
  }
});

test("TC-LAPORAN-16 parameter tidak valid ditolak (422, pesan literal); default tetap jalan", async () => {
  // tipe tak dikenal → 422 dengan pesan literal (dulu diam-diam 200).
  const aneh = await api("GET", "/laporan?tipe=aneh");
  const errTipe = expectFail(aneh, 422, "VALIDATION_ERROR", "tipe=aneh");
  assert.equal(errTipe.message, "Tipe laporan harus daily, monthly, yearly, atau custom.");

  // dateFrom bukan tanggal → 422.
  const bukanTanggal = await api("GET", "/laporan?tipe=daily&dateFrom=bukan-tanggal");
  const errTanggal = expectFail(bukanTanggal, 422, "VALIDATION_ERROR", "dateFrom bukan tanggal");
  assert.equal(errTanggal.message, "Tanggal laporan tidak valid.");

  // dateTo tidak valid → 422.
  const tanggalSalah = await api("GET", "/laporan?tipe=custom&dateFrom=2026-03-01&dateTo=2026-02-30");
  const errSampai = expectFail(tanggalSalah, 422, "VALIDATION_ERROR", "dateTo tidak valid");
  assert.equal(errSampai.message, "Tanggal laporan tidak valid.");

  // custom tanpa dateFrom/dateTo → default bulan berjalan, tetap 200 (default lama dipertahankan).
  const tanpaTanggal = await laporan("?tipe=custom", "custom tanpa tanggal");
  assert.ok(!Number.isNaN(Date.parse(tanpaTanggal.periodeMulai)), "custom tanpa tanggal → periode default terisi");
  assert.ok(!Number.isNaN(Date.parse(tanpaTanggal.periodeAkhir)), "custom tanpa tanggal → periode default terisi");

  // dateTo < dateFrom → rentang terbalik, rincian periode kosong, summary periode 0, tanpa 500.
  const terbalik = await laporan("?tipe=custom&dateFrom=2026-03-31&dateTo=2026-03-01", "tanggal terbalik");
  assert.ok(new Date(terbalik.periodeMulai).getTime() > new Date(terbalik.periodeAkhir).getTime(),
    "dateTo < dateFrom menghasilkan rentang terbalik (perilaku aktual)");
  for (const key of ["penjualan", "pembelian", "konsinyasi", "pengeluaran"] as const) {
    assert.equal((terbalik.rincian[key] as unknown[]).length, 0, `rentang terbalik → rincian.${key} kosong`);
  }
  assert.equal(terbalik.summary.totalPenjualan, 0, "rentang terbalik → totalPenjualan periode 0");
  assert.equal(terbalik.summary.totalPengeluaran, 0, "rentang terbalik → totalPengeluaran periode 0");
});

test("TC-LAPORAN-17 laporan tidak punya resource per ID (404) dan generate selalu baru", async () => {
  const pertama = await laporan("?tipe=daily", "laporan pertama");
  assert.match(pertama.id, /^LAP-\d{8}-\d{6}$/, "id pertama berpola LAP-YYYYMMDD-HHMMSS");
  // Id memakai resolusi detik — beri jeda 1,1 dtk agar detiknya berbeda.
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const kedua = await laporan("?tipe=daily", "laporan kedua");
  assert.match(kedua.id, /^LAP-\d{8}-\d{6}$/, "id kedua berpola LAP-YYYYMMDD-HHMMSS");
  assert.notEqual(pertama.id, kedua.id, "dua generate di detik berbeda menghasilkan id berbeda (laporan tidak disimpan)");

  // Tidak ada handler [id] pada route /laporan → 404 (route tidak ditemukan).
  const r = await api("GET", `/laporan/${pertama.id}`);
  assert.equal(r.status, 404, `GET /laporan/<id> harus 404, dapat ${r.status}`);
});

test("TC-LAPORAN-18 diskon melebihi subtotal → total negatif diteruskan tanpa NaN", async () => {
  // Tanggal dibuat lampau (bukan hari ini) agar nilai negatif tidak mencemari
  // laporan harian yang dipakai suite lain.
  const tanggalLampau = "2026-11-20";
  // Kode promo dipotong ≤20 karakter: kolom `pesanan.voucher` hanya varchar(20),
  // sementara `promo.kode` varchar(50) — kode 21+ karakter lolos dibuat tapi gagal
  // dipakai (500 ER_DATA_TOO_LONG; BUG aplikasi nyata, lihat laporan suite).
  const kodePromo = `NOM${uidUji("l18").toUpperCase().replace(/[^A-Z0-9]/g, "")}`.slice(0, 20);
  const promo = await api("POST", "/promo", {
    kode: kodePromo, nama: `Promo Besar ${uidUji("l18")}`, tipe: "Diskon Nominal", nilaiDiskon: 500000,
    minimalBelanja: 0, tanggalMulai: "2026-01-01", tanggalBerakhir: "2027-12-31", batasKuota: 100, isActive: true,
  });
  expectOk(promo, 201, "seed promo diskon nominal besar");

  // Jalur voucher + terjadiAt paling rawan kena 500 saat server sedang terbebani
  // suite paralel (lihat catatan retry di buatPesanan) → ulangi beberapa kali.
  let pesanan: { total: number; noPesanan: string } | null = null;
  for (let percobaan = 1; percobaan <= 5 && pesanan === null; percobaan++) {
    try {
      pesanan = await buatPesanan({
        voucher: kodePromo, uangDiterima: 0, terjadiAt: `${tanggalLampau}T05:00:00.000Z`,
        catatan: `diskon besar ${uidUji("l18")}`,
      }, "pesanan dgn diskon > subtotal");
    } catch (e) {
      if (percobaan === 5) throw e;
      await new Promise((resolve) => setTimeout(resolve, 400 * percobaan));
    }
  }
  assert.ok(pesanan, "pesanan uji diskon besar berhasil dibuat");
  assert.equal(pesanan!.total, 30000 - 500000, "total negatif diteruskan apa adanya (perilaku aktual)");

  const data = await laporan(`?tipe=custom&dateFrom=${tanggalLampau}&dateTo=${tanggalLampau}`, "laporan tanggal diskon besar");
  assertInvarian(data, "TC-LAPORAN-18");
  // Tidak ada NaN/null pada angka summary (dibuktikan juga oleh assertInvarian).
  for (const key of ["totalPenjualan", "totalPemasukan", "labaBersih"]) {
    assert.equal(typeof data.summary[key], "number", `summary.${key} number`);
    assert.ok(Number.isFinite(data.summary[key]), `summary.${key} tidak NaN (dapat ${data.summary[key]})`);
  }
});

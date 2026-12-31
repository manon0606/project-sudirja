import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, assert } from "./harness.mjs";

/**
 * Integration test: Pesanan Kredit (list + detail + angsuran).
 * Memetakan ke kasus TC-PESANKREDIT-* di docs/TEST_CASES.md.
 *
 * Kontrak sumber: src/lib/pesanan-service.ts (listKredit / getKreditByNo /
 * addKreditPembayaranTx) + route /pesanan/kredit/**.
 *
 * Catatan kontrak yang dikunci di sini:
 *  - `sisa = max(0, total − Σ angsuran)`; `isLunas = (sisa === 0)`;
 *  - angsuran ≥ sisa → pesanan.status otomatis jadi 'Selesai';
 *  - POST angsuran mengembalikan 200 (bukan 201);
 *  - list dgn rentang tanggal terbalik TIDAK error (filter diabaikan, tetap 200).
 *
 * Setiap kasus membuat pesanan kreditnya SENDIRI (uid lintas-proses) sehingga
 * tidak terpengaruh data suite paralel — asersi tidak pernah memakai angka global.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

/** UID unik lintas proses (ms + pid + random) — aman untuk suite paralel. */
function uidUji(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${process.pid.toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;
}

const ctx = { sku: "", namaProduk: "", produkId: 0, produkSatuanId: 0, namaAdmin: "" };

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  const admin = await login(ADMIN_USER, ADMIN_PASS);
  ctx.namaAdmin = admin.fullName;

  const sat = await ulangSeed("seed satuan", () => api("POST", "/products/satuan", { nama: `Sat ${uidUji("krs")}`, jumlahUnit: 1 }));
  const mrk = await ulangSeed("seed merk", () => api("POST", "/products/merk", { nama: `Mrk ${uidUji("krm")}` }));
  const kat = await ulangSeed("seed kategori", () => api("POST", "/products/kategori", { nama: `Kat ${uidUji("krk")}` }));
  ctx.sku = `SKU${uidUji("krd").toUpperCase().replace(/[^A-Z0-9]/g, "")}`;
  ctx.namaProduk = `Produk Kredit ${ctx.sku}`;
  await ulangSeed("seed produk", () => api("POST", "/products/produk", {
    sku: ctx.sku, nama: ctx.namaProduk, status: "active",
    kategoriKode: kat.kode, merkKode: mrk.kode,
    satuan: [{ satuanKode: sat.kode, kodeItem: `${ctx.sku}-PCS`, harga: 25000 }],
  }));
  const detail = await api("GET", `/products/produk/${ctx.sku}`);
  ctx.produkId = detail.json?.data?.id;
  ctx.produkSatuanId = detail.json?.data?.satuan?.[0]?.id;
  assert.ok(ctx.produkSatuanId, "produk uji punya satuan");
  const stok = await api("PATCH", `/stok/${ctx.sku}`, { satuan: [{ satuanKode: detail.json?.data?.satuan?.[0]?.satuanKode, qty: 1000 }] });
  assert.equal(stok.status, 200, "seed stok");
});

/**
 * Seed data master dgn RETRY pada 409/500 — kode referensi (SAT-/MRK-/KAT-/
 * CUST-) dibuat server-side dgn pola MAX+1 tanpa penguncian (bug konkurensi
 * nyata; route melaporkan bentrok KODE sebagai 409 DUPLICATE_NAME).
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

/** Buat pesanan kredit baru; balikan KreditDTO dari detail. */
async function buatKredit(qty = 4, harga = 25000, catatan?: string) {
  const payload = {
    items: [{ produkId: ctx.produkId, produkSatuanId: ctx.produkSatuanId, namaProduk: ctx.namaProduk, qty, harga }],
    metodeBayar: "Kredit", periodeKredit: "Cicil 6 Bulan", uangDiterima: 0,
    ...(catatan ? { catatan } : {}),
  };
  // RETRY pada 500: generator nomor pesanan MAX+1 tanpa lock (bug konkurensi).
  let r = await api("POST", "/pesanan", payload);
  for (let percobaan = 1; percobaan < 6 && r.status === 500 && r.json?.error?.code === "INTERNAL_ERROR"; percobaan++) {
    await new Promise((resolve) => setTimeout(resolve, 120 * percobaan + Math.floor(Math.random() * 200)));
    r = await api("POST", "/pesanan", payload);
  }
  const pesanan = expectOk(r, 201, "buat pesanan kredit uji");
  const detail = await api("GET", `/pesanan/kredit/${pesanan.noPesanan}`);
  return expectOk(detail, 200, "detail pesanan kredit uji") as Record<string, never> & {
    noPesanan: string; total: number; totalDibayar: number; sisa: number; isLunas: boolean;
    status: string; periodeKredit: string | null; pembayaran: Array<{ id: number; jumlah: number; dicatatOleh: string; catatan: string | null; createdAt: string }>;
  };
}

/** Catat angsuran; balikan respons mentah utk asersi. */
async function angsur(no: string, jumlah: unknown, extra: Record<string, unknown> = {}) {
  return api("POST", `/pesanan/kredit/${no}`, { jumlah, ...extra });
}

// ---------------------------------------------------------------------------
// POSITIF
// ---------------------------------------------------------------------------

test("TC-PESANKREDIT-01 daftar pesanan kredit dgn agregat pembayaran", async () => {
  const kredit = await buatKredit();
  assert.equal(kredit.totalDibayar, 0, "pesanan kredit baru: totalDibayar 0");
  assert.equal(kredit.sisa, kredit.total, "sisa = total");
  assert.equal(kredit.isLunas, false, "belum lunas");

  const r = await api("GET", `/pesanan/kredit?search=${encodeURIComponent(kredit.noPesanan)}&pageSize=50`);
  const data = expectOk(r, 200, "list kredit");
  assert.ok(Array.isArray(data.items), "items berupa array");
  assert.ok(data.pagination && typeof data.pagination.total === "number", "pagination ikut dikirim");
  const baris = data.items.find((k: { noPesanan: string }) => k.noPesanan === kredit.noPesanan);
  assert.ok(baris, "pesanan kredit uji muncul di daftar kredit");
  assert.equal(baris.totalDibayar, 0);
  assert.equal(baris.sisa, kredit.total);
  assert.equal(baris.isLunas, false);
  assert.ok(Array.isArray(baris.pembayaran), "pembayaran[] tersedia");
  assert.equal(baris.periodeKredit, "Cicil 6 Bulan", "periodeKredit terisi");
  assert.ok(String(baris.metodeBayar).toLowerCase().startsWith("kredit"), "metodeBayar diawali Kredit");
  // Seluruh isi daftar kredit memang pesanan kredit.
  for (const item of data.items) {
    assert.ok(String(item.metodeBayar).toLowerCase().startsWith("kredit"), `hanya pesanan kredit yang tampil (dapat ${item.metodeBayar})`);
  }
});

test("TC-PESANKREDIT-02 search, filter tanggal, dan sort daftar kredit", async () => {
  const kredit = await buatKredit(2, 25000, `sort ${uidUji("kr2")}`);
  const angs = await angsur(kredit.noPesanan, 10000);
  expectOk(angs, 200, "angsuran awal utk sort");

  // Search hanya mencocokkan no_pesanan.
  const byNo = await api("GET", `/pesanan/kredit?search=${encodeURIComponent(kredit.noPesanan)}&pageSize=50`);
  const dataNo = expectOk(byNo, 200, "search kredit by noPesanan");
  assert.ok(dataNo.items.length >= 1, "search menemukan pesanan uji");
  assert.ok(dataNo.items.every((k: { noPesanan: string }) => k.noPesanan.includes(kredit.noPesanan)), "semua hasil cocok noPesanan");

  // sortBy=totalDibayar desc → Σ angsuran non-increasing.
  const sorted = await api("GET", "/pesanan/kredit?sortBy=totalDibayar&sortOrder=desc&pageSize=50");
  const dataSorted = expectOk(sorted, 200, "sort totalDibayar desc");
  const dibayar = dataSorted.items.map((k: { totalDibayar: number }) => k.totalDibayar);
  for (let i = 1; i < dibayar.length; i++) {
    assert.ok(dibayar[i] <= dibayar[i - 1], `sortBy=totalDibayar&sortOrder=desc harus menurun (indeks ${i})`);
  }

  // sortBy di luar daftar → diabaikan, tetap 200 (default created_at desc).
  const ngaco = await api("GET", "/pesanan/kredit?sortBy=ngaco&sortOrder=desc&pageSize=50");
  const dataNgaco = expectOk(ngaco, 200, "sortBy tak dikenal");
  const waktu = dataNgaco.items.map((k: { createdAt: string }) => Date.parse(k.createdAt));
  for (let i = 1; i < waktu.length; i++) {
    assert.ok(waktu[i] <= waktu[i - 1], "sortBy tak dikenal → created_at menurun");
  }

  // Rentang tanggal valid → tetap 200 & memuat pesanan uji (dibuat hari ini).
  const hariIni = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  const byTanggal = await api("GET", `/pesanan/kredit?search=${encodeURIComponent(kredit.noPesanan)}&dateFrom=${hariIni}&dateTo=${hariIni}`);
  const dataTanggal = expectOk(byTanggal, 200, "filter tanggal kredit");
  assert.ok(dataTanggal.items.some((k: { noPesanan: string }) => k.noPesanan === kredit.noPesanan), "pesanan kredit hari ini lolos filter tanggal");
});

test("TC-PESANKREDIT-03 detail pesanan kredit + riwayat angsuran", async () => {
  const kredit = await buatKredit(4, 25000, `detail ${uidUji("kr3")}`);
  expectOk(await angsur(kredit.noPesanan, 20000, { catatan: "Angsuran pertama" }), 200, "angsuran 1");
  expectOk(await angsur(kredit.noPesanan, 5000, { catatan: "Angsuran kedua" }), 200, "angsuran 2");

  const r = await api("GET", `/pesanan/kredit/${kredit.noPesanan}`);
  const data = expectOk(r, 200, "detail kredit");
  assert.equal(data.pembayaran.length, 2, "riwayat memuat 2 angsuran");
  const jumlah = data.pembayaran.map((p: { jumlah: number }) => p.jumlah);
  assert.deepEqual(jumlah, [20000, 5000], "angsuran urut sesuai pencatatan (naik menurut id)");
  assert.equal(data.totalDibayar, jumlah.reduce((a: number, b: number) => a + b, 0), "totalDibayar = Σ pembayaran.jumlah");
  assert.equal(data.sisa, Math.max(0, data.total - data.totalDibayar), "sisa = max(0, total − totalDibayar)");
  for (const p of data.pembayaran) {
    assert.ok(typeof p.id === "number" && p.id > 0, "pembayaran punya id");
    assert.ok(p.dicatatOleh, "dicatatOleh terisi");
    assert.ok(!Number.isNaN(Date.parse(p.createdAt)), "createdAt ISO valid");
  }
  assert.equal(data.pembayaran[0].catatan, "Angsuran pertama");
  assert.equal(data.pembayaran[1].catatan, "Angsuran kedua");
});

test("TC-PESANKREDIT-04 catat angsuran sebagian (200, agregat & riwayat berubah)", async () => {
  const kredit = await buatKredit(4, 25000, `sebagian ${uidUji("kr4")}`); // total 100.000
  const jumlahAngsuran = 30000;
  const r = await angsur(kredit.noPesanan, jumlahAngsuran, { catatan: `Angsuran sebagian ${uidUji("kr4")}` });
  const data = expectOk(r, 200, "angsuran sebagian");

  assert.equal(data.totalDibayar, jumlahAngsuran, "totalDibayar bertambah sesuai jumlah angsuran");
  assert.equal(data.sisa, kredit.total - jumlahAngsuran, "sisa berkurang sesuai jumlah angsuran");
  assert.equal(data.isLunas, false, "belum lunas");
  assert.equal(data.pembayaran.length, 1, "riwayat bertambah 1 elemen");
  assert.equal(data.pembayaran[0].jumlah, jumlahAngsuran);
  assert.equal(data.pembayaran[0].dicatatOleh, ctx.namaAdmin, "dicatatOleh = nama lengkap admin sesi");
  assert.equal(data.status, "Diproses", "status belum berubah saat belum lunas");
});

test("TC-PESANKREDIT-05 angsuran yang melunasi mengubah status jadi Selesai", async () => {
  const kredit = await buatKredit(2, 25000, `lunas ${uidUji("kr5")}`); // total 50.000
  expectOk(await angsur(kredit.noPesanan, 20000), 200, "angsuran pertama");
  const sisaSebelum = expectOk(await api("GET", `/pesanan/kredit/${kredit.noPesanan}`), 200, "detail sebelum pelunasan").sisa;
  assert.equal(sisaSebelum, 30000, "sisa setelah angsuran pertama");

  const r = await angsur(kredit.noPesanan, sisaSebelum);
  const data = expectOk(r, 200, "pelunasan");
  assert.equal(data.sisa, 0, "sisa 0 setelah lunas");
  assert.equal(data.isLunas, true, "isLunas true");
  assert.equal(data.totalDibayar, data.total, "totalDibayar = total");
  assert.equal(data.status, "Selesai", "pesanan otomatis berstatus Selesai setelah lunas");
});

// ---------------------------------------------------------------------------
// NEGATIF & EDGE
// ---------------------------------------------------------------------------

test("TC-PESANKREDIT-06 tanpa sesi ditolak (401) dgn pesan literal", async () => {
  resetSession();
  const list = await api("GET", "/pesanan/kredit");
  const errList = expectFail(list, 401, "UNAUTHORIZED", "list kredit tanpa sesi");
  assert.equal(errList.message, "Sesi tidak valid atau API key POS tidak sah.");

  const detail = await api("GET", "/pesanan/kredit/ORD-00000000-001");
  const errDetail = expectFail(detail, 401, "UNAUTHORIZED", "detail kredit tanpa sesi");
  assert.equal(errDetail.message, "Sesi tidak valid atau API key POS tidak sah.");

  const angs = await api("POST", "/pesanan/kredit/ORD-00000000-001", { jumlah: 1000 });
  const errAngs = expectFail(angs, 401, "UNAUTHORIZED", "angsuran tanpa sesi");
  assert.equal(errAngs.message, "Sesi tidak valid atau API key POS tidak sah.");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-PESANKREDIT-07 jumlah angsuran ≤ 0 / bukan angka / kosong ditolak (422)", async () => {
  const kredit = await buatKredit(2, 25000, `negatif jumlah ${uidUji("kr7")}`);
  const kasus: Array<[unknown, string]> = [[0, "nol"], [-1000, "negatif"], ["abc", "bukan angka"], [undefined, "kosong"], [null, "null"]];
  for (const [jumlah, label] of kasus) {
    const r = await angsur(kredit.noPesanan, jumlah);
    const err = expectFail(r, 422, "VALIDATION_ERROR", `jumlah ${label}`);
    assert.equal(err.message, "Jumlah pembayaran wajib angka > 0.");
    assert.equal(err.details?.jumlah, "Jumlah pembayaran wajib angka > 0.");
  }
  // Body tanpa jumlah sama sekali.
  const kosong = await api("POST", `/pesanan/kredit/${kredit.noPesanan}`, {});
  const errKosong = expectFail(kosong, 422, "VALIDATION_ERROR", "body tanpa jumlah");
  assert.equal(errKosong.message, "Jumlah pembayaran wajib angka > 0.");
});

test("TC-PESANKREDIT-08 angsuran melebihi sisa ditolak (422) & riwayat tidak bertambah", async () => {
  const kredit = await buatKredit(2, 25000, `lebih sisa ${uidUji("kr8")}`); // total 50.000
  expectOk(await angsur(kredit.noPesanan, 20000), 200, "angsuran awal");
  const sebelum = expectOk(await api("GET", `/pesanan/kredit/${kredit.noPesanan}`), 200, "detail sebelum");
  const sisa = sebelum.sisa;
  assert.equal(sisa, 30000);

  const r = await angsur(kredit.noPesanan, sisa + 1);
  const err = expectFail(r, 422, "VALIDATION_ERROR", "angsuran melebihi sisa");
  assert.match(err.message, /^Jumlah pembayaran melebihi sisa \(\d+(\.\d+)?\)\.$/, `pesan: ${err.message}`);
  assert.ok(err.message.includes(String(sisa)), `pesan memuat angka sisa (${sisa}): ${err.message}`);

  const sesudah = expectOk(await api("GET", `/pesanan/kredit/${kredit.noPesanan}`), 200, "detail sesudah");
  assert.equal(sesudah.pembayaran.length, sebelum.pembayaran.length, "angsuran ditolak → tidak ada baris pembayaran baru");
  assert.equal(sesudah.totalDibayar, sebelum.totalDibayar, "totalDibayar tidak berubah");
  assert.equal(sesudah.sisa, sisa, "sisa tidak berubah");
});

test("TC-PESANKREDIT-09 angsuran pada pesanan non-kredit ditolak (422)", async () => {
  // Pesanan Tunai (bukan kredit) dibuat langsung.
  const payload = {
    items: [{ produkId: ctx.produkId, produkSatuanId: ctx.produkSatuanId, namaProduk: ctx.namaProduk, qty: 2, harga: 25000 }],
    metodeBayar: "Tunai", uangDiterima: 50000,
  };
  let dibuat = await api("POST", "/pesanan", payload);
  for (let percobaan = 1; percobaan < 6 && dibuat.status === 500; percobaan++) {
    await new Promise((resolve) => setTimeout(resolve, 150 * percobaan));
    dibuat = await api("POST", "/pesanan", payload);
  }
  const pesanan = expectOk(dibuat, 201, "pesanan tunai uji");

  const r = await angsur(pesanan.noPesanan, 1000);
  const err = expectFail(r, 422, "VALIDATION_ERROR", "angsuran pesanan non-kredit");
  assert.equal(err.message, "Pesanan ini bukan pesanan kredit.");
});

test("TC-PESANKREDIT-10 pesanan kredit tidak ada (404) & rentang tanggal terbalik (200)", async () => {
  const detail = await api("GET", "/pesanan/kredit/ORD-00000000-999");
  const errDetail = expectFail(detail, 404, "NOT_FOUND", "detail kredit tak ada");
  assert.equal(errDetail.message, "Pesanan kredit ORD-00000000-999 tidak ditemukan.");

  const angs = await api("POST", "/pesanan/kredit/ORD-00000000-999", { jumlah: 1000 });
  const errAngs = expectFail(angs, 404, "NOT_FOUND", "angsuran kredit tak ada");
  assert.equal(errAngs.message, "Pesanan kredit ORD-00000000-999 tidak ditemukan.");

  // Rentang tanggal terbalik → filter diabaikan (bukan error), daftar tetap terisi.
  const terbalik = await api("GET", "/pesanan/kredit?dateFrom=2026-12-31&dateTo=2026-01-01&pageSize=50");
  const dataTerbalik = expectOk(terbalik, 200, "list kredit tanggal terbalik");
  assert.ok(Array.isArray(dataTerbalik.items), "items tetap array (filter diabaikan)");
  assert.ok(dataTerbalik.items.length >= 1, "seluruh pesanan kredit tetap dikembalikan");
});

test("TC-PESANKREDIT-11 angsuran dgn clientRef sama bersifat idempoten (tidak dibukukan dua kali)", async () => {
  const kredit = await buatKredit(4, 25000, `idem ${uidUji("kr11")}`); // total 100.000
  const clientRef = `REF${uidUji("kr11").toUpperCase().replace(/[^A-Z0-9]/g, "")}`;
  const pertama = await angsur(kredit.noPesanan, 15000, { clientRef, catatan: "Angsuran idempoten" });
  const data1 = expectOk(pertama, 200, "angsuran pertama");
  assert.equal(data1.totalDibayar, 15000);
  assert.equal(data1.pembayaran.length, 1);

  const kedua = await angsur(kredit.noPesanan, 15000, { clientRef, catatan: "Angsuran idempoten" });
  const data2 = expectOk(kedua, 200, "angsuran ulang dgn clientRef sama");
  assert.equal(data2.totalDibayar, 15000, "tidak dibukukan dua kali");
  assert.equal(data2.sisa, 85000, "sisa tidak berkurang dua kali");
  assert.equal(data2.pembayaran.length, 1, "riwayat tetap 1 elemen");
});

test("retur kredit mengurangi sisa lebih dulu, pelunasan paralel dan retry tetap aman", async () => {
  const { noPesanan } = await buatKredit();
  const retur = (qty: number) => api("POST", `/pesanan/${noPesanan}/retur`, {
    tipe: "sebagian", alasan: "uji kredit", items: [{ namaProduk: ctx.namaProduk, harga: 25000, qty }],
  });
  expectOk(await angsur(noPesanan, 40000), 200, "angsuran pertama");
  assert.equal(expectOk(await retur(2), 201, "kurangi utang").totalRefund, 0);
  const laporan = expectOk(await api("GET", "/laporan"), 200, "laporan setelah retur");
  const piutang = laporan.rincian.piutang.find((p: { noPesanan: string }) => p.noPesanan === noPesanan);
  assert.equal(piutang?.sisaPiutang, 10000);
  assert.equal((await angsur(noPesanan, 10001)).status, 422);
  const refs = [uidUji("pay"), uidUji("pay")];
  const bayar = (clientRef: string) => angsur(noPesanan, 10000, { clientRef });
  const hasil = await Promise.all(refs.map(bayar));
  assert.deepEqual(hasil.map(r => r.status).sort(), [200, 422]);
  const ulang = expectOk(await bayar(refs[hasil.findIndex(r => r.status === 200)]), 200, "retry");
  assert.equal(ulang.pembayaran.length, 2);
  assert.equal(expectOk(await retur(2), 201, "kembalikan dana").totalRefund, 50000);
  const akhir = expectOk(await api("GET", `/pesanan/kredit/${noPesanan}`), 200, "saldo akhir");
  assert.equal(akhir.sisa, 0);
  assert.equal(akhir.total, 0);
  assert.equal(akhir.status, "Dikembalikan");
});

test("perubahan cicilan atau retur setelah pratinjau membatalkan konfirmasi lama", async () => {
  const { noPesanan } = await buatKredit(4, 25000);
  const path = `/pesanan/${noPesanan}`;
  const retur = (refundPratinjau: number) => api("POST", path + "/retur", {
    tipe: "sebagian", alasan: "uji pratinjau", refundPratinjau, qtyReturSebelumnya: 0,
    items: [{ namaProduk: ctx.namaProduk, harga: 25000, qty: 1 }],
  });
  expectOk(await angsur(noPesanan, 90000), 200, "cicilan dari kasir lain");
  assert.equal((await retur(0)).status, 422);
  assert.equal(expectOk(await retur(15000), 201, "pratinjau baru").totalRefund, 15000);
  assert.equal((await retur(25000)).status, 422, "riwayat lama walau nominal sesuai");
  const detail = expectOk(await api("GET", path + "?retur=1"), 200, "riwayat akhir");
  assert.equal(detail.riwayatRetur.nilai, 25000);
  assert.equal(detail.riwayatRetur.refund, 15000);
});

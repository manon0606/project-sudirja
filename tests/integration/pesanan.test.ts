import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, assert } from "./harness.mjs";

/**
 * Integration test: Pesanan (list/filter, create offline & commerce, detail,
 * produk search, patch pengiriman, retur). Memetakan ke kasus TC-PESANAN-*
 * di docs/TEST_CASES.md.
 *
 * Kontrak sumber: src/lib/pesanan-service.ts + route /pesanan/**, pesanan-types.ts.
 *
 * Catatan kontrak (dibaca dari kode, dikunci apa adanya):
 *  - `sortBy` di luar daftar jatuh ke created_at dengan arah tetap mengikuti
 *    `sortOrder`; rentang tanggal terbalik TIDAK error (200, filter diabaikan).
 *  - Retur: qty/harga/item divalidasi terhadap pesanan (ReturError → 422 dgn
 *    details per indeks) — lihat TC-PESANAN-20..22. Riwayat: validasi qty ini
 *    sempat tidak ada (retur melebihi qty pernah diterima 201) lalu ditambahkan.
 *  - Kasus TC-PESANAN-19..22 melanjutkan penomoran dokumen (di luar 01..18)
 *    sesuai cakupan suite ini yang memuat endpoint retur.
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

function hariIniWib(): string {
  return new Date(Date.now() + WIB_MS).toISOString().slice(0, 10);
}

const ctx = {
  sku: "", namaProduk: "", produkId: 0, produkSatuanId: 0,
  pelangganId: 0, namaPelanggan: "",
  promoAktif: { id: 0, kode: "" },
  promoNonaktif: { id: 0, kode: "" },
  promoMinimal: { id: 0, kode: "", minimalBelanja: 1000000 },
  kurirId: 0, kurirNama: "",
};

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);

  // Master uji khusus file ini (semua nama unik via uid — aman utk run paralel).
  const sat = await ulangSeed("seed satuan", () => api("POST", "/products/satuan", { nama: `Sat ${uidUji("pss")}`, jumlahUnit: 1 }));
  const mrk = await ulangSeed("seed merk", () => api("POST", "/products/merk", { nama: `Mrk ${uidUji("psm")}` }));
  const kat = await ulangSeed("seed kategori", () => api("POST", "/products/kategori", { nama: `Kat ${uidUji("psk")}` }));

  ctx.sku = `SKU${uidUji("psn").toUpperCase().replace(/[^A-Z0-9]/g, "")}`;
  ctx.namaProduk = `Produk Pesanan ${ctx.sku}`;
  await ulangSeed("seed produk", () => api("POST", "/products/produk", {
    sku: ctx.sku, nama: ctx.namaProduk, status: "active",
    kategoriKode: kat.kode, merkKode: mrk.kode,
    satuan: [{ satuanKode: sat.kode, kodeItem: `${ctx.sku}-PCS`, harga: 15000 }],
  }));
  const detail = await api("GET", `/products/produk/${ctx.sku}`);
  ctx.produkId = detail.json?.data?.id;
  ctx.produkSatuanId = detail.json?.data?.satuan?.[0]?.id;
  assert.ok(ctx.produkSatuanId, "produk uji punya satuan");
  const stok = await api("PATCH", `/stok/${ctx.sku}`, { satuan: [{ satuanKode: detail.json?.data?.satuan?.[0]?.satuanKode, qty: 1000 }] });
  assert.equal(stok.status, 200, "seed stok 1000");

  ctx.namaPelanggan = `Pelanggan Pesanan ${uidUji("psp")}`;
  const pel = await ulangSeed("seed pelanggan", () => api("POST", "/pelanggan", {
    nama: ctx.namaPelanggan, telepon: "081234567890", alamat: "Jl. Pesanan No. 1", kecamatan: "Sukamaju", isActive: true,
  }));
  ctx.pelangganId = pel.id;

  // Promo aktif (Diskon 10%), promo nonaktif, dan promo dgn minimal belanja besar.
  const kodeAktif = `PA${uidUji("pma").toUpperCase().replace(/[^A-Z0-9]/g, "")}`.slice(0, 20);
  const promoAktif = await api("POST", "/promo", {
    kode: kodeAktif, nama: `Promo Aktif ${uidUji("pma")}`, tipe: "Diskon %", nilaiDiskon: 10,
    minimalBelanja: 0, tanggalMulai: "2026-01-01", tanggalBerakhir: "2027-12-31", batasKuota: 100, isActive: true,
  });
  assert.equal(promoAktif.status, 201, `seed promo aktif: ${JSON.stringify(promoAktif.json?.error ?? promoAktif.json?.data)}`);
  ctx.promoAktif = { id: promoAktif.json?.data?.id, kode: kodeAktif };

  const kodeNonaktif = `PN${uidUji("pmn").toUpperCase().replace(/[^A-Z0-9]/g, "")}`.slice(0, 20);
  const promoNonaktif = await api("POST", "/promo", {
    kode: kodeNonaktif, nama: `Promo Nonaktif ${uidUji("pmn")}`, tipe: "Diskon %", nilaiDiskon: 10,
    minimalBelanja: 0, tanggalMulai: "2026-01-01", tanggalBerakhir: "2027-12-31", batasKuota: 100, isActive: false,
  });
  assert.equal(promoNonaktif.status, 201, "seed promo nonaktif");
  ctx.promoNonaktif = { id: promoNonaktif.json?.data?.id, kode: kodeNonaktif };

  const kodeMinimal = `PM${uidUji("pmm").toUpperCase().replace(/[^A-Z0-9]/g, "")}`.slice(0, 20);
  const promoMinimal = await api("POST", "/promo", {
    kode: kodeMinimal, nama: `Promo Minimal ${uidUji("pmm")}`, tipe: "Diskon Nominal", nilaiDiskon: 5000,
    minimalBelanja: ctx.promoMinimal.minimalBelanja, tanggalMulai: "2026-01-01", tanggalBerakhir: "2027-12-31",
    batasKuota: 100, isActive: true,
  });
  assert.equal(promoMinimal.status, 201, "seed promo minimal belanja");
  ctx.promoMinimal.kode = kodeMinimal;

  // User ber-role kurir aktif — dipakai uji assign kurir pada pesanan commerce.
  ctx.kurirNama = `Kurir Uji ${uidUji("kur")}`;
  const kurir = await ulangSeed("seed user kurir", () => api("POST", "/users", {
    username: `kurir_${uidUji("kur")}`, password: "Kurir12345", fullName: ctx.kurirNama, role: "kurir", isActive: true,
  }));
  ctx.kurirId = kurir.id;
});

/** Item standar produk uji (qty/harga bisa ditimpa). */
function itemUji(over: Record<string, unknown> = {}) {
  return {
    produkId: ctx.produkId, produkSatuanId: ctx.produkSatuanId, namaProduk: ctx.namaProduk,
    qty: 2, harga: 15000, ...over,
  };
}

/** Create pesanan cepat; balikan { status, data } mentah utk asersi negatif.
 *
 *  RETRY pada 500 INTERNAL_ERROR: generator nomor pesanan aplikasi memakai pola
 *  MAX+1 tanpa penguncian (BUG konkurensi nyata — dua create bersamaan bisa
 *  menghasilkan nomor sama → UNIQUE → 500). Transaksi gagal sudah rollback,
 *  jadi retry aman dan stok tidak termutasi dua kali.
 */
async function buatPesanan(body: Record<string, unknown>) {
  const payload = { items: [itemUji()], metodeBayar: "Tunai", uangDiterima: 100000, ...body };
  let r = await api("POST", "/pesanan", payload);
  for (let percobaan = 1; percobaan < 6 && r.status === 500 && r.json?.error?.code === "INTERNAL_ERROR"; percobaan++) {
    await new Promise((resolve) => setTimeout(resolve, 120 * percobaan + Math.floor(Math.random() * 200)));
    r = await api("POST", "/pesanan", payload);
  }
  return r;
}

/** Stok total produk uji saat ini (GET /stok/[sku]). */
async function stokSekarang(): Promise<number> {
  const r = await api("GET", `/stok/${ctx.sku}`);
  const data = expectOk(r, 200, "baca stok");
  return Number(data.totalQty ?? 0);
}

// ---------------------------------------------------------------------------
// POSITIF
// ---------------------------------------------------------------------------

test("TC-PESANAN-01 daftar pesanan default terpaginasi dengan item lengkap", async () => {
  const r = await api("GET", "/pesanan");
  const data = expectOk(r, 200, "list pesanan");
  assert.ok(Array.isArray(data.items), "items berupa array");
  const p = data.pagination;
  assert.equal(p.page, 1, "pagination.page === 1");
  assert.equal(p.pageSize, 10, "pagination.pageSize === 10");
  assert.ok(Number.isInteger(p.total) && p.total >= 1, "pagination.total integer ≥ 1");
  assert.equal(p.totalPages, Math.max(1, Math.ceil(p.total / p.pageSize)), "totalPages = ceil(total/pageSize)");
  for (const item of data.items) {
    // Catatan: jangan asumsikan pola ORD-* untuk SELURUH isi list — pesanan dari
    // jalur push POS memang memakai nomor dari perangkat (mis. POS-..., kontrak
    // idempotensi). Pola ORD-YYYYMMDD-NNN diuji pada pesanan buatan sendiri (TC-PESANAN-03).
    assert.equal(typeof item.noPesanan, "string", "noPesanan string");
    assert.ok(item.noPesanan.length > 0, "noPesanan tidak kosong");
    assert.ok(Array.isArray(item.items), "tiap pesanan memuat items[]");
    assert.ok(item.asal === "offline" || item.asal === "commerce", "asal offline|commerce");
  }
});

test("TC-PESANAN-02 filter asal/status/tanggal + search + sort pada daftar pesanan", async () => {
  const dibuat = await buatPesanan({ asal: "commerce", pelangganId: ctx.pelangganId, metodeBayar: "QRIS", uangDiterima: 0, catatan: `cari ${uidUji("p2")}` });
  const pesanan = expectOk(dibuat, 201, "pesanan uji utk search");

  // Search by noPesanan → hanya pesanan itu.
  const byNo = await api("GET", `/pesanan?search=${encodeURIComponent(pesanan.noPesanan)}&pageSize=50`);
  const dataNo = expectOk(byNo, 200, "search by noPesanan");
  assert.ok(dataNo.items.length >= 1, "search mengembalikan minimal pesanan itu");
  assert.ok(dataNo.items.every((i: { noPesanan: string }) => i.noPesanan.includes(pesanan.noPesanan)), "semua hasil cocok noPesanan");

  // Search by nama pelanggan → memuat pesanan commerce milik pelanggan uji.
  const byNama = await api("GET", `/pesanan?search=${encodeURIComponent(ctx.namaPelanggan)}&pageSize=50`);
  const dataNama = expectOk(byNama, 200, "search by nama pelanggan");
  assert.ok(dataNama.items.some((i: { noPesanan: string }) => i.noPesanan === pesanan.noPesanan), "search nama pelanggan menemukan pesanannya");

  // Filter asal=commerce → semua hasil commerce.
  const commerce = await api("GET", "/pesanan?asal=commerce&pageSize=50");
  const dataCom = expectOk(commerce, 200, "filter asal commerce");
  assert.ok(dataCom.items.every((i: { asal: string }) => i.asal === "commerce"), "filter asal hanya mengembalikan commerce");
  assert.ok(dataCom.items.some((i: { noPesanan: string }) => i.noPesanan === pesanan.noPesanan), "pesanan uji termasuk hasil filter");

  // Filter tanggal hari ini → pesanan uji (dibuat hari ini WIB) ikut tampil.
  // Digabung dgn search noPesanan agar deterministik: hasil dipersempit ke pesanan
  // uji sehingga tidak bisa terdorong keluar halaman oleh data suite paralel.
  const hariIni = hariIniWib();
  const byTanggal = await api("GET", `/pesanan?search=${encodeURIComponent(pesanan.noPesanan)}&dateFrom=${hariIni}&dateTo=${hariIni}&pageSize=10`);
  const dataTanggal = expectOk(byTanggal, 200, "filter tanggal + search");
  assert.equal(dataTanggal.items.length, 1, "search noPesanan + filter tanggal hari ini → tepat 1 hasil");
  assert.equal(dataTanggal.items[0].noPesanan, pesanan.noPesanan, "pesanan hari ini muncul pada filter tanggal hari ini");

  // sortBy=total asc → total non-decreasing.
  const sorted = await api("GET", "/pesanan?sortBy=total&sortOrder=asc&pageSize=100");
  const dataSorted = expectOk(sorted, 200, "sortBy total asc");
  const total = dataSorted.items.map((i: { total: number }) => i.total);
  for (let i = 1; i < total.length; i++) {
    assert.ok(total[i] >= total[i - 1], `sortBy=total&sortOrder=asc harus naik (indeks ${i}: ${total[i - 1]} → ${total[i]})`);
  }

  // sortBy di luar daftar → kolom diabaikan, jatuh ke created_at (arah tetap
  // mengikuti sortOrder yang diminta — perilaku aktual kode).
  const ngaco = await api("GET", "/pesanan?sortBy=ngaco&pageSize=50");
  const dataNgaco = expectOk(ngaco, 200, "sortBy tak dikenal");
  const waktu = dataNgaco.items.map((i: { createdAt: string }) => Date.parse(i.createdAt));
  for (let i = 1; i < waktu.length; i++) {
    assert.ok(waktu[i] <= waktu[i - 1], "sortBy tak dikenal → terurut created_at menurun (default)");
  }
  const ngacoAsc = await api("GET", "/pesanan?sortBy=ngaco&sortOrder=asc&pageSize=50");
  const dataNgacoAsc = expectOk(ngacoAsc, 200, "sortBy tak dikenal + asc");
  const waktuAsc = dataNgacoAsc.items.map((i: { createdAt: string }) => Date.parse(i.createdAt));
  for (let i = 1; i < waktuAsc.length; i++) {
    assert.ok(waktuAsc[i] >= waktuAsc[i - 1], "sortBy tak dikenal + sortOrder=asc → created_at menaik");
  }

  // Rentang tanggal terbalik → filter diabaikan, tetap 200 (bukan error).
  const terbalik = await api("GET", "/pesanan?dateFrom=2026-12-31&dateTo=2026-01-01&pageSize=5");
  expectOk(terbalik, 200, "rentang tanggal terbalik diabaikan");
});

test("TC-PESANAN-03 pesanan manual offline Tunai dibuat (201, total benar, stok berkurang)", async () => {
  const stokSebelum = await stokSekarang();
  const r = await buatPesanan({
    items: [itemUji({ qty: 2, harga: 15000 })],
    metodeBayar: "Tunai", uangDiterima: 50000, catatan: `uji ${uidUji("p3")}`,
  });
  const data = expectOk(r, 201, "create pesanan offline");
  assert.match(data.noPesanan, /^ORD-\d{8}-\d{3}$/, "noPesanan berpola ORD-YYYYMMDD-NNN");
  assert.equal(data.asal, "offline");
  assert.equal(data.status, "Selesai", "offline Tunai langsung Selesai");
  assert.equal(data.statusPengiriman, null, "offline tanpa status pengiriman");
  assert.equal(data.subtotal, 30000, "subtotal = 2 × 15000");
  assert.equal(data.total, 30000, "total = subtotal tanpa diskon");
  assert.equal(data.uangDiterima, 50000);
  assert.equal(data.kembalian, 20000, "kembalian = 50000 − 30000");
  assert.equal(data.items.length, 1);
  assert.ok(data.items[0].satuanNama, "items[0].satuanNama terisi (satuan produk uji)");
  assert.ok(!Number.isNaN(Date.parse(data.createdAt)), "createdAt ISO valid");

  const stokSesudah = await stokSekarang();
  assert.equal(stokSesudah, stokSebelum - 2, `stok berkurang 2 (${stokSebelum} → ${stokSesudah})`);
});

test("TC-PESANAN-04 voucher aktif menambah diskon & kuota promo", async () => {
  const sebelum = await api("GET", `/promo/${ctx.promoAktif.id}`);
  const kuotaSebelum = expectOk(sebelum, 200, "baca promo sebelum").jumlahDigunakan;

  const r = await buatPesanan({
    items: [itemUji({ qty: 2, harga: 15000 })],
    metodeBayar: "Tunai", uangDiterima: 50000, voucher: ctx.promoAktif.kode,
  });
  const data = expectOk(r, 201, "pesanan dgn voucher");
  assert.equal(data.voucher, ctx.promoAktif.kode, "voucher tercatat di pesanan");
  assert.equal(data.diskonPersen, 10, "diskonPersen = nilai promo");
  assert.equal(data.diskonAmount, 3000, "diskonAmount = 10% × 30000");
  assert.equal(data.total, 27000, "total = subtotal − diskonAmount");

  const sesudah = await api("GET", `/promo/${ctx.promoAktif.id}`);
  const kuotaSesudah = expectOk(sesudah, 200, "baca promo sesudah").jumlahDigunakan;
  assert.equal(kuotaSesudah, kuotaSebelum + 1, "kuota promo bertambah 1");
});

test("TC-PESANAN-05 pesanan kredit dibuat dgn status Diproses & kembalian 0", async () => {
  const r = await buatPesanan({
    items: [itemUji({ qty: 2, harga: 15000 })],
    metodeBayar: "Kredit", periodeKredit: "Cicil 6 Bulan", uangDiterima: 50000,
  });
  const data = expectOk(r, 201, "create pesanan kredit");
  assert.equal(data.status, "Diproses", "kredit → Diproses (belum lunas)");
  assert.equal(data.metodeBayar, "Kredit");
  assert.equal(data.periodeKredit, "Cicil 6 Bulan");
  assert.equal(data.kembalian, 0, "bukan Tunai → kembalian 0 walau uangDiterima dikirim");
});

test("TC-PESANAN-06 pesanan commerce dibuat dgn pelanggan master", async () => {
  const r = await buatPesanan({
    items: [itemUji({ qty: 1, harga: 15000 })],
    metodeBayar: "QRIS", uangDiterima: 0, asal: "commerce", pelangganId: ctx.pelangganId,
  });
  const data = expectOk(r, 201, "create pesanan commerce");
  assert.equal(data.asal, "commerce");
  assert.equal(data.status, "Diproses", "commerce → Diproses");
  assert.equal(data.statusPengiriman, "Menunggu Kurir", "commerce langsung Menunggu Kurir");
  assert.equal(data.kembalian, 0, "QRIS → kembalian 0");
  assert.ok(data.pelanggan, "pelanggan ter-join");
  assert.equal(data.pelanggan.id, ctx.pelangganId);
  assert.equal(data.pelanggan.nama, ctx.namaPelanggan);
  for (const kunci of ["id", "kode", "nama", "email", "telepon", "alamat", "kecamatan", "isMember"]) {
    assert.ok(kunci in data.pelanggan, `pelanggan memuat ${kunci}`);
  }
});

test("TC-PESANAN-07 detail pesanan + items terbaca dengan subtotal benar", async () => {
  const dibuat = expectOk(await buatPesanan({ catatan: `detail ${uidUji("p7")}` }), 201, "pesanan uji detail");
  const r = await api("GET", `/pesanan/${dibuat.noPesanan}`);
  const data = expectOk(r, 200, "detail pesanan");
  assert.equal(data.noPesanan, dibuat.noPesanan);
  assert.ok(Array.isArray(data.items) && data.items.length === 1, "items array 1 elemen");
  const item = data.items[0];
  for (const kunci of ["produkId", "produkSatuanId", "satuanNama", "namaProduk", "qty", "harga", "subtotal"]) {
    assert.ok(kunci in item, `item memuat ${kunci}`);
  }
  assert.equal(item.qty, 2);
  assert.equal(item.harga, 15000);
  assert.equal(item.subtotal, item.harga * item.qty, "subtotal item = harga × qty");
  assert.equal(data.total, item.subtotal, "total pesanan = Σ subtotal item");
});

test("TC-PESANAN-08 GET /pesanan/produk?search= mengembalikan produk + satuan", async () => {
  const r = await api("GET", `/pesanan/produk?search=${encodeURIComponent(ctx.sku)}&limit=5`);
  const items = expectOk(r, 200, "search produk form pesanan");
  assert.ok(Array.isArray(items), "data berupa array");
  const ditemukan = items.find((p: { sku: string }) => p.sku === ctx.sku);
  assert.ok(ditemukan, "produk uji ditemukan lewat search SKU");
  assert.ok(ditemukan.stok > 0, "hanya produk dgn stok > 0 yang ditawarkan");
  assert.ok(Array.isArray(ditemukan.satuan) && ditemukan.satuan.length >= 1, "punya daftar satuan");
  for (const s of ditemukan.satuan) {
    assert.ok(typeof s.produkSatuanId === "number" && s.produkSatuanId > 0, "satuan punya produkSatuanId");
    assert.ok(s.satuanNama, "satuan punya nama");
    assert.equal(typeof s.harga, "number", "satuan punya harga number");
  }
  assert.equal(ditemukan.harga, Math.min(...ditemukan.satuan.map((s: { harga: number }) => s.harga)), "harga produk = harga satuan termurah");
});

test("TC-PESANAN-09 push ulang noPesanan sama bersifat idempoten (201 lalu 200, stok sekali)", async () => {
  const stokSebelum = await stokSekarang();
  const noPos = `POS-${uidUji("idem")}`.slice(0, 32);
  const body = {
    items: [itemUji({ qty: 3, harga: 15000 })],
    metodeBayar: "Tunai", uangDiterima: 45000, noPesanan: noPos,
  };
  const pertama = await api("POST", "/pesanan", body);
  const data1 = expectOk(pertama, 201, "push pertama");
  assert.equal(data1.noPesanan, noPos);

  const kedua = await api("POST", "/pesanan", body);
  const data2 = expectOk(kedua, 200, "push ulang (idempoten)");
  assert.equal(data2.noPesanan, noPos, "nomor pesanan sama");
  assert.equal(data2.id, data1.id, "baris pesanan sama (tidak dibuat dua kali)");
  assert.equal(await stokSekarang(), stokSebelum - 3, "stok hanya berkurang sekali (−3)");
});

test("TC-PESANAN-10 ubah pengiriman pesanan commerce (assign kurir + selesaikan)", async () => {
  const dibuat = expectOk(await buatPesanan({
    metodeBayar: "QRIS", uangDiterima: 0, asal: "commerce", pelangganId: ctx.pelangganId,
    catatan: `pengiriman ${uidUji("p10")}`,
  }), 201, "pesanan commerce utk patch");
  assert.equal(dibuat.statusPengiriman, "Menunggu Kurir");

  // (a) assign kurir aktif → otomatis Diantar + dikirimAt terisi.
  const assign = await api("PATCH", `/pesanan/${dibuat.noPesanan}`, { kurirId: ctx.kurirId });
  const dataAssign = expectOk(assign, 200, "assign kurir");
  assert.equal(dataAssign.statusPengiriman, "Diantar", "assign kurir → statusPengiriman Diantar");
  assert.equal(dataAssign.status, "Diproses", "status utama tetap Diproses");
  assert.ok(dataAssign.dikirimAt && !Number.isNaN(Date.parse(dataAssign.dikirimAt)), "dikirimAt terisi ISO");
  assert.ok(dataAssign.kurir, "kurir ter-join");
  assert.equal(dataAssign.kurir.fullName, ctx.kurirNama, "kurir.fullName terisi");

  // (b) selesaikan pengiriman → status Selesai + selesaiAt terisi.
  const selesai = await api("PATCH", `/pesanan/${dibuat.noPesanan}`, { statusPengiriman: "Selesai" });
  const dataSelesai = expectOk(selesai, 200, "selesaikan pengiriman");
  assert.equal(dataSelesai.statusPengiriman, "Selesai");
  assert.equal(dataSelesai.status, "Selesai", "status utama ikut Selesai");
  assert.ok(dataSelesai.selesaiAt && !Number.isNaN(Date.parse(dataSelesai.selesaiAt)), "selesaiAt terisi ISO");
});

// ---------------------------------------------------------------------------
// NEGATIF
// ---------------------------------------------------------------------------

test("TC-PESANAN-11 tanpa sesi & API key ditolak (401) dgn pesan literal", async () => {
  resetSession();
  const list = await api("GET", "/pesanan");
  const errList = expectFail(list, 401, "UNAUTHORIZED", "list tanpa sesi");
  assert.equal(errList.message, "Sesi tidak valid atau API key POS tidak sah.");

  const detail = await api("GET", "/pesanan/ORD-00000000-001");
  const errDetail = expectFail(detail, 401, "UNAUTHORIZED", "detail tanpa sesi");
  assert.equal(errDetail.message, "Sesi tidak valid atau API key POS tidak sah.");

  const create = await api("POST", "/pesanan", { items: [itemUji()], metodeBayar: "Tunai", uangDiterima: 30000 });
  const errCreate = expectFail(create, 401, "UNAUTHORIZED", "create tanpa sesi/API key");
  assert.equal(errCreate.message, "API key tidak valid atau mode online nonaktif.");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-PESANAN-12 pesanan tanpa item / tanpa metode bayar ditolak (422)", async () => {
  const kosong = await api("POST", "/pesanan", { items: [], metodeBayar: "Tunai" });
  const errKosong = expectFail(kosong, 422, "VALIDATION_ERROR", "items kosong");
  assert.equal(errKosong.message, "Minimal 1 produk harus ditambahkan.");

  const tanpaMetode = await api("POST", "/pesanan", { items: [itemUji()], metodeBayar: "" });
  const errMetode = expectFail(tanpaMetode, 422, "VALIDATION_ERROR", "metode bayar kosong");
  assert.equal(errMetode.message, "Metode pembayaran wajib dipilih.");
});

test("TC-PESANAN-13 item tidak valid ditolak dgn detail per indeks (422)", async () => {
  const r = await api("POST", "/pesanan", {
    items: [
      { namaProduk: "", qty: 1, harga: 1000 },
      { namaProduk: "B", qty: 0, harga: 1000 },
      { namaProduk: "C", qty: 1, harga: -1 },
    ],
    metodeBayar: "Tunai",
  });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "item tidak valid");
  assert.equal(err.message, "Data pesanan tidak valid.");
  assert.equal(err.details?.["items[0]"], "Nama produk wajib diisi.");
  assert.equal(err.details?.["items[1]"], "Qty wajib angka bulat >= 1.");
  assert.equal(err.details?.["items[2]"], "Harga wajib angka >= 0.");
});

test("TC-PESANAN-14 uangDiterima negatif ditolak (422)", async () => {
  const r = await buatPesanan({ uangDiterima: -100 });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "uangDiterima negatif");
  assert.equal(err.message, "Uang diterima wajib angka >= 0.");
  assert.equal(err.details?.uangDiterima, "Uang diterima wajib angka >= 0.");
});

test("TC-PESANAN-15 produk dgn stok 0 tidak boleh dipesan (422) & tidak tersimpan", async () => {
  // Produk baru tanpa mutasi stok → stok 0.
  const skuNol = `SKU${uidUji("ps0").toUpperCase().replace(/[^A-Z0-9]/g, "")}`;
  const prod = await api("POST", "/products/produk", {
    sku: skuNol, nama: `Produk Stok Nol ${skuNol}`, status: "active",
    kategoriKode: (await api("GET", "/products/kategori?pageSize=1")).json?.data?.items?.[0]?.kode,
    merkKode: (await api("GET", "/products/merk?pageSize=1")).json?.data?.items?.[0]?.kode,
    satuan: [{ satuanKode: (await api("GET", "/products/satuan?pageSize=1")).json?.data?.items?.[0]?.kode, kodeItem: `${skuNol}-PCS`, harga: 5000 }],
  });
  expectOk(prod, 201, "seed produk stok nol");
  const detail = await api("GET", `/products/produk/${skuNol}`);
  const produkNol = detail.json?.data;
  const psNol = produkNol?.satuan?.[0]?.id;
  const r = await api("POST", "/pesanan", {
    items: [{ produkId: produkNol.id, produkSatuanId: psNol, namaProduk: "Produk Stok Nol", qty: 1, harga: 5000 }],
    metodeBayar: "Tunai", uangDiterima: 5000,
  });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "produk stok 0");
  assert.equal(err.message, `Produk "Produk Stok Nol" stok habis (0) dan tidak dapat ditambahkan ke pesanan.`);
  assert.equal(err.details?.stok, "Stok Produk Stok Nol = 0.");

  // Transaksi gagal di-rollback sehingga stok tidak termutasi.
  // (Total pesanan global sengaja TIDAK dibandingkan — suite paralel menambah pesanan.)
  const stokNol = await api("GET", `/stok/${skuNol}`);
  assert.equal(Number(expectOk(stokNol, 200, "baca stok produk stok nol").totalQty ?? 0), 0,
    "pesanan ditolak → stok produk tetap 0 (tidak ada mutasi)");
});

test("TC-PESANAN-16 voucher tidak valid ditolak (INVALID_VOUCHER, 422)", async () => {
  const dasar = { items: [itemUji({ qty: 1, harga: 15000 })], metodeBayar: "Tunai", uangDiterima: 20000 };

  // (a) kode tidak ditemukan.
  const takAda = await api("POST", "/pesanan", { ...dasar, voucher: "TIDAKADA" });
  const errA = expectFail(takAda, 422, "INVALID_VOUCHER", "voucher tak ditemukan");
  assert.equal(errA.message, "Kode voucher tidak ditemukan.");

  // (b) promo nonaktif.
  const nonaktif = await api("POST", "/pesanan", { ...dasar, voucher: ctx.promoNonaktif.kode });
  const errB = expectFail(nonaktif, 422, "INVALID_VOUCHER", "voucher nonaktif");
  assert.equal(errB.message, "Voucher sedang nonaktif.");

  // (c) subtotal < minimalBelanja.
  const kurang = await api("POST", "/pesanan", { ...dasar, voucher: ctx.promoMinimal.kode });
  const errC = expectFail(kurang, 422, "INVALID_VOUCHER", "subtotal di bawah minimal belanja");
  assert.match(errC.message, /^Minimal belanja Rp .* untuk memakai voucher ini\.$/, `pesan minimal belanja: ${errC.message}`);
});

test("TC-PESANAN-17 commerce tanpa pelanggan / pelanggan tak ada ditolak (422)", async () => {
  const tanpa = await api("POST", "/pesanan", {
    items: [itemUji({ qty: 1, harga: 15000 })], metodeBayar: "QRIS", asal: "commerce",
  });
  const errTanpa = expectFail(tanpa, 422, "VALIDATION_ERROR", "commerce tanpa pelangganId");
  assert.equal(errTanpa.message, "Pesanan commerce wajib memilih pelanggan dari daftar pelanggan.");

  const takAda = await api("POST", "/pesanan", {
    items: [itemUji({ qty: 1, harga: 15000 })], metodeBayar: "QRIS", asal: "commerce", pelangganId: 999999,
  });
  const errTakAda = expectFail(takAda, 422, "VALIDATION_ERROR", "pelangganId tak ada");
  assert.equal(errTakAda.message, "Pelanggan terkait tidak ditemukan.");
});

test("TC-PESANAN-18 detail/patch tak ada & input patch tidak valid ditolak", async () => {
  // (a) detail pesanan tidak ada.
  const detail = await api("GET", "/pesanan/ORD-00000000-999");
  const errDetail = expectFail(detail, 404, "NOT_FOUND", "detail tak ada");
  assert.equal(errDetail.message, "Pesanan ORD-00000000-999 tidak ditemukan.");

  // (b) patch tanpa perubahan.
  const dibuat = expectOk(await buatPesanan({ catatan: `patch ${uidUji("p18")}` }), 201, "pesanan uji patch");
  const kosong = await api("PATCH", `/pesanan/${dibuat.noPesanan}`, {});
  const errKosong = expectFail(kosong, 422, "VALIDATION_ERROR", "patch body kosong");
  assert.equal(errKosong.message, "Tidak ada perubahan yang dikirim.");

  // (c) kurirId tidak valid.
  const kurirNol = await api("PATCH", `/pesanan/${dibuat.noPesanan}`, { kurirId: 0 });
  const errKurir = expectFail(kurirNol, 422, "VALIDATION_ERROR", "kurirId 0");
  assert.equal(errKurir.message, "kurirId tidak valid.");

  // (d) statusPengiriman di luar daftar.
  const statusAneh = await api("PATCH", `/pesanan/${dibuat.noPesanan}`, { statusPengiriman: "Dikirim" });
  const errStatus = expectFail(statusAneh, 422, "VALIDATION_ERROR", "statusPengiriman tak dikenal");
  assert.equal(errStatus.message, "statusPengiriman tidak valid.");

  // (e) patch pengiriman pada pesanan offline.
  const offline = expectOk(await buatPesanan({ catatan: `patch offline ${uidUji("p18")}` }), 201, "pesanan offline uji patch");
  const patchOffline = await api("PATCH", `/pesanan/${offline.noPesanan}`, { statusPengiriman: "Diantar" });
  const errOffline = expectFail(patchOffline, 422, "VALIDATION_ERROR", "patch pesanan offline");
  assert.equal(errOffline.message, "Pesanan bukan dari commerce.");
});

// ---------------------------------------------------------------------------
// RETUR (ditambahkan sesuai cakupan suite: POST /pesanan/[no]/retur)
// ---------------------------------------------------------------------------

test("TC-PESANAN-19 retur sebagian valid → 201, pesanan Dikembalikan, nilai retur benar", async () => {
  const dibuat = expectOk(await buatPesanan({
    items: [itemUji({ qty: 2, harga: 15000 })], uangDiterima: 30000, catatan: `retur ${uidUji("p19")}`,
  }), 201, "pesanan utk retur");
  const detail = await api("GET", `/pesanan/${dibuat.noPesanan}`);
  const item = expectOk(detail, 200, "detail pesanan utk retur").items[0];

  const r = await api("POST", `/pesanan/${dibuat.noPesanan}/retur`, {
    tipe: "sebagian", alasan: `retur sebagian ${uidUji("p19")}`, catatan: "barang rusak",
    items: [{ pesananItemId: item.id, namaProduk: item.namaProduk, qty: 1, harga: 15000 }],
  });
  const retur = expectOk(r, 201, "create retur sebagian");
  assert.match(String(retur.noRetur), /^RTR-\d{8}-\d{3}$/, "noRetur berpola RTR-YYYYMMDD-NNN");
  assert.equal(retur.tipe, "sebagian");
  assert.equal(retur.alasan.startsWith("retur sebagian"), true);
  assert.equal(retur.totalRefund, 15000, "totalRefund = 1 × 15000");
  assert.equal(retur.items.length, 1);
  assert.equal(retur.items[0].qty, 1);
  assert.equal(retur.items[0].subtotal, 15000);
  assert.equal(retur.noPesanan, dibuat.noPesanan);

  const sesudah = await api("GET", `/pesanan/${dibuat.noPesanan}`);
  const dataSesudah = expectOk(sesudah, 200, "pesanan sesudah retur");
  assert.equal(dataSesudah.status, "Dikembalikan", "retur menandai pesanan Dikembalikan");

  // Retur muncul pada daftar retur.
  const list = await api("GET", `/pesanan/retur?search=${encodeURIComponent(retur.noRetur)}`);
  const dataList = expectOk(list, 200, "list retur");
  assert.ok(dataList.items.some((x: { noRetur: string }) => x.noRetur === retur.noRetur), "retur baru tampil di daftar retur");
});

test("TC-PESANAN-20 retur melebihi qty pesanan DITOLAK (422) dgn detail batas", async () => {
  // Riwayat: validasi ini awalnya TIDAK ada (retur qty 99 dari pesanan qty 2
  // pernah diterima 201 dgn totalRefund 1.485.000 — bug nyata saat suite ini
  // ditulis). Validasi kemudian ditambahkan (createReturTx + ReturError → 422);
  // kasus ini kini mengunci perilaku yang benar.
  const dibuat = expectOk(await buatPesanan({
    items: [itemUji({ qty: 2, harga: 15000 })], uangDiterima: 30000, catatan: `retur lebih ${uidUji("p20")}`,
  }), 201, "pesanan utk retur melebihi qty");
  const detail = await api("GET", `/pesanan/${dibuat.noPesanan}`);
  const item = expectOk(detail, 200, "detail pesanan utk retur lebih").items[0];

  const r = await api("POST", `/pesanan/${dibuat.noPesanan}/retur`, {
    tipe: "sebagian", alasan: `retur melebihi qty ${uidUji("p20")}`,
    items: [{ pesananItemId: item.id, namaProduk: item.namaProduk, qty: 99, harga: 15000 }],
  });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "retur melebihi qty");
  assert.equal(err.message, "Qty retur melebihi jumlah pada pesanan.");
  assert.equal(err.details?.["items[0]"], "Maksimal 2.", "detail menyebut sisa qty yang boleh diretur");

  // Pesanan tetap utuh (tidak ikut ditandai Dikembalikan oleh retur yang gagal).
  const sesudah = await api("GET", `/pesanan/${dibuat.noPesanan}`);
  assert.equal(expectOk(sesudah, 200, "pesanan sesudah retur ditolak").status, "Selesai",
    "retur ditolak → status pesanan tidak berubah");
});

test("TC-PESANAN-21 harga retur melebihi harga pesanan ditolak (422)", async () => {
  const dibuat = expectOk(await buatPesanan({
    items: [itemUji({ qty: 2, harga: 15000 })], uangDiterima: 30000, catatan: `retur harga ${uidUji("p21")}`,
  }), 201, "pesanan utk retur harga lebih");
  const detail = await api("GET", `/pesanan/${dibuat.noPesanan}`);
  const item = expectOk(detail, 200, "detail pesanan utk retur harga").items[0];

  const r = await api("POST", `/pesanan/${dibuat.noPesanan}/retur`, {
    tipe: "sebagian", alasan: `harga retur lebih ${uidUji("p21")}`,
    items: [{ pesananItemId: item.id, namaProduk: item.namaProduk, qty: 1, harga: 999999 }],
  });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "harga retur melebihi harga pesanan");
  assert.equal(err.message, "Harga retur melebihi harga pada pesanan.");
  assert.equal(err.details?.["items[0]"], "Maksimal 15000.");
});

test("TC-PESANAN-22 item retur yang tidak ada pada pesanan ditolak (422)", async () => {
  const dibuat = expectOk(await buatPesanan({
    items: [itemUji({ qty: 2, harga: 15000 })], uangDiterima: 30000, catatan: `retur item asing ${uidUji("p22")}`,
  }), 201, "pesanan utk retur item asing");

  const r = await api("POST", `/pesanan/${dibuat.noPesanan}/retur`, {
    tipe: "sebagian", alasan: `item asing ${uidUji("p22")}`,
    items: [{ namaProduk: "Produk Yang Tidak Pernah Ada", qty: 1, harga: 15000 }],
  });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "item retur tidak sesuai pesanan");
  assert.equal(err.message, "Item retur tidak sesuai dengan pesanan.");
  assert.equal(err.details?.["items[0]"], "Item tidak ditemukan pada pesanan.");
});

// ---------------------------------------------------------------------------
// Regresi: penomoran paralel & batas panjang voucher
// ---------------------------------------------------------------------------

test("TC-PESANAN-23 create paralel 10 pesanan → semua 201, nomor unik, tanpa 500", async () => {
  // Balapan generator nomor ORD-YYYYMMDD-NNN: MAX+1 di dalam transaksi + retry
  // atas ER_DUP_ENTRY. Sengaja pakai api() mentah (tanpa retry helper) supaya
  // setiap kegagalan 500 benar-benar terlihat.
  const hasil = await Promise.all(
    Array.from({ length: 10 }, (_, i) => api("POST", "/pesanan", {
      items: [itemUji({ qty: 1, harga: 15000 })],
      metodeBayar: "Tunai", uangDiterima: 20000, catatan: `paralel ${i} ${uidUji("par")}`,
    })),
  );
  const nomor: string[] = [];
  hasil.forEach((r, i) => {
    assert.equal(r.status, 201, `paralel #${i + 1} harus 201, dapat ${r.status} :: ${JSON.stringify(r.json?.error ?? r.json?.data ?? "")}`);
    assert.equal(r.json?.ok, true, `paralel #${i + 1} envelope ok=true`);
    assert.match(r.json?.data?.noPesanan ?? "", /^ORD-\d{8}-\d{3,}$/, `paralel #${i + 1} format nomor`);
    nomor.push(r.json?.data?.noPesanan);
  });
  assert.equal(new Set(nomor).size, nomor.length, `semua nomor unik (dapat ${nomor.join(", ")})`);
});

test("TC-PESANAN-24 voucher berkode 21–50 karakter berhasil dipakai (regresi varchar)", async () => {
  // Dulu gagal 500 ER_DATA_TOO_LONG karena pesanan.voucher varchar(20) < promo.kode.
  const kodePanjang = `VCR${uidUji("vcr").toUpperCase().replace(/[^A-Z0-9]/g, "")}PANJANGSEKALISEKALI`;
  assert.ok(kodePanjang.length >= 21 && kodePanjang.length <= 50, `kode uji 21–50 karakter (${kodePanjang.length})`);
  const promo = await api("POST", "/promo", {
    kode: kodePanjang, nama: `Promo Kode Panjang ${uidUji("vcr")}`, tipe: "Diskon Nominal", nilaiDiskon: 1000,
    minimalBelanja: 0, tanggalMulai: "2026-01-01", tanggalBerakhir: "2027-12-31", batasKuota: 100, isActive: true,
  });
  const promoData = expectOk(promo, 201, "buat promo berkode panjang");
  assert.equal(promoData.kode, kodePanjang);

  const r = await api("POST", "/pesanan", {
    items: [itemUji({ qty: 1, harga: 15000 })],
    metodeBayar: "Tunai", uangDiterima: 20000, voucher: kodePanjang,
  });
  const data = expectOk(r, 201, "pesanan dgn voucher berkode panjang");
  assert.equal(data.voucher, kodePanjang, "voucher panjang tercatat utuh");
  assert.equal(data.diskonAmount, 1000, "diskon promo terpakai");
});

test("TC-PESANAN-25 voucher lebih dari 50 karakter ditolak (422, pesan literal)", async () => {
  const r = await api("POST", "/pesanan", {
    items: [itemUji({ qty: 1, harga: 15000 })],
    metodeBayar: "Tunai", uangDiterima: 20000, voucher: "V".repeat(51),
  });
  const err = expectFail(r, 422, null, "voucher 51 karakter");
  assert.equal(err.message, "Kode voucher maksimal 50 karakter.");
});

test("retur diskon memisahkan baris bernama sama dan menolak ID asing", async () => {
  const order = expectOk(await buatPesanan({
    items: [itemUji({ qty: 1 }), itemUji({ qty: 1, harga: 30000 })], diskonAmount: 9000,
  }), 201, "jual diskon");
  const path = `/pesanan/${order.noPesanan}`;
  const retur = (harga: number, pesananItemId?: number) => api("POST", path + "/retur", {
    tipe: "sebagian", alasan: "uji", items: [{ namaProduk: ctx.namaProduk, harga, qty: 1, pesananItemId }],
  });
  assert.equal((await retur(15000, 999999999)).status, 422);
  assert.equal(expectOk(await retur(15000), 201, "satuan pertama").totalRefund, 12000);
  const detail = expectOk(await api("GET", path + "?retur=1"), 200, "pratinjau");
  assert.equal(detail.riwayatRetur.qty[detail.items[0].id], 1);
  assert.equal(expectOk(await retur(30000, detail.items[1].id), 201, "satuan kedua").totalRefund, 24000);
});

test("dua penjualan berebut stok terakhir dan dua retur bersamaan hanya berhasil sekali", async () => {
  const qty = await stokSekarang();
  assert.ok(qty > 0);
  const jual = () => api("POST", "/pesanan", {
    metodeBayar: "Tunai", uangDiterima: qty * 15000, items: [itemUji({ qty })],
  });
  const hasil = await Promise.all([jual(), jual()]);
  assert.deepEqual(hasil.map(r => r.status).sort(), [201, 422]);
  assert.equal(await stokSekarang(), 0);
  const order = hasil.find(r => r.status === 201)!.json!.data;
  const retur = () => api("POST", `/pesanan/${order.noPesanan}/retur`, {
    tipe: "semua", alasan: "uji paralel", items: [itemUji({ qty })],
  });
  const ulang = await Promise.all([retur(), retur()]);
  assert.deepEqual(ulang.map(r => r.status).sort(), [201, 422]);
  assert.equal(await stokSekarang(), qty);
  assert.equal((await jualLebih(qty)).status, 422);
  assert.equal(await stokSekarang(), qty, "semua baris di-rollback");

  function jualLebih(q: number) {
    return api("POST", "/pesanan", { metodeBayar: "Tunai", items: [itemUji({ qty: q }), itemUji({ qty: 1 })] });
  }
});

import type { PengirimanDTO, PengirimanEventDTO } from "../../src/lib/pengiriman-types.ts";
import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, getBaseUrl, getSessionCookie, assert, uid } from "./harness.mjs";

/**
 * Integration test: Pengiriman (list otomatis dari pesanan commerce + aksi).
 * Memetakan ke kasus TC-PENGIRIMAN-* (positif + negatif, termasuk batas/edge).
 *
 * Kontrak sumber: src/lib/pengiriman-service.ts + route pengiriman.
 *  - 1 pesanan commerce = 1 baris pengiriman, dibuat bersama pesanan.
 *  - Status TIDAK disimpan dobel: berasal dari pesanan.status_pengiriman
 *    (Menunggu Kurir→"Siap Dikirim", Diantar→"Dalam Perjalanan", Selesai→"Terkirim").
 *  - statusPembayaran awal: Tunai → "Tagih di Tempat", kredit positif → "Belum Lunas", lainnya → "Lunas";
 *    aksi "selesai" melunasi "Tagih di Tempat" → "Lunas".
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

const ctx = {
  sku: "", namaProduk: "", produkSatuanId: 0, supplierId: 0,
  pelangganId: 0, namaPelanggan: "", teleponPelanggan: "", alamat: "", kecamatan: "",
  ongkir: 17000, kurirId: 0, nonKurirId: 0,
};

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

  ctx.sku = `SKU${uid("png").toUpperCase().replace(/[^A-Z0-9]/g, "")}`;
  ctx.namaProduk = `Produk Pengiriman ${ctx.sku}`;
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

  expectOk(await api("PATCH", `/stok/${ctx.sku}`, { satuan: [{ satuanKode: sat.kode, qty: 1000 }] }), 200, "stok awal");

  // Pemetaan ongkir + pelanggan commerce (ongkir & area pengiriman diambil dari sini).
  ctx.kecamatan = `Kec ${uid("kec")}`;
  const kodeOng = uid("ONG").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20);
  const ong = await seedMaster(
    () => api("POST", "/ongkir", { kode: kodeOng, kecamatan: ctx.kecamatan, ongkir: ctx.ongkir, isActive: true }),
    "/ongkir?pageSize=100",
    "kecamatan",
    ctx.kecamatan,
  );
  assert.ok(ong?.id, `seed ongkir: ${JSON.stringify(ong)}`);
  ctx.ongkir = ong.ongkir;

  ctx.namaPelanggan = `Pelanggan ${uid("plg")}`;
  ctx.teleponPelanggan = "081234567890";
  ctx.alamat = "Jl. Uji Pengiriman No. 1";
  const kodePel = uid("PLG").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 20);
  const pel = await seedMaster(
    () => api("POST", "/pelanggan", {
      kode: kodePel,
      nama: ctx.namaPelanggan,
      telepon: ctx.teleponPelanggan,
      alamat: ctx.alamat,
      kecamatan: ctx.kecamatan,
    }),
    "/pelanggan?pageSize=100",
    "nama",
    ctx.namaPelanggan,
  );
  assert.ok(pel?.id, `seed pelanggan: ${JSON.stringify(pel)}`);
  ctx.pelangganId = pel.id;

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

  // User kurir (untuk alih-kurir) + satu user non-kurir (untuk kasus negatif).
  const kurir = await api("POST", "/users", { username: uid("kurir"), password: "Kurir12345", fullName: `Kurir ${uid("kr")}`, role: "kurir" });
  assert.equal(kurir.status, 201, `seed user kurir: ${JSON.stringify(kurir.json?.error ?? kurir.json?.data)}`);
  ctx.kurirId = kurir.json?.data?.id;

  const kasir = await api("POST", "/users", { username: uid("kasir"), password: "Kasir12345", fullName: `Kasir ${uid("ks")}`, role: "kasir" });
  if (kasir.status === 201) {
    ctx.nonKurirId = kasir.json?.data?.id;
  } else {
    // Fallback: pakai user non-kurir mana pun yang sudah ada (mis. profil admin).
    const users = expectOk(await api("GET", "/users?pageSize=50"), 200, "list user");
    ctx.nonKurirId = (users.items ?? []).find((u: { role: string }) => u.role !== "kurir")?.id ?? 0;
  }
  assert.ok(ctx.nonKurirId > 0, "tersedia user non-kurir untuk kasus negatif");
});

/** Buat pesanan commerce baru. */
async function buatPesananCommerce(over = {}) {
  const r = await api("POST", "/pesanan", {
    items: [{ produkSatuanId: ctx.produkSatuanId, sku: ctx.sku, namaProduk: ctx.namaProduk, qty: 2, harga: 10000 }],
    metodeBayar: "Tunai",
    asal: "commerce",
    pelangganId: ctx.pelangganId,
    ...over,
  });
  return expectOk(r, 201, "buat pesanan commerce");
}

/** Cari baris pengiriman milik sebuah pesanan. */
async function cariPengiriman(noPesanan: string) {
  const list = expectOk(await api("GET", "/pengiriman"), 200, "list pengiriman");
  return list.items.find((d: PengirimanDTO) => d.noPesanan === noPesanan) ?? null;
}

/** Buat pesanan + ambil baris pengirimannya (harus langsung terbentuk). */
async function buatPengiriman(over = {}) {
  const pesanan = await buatPesananCommerce(over);
  const dlv = await cariPengiriman(pesanan.noPesanan);
  assert.ok(dlv, `baris pengiriman untuk ${pesanan.noPesanan} harus terbentuk otomatis`);
  return dlv;
}

// ---------------------------------------------------------------------------
// Positif
// ---------------------------------------------------------------------------

test("TC-PENGIRIMAN-01 pesanan commerce otomatis punya baris pengiriman (DLV-, ongkir pemetaan, Tagih di Tempat)", async () => {
  const dlv = await buatPengiriman();
  assert.match(dlv.noPengiriman, /^DLV-\d{8}-\d{3,}$/, "format nomor DLV-YYYYMMDD-NNN");
  assert.equal(dlv.status, "Siap Dikirim", "status awal = pesanan.status_pengiriman 'Menunggu Kurir'");
  assert.equal(dlv.statusPembayaran, "Tagih di Tempat", "pesanan Tunai → COD");
  assert.equal(dlv.metodeBayar, "Tunai");
  assert.equal(dlv.ongkir, ctx.ongkir, "ongkir diambil dari pemetaan sesuai kecamatan pelanggan");
  assert.equal(dlv.penerimaNama, ctx.namaPelanggan, "penerima dari pelanggan");
  assert.equal(dlv.penerimaTelepon, ctx.teleponPelanggan);
  assert.equal(dlv.alamat, ctx.alamat);
  assert.equal(dlv.area, ctx.kecamatan, "area = kecamatan pelanggan");
  assert.equal(dlv.orderTotal, 20000, "orderTotal = total pesanan (2 × 10000)");
  assert.equal(dlv.kurir, null, "kurir belum ditugaskan pada pesanan baru");
  assert.equal(dlv.estimasiTiba, null, "estimasi tiba belum diisi");
  assert.ok(!Number.isNaN(Date.parse(dlv.jadwalKirim)), "jadwalKirim berupa ISO valid");
  assert.ok((dlv.items ?? []).length >= 1, "item kiriman disalin dari pesanan");
  assert.ok((dlv.events ?? []).some((e: PengirimanEventDTO) => e.judul === "Pesanan siap dikirim"), "event awal 'Pesanan siap dikirim'");
});

test("TC-PENGIRIMAN-02 alih-kurir berhasil → kurir berubah + event 'Kurir dialihkan'", async () => {
  const dlv = await buatPengiriman();
  const r = await api("PATCH", `/pengiriman/${dlv.id}`, {
    aksi: "alih-kurir",
    kurirId: ctx.kurirId,
    alasan: "Kurir lama sedang cuti hari ini.",
  });
  const data = expectOk(r, 200, "alih kurir");
  assert.equal(data.kurir?.id, ctx.kurirId, "kurir terpasang");
  assert.ok(data.kurir?.fullName, "nama kurir terisi");
  const event = (data.events ?? []).find((e: PengirimanEventDTO) => e.judul === "Kurir dialihkan");
  assert.ok(event, "event 'Kurir dialihkan' tercatat");
  assert.ok((event?.deskripsi ?? "").includes("Kurir lama sedang cuti hari ini."), "alasan tersimpan pada event");
  assert.equal(data.status, "Siap Dikirim", "alih-kurir tidak mengubah status");
});

test("TC-PENGIRIMAN-03 aksi kirim → 'Dalam Perjalanan' + event 'Pengiriman dimulai'", async () => {
  const dlv = await buatPengiriman();
  expectOk(await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "alih-kurir", kurirId: ctx.kurirId, alasan: "Penugasan awal kurir untuk pengiriman ini." }), 200, "alih kurir");
  const data = expectOk(await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "kirim" }), 200, "kirim");
  assert.equal(data.status, "Dalam Perjalanan");
  assert.ok((data.events ?? []).some((e: PengirimanEventDTO) => e.judul === "Pengiriman dimulai"), "event 'Pengiriman dimulai'");
  assert.equal(data.statusPembayaran, "Tagih di Tempat", "kirim belum melunasi tagihan COD");
});

test("TC-PENGIRIMAN-04 aksi selesai → 'Terkirim' + statusPembayaran 'Lunas' + event", async () => {
  const dlv = await buatPengiriman();
  expectOk(await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "kirim" }), 200, "kirim");
  const data = expectOk(await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "selesai" }), 200, "selesai");
  assert.equal(data.status, "Terkirim");
  assert.equal(data.statusPembayaran, "Lunas", "penyelesaian melunasi 'Tagih di Tempat'");
  assert.ok((data.events ?? []).some((e: PengirimanEventDTO) => e.judul === "Pengiriman terkirim"), "event 'Pengiriman terkirim'");
});

test("TC-PENGIRIMAN-05 pesanan QRIS langsung berstatus pembayaran 'Lunas'", async () => {
  const dlv = await buatPengiriman({ metodeBayar: "QRIS" });
  assert.equal(dlv.statusPembayaran, "Lunas", "QRIS → Lunas sejak awal");
  assert.equal(dlv.metodeBayar, "QRIS");
});

test("TC-PENGIRIMAN-06 pesanan offline tidak menghasilkan baris pengiriman", async () => {
  const offline = expectOk(await api("POST", "/pesanan", {
    items: [{ produkSatuanId: ctx.produkSatuanId, sku: ctx.sku, namaProduk: ctx.namaProduk, qty: 1, harga: 1000 }],
    metodeBayar: "Tunai",
    asal: "offline",
  }), 201, "buat pesanan offline");
  const dlv = await cariPengiriman(offline.noPesanan);
  assert.equal(dlv, null, "pesanan offline tidak punya baris pengiriman");
});

test("TC-PENGIRIMAN-07 list mendukung filter status & search", async () => {
  const dlv = await buatPengiriman();
  expectOk(await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "kirim" }), 200, "kirim");
  expectOk(await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "selesai" }), 200, "selesai");

  const terkirim = expectOk(await api("GET", `/pengiriman?status=${encodeURIComponent("Terkirim")}`), 200, "filter status Terkirim");
  assert.ok(terkirim.items.every((d: PengirimanDTO) => d.status === "Terkirim"), "semua baris hasil filter berstatus Terkirim");
  assert.ok(terkirim.items.some((d: PengirimanDTO) => d.id === dlv.id), "pengiriman yang baru selesai ikut tampil");

  const cari = expectOk(await api("GET", `/pengiriman?search=${encodeURIComponent(dlv.noPengiriman)}`), 200, "search noPengiriman");
  assert.ok(cari.items.some((d: PengirimanDTO) => d.id === dlv.id), "search noPengiriman menemukan barisnya");
  assert.ok(cari.items.every((d: PengirimanDTO) => d.noPengiriman === dlv.noPengiriman), "hasil search tersaring ke noPengiriman tsb");
});

// ---------------------------------------------------------------------------
// Negatif
// ---------------------------------------------------------------------------

test("TC-PENGIRIMAN-08 tanpa sesi ditolak (401) untuk GET & PATCH", async () => {
  resetSession();
  expectFail(await api("GET", "/pengiriman"), 401, "UNAUTHORIZED", "list tanpa sesi");
  expectFail(await api("PATCH", "/pengiriman/1", { aksi: "kirim" }), 401, "UNAUTHORIZED", "patch tanpa sesi");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-PENGIRIMAN-09 transisi tidak sah ditolak (422, pesan state machine)", async () => {
  const dlv = await buatPengiriman();
  // selesai dari "Siap Dikirim" → ditolak.
  const salahSelesai = await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "selesai" });
  const err1 = expectFail(salahSelesai, 422, "VALIDATION_ERROR", "selesai dari Siap Dikirim");
  assert.equal(err1.message, "Pengiriman hanya dapat diselesaikan dari status Dalam Perjalanan.");

  // kirim dari "Siap Dikirim" sah; setelah Terkirim, kirim lagi ditolak.
  expectOk(await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "kirim" }), 200, "kirim");
  expectOk(await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "selesai" }), 200, "selesai");
  const salahKirim = await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "kirim" });
  const err2 = expectFail(salahKirim, 422, "VALIDATION_ERROR", "kirim setelah Terkirim");
  assert.equal(err2.message, "Pengiriman hanya dapat dikirim dari status Siap Dikirim.");
});

test("TC-PENGIRIMAN-10 alih-kurir alasan < 10 karakter ditolak (422, pesan literal)", async () => {
  const dlv = await buatPengiriman();
  for (const alasan of ["pendek", "   ", undefined, 12345]) {
    const r = await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "alih-kurir", kurirId: ctx.kurirId, alasan });
    const err = expectFail(r, 422, "VALIDATION_ERROR", `alasan ${JSON.stringify(alasan)}`);
    assert.equal(err.details?.alasan, "Alasan pengalihan wajib diisi minimal 10 karakter.");
    assert.equal(err.message, "Alasan pengalihan wajib diisi minimal 10 karakter.");
  }
});

test("TC-PENGIRIMAN-11 kurirId tidak valid / bukan role kurir ditolak (422)", async () => {
  const dlv = await buatPengiriman();

  const nol = await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "alih-kurir", kurirId: 0, alasan: "Alasan yang cukup panjang untuk uji." });
  const errNol = expectFail(nol, 422, "VALIDATION_ERROR", "kurirId 0");
  assert.equal(errNol.details?.kurirId, "Kurir pengganti wajib dipilih.");

  const nonKurir = await api("PATCH", `/pengiriman/${dlv.id}`, {
    aksi: "alih-kurir",
    kurirId: ctx.nonKurirId,
    alasan: "Alasan yang cukup panjang untuk uji.",
  });
  const errNon = expectFail(nonKurir, 422, "VALIDATION_ERROR", "kurirId bukan role kurir");
  assert.equal(errNon.message, "Kurir pengganti tidak ditemukan atau tidak aktif.");

  const takAda = await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "alih-kurir", kurirId: 99999999, alasan: "Alasan yang cukup panjang untuk uji." });
  expectFail(takAda, 422, "VALIDATION_ERROR", "kurirId tak ada");
});

test("TC-PENGIRIMAN-12 alih-kurir setelah 'Terkirim' ditolak (422)", async () => {
  const dlv = await buatPengiriman();
  expectOk(await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "kirim" }), 200, "kirim");
  expectOk(await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "selesai" }), 200, "selesai");
  const r = await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "alih-kurir", kurirId: ctx.kurirId, alasan: "Kurir baru menggantikan kurir lama hari ini." });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "alih-kurir setelah Terkirim");
  assert.equal(err.message, "Pengiriman yang sudah Terkirim tidak dapat dialihkan kurirnya.");
});

test("TC-PENGIRIMAN-13 id tak ada / tidak valid + aksi tak dikenal (404 & 422)", async () => {
  const dlv = await buatPengiriman();

  const takAda = await api("PATCH", "/pengiriman/99999999", { aksi: "kirim" });
  expectFail(takAda, 404, "NOT_FOUND", "id tak ada");
  assert.equal(takAda.json?.error?.message, "Pengiriman tidak ditemukan.");

  const idAbc = await api("PATCH", "/pengiriman/abc", { aksi: "kirim" });
  expectFail(idAbc, 422, "VALIDATION_ERROR", "id bukan angka");
  assert.equal(idAbc.json?.error?.message, "ID pengiriman tidak valid.");

  const aksiNgawur = await api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "terbang" });
  const errAksi = expectFail(aksiNgawur, 422, "VALIDATION_ERROR", "aksi tak dikenal");
  assert.equal(errAksi.message, "Aksi harus kirim, selesai, atau alih-kurir.");
  assert.equal(errAksi.details?.aksi, "Aksi tidak dikenal.");

  const tanpaAksi = await api("PATCH", `/pengiriman/${dlv.id}`, {});
  expectFail(tanpaAksi, 422, "VALIDATION_ERROR", "tanpa aksi");

  const bodyRusak = await api("PATCH", `/pengiriman/${dlv.id}`, "bukan-objek");
  expectFail(bodyRusak, 422, "VALIDATION_ERROR", "body bukan objek");
});

test("TC-PENGIRIMAN-14 body bukan JSON ditolak (400)", async () => {
  const dlv = await buatPengiriman();
  const res = await fetch(`${getBaseUrl().replace(/\/$/, "")}/api/backoffice-sudirja/pengiriman/${dlv.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie: getSessionCookie() },
    body: "{bukan json",
  });
  assert.equal(res.status, 400, "body bukan JSON harus 400");
  const body = await res.json();
  assert.equal(body?.error?.code, "VALIDATION_ERROR");
  assert.equal(body?.error?.message, "Body request bukan JSON yang valid.");
});

test("Commerce membuat pengiriman sebelum GET dan berbagi transisi dengan Pengiriman", async () => {
  const { noPesanan } = await buatPesananCommerce();
  const path = `/pesanan/${noPesanan}`;
  expectFail(await api("PATCH", path, { statusPengiriman: "Selesai" }), 422, "VALIDATION_ERROR", "lompat");
  expectFail(await api("PATCH", path, { kurirId: ctx.nonKurirId }), 422, "VALIDATION_ERROR", "nonkurir");
  expectOk(await api("PATCH", path, { kurirId: ctx.kurirId }), 200, "mulai tanpa GET");
  const dlv = await cariPengiriman(noPesanan);
  assert.equal(dlv.events.length, 2);
  assert.equal(dlv.kurir.id, ctx.kurirId);
  const results = await Promise.all([
    api("PATCH", path, { statusPengiriman: "Selesai" }),
    api("PATCH", `/pengiriman/${dlv.id}`, { aksi: "selesai" }),
  ]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 422]);
  expectFail(await api("PATCH", path, { statusPengiriman: "Menunggu Kurir" }), 422, "VALIDATION_ERROR", "reset");
  const akhir = await cariPengiriman(noPesanan);
  assert.equal(akhir.statusPembayaran, "Lunas");
  assert.deepEqual(akhir.events.map((e: { judul: string }) => e.judul).sort(),
    ["Pengiriman dimulai", "Pengiriman terkirim", "Pesanan siap dikirim"]);
  assert.equal(expectOk(await api("GET", path)).status, "Selesai");
});

test("kredit terkirim lewat Commerce menunggu pelunasan dan tidak menjadi COD", async () => {
  const d = await buatPengiriman({ metodeBayar: "Kredit — Cicil 3 Bulan" });
  assert.equal(d.statusPembayaran, "Belum Lunas");
  const path = `/pesanan/${d.noPesanan}`;
  expectOk(await api("PATCH", `/pengiriman/${d.id}`, { aksi: "kirim" }));
  const hasil = expectOk(await api("PATCH", path, { statusPengiriman: "Selesai" }));
  assert.equal(hasil.status, "Diproses");
  assert.equal(hasil.statusPengiriman, "Selesai");
  const bayar = () => api("POST", `/pesanan/kredit/${d.noPesanan}`, { jumlah: 10000 });
  assert.equal(expectOk(await bayar()).sisa, 10000);
  assert.equal((await cariPengiriman(d.noPesanan)).statusPembayaran, "Belum Lunas");
  assert.equal(expectOk(await bayar()).sisa, 0);
  assert.equal((await cariPengiriman(d.noPesanan)).statusPembayaran, "Lunas");
  assert.equal(expectOk(await api("GET", path)).status, "Selesai");
});

test("pelunasan sebelum pengiriman tetap menunggu penerimaan barang", async () => {
  const d = await buatPengiriman({ metodeBayar: "Kredit" });
  const path = `/pesanan/${d.noPesanan}`;
  expectOk(await api("POST", `/pesanan/kredit/${d.noPesanan}`, { jumlah: 20000 }));
  assert.equal(expectOk(await api("GET", path)).status, "Diproses");
  assert.equal((await cariPengiriman(d.noPesanan)).statusPembayaran, "Lunas");
  expectOk(await api("PATCH", path, { kurirId: ctx.kurirId }));
  expectOk(await api("PATCH", `/pengiriman/${d.id}`, { aksi: "selesai" }));
  assert.equal(expectOk(await api("GET", path)).status, "Selesai");
});

test("retur sebagian mengurangi saldo pengiriman kredit yang sudah diterima", async () => {
  const d = await buatPengiriman({ metodeBayar: "Kredit" });
  const path = `/pengiriman/${d.id}`;
  expectOk(await api("PATCH", path, { aksi: "kirim" }));
  assert.equal(expectOk(await api("PATCH", path, { aksi: "selesai" })).statusPembayaran, "Belum Lunas");
  expectOk(await api("POST", `/pesanan/kredit/${d.noPesanan}`, { jumlah: 10000 }));
  expectOk(await api("POST", `/pesanan/${d.noPesanan}/retur`, {
    tipe: "sebagian", alasan: "uji kredit", items: [{ namaProduk: ctx.namaProduk, harga: 10000, qty: 1 }],
  }), 201);
  assert.equal((await cariPengiriman(d.noPesanan)).statusPembayaran, "Lunas");
  assert.equal(expectOk(await api("GET", `/pesanan/${d.noPesanan}`)).status, "Selesai");
});

for (const metodeBayar of ["Tunai", "Kredit"]) {
  test(`retur commerce ${metodeBayar} menunggu pengiriman selesai tanpa mengubah stok`, async () => {
    const d = await buatPengiriman({ metodeBayar });
    const path = "/pesanan/" + d.noPesanan;
    const kirim = (aksi: string) => api("PATCH", "/pengiriman/" + d.id, { aksi });
    const stok = async () => Number(expectOk(await api("GET", "/stok/" + ctx.sku)).totalQty);
    const awal = await stok();
    const retur = (qty: number) => api("POST", path + "/retur", {
      tipe: qty === 1 ? "sebagian" : "semua", alasan: "uji batas kirim",
      items: [{ namaProduk: ctx.namaProduk, harga: 10000, qty }],
    });
    for (const status of ["Menunggu Kurir", "Diantar"]) {
      const err = expectFail(await retur(1), 422, "VALIDATION_ERROR");
      assert.match(err.message, /setelah pengiriman selesai/);
      expectFail(await retur(2), 422, "VALIDATION_ERROR");
      assert.equal(await stok(), awal);
      assert.equal(expectOk(await api("GET", path)).statusPengiriman, status);
      expectOk(await kirim(status === "Menunggu Kurir" ? "kirim" : "selesai"));
    }
    expectOk(await retur(1), 201);
    assert.equal(await stok(), awal + 1);
    expectOk(await retur(1), 201);
    assert.equal(await stok(), awal + 2);
    expectFail(await retur(1), 422, "VALIDATION_ERROR");
  });
}

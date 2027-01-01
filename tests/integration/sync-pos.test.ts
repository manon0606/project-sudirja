import { test, before } from "node:test";
import type { IndeksSinkron } from "../../src/lib/sync-types.ts";
import { api, login, registerAdmin, expectOk, assert, uid, getBaseUrl } from "./harness.mjs";

/**
 * Integration test: dukungan perbaikan POS pada sisi server (sync push + pesanan).
 *
 *   (a) diskonAmount eksplisit dari POS → total sesuai diskon, bukan penuh
 *   (b) idempotensi localId: sama → duplicate; localId beda + noPesanan sama → nomor baru
 *   (c) pembayaran parsial bayarTunai/bayarQris tersimpan & terbaca di detail
 *   (d) payload lama tanpa field baru tetap diterima (backward compatible)
 *   (e) push retur valid + retur tidak valid (failed + pesan, bukan 500)
 *   (f) entitas shift (buka/kas/tutup) idempoten pada clientRef
 *
 * Jalankan: BASE_URL=http://localhost:3107 node --conditions=react-server \
 *   --import ./tests/register.mjs --test --test-concurrency=1 tests/integration/sync-pos.test.ts
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

let apiKey = "";
let satuanId = 0;
const SKU_POS = `POS-${uid("p").toUpperCase()}`.slice(0, 20);
const NAMA_PRODUK = `Barang POS ${uid("pos")}`;

/** Kirim batch push memakai X-API-Key (jalur POS, tanpa cookie admin). */
async function push(body: unknown) {
  const res = await fetch(`${getBaseUrl().replace(/\/$/, "")}/api/backoffice-sudirja/pos/sync/push`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
    body: JSON.stringify(body),
  });
  let json: unknown = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, json: json as Record<string, unknown> | null };
}

/** Payload pesanan ala POS (angka sebagai string, seperti posStore.recordPayment). */
function pesananPos(ekstra: Record<string, unknown> = {}) {
  return {
    noPesanan: `ORD-${uid("x").toUpperCase().slice(0, 12)}`,
    terjadiAt: new Date().toISOString(),
    kasirNama: "Kasir POS",
    kasirUsername: "kasir.pos",
    metodeBayar: "Tunai",
    periodeKredit: null,
    diskonPersen: "0",
    subtotal: "20000",
    diskonAmount: "0",
    total: "20000",
    uangDiterima: "20000",
    kembalian: "0",
    items: [{ produkId: null, produkSatuanId: satuanId, namaProduk: NAMA_PRODUK, qty: 2, harga: "10000", subtotal: "20000" }],
    ...ekstra,
  };
}

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);
  // Mode online + API key POS (jalur push mensyaratkan keduanya).
  expectOk(await api("PATCH", "/settings", { isOnline: true }), 200, "aktifkan mode online");
  const kunci = expectOk(await api("PATCH", "/settings", { regenerate: true }), 200, "regenerate API key");
  apiKey = kunci.apiKey as string;
  assert.ok(apiKey && apiKey.length > 10, "API key POS didapat");

  // Master + produk bersatuan (dipakai item pesanan/retur).
  await api("POST", "/products/satuan", { nama: `Pcs ${uid("sat")}`, jumlahUnit: 1 });
  await api("POST", "/products/merk", { nama: `Merk ${uid("mrk")}` });
  await api("POST", "/products/kategori", { nama: `Kategori ${uid("kat")}` });
  const satuanKode = (await api("GET", "/products/satuan")).json?.data?.items?.slice(-1)[0]?.kode;
  const merkKode = (await api("GET", "/products/merk")).json?.data?.items?.slice(-1)[0]?.kode;
  const kategoriKode = (await api("GET", "/products/kategori")).json?.data?.items?.slice(-1)[0]?.kode;
  await api("POST", "/products/produk", {
    sku: SKU_POS, nama: NAMA_PRODUK, status: "active",
    kategoriKode, merkKode, satuan: [{ satuanKode, kodeItem: `POS-${uid("i")}`, harga: 10000 }],
  });
  await api("POST", "/products/produk", {
    sku: `DEL-${uid("p").toUpperCase()}`.slice(0, 20), nama: uid("Delta"), status: "active",
    kategoriKode, merkKode, satuan: [{ satuanKode, kodeItem: `DEL-${uid("i")}`, harga: 10000 }],
  });
  const daftar = await api("GET", "/products/produk?pageSize=50");
  const produk = ((daftar.json?.data?.items ?? []) as Array<{ nama: string; satuan: Array<{ id: number }> }>).find((p) => p.nama === NAMA_PRODUK);
  satuanId = produk?.satuan?.[0]?.id ?? 0;
  assert.ok(satuanId > 0, "produk uji bersatuan siap");
});

test("Voucher POS tersimpan dan kuota terhitung sekali saat push diulang", async () => {
  const kode = uid("POS").toUpperCase();
  expectOk(await api("POST", "/promo", {
    kode, nama: `Voucher ${kode}`, tipe: "Diskon Nominal", nilaiDiskon: 5000,
    minimalBelanja: 0, batasKuota: 1, isActive: true,
    tanggalMulai: new Date(Date.now() - 86400000).toISOString(),
    tanggalBerakhir: new Date(Date.now() + 86400000).toISOString(),
  }), 201);
  const p = pesananPos({ voucher: kode, localId: uid("LOC"), diskonAmount: "5000", total: "15000", uangDiterima: "15000" });
  for (const duplicate of [false, true]) {
    const hasil = await push({ pesanan: [p] });
    const [item] = (hasil.json?.data as { pesanan: Array<Record<string, unknown>> }).pesanan;
    assert.equal(item.status, "ok");
    assert.equal(item.duplicate, duplicate);
    const detail = expectOk(await api("GET", `/pesanan/${item.noPesanan}`), 200);
    assert.equal(detail.voucher, kode);
    assert.equal(detail.total, 15000);
  }
  const list = expectOk(await api("GET", `/promo?search=${kode}`), 200);
  assert.equal(list.items.find((r: { kode: string }) => r.kode === kode)?.jumlahDigunakan, 1);
});

test("TC-SYNCPOS-01 diskonAmount eksplisit POS → total sesuai diskon, bukan penuh", async () => {
  const p = pesananPos({ diskonAmount: "5000", subtotal: "20000", total: "15000", uangDiterima: "15000" });
  const hasil = await push({ pesanan: [p] });
  assert.equal(hasil.status, 200, `push harus 200, dapat ${hasil.status} :: ${JSON.stringify(hasil.json)}`);
  const item = (hasil.json?.data as { pesanan: Array<Record<string, unknown>> }).pesanan[0];
  assert.equal(item.status, "ok", `item ok: ${JSON.stringify(item)}`);
  const no = item.noPesanan as string;
  assert.ok(no, "hasil memuat noPesanan akhir");

  const detail = expectOk(await api("GET", `/pesanan/${no}`), 200, "detail pesanan berdiskon");
  assert.equal(detail.subtotal, 20000, "subtotal dari items");
  assert.equal(detail.diskonAmount, 5000, "diskon eksplisit POS tersimpan");
  assert.equal(detail.total, 15000, "total = subtotal − diskon (bukan penuh)");
});

test("TC-SYNCPOS-02 diskonAmount melebihi subtotal dijepit 0..subtotal (total tidak negatif)", async () => {
  const p = pesananPos({ diskonAmount: "99999", subtotal: "20000", total: "0", uangDiterima: "0" });
  const hasil = await push({ pesanan: [p] });
  const item = (hasil.json?.data as { pesanan: Array<Record<string, unknown>> }).pesanan[0];
  assert.equal(item.status, "ok");
  const detail = expectOk(await api("GET", `/pesanan/${item.noPesanan}`), 200, "detail pesanan diskon besar");
  assert.equal(detail.diskonAmount, 20000, "diskon dijepit sebesar subtotal");
  assert.equal(detail.total, 0, "total tidak negatif");
});

test("TC-SYNCPOS-03 localId sama dua kali → kedua duplicate dengan id sama", async () => {
  const localId = uid("LOC");
  const noPesanan = `ORD-${uid("x").toUpperCase().slice(0, 12)}`;
  const p = pesananPos({ noPesanan, localId });

  const pertama = await push({ pesanan: [p] });
  const r1 = (pertama.json?.data as { pesanan: Array<Record<string, unknown>> }).pesanan[0];
  assert.equal(r1.status, "ok");
  assert.equal(r1.duplicate, false, "pertama bukan duplikat");
  const id1 = r1.id;

  const kedua = await push({ pesanan: [p] });
  const r2 = (kedua.json?.data as { pesanan: Array<Record<string, unknown>> }).pesanan[0];
  assert.equal(r2.status, "ok");
  assert.equal(r2.duplicate, true, "push ulang localId sama → duplicate");
  assert.equal(r2.id, id1, "id sama, tidak ada baris baru");
});

test("TC-SYNCPOS-04 localId berbeda tapi noPesanan sama → tersimpan dengan nomor baru (tidak hilang)", async () => {
  const noPesananBersama = `ORD-${uid("x").toUpperCase().slice(0, 12)}`;
  const p1 = pesananPos({ noPesanan: noPesananBersama, localId: uid("LOC") });
  const p2 = pesananPos({ noPesanan: noPesananBersama, localId: uid("LOC") });

  const pertama = await push({ pesanan: [p1] });
  const r1 = (pertama.json?.data as { pesanan: Array<Record<string, unknown>> }).pesanan[0];
  assert.equal(r1.duplicate, false);
  assert.equal(r1.noPesanan, noPesananBersama, "transaksi pertama memakai nomor perangkat");

  const kedua = await push({ pesanan: [p2] });
  const r2 = (kedua.json?.data as { pesanan: Array<Record<string, unknown>> }).pesanan[0];
  assert.equal(r2.status, "ok");
  assert.equal(r2.duplicate, false, "localId berbeda → BUKAN duplikat");
  assert.equal(r2.key, noPesananBersama, "key tetap nomor dari perangkat (utk pencocokan POS)");
  assert.notEqual(r2.noPesanan, noPesananBersama, "nomor akhir diganti server karena bentrok");
  assert.ok(typeof r2.noPesanan === "string" && (r2.noPesanan as string).startsWith("ORD-"), "nomor baru hasil generator server");

  // Kedua transaksi benar-benar ada di database.
  const d1 = expectOk(await api("GET", `/pesanan/${r1.noPesanan}`), 200, "transaksi pertama ada");
  const d2 = expectOk(await api("GET", `/pesanan/${r2.noPesanan}`), 200, "transaksi kedua ada (tidak hilang)");
  assert.notEqual(d1.id, d2.id, "dua baris berbeda");
});

test("TC-SYNCPOS-05 payload lama tanpa localId tetap dedupe by noPesanan (backward compatible)", async () => {
  const noPesanan = `ORD-${uid("x").toUpperCase().slice(0, 12)}`;
  const p = pesananPos({ noPesanan }); // tanpa localId
  const pertama = await push({ pesanan: [p] });
  const r1 = (pertama.json?.data as { pesanan: Array<Record<string, unknown>> }).pesanan[0];
  assert.equal(r1.duplicate, false);
  const kedua = await push({ pesanan: [p] });
  const r2 = (kedua.json?.data as { pesanan: Array<Record<string, unknown>> }).pesanan[0];
  assert.equal(r2.duplicate, true, "perilaku lama dipertahankan: tanpa localId → dedupe by noPesanan");
  assert.equal(r2.id, r1.id);
});

test("TC-SYNCPOS-06 pembayaran parsial bayarTunai/bayarQris tersimpan & terbaca di detail", async () => {
  const p = pesananPos({ bayarTunai: "8000", bayarQris: "2000" });
  const hasil = await push({ pesanan: [p] });
  const item = (hasil.json?.data as { pesanan: Array<Record<string, unknown>> }).pesanan[0];
  assert.equal(item.status, "ok");
  const detail = expectOk(await api("GET", `/pesanan/${item.noPesanan}`), 200, "detail pembayaran parsial");
  assert.equal(detail.bayarTunai, 8000, "bayarTunai tersimpan");
  assert.equal(detail.bayarQris, 2000, "bayarQris tersimpan");
});

test("TC-SYNCPOS-07 payload lama tanpa field baru tetap diterima (backward compatible)", async () => {
  // Persis bentuk payload POS lama (sebelum audit): angka string, tanpa field baru.
  const p = {
    noPesanan: `ORD-${uid("x").toUpperCase().slice(0, 12)}`,
    terjadiAt: new Date().toISOString(),
    kasirNama: "Kasir Lama", kasirUsername: "kasir.lama",
    metodeBayar: "Tunai", periodeKredit: null,
    diskonPersen: "0", subtotal: "20000", diskonAmount: "0", total: "20000",
    uangDiterima: "20000", kembalian: "0",
    items: [{ produkId: null, produkSatuanId: satuanId, namaProduk: NAMA_PRODUK, qty: 2, harga: "10000", subtotal: "20000" }],
  };
  const hasil = await push({ pesanan: [p] });
  const item = (hasil.json?.data as { pesanan: Array<Record<string, unknown>> }).pesanan[0];
  assert.equal(item.status, "ok", `payload lama diterima: ${JSON.stringify(item)}`);
  const detail = expectOk(await api("GET", `/pesanan/${item.noPesanan}`), 200, "detail payload lama");
  assert.equal(detail.bayarTunai, null, "record lama → bayarTunai null");
  assert.equal(detail.bayarQris, null, "record lama → bayarQris null");
  assert.equal(detail.diskonAmount, 0);
  assert.equal(detail.total, 20000, "total penuh tanpa diskon");
});

test("TC-SYNCPOS-08 push retur valid ok; retur tidak valid → failed + pesan, bukan 500", async () => {
  // Siapkan pesanan 2 item via push.
  const p = pesananPos();
  const hasilPesan = await push({ pesanan: [p] });
  const noPesanan = (hasilPesan.json?.data as { pesanan: Array<Record<string, unknown>> }).pesanan[0].noPesanan as string;
  assert.ok(noPesanan);

  // Retur valid: 1 dari 2.
  const returValid = {
    noPesanan, noRetur: `RTR-${uid("r").toUpperCase().slice(0, 10)}`,
    tipe: "sebagian", alasan: "Barang penyok",
    items: [{ namaProduk: NAMA_PRODUK, qty: 1, harga: 10000 }],
  };
  const h1 = await push({ retur: [returValid] });
  assert.equal(h1.status, 200, "batch retur valid → 200");
  const r1 = (h1.json?.data as { retur: Array<Record<string, unknown>> }).retur[0];
  assert.equal(r1.status, "ok", `retur valid ok: ${JSON.stringify(r1)}`);
  assert.equal(r1.duplicate, false);
  assert.equal(r1.key, returValid.noRetur, "key = noRetur dari perangkat");

  // Retur tidak valid: qty 99 melebihi pembelian → failed dengan pesan jelas, bukan 500.
  const returTidakValid = {
    noPesanan, noRetur: `RTR-${uid("r").toUpperCase().slice(0, 10)}`,
    tipe: "sebagian", alasan: "Uji lebih",
    items: [{ namaProduk: NAMA_PRODUK, qty: 99, harga: 10000 }],
  };
  const h2 = await push({ retur: [returTidakValid] });
  assert.equal(h2.status, 200, `batch berisi item gagal tetap 200 (bukan 500), dapat ${h2.status}`);
  const r2 = (h2.json?.data as { retur: Array<Record<string, unknown>> }).retur[0];
  assert.equal(r2.status, "failed", "retur melebihi qty → failed");
  assert.ok(String(r2.message).includes("Qty retur melebihi jumlah pada pesanan."), `pesan jelas: ${r2.message}`);
});

test("TC-SYNCPOS-09 push shift buka → kas → tutup; idempoten pada clientRef", async () => {
  const kode = `SHIFT-${uid("s").toUpperCase().slice(0, 10)}`;
  const cepat = new Date();
  cepat.setMilliseconds(800);
  const buka = {
    aksi: "buka", clientRef: uid("ref"), kode, deviceId: "07",
    cashierUsername: uid("kasir.shift"), cashierNama: "Kasir Shift", openingBalance: "100000",
    openedAt: cepat.toISOString(),
  };
  const h1 = await push({ shift: [buka] });
  const r1 = (h1.json?.data as { shift: Array<Record<string, unknown>> }).shift[0];
  assert.equal(r1.status, "ok", `buka shift ok: ${JSON.stringify(r1)}`);
  assert.equal(r1.duplicate, false);
  assert.equal(r1.key, buka.clientRef, "key = clientRef");

  // Push ulang clientRef sama → duplicate, tidak ada shift kedua.
  const h1b = await push({ shift: [buka] });
  const r1b = (h1b.json?.data as { shift: Array<Record<string, unknown>> }).shift[0];
  assert.equal(r1b.duplicate, true, "buka ulang → duplicate");
  assert.equal(r1b.id, r1.id);

  // Catat kas keluar.
  const kas = {
    aksi: "kas", clientRef: uid("ref"), kode, tipe: "keluar", jumlah: "5000",
    dicatatOleh: "Kasir Shift", occurredAt: new Date().toISOString(),
  };
  const h2 = await push({ shift: [kas] });
  const r2 = (h2.json?.data as { shift: Array<Record<string, unknown>> }).shift[0];
  assert.equal(r2.status, "ok", `catat kas ok: ${JSON.stringify(r2)}`);
  assert.equal(r2.duplicate, false);

  // Tutup shift.
  const tutup = {
    aksi: "tutup", clientRef: uid("ref"), kode, closingBalance: "95000",
    closedAt: new Date(cepat.getTime() + 10).toISOString(),
  };
  const h3 = await push({ shift: [tutup] });
  const r3 = (h3.json?.data as { shift: Array<Record<string, unknown>> }).shift[0];
  assert.equal(r3.status, "ok", `tutup shift ok: ${JSON.stringify(r3)}`);
  assert.equal(r3.duplicate, false);

  // Tutup ulang → duplicate.
  const h3b = await push({ shift: [tutup] });
  const r3b = (h3b.json?.data as { shift: Array<Record<string, unknown>> }).shift[0];
  assert.equal(r3b.duplicate, true, "tutup ulang → duplicate");
});

test("batch offline kredit dengan nomor bentrok, cicilan, retur dan retry", async () => {
  const noPesanan = `POS-${uid("n")}`;
  await push({ pesanan: [pesananPos({ noPesanan, localId: uid("lama") })] });
  const batch = {
    pesanan: [pesananPos({ noPesanan, localId: uid("baru"), metodeBayar: "Kredit", uangDiterima: "0" })],
    kreditPembayaran: [{ noPesanan, clientRef: uid("pay"), jumlah: "15000" }],
    retur: [{ noPesanan, noRetur: uid("ret"), tipe: "semua", alasan: "uji", refundPratinjau: 15000,
      items: [{ namaProduk: NAMA_PRODUK, qty: 2, harga: "10000" }] }],
  };
  for (const duplicate of [false, true]) {
    const hasil = await push(batch);
    const data = hasil.json?.data as Record<string, Array<{ status: string; duplicate: boolean; noPesanan: string }>>;
    for (const key of ["pesanan", "retur", "kreditPembayaran"]) {
      assert.equal(data[key][0].status, "ok", key);
      assert.equal(data[key][0].duplicate, duplicate, key);
    }
    const nomor = data.pesanan[0].noPesanan;
    assert.notEqual(nomor, noPesanan);
    const detail = expectOk(await api("GET", `/pesanan/${nomor}?retur=1`), 200, "detail");
    assert.equal(detail.items[0].selisihStok, 2);
    assert.equal(detail.riwayatRetur.refund, 15000);
    assert.equal(detail.riwayatRetur.nilai, 20000);
    assert.equal(detail.riwayatRetur.terbayar, 15000);
    assert.equal(expectOk(await api("GET", `/pesanan/${noPesanan}`), 200, "pesanan lama").status, "Selesai");
  }
});

test("retry pelunasan POS paralel dilaporkan duplikat sekali, nominal berbeda ditolak", async () => {
  const noPesanan = uid("KR");
  await push({ pesanan: [pesananPos({ noPesanan, metodeBayar: "Kredit", uangDiterima: "0" })] });
  const clientRef = uid("pay");
  async function bayar(jumlah: string) {
    const r = await push({ kreditPembayaran: [{ noPesanan, clientRef, jumlah }] });
    return (r.json?.data as { kreditPembayaran: { status: string; duplicate: boolean }[] }).kreditPembayaran[0];
  }
  const hasil = await Promise.all([bayar("20000"), bayar("20000")]);
  assert.ok(hasil.every(r => r.status === "ok"));
  assert.deepEqual(hasil.map(r => r.duplicate).sort(), [false, true]);
  assert.equal((await bayar("20000")).duplicate, true);
  assert.equal((await bayar("19999")).status, "failed");
  const detail = expectOk(await api("GET", `/pesanan/kredit/${noPesanan}`), 200, "kredit lunas");
  assert.equal(detail.pembayaran.length, 1);
  assert.equal(detail.sisa, 0);
});

test("rekap shift memisahkan pembayaran parsial, tunai, non-tunai, kredit dan data lama", async () => {
  const kode = uid("SHF");
  const kasirUsername = uid("shift");
  const waktu = (offset: number) => new Date(Date.now() - offset).toISOString();
  const jual = (metodeBayar: string, ekstra = {}) => pesananPos({
    noPesanan: uid("ORD"), localId: uid("jual"), terjadiAt: waktu(60000),
    kasirUsername, metodeBayar, ...ekstra,
  });
  const campur = { bayarTunai: "6000", bayarQris: "14000" };
  const batch = await push({
    pesanan: [
      jual("Parsial (Cash - QRIS)", campur), jual("Tunai", campur),
      jual("Parsial (Cash - QRIS)", { uangDiterima: "7000" }),
      jual("Tunai"), jual("QRIS"), jual("Kredit", { uangDiterima: "0" }),
      jual("Tunai", { terjadiAt: waktu(3000) }), // setelah tutup, sebelum push
    ],
    shift: [
      { aksi: "buka", kode, deviceId: "07", clientRef: uid("b"), cashierUsername: kasirUsername,
        cashierNama: "Kasir Uji", openingBalance: "100000", openedAt: waktu(120000) },
      { aksi: "tutup", kode, clientRef: uid("t"), closingBalance: "139000", closedAt: waktu(10000) },
    ],
  });
  const hasil = batch.json?.data as Record<string, { status: string }[]>;
  assert.ok([...hasil.pesanan, ...hasil.shift].every(r => r.status === "ok"));
  const detail = expectOk(await api("GET", `/shift/${kode}`), 200, "detail shift");
  assert.equal(Number(detail.rekap.totalTunai), 39000);
  assert.equal(Number(detail.rekap.totalNonTunai), 61000);
  assert.equal(Number(detail.rekap.totalKredit), 20000);
  assert.equal(Number(detail.rekap.harapanKas), 139000);
  assert.equal(Number(detail.selisih), 0);
});

test("pull memakai cursor terpisah dari waktu sinkron dan menolak cursor rusak", async () => {
  const awal = expectOk(await api("GET", "/sync/pull?limit=1"), 200, "pull pertama");
  assert.equal(awal.produk.length, 1);
  assert.ok(awal.nextCursor);
  const lanjut = expectOk(await api("GET", `/sync/pull?limit=1&cursor=${awal.nextCursor}`), 200, "pull kedua");
  assert.equal(lanjut.next, awal.next);
  assert.notEqual(lanjut.produk[0].id, awal.produk[0].id);
  assert.notEqual(lanjut.nextCursor, awal.nextCursor);
  assert.equal((await api("GET", "/sync/pull?cursor=rusak")).status, 422);
});

test("indeks POS mencakup semua halaman dan mengeluarkan promo yang dihapus", async () => {
  const promo = expectOk(await api("POST", "/promo", {
    kode: uid("IDX").toUpperCase(), nama: uid("Indeks"), tipe: "Diskon Nominal",
    nilaiDiskon: 5000, minimalBelanja: 0, batasKuota: 1, isActive: true,
    tanggalMulai: new Date(Date.now() - 86400000).toISOString(),
    tanggalBerakhir: new Date(Date.now() + 86400000).toISOString(),
  }), 201);
  async function semua(limit: number) {
    let setelah = 0;
    const ids = { produk: [] as number[], produkSatuan: [] as number[], promo: [] as number[], stok: [] as number[] };
    for (;;) {
      const data = expectOk(await api("GET", `/sync/pull?indeks=1&limit=${limit}&setelah=${setelah}`), 200);
      const halaman: IndeksSinkron = data.indeks;
      assert.equal(halaman.setelah, setelah);
      for (const key of ["produk", "produkSatuan", "promo"] as const) ids[key].push(...halaman[key]);
      ids.stok.push(...halaman.stok.map(([id]) => id));
      if (halaman.lanjut === null) break;
      assert.ok(halaman.lanjut > setelah);
      setelah = halaman.lanjut;
    }
    return ids;
  }
  const awal = await semua(2);
  assert.deepEqual(awal, await semua(5000));
  assert.ok(awal.produkSatuan.includes(satuanId));
  assert.ok(awal.promo.includes(promo.id));
  expectOk(await api("DELETE", `/promo/${promo.id}`), 200);
  assert.ok(!(await semua(5000)).promo.includes(promo.id));
  assert.equal((await api("GET", "/sync/pull?indeks=1&setelah=-1")).status, 422);
});

test("Shift offline memakai kode asal untuk angsuran dan refund serta menerima retry kas setelah tutup", async () => {
  const kode = uid("SHF");
  const kasir = uid("kasir");
  const kredit = pesananPos({ metodeBayar: "Kredit", uangDiterima: "0", kodeShift: kode, kasirUsername: kasir });
  const tunai = pesananPos({ kodeShift: kode, kasirUsername: kasir });
  const kas = { aksi: "kas", kode, clientRef: uid("kas"), jumlah: "5000", tipe: "keluar", dicatatOleh: kasir };
  const batch = await push({
    pesanan: [kredit, tunai],
    kreditPembayaran: [{ kodeShift: kode, noPesanan: kredit.noPesanan, clientRef: uid("pay"), jumlah: "15000", dicatatOleh: "Nama Lengkap" }],
    retur: [{ kodeShift: kode, noPesanan: tunai.noPesanan, noRetur: uid("ret"), tipe: "semua", alasan: "uji",
      items: [{ namaProduk: NAMA_PRODUK, qty: 2, harga: "10000" }] }],
    shift: [
      { aksi: "buka", kode, deviceId: "07", clientRef: uid("b"), cashierUsername: kasir,
        cashierNama: "Kasir Uji", openingBalance: "100000", openedAt: "2026-01-01T01:00:00Z" },
      kas,
      { aksi: "tutup", kode, clientRef: uid("t"), closingBalance: "110000", closedAt: "2026-01-01T02:00:00Z" },
    ],
  });
  const hasil = batch.json?.data as Record<string, { status: string }[]>;
  for (const entitas of ["pesanan", "kreditPembayaran", "retur", "shift"]) {
    for (const item of hasil[entitas]) assert.equal(item.status, "ok", JSON.stringify(item));
  }
  const ulang = await push({ shift: [kas, { ...kas, jumlah: "1000" }, { ...kas, clientRef: uid("baru") }] });
  const rows = (ulang.json?.data as { shift: { status: string; duplicate: boolean }[] }).shift;
  assert.deepEqual(rows.map(r => r.status), ["ok", "failed", "failed"]);
  assert.equal(rows[0].duplicate, true);
  const detail = expectOk(await api("GET", `/shift/${kode}`), 200, "detail shift offline");
  assert.equal(detail.kas.length, 1);
  assert.equal(Number(detail.rekap.angsuran), 15000);
  assert.equal(Number(detail.rekap.retur), 20000);
  assert.equal(Number(detail.rekap.harapanKas), 110000);
  assert.equal(Number(detail.selisih), 0);
});

test("Riwayat POS memuat pembayaran dan retur backoffice serta mempertahankan waktu offline", async () => {
  const localId = uid("offline");
  const order = pesananPos({ localId, metodeBayar: "Kredit", uangDiterima: "0", terjadiAt: "2026-01-01T01:00:00Z" });
  const noPesanan = order.noPesanan;
  const terjadiAt = "2026-01-01T16:59:00.000Z";
  const batch = {
    pesanan: [order],
    kreditPembayaran: [{ noPesanan, jumlah: "5000", clientRef: uid("ref"), terjadiAt }],
    retur: [{ noPesanan, noRetur: uid("rt"), tipe: "sebagian", alasan: "rusak", terjadiAt, refundPratinjau: 0,
      items: [{ namaProduk: NAMA_PRODUK, qty: 1, harga: "10000" }] }],
  };
  await push(batch);
  await push(batch);
  const baca = async (localIds: string[], mode?: string) => fetch(getBaseUrl().replace(/\/$/, "") + "/api/backoffice-sudirja/pos/sync/riwayat", {
    method: "POST", headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
    body: JSON.stringify({ localIds, mode }),
  });
  assert.equal((await baca([])).status, 422);
  assert.equal((await baca(Array(101).fill(localId))).status, 422);
  const versi = async () => (await (await baca([localId], "versi")).json()).data.versi[localId];
  const v1 = await versi();
  assert.ok(v1);
  assert.equal((await baca(Array(2001).fill(localId), "versi")).status, 422);
  assert.equal((await baca(Array(2000).fill(localId), "versi")).status, 200);
  const awal = (await (await baca([localId, uid("asing")])).json()).data.pesanan;
  assert.equal(awal.length, 1);
  assert.equal(awal[0].pembayaran.length, 1);
  assert.equal(awal[0].pembayaran[0].terjadiAt, terjadiAt);
  assert.equal(awal[0].retur[0].terjadiAt, terjadiAt);
  expectOk(await api("POST", `/pesanan/kredit/${noPesanan}`, { jumlah: 5000 }));
  expectOk(await api("POST", `/pesanan/${noPesanan}/retur`, {
    tipe: "sebagian", alasan: "rusak lagi", items: [{ namaProduk: NAMA_PRODUK, qty: 1, harga: 10000 }],
  }), 201);
  assert.notEqual(await versi(), v1);
  const [akhir] = (await (await baca([localId])).json()).data.pesanan;
  assert.equal(akhir.pembayaran.length, 2);
  assert.equal(akhir.retur.length, 2);
  assert.equal(akhir.status, "Dikembalikan");
  assert.equal(akhir.retur[1].items[0].qty, 1);
});

test("Dashboard dan laporan memakai batas retur akhir periode WIB untuk pesanan offline", async () => {
  const sekarang = Date.now();
  const hari = (offset: number) => new Date(sekarang + 7 * 3600000 + offset * 86400000).toISOString().slice(0, 10);
  const waktu = (offset: number, jam: string) => hari(offset) + "T" + jam + "+07:00";
  const dashboard = async () => expectOk(await api("GET", "/dashboard?range=7"));
  const laporan = async (awal: number, akhir: number) =>
    expectOk(await api("GET", `/laporan?tipe=custom&dateFrom=${hari(awal)}&dateTo=${hari(akhir)}`));
  const awal = await dashboard();
  const jual = (offset: number) => pesananPos({ localId: uid("batas"), terjadiAt: waktu(offset, "00:00:00") });
  const lama = jual(-10);
  const baru = jual(-6);
  const kembali = (noPesanan: string, terjadiAt: string) => ({
    noPesanan, terjadiAt, noRetur: uid("batas"), tipe: "sebagian", alasan: "uji batas WIB",
    items: [{ namaProduk: NAMA_PRODUK, qty: 1, harga: "10000" }],
  });
  const hasil = await push({
    pesanan: [lama, baru],
    retur: [
      kembali(lama.noPesanan, waktu(-6, "00:00:00")),
      kembali(baru.noPesanan, waktu(0, "23:59:59")),
      kembali(baru.noPesanan, waktu(1, "00:00:00")),
    ],
  });
  const data = hasil.json?.data as Record<string, { status: string }[]>;
  for (const item of [...data.pesanan, ...data.retur]) assert.equal(item.status, "ok", JSON.stringify(item));
  const akhir = await dashboard();
  const kini = (await laporan(-6, 0)).summary.totalPenjualan;
  const lalu = (await laporan(-13, -7)).summary.totalPenjualan;
  assert.equal(akhir.summary.totalPenjualan, kini);
  assert.equal(akhir.summary.totalPenjualan - awal.summary.totalPenjualan, 10000);
  assert.equal(akhir.summary.produkTerjual - awal.summary.produkTerjual, 1);
  assert.equal(akhir.summary.totalPesanan - awal.summary.totalPesanan, 1);
  assert.equal(akhir.grafik[0].tanggal, hari(-6));
  assert.equal(akhir.grafik[0].total - awal.grafik[0].total, 10000);
  assert.equal(akhir.summary.pertumbuhan.totalPenjualan, Math.round((kini - lalu) / lalu * 1000) / 10);
  const nilai = async (sampai: number) => (await laporan(-10, sampai)).rincian.penjualan
    .find((p: { noPesanan: string }) => p.noPesanan === lama.noPesanan)?.total;
  assert.equal(await nilai(-10), 20000);
  assert.equal(await nilai(-6), 10000);
});

test("retur kredit offline menahan selisih refund, mempertahankan saldo, dan memeriksa retry", async () => {
  const order = pesananPos({ metodeBayar: "Kredit", uangDiterima: "0", localId: uid("lokal") });
  const { noPesanan } = order;
  await push({ pesanan: [order] });
  const path = "/pesanan/kredit/" + noPesanan;
  expectOk(await api("POST", path, { jumlah: 12000 }));
  const retur = {
    noPesanan, noRetur: uid("rf"), tipe: "semua", alasan: "rusak", qtyReturSebelumnya: 0,
    items: [{ namaProduk: NAMA_PRODUK, qty: 2, harga: "10000" }],
  };
  const kirim = async (extra: Record<string, unknown>) => {
    const res = await push({ retur: [{ ...retur, ...extra }] });
    return (res.json?.data as { retur: Array<{ code?: string; status: string; duplicate: boolean }> }).retur[0];
  };
  for (const data of [{}, { refundPratinjau: 0 }, { refundPratinjau: 12000, qtyReturSebelumnya: 1 }]) {
    const gagal = await kirim(data);
    assert.equal(gagal.status, "failed");
    assert.equal(gagal.code, "RETUR_CONFLICT");
    assert.equal(Number(expectOk(await api("GET", path)).sisa), 8000);
  }
  const cocok = { refundPratinjau: 12000 };
  for (const duplicate of [false, true]) {
    const hasil = await kirim(cocok);
    assert.equal(hasil.status, "ok");
    assert.equal(hasil.duplicate, duplicate);
  }
  assert.equal((await kirim({ refundPratinjau: 0 })).code, "RETUR_CONFLICT");
  assert.equal((await kirim({ ...cocok, items: [{ ...retur.items[0], qty: 1 }] })).code, "RETUR_CONFLICT");
});

function bukaUji(cashierUsername = uid("kasir")) {
  return { aksi: "buka", kode: uid("SHF"), clientRef: uid("ref"), cashierUsername,
    cashierNama: "Uji Shift", deviceId: "01", openingBalance: "10000" };
}

async function kirimShift(...shift: unknown[]) {
  const res = await push({ shift });
  assert.equal(res.status, 200);
  return (res.json?.data as { shift: { status: string; duplicate: boolean; id: number }[] }).shift;
}

test("satu kasir satu shift walau tiga perangkat membuka bersamaan", async () => {
  const kasir = uid("kasir");
  const buka = ["01", "02", "03"].map(deviceId => ({ ...bukaUji(kasir), deviceId }));
  const hasil = await Promise.all(buka.map(item => kirimShift(item)));
  assert.deepEqual(hasil.map(([r]) => r.status).sort(), ["failed", "failed", "ok"]);
  const aktif = buka[hasil.findIndex(([r]) => r.status === "ok")];
  assert.equal((await kirimShift(aktif))[0].duplicate, true);
  assert.equal((await kirimShift({ ...aktif, openingBalance: "1" }))[0].status, "failed");
  expectOk(await api("POST", "/shift/tutup", { kode: aktif.kode, closingBalance: "10000" }));
  assert.equal((await kirimShift(bukaUji(kasir)))[0].status, "ok");
});

test("penutupan paralel tidak menimpa saldo atau setoran dan retry harus cocok", async () => {
  const buka = bukaUji();
  const { kode } = buka;
  assert.equal((await kirimShift(buka))[0].status, "ok");
  const tutup = [11000, 12000].map(closingBalance => ({
    aksi: "tutup", kode, clientRef: uid("t"), closingBalance, setoran: closingBalance - 500,
  }));
  for (const setoran of ["rusak", -10, 0.001]) {
    assert.equal((await api("POST", "/shift/tutup", { ...tutup[0], setoran })).status, 422);
  }
  const hasil = await Promise.all(tutup.map(item => kirimShift(item)));
  assert.deepEqual(hasil.map(([r]) => r.status).sort(), ["failed", "ok"]);
  const sah = tutup[hasil.findIndex(([r]) => r.status === "ok")];
  assert.equal((await kirimShift(sah))[0].duplicate, true);
  assert.equal((await api("POST", "/shift/tutup", { ...sah, setoran: 1 })).status, 422);
  const detail = expectOk(await api("GET", "/shift/" + kode));
  assert.equal(Number(detail.setoran), sah.setoran);
  assert.equal(Number(detail.closingBalance), sah.closingBalance);
  assert.equal(Number(detail.selisih), sah.closingBalance - 10000);
});

test("kas gagal menahan tutup shift terkait saja sampai dikoreksi dan diakui", async () => {
  const buka = bukaUji();
  const lain = bukaUji();
  const kas = { aksi: "kas", kode: buka.kode, clientRef: uid("k"), tipe: "masuk", jumlah: 0 };
  const tutup = { aksi: "tutup", kode: buka.kode, clientRef: uid("t"), closingBalance: 12000 };
  const hasil = await kirimShift(buka, lain, kas, tutup,
    { ...tutup, kode: lain.kode, clientRef: uid("t"), closingBalance: 10000 });
  assert.deepEqual(hasil.map(r => r.status), ["ok", "ok", "failed", "failed", "ok"]);
  const detail = () => api("GET", "/shift/" + buka.kode).then(r => expectOk(r));
  assert.equal((await detail()).status, "Buka");
  const valid = { ...kas, jumlah: 2000 };
  const paralel = await Promise.all([kirimShift(valid), kirimShift(valid)]);
  assert.deepEqual(paralel.map(([r]) => r.duplicate).sort(), [false, true]);
  assert.equal((await kirimShift(tutup))[0].status, "ok");
  const akhir = await detail();
  assert.equal(akhir.kas.length, 1);
  assert.equal(Number(akhir.setoran), 12000);
  assert.equal(Number(akhir.selisih), 0);
});

test("kas dan tutup paralel memakai rekap yang sama dengan mutasi tersimpan", async () => {
  const buka = bukaUji();
  const { kode } = buka;
  expectOk(await api("POST", "/shift/buka", buka), 201);
  const [kas, tutup] = await Promise.all([
    api("POST", "/shift/kas", { kode, jumlah: 1500, tipe: "keluar", dicatatOleh: "uji", clientRef: uid("k") }),
    api("POST", "/shift/tutup", { kode, closingBalance: 8500, clientRef: uid("t") }),
  ]);
  assert.ok([201, 422].includes(kas.status));
  expectOk(tutup);
  const detail = expectOk(await api("GET", "/shift/" + kode));
  assert.equal(Number(detail.setoran), kas.status === 201 ? 8500 : 10000);
  assert.equal(detail.setoran, detail.rekap.harapanKas);
  assert.equal(Number(detail.selisih), 8500 - Number(detail.setoran));
});

test("Kas shift offline masuk sekali sesuai WIB, termasuk hari tanpa penjualan dan aset berikutnya", async () => {
  const buka = { ...bukaUji(), openedAt: "2023-12-31T16:59:00Z" };
  const laporan = async (hari: string) => expectOk(await api("GET", `/laporan?tipe=daily&dateFrom=${hari}`));
  const sebelum = await laporan("2024-01-01");
  const awal = await laporan("2024-01-02");
  const kas = (tipe: string, jumlah: number, occurredAt: string) => ({
    aksi: "kas", kode: buka.kode, clientRef: uid("k"), tipe, jumlah, occurredAt, catatan: "uji kas",
  });
  const items = [kas("masuk", 7500, "2023-12-31T17:00:00Z"), kas("keluar", 2000, "2024-01-01T16:59:59Z"),
    kas("keluar", 500, "2024-01-01T17:00:00Z")];
  for (const r of await kirimShift(buka, ...items)) assert.equal(r.status, "ok");
  for (const r of await kirimShift(...items)) assert.equal(r.duplicate, true);
  const hari = await laporan("2024-01-01");
  assert.equal(hari.dataKosong, false);
  assert.equal(hari.summary.totalCashIn - sebelum.summary.totalCashIn, 7500);
  assert.equal(hari.summary.totalCashOut - sebelum.summary.totalCashOut, 2000);
  assert.equal(hari.rincian.cashFlow.filter((r: { kodeShift?: string }) => r.kodeShift === buka.kode).length, 2);
  const akhir = await laporan("2024-01-02");
  assert.equal(akhir.summary.aset - awal.summary.aset, 5000);
});

test("Pesanan, kredit dan retur tepat tengah malam WIB tidak bocor ke tanggal sebelumnya", async () => {
  const terjadiAt = "2025-12-31T17:00:00Z";
  const o = pesananPos({ localId: uid("wib"), metodeBayar: "Kredit", uangDiterima: "0", terjadiAt });
  const noRetur = uid("wib");
  await push({ pesanan: [o], retur: [{ noPesanan: o.noPesanan, noRetur, terjadiAt, tipe: "sebagian",
    alasan: "WIB", refundPratinjau: 0, items: [{ namaProduk: NAMA_PRODUK, qty: 1, harga: "10000" }] }] });
  for (const [path, search] of [["", o.noPesanan], ["/kredit", o.noPesanan], ["/retur", noRetur]]) {
    const jumlah = async (d: string) => expectOk(await api("GET",
      `/pesanan${path}?search=${search}&dateFrom=${d}&dateTo=${d}`)).items.length;
    assert.equal(await jumlah("2025-12-31"), 0, path);
    assert.equal(await jumlah("2026-01-01"), 1, path);
  }
});

test("Beban konsinyasi mengikuti penjualan offline dan retur berdasarkan akhir periode", async () => {
  const supplier = expectOk(await api("POST", "/supplier", {
    kode: uid("SP").replace("_", "").toUpperCase(), nama: uid("Vendor"), kota: "Bandung", telepon: "0221234567", isActive: true,
  }), 201);
  const titip = async (hargaBeli: number) => expectOk(await api("POST", "/konsinyasi", {
    tanggal: "2025-01-01", supplierId: supplier.id, items: [{ produkSatuanId: satuanId, sku: SKU_POS,
      namaProduk: NAMA_PRODUK, qtyKonsinyasi: 1, hargaBeli, hargaJual: 10000 }],
  }), 201);
  const pertama = await titip(4000);
  const kedua = await titip(6000);
  const laporan = async (dateFrom: string, dateTo = dateFrom) =>
    expectOk(await api("GET", `/laporan?tipe=custom&dateFrom=${dateFrom}&dateTo=${dateTo}`));
  const awal = await laporan("2025-02-05");
  const nilai = (hasil: { rincian: { konsinyasi: Array<{ noKonsinyasi: string; totalDibayar: number }> } }) =>
    hasil.rincian.konsinyasi.filter(r => [pertama.noKonsinyasi, kedua.noKonsinyasi].includes(r.noKonsinyasi))
      .reduce((sum, r) => sum + r.totalDibayar, 0);
  const order = pesananPos({ terjadiAt: "2025-01-31T17:00:00Z", localId: uid("titip") });
  const batch = { pesanan: [order], retur: [{ noPesanan: order.noPesanan, noRetur: uid("rt"),
    tipe: "sebagian", alasan: "rusak", terjadiAt: "2025-02-04T17:00:00Z",
    items: [{ namaProduk: NAMA_PRODUK, qty: 1, harga: "10000" }] }] };
  for (let i = 0; i < 2; i++) {
    const data = expectOk(await push(batch));
    assert.equal(data.pesanan[0].status, "ok");
    assert.equal(data.retur[0].status, "ok");
  }
  assert.equal(nilai(await laporan("2025-01-01")), 0);
  assert.equal(nilai(await laporan("2025-02-01")), 10000);
  const gabungan = await laporan("2025-02-01", "2025-02-05");
  assert.equal(nilai(gabungan), 6000);
  assert.equal(expectOk(await api("GET", `/konsinyasi/${kedua.id}`)).items[0].qtyTerjual, 1);
  const akhir = await laporan("2025-02-05");
  assert.equal(akhir.summary.totalPengeluaranKumulatif - awal.summary.totalPengeluaranKumulatif, 6000);
  assert.equal(expectOk(await api("GET", `/konsinyasi/${pertama.id}`)).items[0].qtyTerjual, 0);
});

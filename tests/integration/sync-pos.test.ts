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
    sku: `POS-${uid("p").toUpperCase()}`.slice(0, 20), nama: NAMA_PRODUK, status: "active",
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
    retur: [{ noPesanan, noRetur: uid("ret"), tipe: "semua", alasan: "uji",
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
    retur: [{ noPesanan, noRetur: uid("rt"), tipe: "sebagian", alasan: "rusak", terjadiAt,
      items: [{ namaProduk: NAMA_PRODUK, qty: 1, harga: "10000" }] }],
  };
  await push(batch);
  await push(batch);
  const baca = async (localIds: string[]) => fetch(getBaseUrl().replace(/\/$/, "") + "/api/backoffice-sudirja/pos/sync/riwayat", {
    method: "POST", headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
    body: JSON.stringify({ localIds }),
  });
  assert.equal((await baca([])).status, 422);
  assert.equal((await baca(Array(101).fill(localId))).status, 422);
  const awal = (await (await baca([localId, uid("asing")])).json()).data.pesanan;
  assert.equal(awal.length, 1);
  assert.equal(awal[0].pembayaran.length, 1);
  assert.equal(awal[0].pembayaran[0].terjadiAt, terjadiAt);
  assert.equal(awal[0].retur[0].terjadiAt, terjadiAt);
  expectOk(await api("POST", `/pesanan/kredit/${noPesanan}`, { jumlah: 5000 }));
  expectOk(await api("POST", `/pesanan/${noPesanan}/retur`, {
    tipe: "sebagian", alasan: "rusak lagi", items: [{ namaProduk: NAMA_PRODUK, qty: 1, harga: 10000 }],
  }), 201);
  const [akhir] = (await (await baca([localId])).json()).data.pesanan;
  assert.equal(akhir.pembayaran.length, 2);
  assert.equal(akhir.retur.length, 2);
  assert.equal(akhir.status, "Dikembalikan");
  assert.equal(akhir.retur[1].items[0].qty, 1);
});

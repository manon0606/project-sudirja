import { test, before } from "node:test";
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
  const daftar = await api("GET", "/products/produk?pageSize=50");
  const produk = ((daftar.json?.data?.items ?? []) as Array<{ nama: string; satuan: Array<{ id: number }> }>).find((p) => p.nama === NAMA_PRODUK);
  satuanId = produk?.satuan?.[0]?.id ?? 0;
  assert.ok(satuanId > 0, "produk uji bersatuan siap");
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
  const buka = {
    aksi: "buka", clientRef: uid("ref"), kode, deviceId: "07",
    cashierUsername: "kasir.shift", cashierNama: "Kasir Shift", openingBalance: "100000",
    openedAt: new Date().toISOString(),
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
    closedAt: new Date().toISOString(),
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

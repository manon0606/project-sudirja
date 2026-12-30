import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, assert, uid } from "./harness.mjs";

/**
 * Integration test: Tarik Tunai (catatan penarikan kas + rincian nominal).
 * Kontrak: src/lib/tarik-tunai-*.ts + src/app/api/backoffice-sudirja/tarik-tunai/route.ts.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";
const PESAN_TANGGAL = "Tanggal dan waktu penarikan wajib diisi.";
const PESAN_RINCIAN_KOSONG = "Minimal satu rincian nominal wajib diisi.";
const PESAN_RINCIAN_INVALID = "Setiap rincian wajib memiliki nominal lebih dari 0 dan keterangan.";
const PESAN_KETERANGAN = "Keterangan umum wajib diisi.";
const PESAN_KATEGORI = "Kategori tidak valid.";
const PESAN_SUMBER = "Sumber kas tidak valid.";
const hariIni = new Date().toISOString().slice(0, 10);

let admin: { username: string; fullName: string };

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  admin = await login(ADMIN_USER, ADMIN_PASS);
});

/** Payload valid default; `overrides` menimpa field tertentu. */
function payload(overrides: Record<string, unknown> = {}) {
  return {
    tanggal: hariIni,
    waktu: "09:15",
    kategori: "Setoran Bank",
    sumberKas: "Kas Utama",
    keterangan: `Penarikan uji ${uid("tt")}`,
    rincian: [{ jumlah: 250000, keterangan: "Rincian uji" }],
    ...overrides,
  };
}

test("TC-TARIKTUNAI-01 create 1 rincian (201, format nomor + DTO lengkap)", async () => {
  const r = await api("POST", "/tarik-tunai", payload({ referensi: "DEP-BCA-261226" }));
  const data = expectOk(r, 201, "create tarik tunai");
  assert.match(data.noTarik, /^TT-\d{8}-\d{3}$/, "format nomor TT-YYYYMMDD-NNN");
  assert.equal(data.kategori, "Setoran Bank");
  assert.equal(data.sumberKas, "Kas Utama");
  assert.equal(data.referensi, "DEP-BCA-261226");
  assert.equal(data.details.length, 1);
  assert.equal(data.details[0].jumlah, 250000);
  assert.equal(data.total, 250000, "total = Σ rincian");
  assert.equal(data.dicatatOleh, admin.fullName, "pencatat dari sesi admin");
  assert.equal(data.dicatatOlehUsername, admin.username);
  assert.ok(!Number.isNaN(Date.parse(data.createdAt)), "createdAt ISO valid");
});

test("TC-TARIKTUNAI-02 create multi rincian → total = Σ seluruh rincian (201)", async () => {
  const r = await api("POST", "/tarik-tunai", payload({
    rincian: [
      { jumlah: 1500000, keterangan: "Setoran hasil penjualan tunai" },
      { jumlah: 750000, keterangan: "Setoran pembayaran piutang" },
      { jumlah: 125000.5, keterangan: "Pembulatan kas kecil" },
    ],
  }));
  const data = expectOk(r, 201, "create multi rincian");
  assert.equal(data.details.length, 3);
  assert.ok(Math.abs(data.total - 2375000.5) < 0.01, `total ${data.total} = Σ 2375000.5`);
});

test("TC-TARIKTUNAI-03 waktu WIB → tersimpan UTC dengan benar", async () => {
  const tgl = "2026-12-27";
  const kasus: Array<[string, string]> = [
    ["07:00", "2026-12-27T00:00:00.000Z"],
    ["22:30", "2026-12-27T15:30:00.000Z"],
    ["00:15", "2026-12-26T17:15:00.000Z"],
  ];
  for (const [waktu, isoDiharapkan] of kasus) {
    const r = await api("POST", "/tarik-tunai", payload({ tanggal: tgl, waktu }));
    const data = expectOk(r, 201, `create ${tgl} ${waktu} WIB`);
    assert.equal(data.tanggal, isoDiharapkan, `${waktu} WIB → ${isoDiharapkan}`);
  }
});

test("TC-TARIKTUNAI-04 nomor urut per hari naik berurutan", async () => {
  const tgl = "2026-12-28";
  const a = expectOk(await api("POST", "/tarik-tunai", payload({ tanggal: tgl, waktu: "08:00" })), 201, "create urut A");
  const b = expectOk(await api("POST", "/tarik-tunai", payload({ tanggal: tgl, waktu: "09:00" })), 201, "create urut B");
  assert.equal(a.noTarik.slice(0, 12), `TT-${tgl.replace(/-/g, "")}-`, "prefix nomor memakai tanggal input");
  assert.equal(b.noTarik.slice(0, 12), a.noTarik.slice(0, 12), "dua entri hari sama memakai prefix sama");
  const n1 = Number(a.noTarik.slice(-3));
  const n2 = Number(b.noTarik.slice(-3));
  assert.equal(n2, n1 + 1, `urutan nomor naik: ${a.noTarik} → ${b.noTarik}`);
});

test("TC-TARIKTUNAI-05 list urut tanggal desc & memuat entri terbaru", async () => {
  const lama = expectOk(await api("POST", "/tarik-tunai", payload({ tanggal: "2026-12-29", waktu: "08:00" })), 201, "create tanggal lama");
  const baru = expectOk(await api("POST", "/tarik-tunai", payload({ tanggal: "2026-12-30", waktu: "08:00" })), 201, "create tanggal baru");
  const data = expectOk(await api("GET", "/tarik-tunai"), 200, "list tarik tunai");
  assert.ok(Array.isArray(data.items), "items berupa array");
  for (let i = 1; i < data.items.length; i++) {
    assert.ok(data.items[i - 1].tanggal >= data.items[i].tanggal, `urut tanggal desc di posisi ${i}`);
  }
  const posBaru = data.items.findIndex((it: { id: number }) => it.id === baru.id);
  const posLama = data.items.findIndex((it: { id: number }) => it.id === lama.id);
  assert.ok(posBaru >= 0 && posLama >= 0, "kedua entri uji ada di list");
  assert.ok(posBaru < posLama, "entri tanggal lebih baru tampil lebih dulu");
});

test("TC-TARIKTUNAI-06 referensi opsional: kosong → null, terisi → disimpan", async () => {
  const tanpa = expectOk(await api("POST", "/tarik-tunai", payload({ referensi: undefined })), 201, "tanpa referensi");
  assert.equal(tanpa.referensi, null, "referensi kosong → null");
  const dengan = expectOk(await api("POST", "/tarik-tunai", payload({ referensi: "  OPS-261226-01  " })), 201, "dengan referensi");
  assert.equal(dengan.referensi, "OPS-261226-01", "referensi di-trim");
});

test("TC-TARIKTUNAI-07 semua kategori diterima (variasi sah)", async () => {
  for (const kategori of ["Setoran Bank", "Operasional Toko", "Kas Kecil", "Lainnya"]) {
    const r = await api("POST", "/tarik-tunai", payload({ kategori }));
    const data = expectOk(r, 201, `kategori ${kategori}`);
    assert.equal(data.kategori, kategori);
  }
});

test("TC-TARIKTUNAI-08 semua sumber kas diterima (variasi sah)", async () => {
  for (const sumberKas of ["Kas Utama", "Kasir 01", "Kasir 02", "Kas Kecil"]) {
    const r = await api("POST", "/tarik-tunai", payload({ sumberKas }));
    const data = expectOk(r, 201, `sumberKas ${sumberKas}`);
    assert.equal(data.sumberKas, sumberKas);
  }
});

test("TC-TARIKTUNAI-09 tanpa sesi: GET/POST ditolak (401 UNAUTHORIZED)", async () => {
  resetSession();
  expectFail(await api("GET", "/tarik-tunai"), 401, "UNAUTHORIZED", "GET tanpa sesi");
  expectFail(await api("POST", "/tarik-tunai", payload()), 401, "UNAUTHORIZED", "POST tanpa sesi");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-TARIKTUNAI-10 rincian kosong ditolak (422, pesan literal)", async () => {
  const r = await api("POST", "/tarik-tunai", payload({ rincian: [] }));
  const err = expectFail(r, 422, "VALIDATION_ERROR", "rincian kosong");
  assert.equal(err.message, PESAN_RINCIAN_KOSONG);
});

test("TC-TARIKTUNAI-11 rincian nominal ≤ 0 / non-angka / tanpa keterangan ditolak (422, pesan literal)", async () => {
  const rincianInvalid: unknown[] = [
    [{ jumlah: 0, keterangan: "Nol" }],
    [{ jumlah: -5000, keterangan: "Negatif" }],
    [{ jumlah: "abc", keterangan: "Non angka" }],
    [{ jumlah: 1000, keterangan: "" }],
    [{ jumlah: 1000, keterangan: "   " }],
  ];
  for (const rincian of rincianInvalid) {
    const r = await api("POST", "/tarik-tunai", payload({ rincian }));
    const err = expectFail(r, 422, "VALIDATION_ERROR", `rincian ${JSON.stringify(rincian)}`);
    assert.equal(err.message, PESAN_RINCIAN_INVALID);
  }
});

test("TC-TARIKTUNAI-12 keterangan umum kosong ditolak (422, pesan literal)", async () => {
  for (const keterangan of ["", "   ", undefined]) {
    const r = await api("POST", "/tarik-tunai", payload({ keterangan }));
    const err = expectFail(r, 422, "VALIDATION_ERROR", `keterangan umum ${JSON.stringify(keterangan)}`);
    assert.equal(err.message, PESAN_KETERANGAN);
  }
});

test("TC-TARIKTUNAI-13 tanggal/waktu kosong ditolak (422, pesan literal)", async () => {
  for (const overrides of [{ tanggal: "" }, { waktu: "" }, { tanggal: undefined, waktu: undefined }]) {
    const r = await api("POST", "/tarik-tunai", payload(overrides));
    const err = expectFail(r, 422, "VALIDATION_ERROR", `tanggal/waktu ${JSON.stringify(overrides)}`);
    assert.equal(err.message, PESAN_TANGGAL);
  }
});

test("TC-TARIKTUNAI-14 kategori di luar enum ditolak (422, pesan literal)", async () => {
  for (const kategori of ["Setoran Bank Besar", "operasional toko", "", 123]) {
    const r = await api("POST", "/tarik-tunai", payload({ kategori }));
    const err = expectFail(r, 422, "VALIDATION_ERROR", `kategori ${kategori}`);
    assert.equal(err.message, PESAN_KATEGORI);
  }
});

test("TC-TARIKTUNAI-15 sumberKas di luar enum ditolak (422, pesan literal)", async () => {
  for (const sumberKas of ["Bank", "Kasir 03", "", null]) {
    const r = await api("POST", "/tarik-tunai", payload({ sumberKas }));
    const err = expectFail(r, 422, "VALIDATION_ERROR", `sumberKas ${sumberKas}`);
    assert.equal(err.message, PESAN_SUMBER);
  }
});

test("TC-TARIKTUNAI-16 batas panjang kolom dilanggar ditolak (422, pesan literal)", async () => {
  const kasus: Array<[Record<string, unknown>, string]> = [
    [{ keterangan: "x".repeat(501) }, "Keterangan umum maksimal 500 karakter."],
    [{ rincian: [{ jumlah: 1000, keterangan: "y".repeat(201) }] }, "Keterangan rincian maksimal 200 karakter."],
    [{ referensi: "z".repeat(51) }, "Nomor referensi maksimal 50 karakter."],
  ];
  for (const [overrides, pesan] of kasus) {
    const r = await api("POST", "/tarik-tunai", payload(overrides));
    const err = expectFail(r, 422, "VALIDATION_ERROR", `batas panjang ${pesan}`);
    assert.equal(err.message, pesan);
  }
});

test("TC-TARIKTUNAI-17 batas atas tepat diterima (variasi sah)", async () => {
  const r = await api("POST", "/tarik-tunai", payload({
    keterangan: "x".repeat(500),
    referensi: "r".repeat(50),
    rincian: [{ jumlah: 1000, keterangan: "y".repeat(200) }],
  }));
  const data = expectOk(r, 201, "tepat di batas atas");
  assert.equal(data.keterangan.length, 500);
  assert.equal(data.details[0].keterangan.length, 200);
});

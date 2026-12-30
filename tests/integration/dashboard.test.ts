import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, assert } from "./harness.mjs";

/**
 * Integration test: Dashboard (GET /dashboard?range=7|30|year).
 * Kontrak: src/lib/dashboard-service.ts + src/lib/dashboard-types.ts.
 *
 * DB uji bisa berisi pesanan dari suite lain, jadi asersi memakai tipe +
 * konsistensi internal (mis. total status = jumlah bagian), bukan angka nol.
 *
 * Kontrak `range` tidak valid (TC-DASHBOARD-08/09): 422 VALIDATION_ERROR dengan
 * pesan literal "Range harus 7, 30, atau year." — tanpa parameter tetap default "7".
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

let admin: { username: string };

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  admin = await login(ADMIN_USER, ADMIN_PASS);
});

/** Tanggal lokal hari ini dalam format YYYY-MM-DD (sama dengan fmt() server). */
function lokalHariIni(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function assertTitikHarian(p: { label: unknown; tanggal: unknown; total: unknown; jumlah: unknown }, ctx: string) {
  assert.equal(typeof p.label, "string", `${ctx}: label string`);
  assert.ok((p.label as string).length > 0, `${ctx}: label tidak kosong`);
  assert.match(String(p.tanggal), /^\d{4}-\d{2}-\d{2}$/, `${ctx}: tanggal YYYY-MM-DD`);
  assert.equal(typeof p.total, "number", `${ctx}: total number`);
  assert.equal(typeof p.jumlah, "number", `${ctx}: jumlah number`);
}

function assertStruktur(data: Record<string, unknown>, rangeDiharapkan: string) {
  assert.equal(data.range, rangeDiharapkan, "data.range sesuai permintaan");
  const summary = data.summary as Record<string, unknown>;
  assert.ok(summary && typeof summary === "object", "summary objek");
  for (const key of ["totalPenjualan", "totalPesanan", "produkTerjual", "pelangganBaru"]) {
    assert.equal(typeof summary[key], "number", `summary.${key} number`);
    // Nilai boleh negatif: dokumen TC-LAPORAN-18 mengunci perilaku "diskon melebihi
    // subtotal → total negatif diteruskan apa adanya". Yang diuji tipe + hingga,
    // bukan tanda — agar tidak berbenturan dengan fixture suite lain di DB bersama.
    assert.ok(Number.isFinite(summary[key] as number), `summary.${key} berhingga (bukan NaN/Infinity)`);
  }
  const pertumbuhan = summary.pertumbuhan as Record<string, unknown>;
  assert.ok(pertumbuhan && typeof pertumbuhan === "object", "pertumbuhan objek");
  for (const key of ["totalPenjualan", "totalPesanan", "produkTerjual", "pelangganBaru"]) {
    const v = pertumbuhan[key];
    assert.ok(v === null || typeof v === "number", `pertumbuhan.${key} number|null, dapat ${typeof v}`);
  }
  const status = data.statusHariIni as Record<string, unknown>;
  assert.ok(status && typeof status === "object", "statusHariIni objek");
  for (const key of ["selesai", "diproses", "lainnya", "total"]) {
    assert.equal(typeof status[key], "number", `statusHariIni.${key} number`);
    assert.ok((status[key] as number) >= 0, `statusHariIni.${key} tidak negatif`);
  }
  assert.equal(status.total, (status.selesai as number) + (status.diproses as number) + (status.lainnya as number), "total status = selesai+diproses+lainnya");
  assert.ok(Array.isArray(data.pesananTerbaru), "pesananTerbaru array");
  assert.ok(Array.isArray(data.grafik), "grafik array");
}

test("TC-DASHBOARD-01 default (tanpa query) 200 dengan struktur lengkap & tipe benar", async () => {
  const r = await api("GET", "/dashboard");
  const data = expectOk(r, 200, "dashboard default");
  assertStruktur(data as Record<string, unknown>, "7");
});

test("TC-DASHBOARD-02 range=7 eksplisit → grafik 7 titik harian berurutan", async () => {
  const data = expectOk(await api("GET", "/dashboard?range=7"), 200, "dashboard range=7");
  assertStruktur(data as Record<string, unknown>, "7");
  const grafik = data.grafik as Array<{ label: string; tanggal: string; total: number; jumlah: number }>;
  assert.equal(grafik.length, 7, "grafik 7 titik untuk rentang 7 hari");
  for (let i = 0; i < grafik.length; i++) {
    assertTitikHarian(grafik[i], `titik ${i}`);
    if (i > 0) {
      assert.ok(grafik[i - 1].tanggal < grafik[i].tanggal, `tanggal naik: ${grafik[i - 1].tanggal} < ${grafik[i].tanggal}`);
    }
  }
  assert.equal(grafik[grafik.length - 1].tanggal, lokalHariIni(), "titik terakhir = hari ini (lokal server)");
});

test("TC-DASHBOARD-03 pesanan terbaru maksimal 8 dengan bentuk item benar", async () => {
  const data = expectOk(await api("GET", "/dashboard"), 200, "dashboard default");
  const terbaru = data.pesananTerbaru as Array<Record<string, unknown>>;
  assert.ok(terbaru.length <= 8, `pesananTerbaru maksimal 8, dapat ${terbaru.length}`);
  for (const it of terbaru) {
    assert.equal(typeof it.noPesanan, "string");
    assert.ok(["offline", "commerce"].includes(String(it.asal)), `asal ${it.asal} offline|commerce`);
    assert.equal(typeof it.nama, "string");
    assert.equal(typeof it.total, "number");
    assert.equal(typeof it.status, "string");
    assert.ok(!Number.isNaN(Date.parse(String(it.waktu))), "waktu ISO valid");
  }
});

test("TC-DASHBOARD-04 summary konsisten: nilai pertumbuhan number|null dan totalPenjualan ≥ 0", async () => {
  const data = expectOk(await api("GET", "/dashboard?range=30"), 200, "dashboard range=30");
  const summary = data.summary as Record<string, number>;
  assert.ok(summary.totalPesanan >= 0 && summary.totalPenjualan >= 0);
  if (summary.totalPesanan === 0) {
    assert.equal(summary.totalPenjualan, 0, "tanpa pesanan → totalPenjualan 0");
  }
  // pertumbuhan selalu ada sebagai objek dgn 4 kunci.
  assert.deepEqual(
    Object.keys(data.summary.pertumbuhan).sort(),
    ["pelangganBaru", "produkTerjual", "totalPenjualan", "totalPesanan"],
    "pertumbuhan memuat 4 metrik",
  );
});

test("TC-DASHBOARD-05 range=30 → 200, range '30', grafik tepat 30 titik", async () => {
  const data = expectOk(await api("GET", "/dashboard?range=30"), 200, "dashboard range=30");
  assertStruktur(data as Record<string, unknown>, "30");
  const grafik = data.grafik as Array<{ tanggal: string; total: number; jumlah: number }>;
  assert.equal(grafik.length, 30, "grafik 30 titik untuk rentang 30 hari");
  assert.match(grafik[0].tanggal, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(grafik[grafik.length - 1].tanggal, lokalHariIni(), "titik terakhir = hari ini");
});

test("TC-DASHBOARD-06 range=year → 200, range 'year', grafik bulanan (≤ 12 titik)", async () => {
  const data = expectOk(await api("GET", "/dashboard?range=year"), 200, "dashboard range=year");
  assertStruktur(data as Record<string, unknown>, "year");
  const grafik = data.grafik as Array<{ label: string; tanggal: string; total: number; jumlah: number }>;
  assert.ok(grafik.length <= 12, `grafik year maksimal 12 titik, dapat ${grafik.length}`);
  for (const p of grafik) {
    assert.match(p.tanggal, /^\d{4}-\d{2}$/, `tanggal bulanan YYYY-MM, dapat ${p.tanggal}`);
    assert.equal(typeof p.label, "string");
    assert.ok(["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"].includes(p.label), `label bulan ${p.label}`);
    assert.equal(typeof p.total, "number");
    assert.equal(typeof p.jumlah, "number");
  }
});

test("TC-DASHBOARD-07 tanpa query setara dengan range=7 eksplisit", async () => {
  const a = expectOk(await api("GET", "/dashboard"), 200, "tanpa query");
  const b = expectOk(await api("GET", "/dashboard?range=7"), 200, "range=7 eksplisit");
  assert.equal(a.range, b.range, "range sama");
  assert.equal((a.grafik as unknown[]).length, (b.grafik as unknown[]).length, "jumlah titik grafik sama");
  assert.deepEqual(a.summary, b.summary, "summary identik pada rentang sama");
});

test("TC-DASHBOARD-08 range tidak valid (999) ditolak (422, pesan literal)", async () => {
  const r = await api("GET", "/dashboard?range=999");
  const err = expectFail(r, 422, "VALIDATION_ERROR", "range=999");
  assert.equal(err.message, "Range harus 7, 30, atau year.");
});

test("TC-DASHBOARD-09 range non-angka (abc) ditolak (422, pesan literal)", async () => {
  const r = await api("GET", "/dashboard?range=abc");
  const err = expectFail(r, 422, "VALIDATION_ERROR", "range=abc");
  assert.equal(err.message, "Range harus 7, 30, atau year.");
});

test("TC-DASHBOARD-11 tanpa parameter tetap default 7 dan range sah tetap 200", async () => {
  const tanpa = expectOk(await api("GET", "/dashboard"), 200, "tanpa range");
  assert.equal(tanpa.range, "7", "tanpa param → default 7");
  const kosong = expectOk(await api("GET", "/dashboard?range="), 200, "range kosong");
  assert.equal(kosong.range, "7", "range kosong → default 7");
  const tigaPuluh = expectOk(await api("GET", "/dashboard?range=30"), 200, "range=30");
  assert.equal(tigaPuluh.range, "30");
  const tahun = expectOk(await api("GET", "/dashboard?range=year"), 200, "range=year");
  assert.equal(tahun.range, "year");
});

test("TC-DASHBOARD-10 tanpa sesi ditolak (401 UNAUTHORIZED)", async () => {
  resetSession();
  expectFail(await api("GET", "/dashboard"), 401, "UNAUTHORIZED", "dashboard tanpa sesi");
  expectFail(await api("GET", "/dashboard?range=30"), 401, "UNAUTHORIZED", "dashboard range=30 tanpa sesi");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-DASHBOARD-11 statusHariIni konsisten dengan total keseluruhan", async () => {
  const data = expectOk(await api("GET", "/dashboard"), 200, "dashboard");
  const status = data.statusHariIni as { selesai: number; diproses: number; lainnya: number; total: number };
  assert.equal(status.total, status.selesai + status.diproses + status.lainnya);
  assert.ok(status.total >= 0);
});

test("TC-DASHBOARD-12 grafik harian selalu berisi total & jumlah angka (termasuk hari kosong = 0)", async () => {
  const data = expectOk(await api("GET", "/dashboard?range=7"), 200, "dashboard range=7");
  const grafik = data.grafik as Array<{ total: number; jumlah: number }>;
  assert.equal(grafik.length, 7, "setiap hari dalam rentang punya titik (diisi 0 bila tanpa penjualan)");
  for (const p of grafik) {
    assert.ok(p.total >= 0 && p.jumlah >= 0, "hari tanpa penjualan diisi 0, bukan hilang");
  }
});

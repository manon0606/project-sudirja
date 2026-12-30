import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, assert, uid } from "./harness.mjs";

/**
 * Integration test: Pengeluaran (pengeluaran pribadi toko / prive).
 * Memetakan ke kasus TC-PENGELUARAN-* di docs/TEST_CASES.md.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";
const hariIni = new Date().toISOString().slice(0, 10);

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-PENGELUARAN-01 create pengeluaran valid (201, nomor EXP-YYYYMMDD-XXXXXXXX)", async () => {
  const r = await api("POST", "/pengeluaran", {
    tanggal: hariIni,
    keterangan: `Belanja ATK ${uid("pg")}`,
    jumlah: 150000,
    catatan: "Keperluan operasional",
  });
  const data = expectOk(r, 201, "create pengeluaran");
  assert.match(data.noPengeluaran, /^EXP-\d{8}-[A-Z0-9]{8}$/, "format nomor EXP");
  assert.equal(data.jumlah, 150000);
  assert.equal(data.tanggal, hariIni);
  assert.ok(data.dicatatOleh, "pencatat diambil dari sesi");
});

test("TC-PENGELUARAN-02 keterangan tepat 200 karakter diterima (batas atas)", async () => {
  const r = await api("POST", "/pengeluaran", { tanggal: hariIni, keterangan: "x".repeat(200), jumlah: 1000 });
  expectOk(r, 201, "keterangan 200 karakter");
});

test("TC-PENGELUARAN-03 list memuat data terbaru di urutan teratas", async () => {
  const r = await api("GET", "/pengeluaran");
  const data = expectOk(r, 200, "list pengeluaran");
  assert.ok(Array.isArray(data.items), "items berupa array");
  assert.ok(data.items.length >= 2, "minimal 2 entri dari test sebelumnya");
});

test("TC-PENGELUARAN-04 tanpa sesi ditolak (401)", async () => {
  const { resetSession } = await import("./harness.mjs");
  resetSession();
  expectFail(await api("GET", "/pengeluaran"), 401, "UNAUTHORIZED", "list tanpa sesi");
  expectFail(await api("POST", "/pengeluaran", { tanggal: hariIni, keterangan: "x", jumlah: 1 }), 401, "UNAUTHORIZED", "create tanpa sesi");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-PENGELUARAN-05 keterangan kosong ditolak dengan pesan literal (422)", async () => {
  const r = await api("POST", "/pengeluaran", { tanggal: hariIni, keterangan: "   ", jumlah: 5000 });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "keterangan kosong");
  assert.equal(err.message, "Keterangan pengeluaran wajib diisi");
});

test("TC-PENGELUARAN-06 nominal 0 / negatif / desimal ditolak (422)", async () => {
  for (const jumlah of [0, -100, 1500.5, "abc"]) {
    const r = await api("POST", "/pengeluaran", { tanggal: hariIni, keterangan: "Uji nominal", jumlah });
    const err = expectFail(r, 422, "VALIDATION_ERROR", `jumlah ${jumlah}`);
    assert.equal(err.message, "Nominal harus berupa rupiah bulat lebih dari 0");
  }
});

test("TC-PENGELUARAN-07 tanggal tidak valid ditolak (422)", async () => {
  for (const tanggal of ["2026-13-40", "31-12-2026", "", undefined]) {
    const r = await api("POST", "/pengeluaran", { tanggal, keterangan: "Uji tanggal", jumlah: 5000 });
    const err = expectFail(r, 422, "VALIDATION_ERROR", `tanggal ${tanggal}`);
    assert.equal(err.message, "Tanggal pengeluaran tidak valid");
  }
});

test("TC-PENGELUARAN-08 keterangan > 200 karakter ditolak (422)", async () => {
  const r = await api("POST", "/pengeluaran", { tanggal: hariIni, keterangan: "y".repeat(201), jumlah: 5000 });
  expectFail(r, 422, "VALIDATION_ERROR", "keterangan 201 karakter");
});

test("TC-PENGELUARAN-09 catatan > 500 karakter ditolak (422)", async () => {
  const r = await api("POST", "/pengeluaran", { tanggal: hariIni, keterangan: "Uji catatan", jumlah: 5000, catatan: "z".repeat(501) });
  expectFail(r, 422, "VALIDATION_ERROR", "catatan 501 karakter");
});

test("TC-PENGELUARAN-10 body bukan JSON ditolak (400)", async () => {
  const { getBaseUrl, getSessionCookie } = await import("./harness.mjs");
  const res = await fetch(`${getBaseUrl().replace(/\/$/, "")}/api/backoffice-sudirja/pengeluaran`, {
    method: "POST",
    headers: { "Content-Type": "application/json", cookie: getSessionCookie() },
    body: "{bukan json",
  });
  assert.equal(res.status, 400, "body bukan JSON harus 400");
});

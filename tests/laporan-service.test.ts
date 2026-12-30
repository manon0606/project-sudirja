import { test } from "node:test";
import assert from "node:assert/strict";

import { isValidTanggalLaporan, parseLaporanParams } from "@/lib/laporan-service";

/**
 * Unit test parse parameter laporan — mengunci perbaikan: `tipe` di luar daftar
 * dan tanggal tidak sah kini error 422 (dulu diam-diam 200 dengan fallback).
 * Default tanpa parameter tetap "daily"; tanggal terbalik tetap sah.
 */

const q = (s: string) => new URLSearchParams(s);

test("parseLaporanParams: tanpa parameter → daily (default lama dipertahankan)", () => {
  const hasil = parseLaporanParams(q(""));
  assert.equal(hasil.ok, true);
  assert.deepEqual(hasil.params, { tipe: "daily", dateFrom: "", dateTo: "" });
});

test("parseLaporanParams: keempat tipe sah diterima", () => {
  for (const tipe of ["daily", "monthly", "yearly", "custom"]) {
    const hasil = parseLaporanParams(q(`tipe=${tipe}`));
    assert.equal(hasil.ok, true, `tipe=${tipe}`);
    assert.equal(hasil.params?.tipe, tipe);
  }
});

test("parseLaporanParams: tipe tidak dikenal → error dengan pesan literal", () => {
  for (const tipe of ["aneh", "xxx", ""]) {
    const hasil = parseLaporanParams(q(`tipe=${encodeURIComponent(tipe)}`));
    assert.equal(hasil.ok, false, `tipe=${JSON.stringify(tipe)} harus ditolak`);
    assert.equal(hasil.message, "Tipe laporan harus daily, monthly, yearly, atau custom.");
  }
});

test("isValidTanggalLaporan: format sah / tidak sah", () => {
  for (const sah of ["2026", "2026-03", "2026-03-15", "2024-02-29", "2000-01-01"]) {
    assert.equal(isValidTanggalLaporan(sah), true, `${sah} harus sah`);
  }
  for (const salah of ["bukan-tanggal", "2026-13-01", "2026-02-30", "2026-00-10", "2026-03-32", "15-03-2026", "2026-3-5", "999-01-01", "2026-03-15T00:00:00Z"]) {
    assert.equal(isValidTanggalLaporan(salah), false, `${salah} harus tidak sah`);
  }
});

test("parseLaporanParams: tanggal tidak valid → error 'Tanggal laporan tidak valid.'", () => {
  const salahDari = parseLaporanParams(q("tipe=daily&dateFrom=bukan-tanggal"));
  assert.equal(salahDari.ok, false);
  assert.equal(salahDari.message, "Tanggal laporan tidak valid.");
  const salahSampai = parseLaporanParams(q("tipe=custom&dateFrom=2026-03-01&dateTo=2026-02-30"));
  assert.equal(salahSampai.ok, false);
  assert.equal(salahSampai.message, "Tanggal laporan tidak valid.");
});

test("parseLaporanParams: tanggal sah diteruskan apa adanya (termasuk terbalik)", () => {
  const sah = parseLaporanParams(q("tipe=custom&dateFrom=2026-03-01&dateTo=2026-03-31"));
  assert.equal(sah.ok, true);
  assert.deepEqual(sah.params, { tipe: "custom", dateFrom: "2026-03-01", dateTo: "2026-03-31" });
  // Tanggal terbalik tetap diterima (rentang kosong) — perilaku lama dipertahankan.
  const terbalik = parseLaporanParams(q("tipe=custom&dateFrom=2026-03-31&dateTo=2026-03-01"));
  assert.equal(terbalik.ok, true);
  assert.equal(terbalik.params?.dateFrom, "2026-03-31");
});

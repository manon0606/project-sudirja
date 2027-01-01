import { test } from "node:test";
import assert from "node:assert/strict";

import { parseDashboardParams, periodeDashboard } from "@/lib/dashboard-service";

/**
 * Unit test parse parameter dashboard — mengunci perbaikan: range di luar
 * 7|30|year kini error 422 (dulu diam-diam fallback ke "7" dengan respons 200).
 */

const q = (s: string) => new URLSearchParams(s);

test("parseDashboardParams: tanpa parameter / kosong → default 7", () => {
  assert.deepEqual(parseDashboardParams(q("")), { ok: true, range: "7" });
  assert.deepEqual(parseDashboardParams(q("page=2")), { ok: true, range: "7" });
  assert.deepEqual(parseDashboardParams(q("range=")), { ok: true, range: "7" });
});

test("parseDashboardParams: nilai sah diterima apa adanya", () => {
  assert.deepEqual(parseDashboardParams(q("range=7")), { ok: true, range: "7" });
  assert.deepEqual(parseDashboardParams(q("range=30")), { ok: true, range: "30" });
  assert.deepEqual(parseDashboardParams(q("range=year")), { ok: true, range: "year" });
});

test("parseDashboardParams: nilai tidak valid → error 422 dengan pesan literal", () => {
  for (const raw of ["999", "abc", "7 ", "tahun", "0"]) {
    const hasil = parseDashboardParams(q(`range=${encodeURIComponent(raw)}`));
    assert.equal(hasil.ok, false, `range=${JSON.stringify(raw)} harus ditolak`);
    assert.equal(hasil.message, "Range harus 7, 30, atau year.");
  }
});

test("dashboard memakai tengah malam WIB dengan batas eksklusif dan periode berurutan", () => {
  for (const range of ["7", "30"] as const) {
    const saat = periodeDashboard(range, new Date("2026-12-31T17:00:00Z"));
    assert.equal(saat.today.toISOString(), "2026-12-31T17:00:00.000Z");
    assert.equal(saat.end.toISOString(), "2027-01-01T17:00:00.000Z");
    assert.equal(saat.prevEnd.getTime(), saat.start.getTime());
    assert.equal(saat.end.getTime() - saat.start.getTime(), Number(range) * 86400000);
    assert.equal(saat.prevEnd.getTime() - saat.prevStart.getTime(), Number(range) * 86400000);
  }
});

test("Tahun ini berganti pada 1 Januari WIB dan membandingkan 29 Februari dengan akhir Februari", () => {
  const sebelum = periodeDashboard("year", new Date("2026-12-31T16:59:59.999Z"));
  const sesudah = periodeDashboard("year", new Date("2026-12-31T17:00:00Z"));
  assert.equal(sebelum.start.toISOString(), "2025-12-31T17:00:00.000Z");
  assert.equal(sesudah.start.toISOString(), "2026-12-31T17:00:00.000Z");
  assert.equal(sesudah.prevEnd.toISOString(), "2026-01-01T17:00:00.000Z");
  const kabisat = periodeDashboard("year", new Date("2024-02-29T10:00:00Z"));
  assert.equal(kabisat.end.toISOString(), "2024-02-29T17:00:00.000Z");
  assert.equal(kabisat.prevEnd.toISOString(), "2023-02-28T17:00:00.000Z");
});

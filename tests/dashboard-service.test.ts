import { test } from "node:test";
import assert from "node:assert/strict";

import { parseDashboardParams } from "@/lib/dashboard-service";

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

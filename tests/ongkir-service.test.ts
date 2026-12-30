import { test } from "node:test";
import assert from "node:assert/strict";

import { parseOngkirNilai, validateCreate, validateUpdate } from "@/lib/ongkir-service";

/**
 * Unit test validasi murni ongkir — mengunci perbaikan: `ongkir: null` tidak
 * lagi diterima sebagai 0 (Number(null) === 0), harus 422 "Ongkir wajib angka >= 0."
 */

const dasar = { kode: "ONG001", kecamatan: "Sukamaju", ongkir: 15000 };

test("parseOngkirNilai: number dan string numerik diterima, null/undefined ditolak", () => {
  assert.equal(parseOngkirNilai(15000), 15000);
  assert.equal(parseOngkirNilai(0), 0);
  assert.equal(parseOngkirNilai("15000"), 15000);
  assert.equal(parseOngkirNilai(null), NaN);
  assert.equal(parseOngkirNilai(undefined), NaN);
  assert.equal(parseOngkirNilai(""), NaN);
  assert.equal(parseOngkirNilai("   "), NaN);
  assert.equal(parseOngkirNilai("abc"), NaN);
  assert.equal(parseOngkirNilai({}), NaN);
});

test("validateCreate ongkir: null/undefined/tak ada ditolak (pesan literal)", () => {
  for (const ongkir of [null, undefined, "", "abc", -1]) {
    const hasil = validateCreate({ ...dasar, ongkir });
    assert.equal(hasil.ok, false, `ongkir=${JSON.stringify(ongkir)} harus ditolak`);
    assert.equal(hasil.details?.ongkir, "Ongkir wajib angka >= 0.");
  }
});

test("validateCreate ongkir: 0 dan string numerik sah", () => {
  assert.equal(validateCreate({ ...dasar, ongkir: 0 }).ok, true);
  const stringNumerik = validateCreate({ ...dasar, ongkir: "20000" });
  assert.equal(stringNumerik.ok, true);
  assert.equal(stringNumerik.data?.ongkir, 20000);
});

test("validateUpdate ongkir: null ditolak, nilai sah diterima", () => {
  const salah = validateUpdate({ ongkir: null });
  assert.equal(salah.ok, false);
  assert.equal(salah.details?.ongkir, "Ongkir wajib angka >= 0.");
  const benar = validateUpdate({ ongkir: "25000" });
  assert.equal(benar.ok, true);
  assert.equal(benar.data?.ongkir, 25000);
  // ongkir tidak dikirim → tidak divalidasi (update parsial).
  assert.equal(validateUpdate({ kecamatan: "Mekarjaya" }).ok, true);
});

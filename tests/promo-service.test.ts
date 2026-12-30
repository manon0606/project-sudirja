import { test } from "node:test";
import assert from "node:assert/strict";

import { cekUrutanTanggal, validate } from "@/lib/promo-service";

/**
 * Unit test validasi murni promo — mengunci perbaikan:
 * (1) kode > 50 karakter ditolak dengan pesan khusus, dan
 * (2) tanggal berakhir sebelum tanggal mulai ditolak (validasi silang).
 */

const dasar = {
  kode: "PROMO1",
  nama: "Promo Uji",
  tipe: "Diskon Nominal",
  nilaiDiskon: 5000,
  tanggalMulai: "2026-03-01",
  tanggalBerakhir: "2026-03-31",
  batasKuota: 10,
};

test("validate promo: data sah diterima", () => {
  const hasil = validate(dasar);
  assert.equal(hasil.ok, true);
});

test("validate promo: kode lebih dari 50 karakter ditolak dengan pesan khusus", () => {
  const hasil = validate({ ...dasar, kode: "K".repeat(51) });
  assert.equal(hasil.ok, false);
  assert.equal(hasil.details?.kode, "Kode promo maksimal 50 karakter.");
});

test("validate promo: kode tidak sah tetap memakai pesan lama", () => {
  const hasil = validate({ ...dasar, kode: "a" });
  assert.equal(hasil.ok, false);
  assert.equal(hasil.details?.kode, "Kode 2-50 karakter (huruf, angka, _ atau -).");
});

test("validate promo: tanggal berakhir sebelum mulai ditolak (pesan literal)", () => {
  const hasil = validate({ ...dasar, tanggalMulai: "2026-03-31", tanggalBerakhir: "2026-03-01" });
  assert.equal(hasil.ok, false);
  assert.equal(hasil.details?.tanggalBerakhir, "Tanggal berakhir tidak boleh sebelum tanggal mulai.");
});

test("validate promo: tanggal sama (mulai = berakhir) sah", () => {
  const hasil = validate({ ...dasar, tanggalMulai: "2026-03-10", tanggalBerakhir: "2026-03-10" });
  assert.equal(hasil.ok, true);
});

test("cekUrutanTanggal: kasus sah / terbalik / tidak lengkap", () => {
  assert.equal(cekUrutanTanggal("2026-03-01", "2026-03-31"), null);
  assert.equal(cekUrutanTanggal("2026-03-31", "2026-03-01"), "Tanggal berakhir tidak boleh sebelum tanggal mulai.");
  assert.equal(cekUrutanTanggal("2026-03-31", undefined), null, "tanpa tanggal berakhir → tidak bisa dibandingkan");
  assert.equal(cekUrutanTanggal("bukan-tanggal", "2026-03-01"), null, "tanggal tak terparse tidak memicu pesan urutan");
});

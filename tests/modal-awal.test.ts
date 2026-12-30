import { test } from "node:test";
import assert from "node:assert/strict";

import {
  PESAN_JUMLAH_INVALID,
  PESAN_KETERANGAN_PANJANG,
  PESAN_TANGGAL_INVALID,
  hitungTotalModalAwal,
  isValidTanggalModalAwal,
  tanggalYmd,
  validateModalAwal,
} from "@/lib/modal-awal-service";

const INPUT_VALID = {
  tanggal: "2026-12-19",
  jumlah: 5000000,
  keterangan: "Setoran modal awal pembukaan toko",
};

// ---------------------------------------------------------------------------
// 1. Validasi tanggal
// ---------------------------------------------------------------------------

test("validasi: tanggal wajib YYYY-MM-DD kalender valid (pesan literal)", () => {
  for (const tanggal of ["", "   ", "19-12-2026", "2026/12/19", "2026-12-19T00:00:00Z", "20261219", undefined, null, 20261219]) {
    const hasil = validateModalAwal({ ...INPUT_VALID, tanggal });
    assert.equal(hasil.ok, false, `tanggal ${String(tanggal)} harus ditolak`);
    assert.equal(hasil.message, PESAN_TANGGAL_INVALID);
    assert.equal(hasil.details?.tanggal, PESAN_TANGGAL_INVALID);
  }
});

test("validasi: tanggal kalender tidak valid ditolak", () => {
  for (const tanggal of ["2026-02-30", "2026-13-01", "2026-00-10", "2026-04-31"]) {
    assert.equal(isValidTanggalModalAwal(tanggal), false, `${tanggal} bukan tanggal kalender valid`);
    const hasil = validateModalAwal({ ...INPUT_VALID, tanggal });
    assert.equal(hasil.ok, false);
    assert.equal(hasil.message, PESAN_TANGGAL_INVALID);
  }
  // Tanggal valid (termasuk kabisat) diterima.
  assert.equal(isValidTanggalModalAwal("2026-12-19"), true);
  assert.equal(isValidTanggalModalAwal("2028-02-29"), true);
});

// ---------------------------------------------------------------------------
// 2. Validasi jumlah
// ---------------------------------------------------------------------------

test("validasi: jumlah wajib angka > 0 (pesan literal)", () => {
  for (const jumlah of [0, -1, -500000, Number.NaN, "abc", "", null, undefined, {}, []]) {
    const hasil = validateModalAwal({ ...INPUT_VALID, jumlah });
    assert.equal(hasil.ok, false, `jumlah ${String(jumlah)} harus ditolak`);
    assert.equal(hasil.message, PESAN_JUMLAH_INVALID);
    assert.equal(hasil.details?.jumlah, PESAN_JUMLAH_INVALID);
  }
});

test("validasi: jumlah desimal dan string numerik diterima, dibulatkan 2 desimal", () => {
  const desimal = validateModalAwal({ ...INPUT_VALID, jumlah: 1234.567 });
  assert.equal(desimal.ok, true);
  assert.equal(desimal.data?.jumlah, 1234.57);

  const dariString = validateModalAwal({ ...INPUT_VALID, jumlah: "750000.5" });
  assert.equal(dariString.ok, true);
  assert.equal(dariString.data?.jumlah, 750000.5);
});

test("validasi: jumlah melebihi kapasitas DECIMAL(14,2) ditolak", () => {
  const hasil = validateModalAwal({ ...INPUT_VALID, jumlah: 1000000000000 });
  assert.equal(hasil.ok, false);
  assert.equal(hasil.message, PESAN_JUMLAH_INVALID);
});

// ---------------------------------------------------------------------------
// 3. Validasi keterangan
// ---------------------------------------------------------------------------

test("validasi: keterangan opsional, maks 255 karakter (pesan literal)", () => {
  const tanpaKeterangan = validateModalAwal({ tanggal: "2026-12-19", jumlah: 1000 });
  assert.equal(tanpaKeterangan.ok, true);
  assert.equal(tanpaKeterangan.data?.keterangan, null);

  const kosong = validateModalAwal({ ...INPUT_VALID, keterangan: "   " });
  assert.equal(kosong.ok, true);
  assert.equal(kosong.data?.keterangan, null);

  const pas255 = validateModalAwal({ ...INPUT_VALID, keterangan: "x".repeat(255) });
  assert.equal(pas255.ok, true);
  assert.equal(pas255.data?.keterangan?.length, 255);

  const lewat255 = validateModalAwal({ ...INPUT_VALID, keterangan: "x".repeat(256) });
  assert.equal(lewat255.ok, false);
  assert.equal(lewat255.message, PESAN_KETERANGAN_PANJANG);
  assert.equal(lewat255.details?.keterangan, PESAN_KETERANGAN_PANJANG);

  const bukanString = validateModalAwal({ ...INPUT_VALID, keterangan: 123 });
  assert.equal(bukanString.ok, false);
  assert.equal(bukanString.details?.keterangan, PESAN_KETERANGAN_PANJANG);
});

test("validasi: input sah diterima dan dinormalisasi (trim keterangan)", () => {
  const hasil = validateModalAwal({ ...INPUT_VALID, keterangan: "  Setoran tambahan  " });
  assert.equal(hasil.ok, true);
  assert.deepEqual(hasil.data, { tanggal: "2026-12-19", jumlah: 5000000, keterangan: "Setoran tambahan" });
});

// ---------------------------------------------------------------------------
// 4. hitungTotalModalAwal & tanggalYmd
// ---------------------------------------------------------------------------

test("hitungTotalModalAwal menjumlahkan banyak entri dan list kosong", () => {
  assert.equal(hitungTotalModalAwal([]), 0);
  assert.equal(hitungTotalModalAwal([{ jumlah: 1000 }, { jumlah: 2500.5 }, { jumlah: 500 }]), 4000.5);
  // Nilai non-finite tidak ikut merusak total.
  assert.equal(hitungTotalModalAwal([{ jumlah: 1000 }, { jumlah: Number.NaN }]), 1000);
});

test("tanggalYmd mengubah kolom DATE ke 'YYYY-MM-DD' tanpa geser hari", () => {
  // mysql2 (timezone "Z") mengembalikan DATE sebagai Date tengah malam UTC.
  assert.equal(tanggalYmd(new Date("2026-12-19T00:00:00.000Z")), "2026-12-19");
  assert.equal(tanggalYmd(new Date("2026-01-01T00:00:00.000Z")), "2026-01-01");
  assert.equal(tanggalYmd("2026-12-19"), "2026-12-19");
});

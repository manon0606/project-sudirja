import { test } from "node:test";
import assert from "node:assert/strict";

import {
  dateCodeTarik,
  formatNoTarik,
  hitungTotal,
  noTarikBerikutnya,
  tanggalWibKeUtc,
  validateTarikTunai,
} from "@/lib/tarik-tunai-service";

/** Body create yang sah — timpa field untuk tiap skenario validasi. */
function inputSah(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    tanggal: "2026-06-15",
    waktu: "17:10",
    kategori: "Setoran Bank",
    sumberKas: "Kas Utama",
    referensi: "DEP-BCA-150626",
    keterangan: "Setoran hasil penjualan shift pagi dan siang.",
    rincian: [
      { jumlah: 4500000, keterangan: "Setoran hasil penjualan tunai" },
      { jumlah: 750000, keterangan: "Setoran pembayaran piutang pelanggan" },
    ],
    ...overrides,
  };
}

test("validasi: tanggal dan waktu penarikan wajib diisi (pesan persis desain)", () => {
  const tanpaTanggal = validateTarikTunai(inputSah({ tanggal: "" }));
  assert.equal(tanpaTanggal.ok, false);
  assert.equal(tanpaTanggal.message, "Tanggal dan waktu penarikan wajib diisi.");

  const tanpaWaktu = validateTarikTunai(inputSah({ waktu: "" }));
  assert.equal(tanpaWaktu.ok, false);
  assert.equal(tanpaWaktu.message, "Tanggal dan waktu penarikan wajib diisi.");

  const formatSalah = validateTarikTunai(inputSah({ tanggal: "15-06-2026" }));
  assert.equal(formatSalah.ok, false);
  assert.equal(formatSalah.message, "Tanggal dan waktu penarikan wajib diisi.");
});

test("validasi: setiap rincian wajib bernominal > 0 dan berketerangan (pesan persis desain)", () => {
  const nol = validateTarikTunai(inputSah({ rincian: [{ jumlah: 0, keterangan: "Setoran tunai" }] }));
  assert.equal(nol.ok, false);
  assert.equal(nol.message, "Setiap rincian wajib memiliki nominal lebih dari 0 dan keterangan.");

  const minus = validateTarikTunai(inputSah({ rincian: [{ jumlah: -1000, keterangan: "Setoran tunai" }] }));
  assert.equal(minus.message, "Setiap rincian wajib memiliki nominal lebih dari 0 dan keterangan.");

  const tanpaKeterangan = validateTarikTunai(inputSah({ rincian: [{ jumlah: 250000, keterangan: "   " }] }));
  assert.equal(tanpaKeterangan.ok, false);
  assert.equal(tanpaKeterangan.message, "Setiap rincian wajib memiliki nominal lebih dari 0 dan keterangan.");

  // Satu rincian tidak valid di antara yang valid → tetap ditolak.
  const sebagian = validateTarikTunai(inputSah({
    rincian: [
      { jumlah: 100000, keterangan: "Sah" },
      { jumlah: 50000, keterangan: "" },
    ],
  }));
  assert.equal(sebagian.ok, false);
  assert.equal(sebagian.message, "Setiap rincian wajib memiliki nominal lebih dari 0 dan keterangan.");
});

test("validasi: keterangan umum wajib diisi (pesan persis desain)", () => {
  const kosong = validateTarikTunai(inputSah({ keterangan: "   " }));
  assert.equal(kosong.ok, false);
  assert.equal(kosong.message, "Keterangan umum wajib diisi.");
});

test("validasi: minimal satu rincian", () => {
  const tanpaRincian = validateTarikTunai(inputSah({ rincian: [] }));
  assert.equal(tanpaRincian.ok, false);
  assert.match(tanpaRincian.message ?? "", /rincian/i);

  const rincianHilang = validateTarikTunai(inputSah({ rincian: undefined }));
  assert.equal(rincianHilang.ok, false);
});

test("validasi: data sah diterima dan ternormalisasi", () => {
  const res = validateTarikTunai(inputSah({ referensi: "   " }));
  assert.equal(res.ok, true);
  assert.equal(res.data?.tanggal, "2026-06-15");
  assert.equal(res.data?.waktu, "17:10");
  assert.equal(res.data?.kategori, "Setoran Bank");
  assert.equal(res.data?.sumberKas, "Kas Utama");
  assert.equal(res.data?.referensi, null);
  assert.equal(res.data?.keterangan, "Setoran hasil penjualan shift pagi dan siang.");
  assert.equal(res.data?.rincian.length, 2);
  assert.equal(hitungTotal(res.data?.rincian ?? []), 5250000);
});

test("hitungTotal menjumlahkan banyak rincian", () => {
  assert.equal(hitungTotal([{ jumlah: 4500000 }, { jumlah: 750000 }]), 5250000);
  assert.equal(hitungTotal([{ jumlah: 500000 }]), 500000);
  assert.equal(hitungTotal([]), 0);
  assert.equal(
    hitungTotal([{ jumlah: 275000 }, { jumlah: 200000 }, { jumlah: 125000.5 }]),
    600000.5,
  );
});

test("nomor tarik berformat TT-YYYYMMDD-NNN dan urut per hari", () => {
  const dateCode = dateCodeTarik("2026-06-15");
  assert.equal(dateCode, "20260615");

  // Format dasar + padding urutan 3 digit.
  assert.equal(formatNoTarik(dateCode, 1), "TT-20260615-001");
  assert.match(formatNoTarik(dateCode, 7), /^TT-20260615-\d{3}$/);

  // Hari itu belum ada nomor → 001; sudah ada 4 → 005 (pola MAX+1).
  assert.equal(noTarikBerikutnya(dateCode, 0), "TT-20260615-001");
  assert.equal(noTarikBerikutnya(dateCode, 4), "TT-20260615-005");

  // Hari berikutnya mulai 001 lagi (penomoran di-scope per hari).
  const besok = dateCodeTarik("2026-06-16");
  assert.equal(besok, "20260616");
  assert.equal(noTarikBerikutnya(besok, 0), "TT-20260616-001");
  assert.equal(noTarikBerikutnya(besok, 0), formatNoTarik(besok, 1));
});

test("input tanggal/waktu WIB dikonversi ke UTC", () => {
  const utc = tanggalWibKeUtc("2026-06-15", "17:10");
  assert.equal(utc.toISOString(), "2026-06-15T10:10:00.000Z");
});

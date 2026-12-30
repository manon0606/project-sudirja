import { test } from "node:test";
import assert from "node:assert/strict";

import {
  hitungJatuhTempo,
  hitungPosisiHutang,
  hitungSisaHutang,
  hitungStatusHutang,
  validateBayarPembelian,
} from "@/lib/pembelian-service";

// ---------------------------------------------------------------------------
// (1) Pemetaan periode kredit → jatuh tempo
// ---------------------------------------------------------------------------

test("periode kredit memetakan tanggal pembelian ke jatuh tempo yang tepat", () => {
  assert.equal(hitungJatuhTempo("2026-01-15", "Bayar Bulan Depan"), "2026-02-15");
  assert.equal(hitungJatuhTempo("2026-01-15", "Cicil 3 Bulan"), "2026-04-15");
  assert.equal(hitungJatuhTempo("2026-01-15", "Cicil 6 Bulan"), "2026-07-15");
  assert.equal(hitungJatuhTempo("2026-01-15", "Cicil 12 Bulan"), "2027-01-15");
});

test("penambahan bulan melewati akhir tahun mengganti tahun dengan benar", () => {
  // Nov + 1 bulan → Des tahun sama.
  assert.equal(hitungJatuhTempo("2026-11-20", "Bayar Bulan Depan"), "2026-12-20");
  // Nov + 3 bulan → Feb tahun berikutnya.
  assert.equal(hitungJatuhTempo("2026-11-20", "Cicil 3 Bulan"), "2027-02-20");
  // Des + 6 bulan → Jun tahun berikutnya.
  assert.equal(hitungJatuhTempo("2026-12-05", "Cicil 6 Bulan"), "2027-06-05");
  // Des + 12 bulan → Des tahun berikutnya.
  assert.equal(hitungJatuhTempo("2026-12-31", "Cicil 12 Bulan"), "2027-12-31");
});

test("tanggal 29-31 dipatok ke hari terakhir bulan target", () => {
  // 31 Jan + 1 bulan → 28 Feb 2026 (2026 bukan tahun kabisat).
  assert.equal(hitungJatuhTempo("2026-01-31", "Bayar Bulan Depan"), "2026-02-28");
  // 29 Jan + 1 bulan pada tahun kabisat → 29 Feb 2028.
  assert.equal(hitungJatuhTempo("2028-01-29", "Bayar Bulan Depan"), "2028-02-29");
});

test("periode kredit di luar 4 label resmi menghasilkan null", () => {
  assert.equal(hitungJatuhTempo("2026-01-15", "Cicil 2 Bulan"), null);
  assert.equal(hitungJatuhTempo("2026-01-15", ""), null);
  assert.equal(hitungJatuhTempo("2026-01-15", null), null);
  assert.equal(hitungJatuhTempo("tanggal-ngawur", "Bayar Bulan Depan"), null);
});

// ---------------------------------------------------------------------------
// (2) Validasi pembayaran angsuran (bayarPembelian)
// ---------------------------------------------------------------------------

const ctxKredit = { metodeBayar: "Kredit", sisaHutang: 100_000, dicatatOleh: "Admin" };

test("bayarPembelian menolak pembayaran untuk pembelian Tunai", () => {
  const hasil = validateBayarPembelian(
    { jumlah: 50_000 },
    { metodeBayar: "Tunai", sisaHutang: 100_000, dicatatOleh: "Admin" },
  );
  assert.equal(hasil.ok, false);
  assert.match(hasil.message ?? "", /Kredit/);
});

test("bayarPembelian menolak jumlah 0 dan negatif", () => {
  for (const jumlah of [0, -1, -100_000]) {
    const hasil = validateBayarPembelian({ jumlah }, ctxKredit);
    assert.equal(hasil.ok, false, `jumlah ${jumlah} harus ditolak`);
    assert.ok(hasil.details?.jumlah, "ada pesan kesalahan untuk jumlah");
  }
});

test("bayarPembelian menolak jumlah yang melebihi sisa hutang", () => {
  const hasil = validateBayarPembelian({ jumlah: 100_001 }, ctxKredit);
  assert.equal(hasil.ok, false);
  assert.match(hasil.details?.jumlah ?? "", /melebihi sisa/);

  // Pas dengan sisa masih diterima.
  const pas = validateBayarPembelian({ jumlah: 100_000 }, ctxKredit);
  assert.equal(pas.ok, true);
});

test("bayarPembelian menerima input valid dan menormalkan catatan/pencatat", () => {
  const hasil = validateBayarPembelian(
    { jumlah: 25_000, catatan: "  Angsuran pertama  " },
    ctxKredit,
  );
  assert.equal(hasil.ok, true);
  assert.equal(hasil.data?.jumlah, 25_000);
  assert.equal(hasil.data?.catatan, "Angsuran pertama");
  assert.equal(hasil.data?.dicatatOleh, "Admin");
});

test("bayarPembelian menolak input tanpa pencatat", () => {
  const hasil = validateBayarPembelian({ jumlah: 25_000 }, { metodeBayar: "Kredit", sisaHutang: 100_000 });
  assert.equal(hasil.ok, false);
  assert.ok(hasil.details?.dicatatOleh);
});

// ---------------------------------------------------------------------------
// (3) Perhitungan sisa hutang & status hutang
// ---------------------------------------------------------------------------

test("sisa hutang = grand total dikurangi total dibayar", () => {
  assert.equal(hitungSisaHutang(1_000_000, 250_000), 750_000);
  assert.equal(hitungSisaHutang(1_000_000, 0), 1_000_000);
  assert.equal(hitungSisaHutang(1_000_000, 1_000_000), 0);
});

test("status hutang lunas bila sisa <= 0, selain itu belum lunas", () => {
  assert.equal(hitungStatusHutang(hitungSisaHutang(1_000_000, 1_000_000)), "Lunas");
  assert.equal(hitungStatusHutang(0), "Lunas");
  // Kelebihan bayar (defensif) tetap dihitung lunas.
  assert.equal(hitungStatusHutang(hitungSisaHutang(1_000_000, 1_200_000)), "Lunas");
  assert.equal(hitungStatusHutang(hitungSisaHutang(1_000_000, 999_999.99)), "Belum Lunas");
});

test("pembelian Tunai lunas sejak awal (sisa 0, dibayar = grand total)", () => {
  const posisi = hitungPosisiHutang("Tunai", 2_350_000, 0);
  assert.equal(posisi.totalDibayar, 2_350_000);
  assert.equal(posisi.sisaHutang, 0);
  assert.equal(posisi.statusHutang, "Lunas");
});

test("pembelian Kredit memakai agregat pembelian_bayar", () => {
  const belumBayar = hitungPosisiHutang("Kredit", 2_350_000, 0);
  assert.equal(belumBayar.totalDibayar, 0);
  assert.equal(belumBayar.sisaHutang, 2_350_000);
  assert.equal(belumBayar.statusHutang, "Belum Lunas");

  const sebagian = hitungPosisiHutang("Kredit", 2_350_000, 700_000);
  assert.equal(sebagian.sisaHutang, 1_650_000);
  assert.equal(sebagian.statusHutang, "Belum Lunas");

  const lunas = hitungPosisiHutang("Kredit", 2_350_000, 2_350_000);
  assert.equal(lunas.sisaHutang, 0);
  assert.equal(lunas.statusHutang, "Lunas");
});

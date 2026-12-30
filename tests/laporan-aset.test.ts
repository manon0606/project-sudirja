import { test } from "node:test";
import assert from "node:assert/strict";

import {
  hitungAset,
  hitungGrandTotalPembelian,
  hitungPosisiAset,
  hitungSisaHutangPiutang,
} from "@/lib/laporan-service";

// ---------------------------------------------------------------------------
// 1. hitungAset — positif / nol / negatif / pembulatan
// ---------------------------------------------------------------------------

test("hitungAset: modal + pemasukan − pengeluaran (positif)", () => {
  assert.equal(
    hitungAset({ modalAwal: 5_000_000, pemasukanKumulatif: 20_000_000, pengeluaranKumulatif: 8_000_000 }),
    17_000_000,
  );
});

test("hitungAset: nol (semua kosong dan pemasukan = pengeluaran + modal)", () => {
  assert.equal(hitungAset({ modalAwal: 0, pemasukanKumulatif: 0, pengeluaranKumulatif: 0 }), 0);
  assert.equal(
    hitungAset({ modalAwal: 1_000_000, pemasukanKumulatif: 2_000_000, pengeluaranKumulatif: 3_000_000 }),
    0,
  );
});

test("hitungAset: negatif saat pengeluaran melebihi modal + pemasukan", () => {
  assert.equal(
    hitungAset({ modalAwal: 1_000_000, pemasukanKumulatif: 2_000_000, pengeluaranKumulatif: 5_000_000 }),
    -2_000_000,
  );
});

test("hitungAset: pembulatan dua desimal", () => {
  assert.equal(hitungAset({ modalAwal: 100.005, pemasukanKumulatif: 0, pengeluaranKumulatif: 0 }), 100.01);
  assert.equal(hitungAset({ modalAwal: 0, pemasukanKumulatif: 10.126, pengeluaranKumulatif: 0 }), 10.13);
});

// ---------------------------------------------------------------------------
// 2. Anti double counting — hutang/piutang TIDAK mengubah aset
// ---------------------------------------------------------------------------

test("pembelian kredit 1.000.000 sudah masuk pengeluaran → aset tidak dikurangi hutang lagi", () => {
  // Pembelian kredit 1.000.000 sudah tercatat penuh pada pengeluaranKumulatif
  // (pos Pembelian laporan). Hutang yang sama tidak boleh mengurangi aset lagi.
  const posisi = hitungPosisiAset({
    modalAwal: 5_000_000,
    pemasukanKumulatif: 20_000_000,
    pengeluaranKumulatif: 8_000_000,
    hutang: [{ sisaHutang: 1_000_000 }],
    piutang: [],
  });
  assert.equal(posisi.aset, 17_000_000, "aset = 5jt + 20jt − 8jt, bukan dikurangi hutang 1jt");
  assert.equal(posisi.totalHutang, 1_000_000, "hutang tetap ditampilkan sebagai informasi posisi");
});

test("penjualan kredit sudah masuk pemasukan → aset tidak ditambah piutang lagi", () => {
  const posisi = hitungPosisiAset({
    modalAwal: 5_000_000,
    pemasukanKumulatif: 20_000_000,
    pengeluaranKumulatif: 8_000_000,
    hutang: [],
    piutang: [{ sisaPiutang: 500_000 }],
  });
  assert.equal(posisi.aset, 17_000_000, "piutang tidak menambah aset");
  assert.equal(posisi.totalPiutang, 500_000);
});

test("hitungPosisiAset: baris summary lengkap dengan hutang + piutang sekaligus", () => {
  const posisi = hitungPosisiAset({
    modalAwal: 5_000_000,
    pemasukanKumulatif: 20_000_000,
    pengeluaranKumulatif: 8_000_000,
    hutang: [{ sisaHutang: 1_000_000 }, { sisaHutang: 250_000 }],
    piutang: [{ sisaPiutang: 500_000 }, { sisaPiutang: 100_000 }],
  });
  assert.deepEqual(posisi, {
    totalModalAwal: 5_000_000,
    totalPemasukanKumulatif: 20_000_000,
    totalPengeluaranKumulatif: 8_000_000,
    aset: 17_000_000,
    totalHutang: 1_250_000,
    totalPiutang: 600_000,
  });
});

test("hitungPosisiAset: tanpa baris hutang/piutang → total 0 dan aset utuh", () => {
  const posisi = hitungPosisiAset({
    modalAwal: 2_000_000,
    pemasukanKumulatif: 3_000_000,
    pengeluaranKumulatif: 1_500_000,
    hutang: [],
    piutang: [],
  });
  assert.equal(posisi.aset, 3_500_000);
  assert.equal(posisi.totalHutang, 0);
  assert.equal(posisi.totalPiutang, 0);
});

// ---------------------------------------------------------------------------
// 3. Sisa hutang/piutang dari agregat + grand total pembelian
// ---------------------------------------------------------------------------

test("hitungSisaHutangPiutang: total − dibayar, termasuk lunas dan lebih bayar", () => {
  assert.equal(hitungSisaHutangPiutang(2_000_000, 500_000), 1_500_000);
  assert.equal(hitungSisaHutangPiutang(2_000_000, 2_000_000), 0, "lunas → sisa 0 (tidak tampil sebagai hutang)");
  assert.equal(hitungSisaHutangPiutang(2_000_000, 2_500_000), -500_000, "lebih bayar → negatif (tidak tampil)");
  assert.equal(hitungSisaHutangPiutang(0, 0), 0);
  assert.equal(hitungSisaHutangPiutang(100.006, 0), 100.01, "pembulatan dua desimal");
});

test("hitungGrandTotalPembelian: subtotal + biaya repack + PPN (definisi sama dgn layar Hutang)", () => {
  assert.equal(hitungGrandTotalPembelian({ subtotal: 1_000_000, biayaRepack: 100_000, ppn: 11 }), 1_221_000);
  assert.equal(hitungGrandTotalPembelian({ subtotal: 1_000_000, biayaRepack: 0, ppn: 0 }), 1_000_000);
  assert.equal(hitungGrandTotalPembelian({ subtotal: 250_000, biayaRepack: 50_000, ppn: 0 }), 300_000);
});

test("skenario utuh: pembelian kredit 1.000.000 belum dibayar → sisa 1.000.000 masuk totalHutang", () => {
  const grandTotal = hitungGrandTotalPembelian({ subtotal: 1_000_000, biayaRepack: 0, ppn: 0 });
  const sisaHutang = hitungSisaHutangPiutang(grandTotal, 0);
  assert.equal(sisaHutang, 1_000_000);

  // Pembayaran angsuran sebagian mengurangi sisa, tidak pernah menambah aset.
  const sisaSebagian = hitungSisaHutangPiutang(grandTotal, 400_000);
  assert.equal(sisaSebagian, 600_000);
  const sisaLunas = hitungSisaHutangPiutang(grandTotal, 1_000_000);
  assert.equal(sisaLunas, 0);

  const posisi = hitungPosisiAset({
    modalAwal: 5_000_000,
    pemasukanKumulatif: 20_000_000,
    pengeluaranKumulatif: 8_000_000, // sudah memuat pembelian kredit 1.000.000
    hutang: [{ sisaHutang }],
    piutang: [],
  });
  assert.equal(posisi.totalHutang, 1_000_000);
  assert.equal(posisi.aset, 17_000_000, "aset tidak berubah oleh besar/kecilnya sisa hutang");
});

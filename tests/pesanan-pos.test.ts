import { test } from "node:test";
import assert from "node:assert/strict";

import { angkaDari, jepitDiskon, keputusanNomorPesanan } from "@/lib/pesanan-service";

/**
 * Unit test helper murni POS (tanpa DB) — dasar kontrak:
 * diskon eksplisit dari perangkat POS dan idempotensi berbasis `localId`.
 */

test("angkaDari menerima number & string numerik, menolak selainnya", () => {
  assert.equal(angkaDari(2000), 2000);
  assert.equal(angkaDari("2000"), 2000);
  assert.equal(angkaDari(" 1500.5 "), 1500.5);
  assert.equal(angkaDari(0), 0);
  assert.equal(angkaDari("0"), 0);
  assert.equal(angkaDari(null), null);
  assert.equal(angkaDari(undefined), null);
  assert.equal(angkaDari(""), null);
  assert.equal(angkaDari("   "), null);
  assert.equal(angkaDari("abc"), null);
  assert.equal(angkaDari(NaN), null);
  assert.equal(angkaDari(Infinity), null);
  assert.equal(angkaDari({}), null);
});

test("jepitDiskon membulatkan 2 desimal & menjepit 0..subtotal", () => {
  assert.equal(jepitDiskon(5000, 20000), 5000);
  assert.equal(jepitDiskon(5000.129, 20000), 5000.13);
  assert.equal(jepitDiskon(-100, 20000), 0, "diskon negatif dijepit ke 0");
  assert.equal(jepitDiskon(99999, 20000), 20000, "diskon melebihi subtotal dijepit");
  assert.equal(jepitDiskon(5000, 0), 0, "subtotal 0 → diskon 0");
});

const tidakAda = { cocokLocalId: false, adaNoPesanan: false, localIdBaris: null };

test("keputusanNomorPesanan: localId cocok → duplikat (dicek lebih dulu)", () => {
  assert.equal(
    keputusanNomorPesanan({ noPesanan: "ORD-1", localId: "L1" }, { cocokLocalId: true, adaNoPesanan: true, localIdBaris: "L1" }),
    "duplikat",
  );
  // localId cocok menang meski noPesanan bentrok dengan baris lain.
  assert.equal(
    keputusanNomorPesanan({ noPesanan: "ORD-1", localId: "L1" }, { cocokLocalId: true, adaNoPesanan: true, localIdBaris: "L2" }),
    "duplikat",
  );
});

test("keputusanNomorPesanan: noPesanan baru → pakai nomor dari perangkat", () => {
  assert.equal(
    keputusanNomorPesanan({ noPesanan: "ORD-BARU", localId: "L1" }, tidakAda),
    "no_pesanan_sendiri",
  );
  assert.equal(
    keputusanNomorPesanan({ noPesanan: null, localId: "L1" }, tidakAda),
    "no_pesanan_sendiri",
  );
});

test("keputusanNomorPesanan: payload lama tanpa localId tetap dedupe by noPesanan", () => {
  assert.equal(
    keputusanNomorPesanan({ noPesanan: "ORD-1", localId: null }, { cocokLocalId: false, adaNoPesanan: true, localIdBaris: null }),
    "duplikat",
    "perilaku lama tidak berubah",
  );
});

test("keputusanNomorPesanan: noPesanan bentrok tapi localId berbeda → nomor_baru (penjualan tidak dibuang)", () => {
  // Baris yang ada milik localId lain → transaksi berbeda dari perangkat lain.
  assert.equal(
    keputusanNomorPesanan({ noPesanan: "ORD-1", localId: "L2" }, { cocokLocalId: false, adaNoPesanan: true, localIdBaris: "L1" }),
    "nomor_baru",
  );
  // Baris lama tanpa localId, payload baru bawa localId → juga transaksi lain.
  assert.equal(
    keputusanNomorPesanan({ noPesanan: "ORD-1", localId: "L2" }, { cocokLocalId: false, adaNoPesanan: true, localIdBaris: null }),
    "nomor_baru",
  );
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { hitungRetur } from "@/lib/retur-calculation";
import { alokasiRetur } from "@/lib/penjualan-stok";

const awal = { qty: {}, nilai: 0, refund: 0, terbayar: 100 };
const items = [{ id: 1, qty: 3, harga: 50 }];

test("retur bertahap dengan pembulatan sen tepat sebesar total setelah diskon", () => {
  const satu = { id: 1, qty: 1 };
  const hasil = hitungRetur(100, items, awal, [satu, satu, satu]);
  assert.deepEqual(hasil.subtotal, [33.33, 33.34, 33.33]);
  assert.equal(hasil.totalRefund, 100);
  assert.equal(hasil.lengkap, true);
  assert.equal(hitungRetur(0, items, awal, [satu]).totalRefund, 0);
});

test("retur lama dan pembayaran parsial membatasi pengembalian dana", () => {
  const lama = { qty: { 1: 1 }, nilai: 50, refund: 25, terbayar: 40 };
  const hasil = hitungRetur(100, items, lama, [{ id: 1, qty: 2 }]);
  assert.equal(hasil.nilai, 50);
  assert.equal(hasil.totalRefund, 15);
});

test("alokasi lintas satuan dipulihkan sekali, selisih offline tidak menambah stok", () => {
  const raw = JSON.stringify([{ satuanId: 2, qty: 1 }, { satuanId: 3, qty: 2 }]);
  assert.deepEqual(alokasiRetur(raw, 0, 2), [{ satuanId: 2, qty: 1 }, { satuanId: 3, qty: 1 }]);
  assert.deepEqual(alokasiRetur(raw, 2, 3), [{ satuanId: 3, qty: 1 }]);
  assert.deepEqual(alokasiRetur("[]", 0, 1), []);
});

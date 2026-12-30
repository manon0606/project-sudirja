import { test } from "node:test";
import assert from "node:assert/strict";

import { isDuplikat, kunciDuplikat, layakRetry } from "@/lib/products-service";

/**
 * Unit test murni untuk deteksi bentrok kode (SAT-/MRK-/KAT-) — penentu retry
 * vs lempar (duplikat NAMA tidak boleh di-retry; dulu semua ER_DUP_ENTRY dijawab
 * "Nama satuan sudah ada." padahal yang bentrok kode).
 */

test("isDuplikat mengenali ER_DUP_ENTRY saja", () => {
  assert.equal(isDuplikat({ code: "ER_DUP_ENTRY" }), true);
  assert.equal(isDuplikat({ code: "ER_LOCK_DEADLOCK" }), false);
  assert.equal(isDuplikat(new Error("apa pun")), false);
  assert.equal(isDuplikat(null), false);
});

test("kunciDuplikat mengekstrak nama kunci unik dari pesan MySQL", () => {
  assert.equal(kunciDuplikat({ sqlMessage: "Duplicate entry 'SAT-001' for key 'satuan.uq_satuan_kode'" }), "satuan.uq_satuan_kode");
  assert.equal(kunciDuplikat({ message: "Duplicate entry 'X' for key 'uq_satuan_nama'" }), "uq_satuan_nama");
  assert.equal(kunciDuplikat({ sqlMessage: "error lain" }), "");
});

test("layakRetry: bentrok KODE & deadlock di-retry; duplikat NAMA tidak", () => {
  // Bentrok kode → retry.
  assert.equal(layakRetry({ code: "ER_DUP_ENTRY", sqlMessage: "Duplicate entry 'SAT-001' for key 'satuan.uq_satuan_kode'" }), true);
  assert.equal(layakRetry({ code: "ER_DUP_ENTRY", sqlMessage: "Duplicate entry 'KON-1' for key 'uq_konsinyasi_no'" }), true);
  // Deadlock → retry (transaksi sudah rollback, aman diulang).
  assert.equal(layakRetry({ code: "ER_LOCK_DEADLOCK", sqlMessage: "Deadlock found when trying to get lock" }), true);
  // Duplikat NAMA → JANGAN retry (biar 409 DUPLICATE_NAME yang jujur).
  assert.equal(layakRetry({ code: "ER_DUP_ENTRY", sqlMessage: "Duplicate entry 'Pcs' for key 'satuan.uq_satuan_nama'" }), false);
  // Error lain → jangan retry.
  assert.equal(layakRetry(new Error("SUPPLIER_NOT_FOUND")), false);
});

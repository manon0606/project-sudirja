import assert from "node:assert/strict";
import { test } from "node:test";
import { parseCsv } from "@/lib/csv";
import { hitungTotalPembelian, hitungSisaHutangPiutang } from "@/lib/perhitungan-pembelian";
import { hitungGrandTotalPembelian } from "@/lib/laporan-service";
import { hitungPosisiHutang } from "@/lib/pembelian-service";

test("CSV Excel produk dan stok mempertahankan koma, kutip, baris dalam sel dan kolom kosong", () => {
  assert.deepEqual(parseCsv('\uFEFFSKU,Nama,Catatan\r\n\r\nA,"Kopi, ""A""","a\nb"\r\nB,Teh,'), [
    ["SKU", "Nama", "Catatan"], ["A", 'Kopi, "A"', "a\nb"], ["B", "Teh", ""],
  ]);
  assert.deepEqual(parseCsv(" \n,,"), []);
});

test("PPN atas bahan repack dan pembulatan saldo konsisten pada pembelian, hutang dan laporan", () => {
  const input = { subtotal: 10000.25, biayaRepack: 200.50, ppn: 11 };
  const hasil = hitungTotalPembelian(input);
  assert.deepEqual(hasil, { totalPembelian: 10200.75, totalPpn: 1122.08, grandTotal: 11322.83 });
  assert.equal(hitungGrandTotalPembelian(input), hasil.grandTotal);
  const posisi = hitungPosisiHutang("Kredit", hasil.grandTotal, 11322.82);
  assert.equal(posisi.sisaHutang, 0.01);
  assert.equal(posisi.sisaHutang, hitungSisaHutangPiutang(hasil.grandTotal, 11322.82));
});

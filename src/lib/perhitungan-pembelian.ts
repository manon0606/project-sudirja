import type { PembelianItemDTO } from "@/lib/pembelian-types";

export const round2 = (n: number) => Math.round(n * 100) / 100;

export function hitungTotalPembelian(input: { subtotal: number; biayaRepack: number; ppn: number }) {
  const totalPembelian = round2(input.subtotal + input.biayaRepack);
  const totalPpn = round2((totalPembelian * input.ppn) / 100);
  return { totalPembelian, totalPpn, grandTotal: round2(totalPembelian + totalPpn) };
}

/** Sisa bertanda agar kelebihan pembayaran tetap dapat dibedakan. */
export function hitungSisaHutangPiutang(total: number, totalDibayar: number) {
  return round2(total - totalDibayar);
}

/** Laba estimasi per item (cermin `estimasiLaba` server): pecahan → Σ (jual − alokasi)×qty
 *  (alokasi sudah memuat biaya bahan repack); tanpa pecahan → (jual − beli setelah diskon)×qty
 *  dikurangi biaya bahan repack. */
export function labaItemDto(it: PembelianItemDTO): number {
  const pecahan = Array.isArray(it.pecahan) ? it.pecahan : [];
  if (pecahan.length) {
    return pecahan.reduce((s, p) => s + ((p.hargaJualSatuan ?? 0) - p.hargaBeliAlokasi) * p.qty, 0);
  }
  return (it.hargaJual - it.hargaBeli * (1 - it.diskon / 100)) * it.qty - (it.biayaRepack || 0);
}

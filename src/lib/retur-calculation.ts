import type { PesananAsal, StatusPengiriman } from "./pesanan-types";

export function alasanTundaRetur(asal: PesananAsal, pengiriman: StatusPengiriman | null) {
  return asal === "commerce" && pengiriman !== "Selesai"
    ? "Retur pesanan online hanya dapat diproses setelah pengiriman selesai."
    : null;
}

export interface RiwayatRetur {
  qty: Record<number, number>;
  nilai: number;
  refund: number;
  terbayar: number;
}

type Baris = { id: number; qty: number; harga: number };
const sen = (nilai: number) => Math.round(nilai * 100);

// Selisih pembulatan kumulatif memastikan retur bertahap sama dengan retur penuh.
export function hitungRetur(
  total: number, items: Baris[], riwayat: RiwayatRetur,
  pilihan: { id: number; qty: number }[],
) {
  const bruto = items.reduce((sum, i) => sum + sen(i.harga) * i.qty, 0);
  const bagian = new Map<number, number>();
  let berjalan = 0;
  let sebelumnya = 0;
  for (const i of [...items].sort((a, b) => a.id - b.id)) {
    berjalan += sen(i.harga) * i.qty;
    const kumulatif = bruto ? Math.round(sen(total) * berjalan / bruto) : 0;
    bagian.set(i.id, (kumulatif - sebelumnya) / i.qty);
    sebelumnya = kumulatif;
  }
  const qty = { ...riwayat.qty };
  let sisa = Math.max(0, sen(total) - sen(riwayat.nilai));
  const utang = Math.max(0, sisa - sen(riwayat.terbayar) + sen(riwayat.refund));
  let nilai = 0;
  const subtotal = pilihan.map((i) => {
    const harga = bagian.get(i.id) ?? 0;
    const awal = qty[i.id] ?? 0;
    qty[i.id] = awal + i.qty;
    const neto = Math.min(sisa, Math.round(harga * qty[i.id]) - Math.round(harga * awal));
    sisa -= neto;
    nilai += neto;
    return neto / 100;
  });
  return {
    subtotal, nilai: nilai / 100, totalRefund: Math.max(0, nilai - utang) / 100,
    sisaPiutang: Math.max(0, utang - nilai) / 100,
    lengkap: items.every((i) => qty[i.id] === i.qty),
  };
}

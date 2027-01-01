import type { LaporanSummary } from "@/lib/laporan-types";
import { formatRp } from "@/lib/format-rupiah";

type Metrik = { label: string; nilai: number; warna: string };

// Skala per kelompok. Nilai negatif memanjang ke kiri dari garis nol.
function kelompok(judul: string, data: Metrik[]) {
  const nilai = data.map((item) => item.nilai);
  const min = Math.min(0, ...nilai);
  const rentang = Math.max(0, ...nilai) - min || 1;
  return {
    judul,
    nol: -min / rentang,
    baris: data.map(({ label, nilai, warna }) => ({
      label,
      nominal: formatRp(nilai),
      warna: nilai < 0 ? "#be123c" : warna,
      awal: (Math.min(nilai, 0) - min) / rentang,
      lebar: Math.abs(nilai) / rentang,
    })),
  };
}

export function grafikLaporan(s: LaporanSummary) {
  return [
    kelompok("Kinerja selama periode", [
      { label: "Pemasukan", nilai: s.totalPemasukan, warna: "#15803d" },
      { label: "Pengeluaran", nilai: s.totalPengeluaran, warna: "#c2410c" },
      { label: s.labaBersih < 0 ? "Rugi bersih" : "Laba bersih", nilai: s.labaBersih, warna: "#0f766e" },
    ]),
    kelompok("Posisi akhir periode", [
      { label: "Aset", nilai: s.aset ?? 0, warna: "#0f766e" },
      { label: "Hutang supplier", nilai: s.totalHutang ?? 0, warna: "#c2410c" },
      { label: "Piutang pelanggan", nilai: s.totalPiutang ?? 0, warna: "#0369a1" },
    ]),
  ];
}

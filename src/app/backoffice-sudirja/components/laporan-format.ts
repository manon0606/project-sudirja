import { fmtWib } from "@/lib/date-utils";
import type { LaporanTipe } from "@/lib/laporan-types";

export const GREEN = '#27b446';
export const RED = '#e40b18';
export const INK = '#1a0408';


export { formatRp } from "@/lib/format-rupiah";

/** Teks periode laporan (format desain per tipe). */
export function periodeText(r: { tipe: LaporanTipe; periodeMulai: string; periodeAkhir: string }) {
  if (r.tipe === "daily") return fmtWib(r.periodeMulai, "dd MMMM yyyy");
  if (r.tipe === "monthly") return fmtWib(r.periodeMulai, "MMMM yyyy");
  if (r.tipe === "yearly") return fmtWib(r.periodeMulai, "yyyy");
  return `${fmtWib(r.periodeMulai, "dd MMM yyyy")} - ${fmtWib(r.periodeAkhir, "dd MMM yyyy")}`;
}

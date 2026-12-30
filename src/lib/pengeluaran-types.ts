/**
 * Shared API contract untuk fitur admin Pengeluaran.
 *
 * Pengeluaran = pengeluaran pribadi toko (prive), create + read only (tanpa
 * edit/hapus — mengikuti desain). Nomor server-generated:
 * `EXP-YYYYMMDD-XXXXXXXX`. Transaksi tercatat sebagai pengeluaran di Laporan.
 *
 * Envelope konsisten: { ok: true, data } / { ok: false, error }.
 * Client-safe: type-only, tanpa server imports.
 */

export type PengeluaranErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "UNAUTHORIZED"
  | "INTERNAL_ERROR";

/** Satu baris pengeluaran (bentuk API). `tanggal` selalu "YYYY-MM-DD" (DATE). */
export interface PengeluaranDTO {
  id: number;
  noPengeluaran: string;
  /** "YYYY-MM-DD" — end-to-end string, tanpa konversi zona. */
  tanggal: string;
  keterangan: string;
  catatan: string | null;
  jumlah: number;
  dicatatOleh: string;
  dicatatOlehUsername: string;
  /** ISO UTC (dari created_at) — untuk tampilan detail "dd MMMM yyyy, HH:mm". */
  createdAt: string;
}

/** Input create dari layar Pengeluaran (tanpa edit/hapus). */
export interface CreatePengeluaranInput {
  tanggal: string;
  keterangan: string;
  jumlah: number;
  catatan?: string | null;
}

/** GET list lengkap (tanpa pagination — persis desain). */
export interface PengeluaranListResponse {
  items: PengeluaranDTO[];
}

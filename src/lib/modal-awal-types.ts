/**
 * Shared API contract untuk fitur admin Modal Awal.
 *
 * Modal Awal = catatan setoran modal toko (boleh lebih dari satu entri:
 * modal awal pertama + setoran modal tambahan). Total entri menjadi komponen
 * "Modal Awal" pada posisi aset di Laporan keuangan.
 *
 * Envelope konsisten: { ok: true, data } / { ok: false, error }.
 * Client-safe: type-only, tanpa server imports.
 */

export type ModalAwalErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "UNAUTHORIZED"
  | "INTERNAL_ERROR";

/** Satu entri setoran modal toko. */
export interface ModalAwalDTO {
  id: number;
  /** Tanggal setoran, `YYYY-MM-DD` (kolom DATE — tanpa geser zona). */
  tanggal: string;
  jumlah: number;
  keterangan: string | null;
  dicatatOleh: string;
  dicatatOlehUsername: string;
  /** ISO UTC — waktu pencatatan (audit). */
  createdAt: string;
}

export interface CreateModalAwalInput {
  /** Tanggal setoran, `YYYY-MM-DD`. */
  tanggal: string;
  jumlah: number;
  /** Opsional; maks 255 karakter. */
  keterangan?: string | null;
}

/** GET list lengkap + ringkasan agregat seluruh entri. */
export interface ModalAwalListResponse {
  items: ModalAwalDTO[];
  /** Σ jumlah seluruh entri (komponen "Modal Awal" pada laporan aset). */
  totalModalAwal: number;
  jumlahEntri: number;
}

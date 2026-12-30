/**
 * Shared API contract untuk fitur admin Tarik Tunai.
 *
 * Tarik Tunai = catatan penarikan kas toko dengan rincian nominal (create +
 * read only, tanpa edit/hapus — mengikuti desain). Nomor server-generated:
 * `TT-YYYYMMDD-NNN` (urut per hari).
 *
 * Envelope konsisten: { ok: true, data } / { ok: false, error }.
 * Client-safe: type-only, tanpa server imports.
 */

export type TarikTunaiErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "UNAUTHORIZED"
  | "INTERNAL_ERROR";

export type TarikTunaiKategori = "Setoran Bank" | "Operasional Toko" | "Kas Kecil" | "Lainnya";

export type TarikTunaiSumberKas = "Kas Utama" | "Kasir 01" | "Kasir 02" | "Kas Kecil";

/** Satu baris rincian nominal pada detail penarikan. */
export interface TarikTunaiRincianDTO {
  id: number;
  jumlah: number;
  keterangan: string;
}

export interface TarikTunaiDTO {
  id: number;
  noTarik: string;
  /** ISO UTC — tampil sebagai WIB via `fmtWib`. */
  tanggal: string;
  kategori: TarikTunaiKategori;
  sumberKas: TarikTunaiSumberKas;
  referensi: string | null;
  keterangan: string;
  dicatatOleh: string;
  dicatatOlehUsername: string;
  /** ISO UTC — waktu pencatatan (audit). */
  createdAt: string;
  details: TarikTunaiRincianDTO[];
  /** Total penarikan = jumlah seluruh rincian. */
  total: number;
}

/** GET list lengkap (tanpa pagination — konsisten dgn pengeluaran/pengiriman). */
export interface TarikTunaiListResponse {
  items: TarikTunaiDTO[];
}

export interface CreateTarikTunaiRincianInput {
  jumlah: number;
  keterangan: string;
}

export interface CreateTarikTunaiInput {
  /** Tanggal penarikan WIB, `YYYY-MM-DD`. */
  tanggal: string;
  /** Waktu penarikan WIB, `HH:mm`. */
  waktu: string;
  kategori: TarikTunaiKategori;
  sumberKas: TarikTunaiSumberKas;
  referensi?: string | null;
  keterangan: string;
  rincian: CreateTarikTunaiRincianInput[];
}

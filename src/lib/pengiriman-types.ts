/**
 * Shared API contract untuk fitur admin Pengiriman.
 *
 * Pengiriman = pengelolaan pengiriman pesanan commerce (1 pengiriman per
 * pesanan). Status pengiriman TIDAK disimpan terpisah — berasal dari
 * `pesanan.status_pengiriman` (Menunggu Kurir/Diantar/Selesai) yang dipetakan
 * ke label desain (Siap Dikirim/Dalam Perjalanan/Terkirim).
 *
 * Envelope konsisten: { ok: true, data } / { ok: false, error }.
 * Client-safe: type-only, tanpa server imports.
 */

export type PengirimanErrorCode =
  | "VALIDATION_ERROR"
  | "NOT_FOUND"
  | "UNAUTHORIZED"
  | "INTERNAL_ERROR";

/** Nilai kolom `pesanan.status_pengiriman` (sumber tunggal status). */
export type PesananStatusPengiriman = "Menunggu Kurir" | "Diantar" | "Selesai";

/** Label status desain (hasil pemetaan PesananStatusPengiriman). */
export type PengirimanStatus = "Siap Dikirim" | "Dalam Perjalanan" | "Terkirim";

/** Nilai kolom `pengiriman.status_pembayaran`. */
export type PengirimanStatusPembayaran = "Lunas" | "Tagih di Tempat" | "Belum Lunas";

/** Aksi yang dijalankan dari layar Pengiriman. */
export type PengirimanAksi = "kirim" | "selesai" | "alih-kurir";

/** Item kiriman — snapshot `pesanan_item` (+ sku dari master produk). */
export interface PengirimanItemDTO {
  sku: string;
  namaProduk: string;
  qty: number;
  satuanNama: string | null;
  subtotal: number;
}

/** Baris timeline aktivitas (`pengiriman_event`), urut waktu ascending. */
export interface PengirimanEventDTO {
  id: number;
  judul: string;
  deskripsi: string;
  occurredAt: string;
}

/** Kurir ter-join (user role kurir pada `pesanan.kurir_id`). */
export interface PengirimanKurirDTO {
  id: number;
  fullName: string;
  phone: string | null;
}

export interface PengirimanDTO {
  id: number;
  noPengiriman: string;
  noPesanan: string;
  status: PengirimanStatus;
  jadwalKirim: string;
  estimasiTiba: string | null;
  penerimaNama: string;
  penerimaTelepon: string | null;
  alamat: string | null;
  area: string | null;
  ongkir: number;
  statusPembayaran: PengirimanStatusPembayaran;
  catatan: string | null;
  metodeBayar: string;
  orderTotal: number;
  kurir: PengirimanKurirDTO | null;
  items: PengirimanItemDTO[];
  events: PengirimanEventDTO[];
}

/** Body PATCH /pengiriman/[id]. */
export interface UpdatePengirimanInput {
  aksi: PengirimanAksi;
  /** Wajib utk aksi "alih-kurir" (user role kurir aktif). */
  kurirId?: number;
  /** Wajib utk aksi "alih-kurir", minimal 10 karakter (setelah trim). */
  alasan?: string;
}

/** Filter list (opsional; UI memfilter client-side, server juga mendukung). */
export interface PengirimanListParams {
  search?: string;
  status?: PengirimanStatus | "";
  dateFrom?: string;
  dateTo?: string;
}

export interface PengirimanListResponse {
  items: PengirimanDTO[];
}

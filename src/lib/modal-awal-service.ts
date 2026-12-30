import "server-only";

import { execute, query } from "@/lib/db";
import type { RowDataPacket } from "mysql2/promise";
import type {
  CreateModalAwalInput,
  ModalAwalDTO,
  ModalAwalListResponse,
} from "@/lib/modal-awal-types";

/**
 * Service fitur Modal Awal — catatan setoran modal toko (boleh lebih dari satu
 * entri: modal awal pertama + setoran tambahan). Create + read + delete saja
 * (tanpa edit: koreksi = hapus lalu input ulang). Total seluruh entri menjadi
 * komponen "Modal Awal" pada posisi aset di Laporan keuangan.
 *
 * Fungsi murni (validasi, penjumlahan, konversi tanggal) ditaruh di sini agar
 * bisa diuji tanpa DB; akses DB hanya di listModalAwal/createModalAwal/
 * deleteModalAwal.
 */

// ---------------------------------------------------------------------------
// Validasi (murni) — pesan literal kontrak
// ---------------------------------------------------------------------------

export const PESAN_TANGGAL_INVALID = "Tanggal modal wajib diisi dan valid.";
export const PESAN_JUMLAH_INVALID = "Jumlah modal harus lebih dari Rp 0.";
export const PESAN_KETERANGAN_PANJANG = "Keterangan maksimal 255 karakter.";

const KETERANGAN_MAX = 255;
/** Batas wajar kolom `jumlah DECIMAL(14,2)` — 12 digit sebelum koma, 2 di belakang. */
const JUMLAH_MAKS = 999999999999.99;

export interface ModalAwalValidation {
  ok: boolean;
  data?: CreateModalAwalInput;
  /** Pesan validasi pertama yang gagal — dipakai sebagai message envelope. */
  message?: string;
  details?: Record<string, string>;
}

/** True bila `value` = tanggal kalender valid dalam bentuk "YYYY-MM-DD". */
export function isValidTanggalModalAwal(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/**
 * Validasi input modal awal di boundary. Urutan pesan: tanggal → jumlah →
 * keterangan. `jumlah` boleh desimal dan disimpan maksimal 2 angka di belakang
 * koma (DECIMAL(14,2)); keterangan di-trim, opsional, maks 255 karakter.
 */
export function validateModalAwal(body: unknown): ModalAwalValidation {
  const b = (body ?? {}) as Record<string, unknown>;

  const tanggal = typeof b.tanggal === "string" ? b.tanggal.trim() : "";
  const jumlahRaw = typeof b.jumlah === "number"
    ? b.jumlah
    : typeof b.jumlah === "string" && b.jumlah.trim() !== ""
      ? Number(b.jumlah)
      : NaN;

  const details: Record<string, string> = {};
  if (!isValidTanggalModalAwal(tanggal)) details.tanggal = PESAN_TANGGAL_INVALID;
  if (!Number.isFinite(jumlahRaw) || jumlahRaw <= 0 || jumlahRaw > JUMLAH_MAKS) {
    details.jumlah = PESAN_JUMLAH_INVALID;
  }

  let keterangan: string | null = null;
  if (b.keterangan !== undefined && b.keterangan !== null) {
    if (typeof b.keterangan !== "string") {
      details.keterangan = PESAN_KETERANGAN_PANJANG;
    } else {
      const trimmed = b.keterangan.trim();
      if (trimmed.length > KETERANGAN_MAX) details.keterangan = PESAN_KETERANGAN_PANJANG;
      else keterangan = trimmed || null;
    }
  }

  if (Object.keys(details).length) {
    return {
      ok: false,
      message: details.tanggal ?? details.jumlah ?? details.keterangan,
      details,
    };
  }
  // Dibulatkan 2 desimal sesuai kolom DECIMAL(14,2).
  return { ok: true, data: { tanggal, jumlah: Math.round(jumlahRaw * 100) / 100, keterangan } };
}

// ---------------------------------------------------------------------------
// Perhitungan & konversi tanggal (murni)
// ---------------------------------------------------------------------------

/** Total modal awal = jumlah seluruh entri (list kosong → 0). */
export function hitungTotalModalAwal(items: ReadonlyArray<{ jumlah: number }>): number {
  return items.reduce((total, item) => total + (Number.isFinite(item.jumlah) ? item.jumlah : 0), 0);
}

/**
 * Kolom DATE → "YYYY-MM-DD" tanpa geser zona. mysql2 (timezone "Z") mengembalikan
 * DATE sebagai Date tengah malam UTC, jadi komponen UTC yang dipakai — pola yang
 * sama dengan `formatTanggalOnly` di pembelian-service.
 */
export function tanggalYmd(value: Date | string): string {
  if (value instanceof Date) {
    const y = value.getUTCFullYear();
    const m = String(value.getUTCMonth() + 1).padStart(2, "0");
    const d = String(value.getUTCDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

// ---------------------------------------------------------------------------
// Data access
// ---------------------------------------------------------------------------

interface ModalAwalRow extends RowDataPacket {
  id: number;
  tanggal: Date | string;
  jumlah: string | number;
  keterangan: string | null;
  dicatat_oleh: string;
  dicatat_oleh_username: string;
  created_at: Date | string;
}

const SELECT_ALL = `
  SELECT id, tanggal, jumlah, keterangan, dicatat_oleh, dicatat_oleh_username, created_at
  FROM modal_awal`;

function createdAtIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toDTO(row: ModalAwalRow): ModalAwalDTO {
  return {
    id: row.id,
    tanggal: tanggalYmd(row.tanggal),
    jumlah: Number(row.jumlah),
    keterangan: row.keterangan,
    dicatatOleh: row.dicatat_oleh,
    dicatatOlehUsername: row.dicatat_oleh_username,
    createdAt: createdAtIso(row.created_at),
  };
}

/** Seluruh entri modal awal (urut tanggal terbaru dulu) + agregat total. */
export async function listModalAwal(): Promise<ModalAwalListResponse> {
  const { rows } = await query<ModalAwalRow[]>(`${SELECT_ALL} ORDER BY tanggal DESC, id DESC`);
  const items = rows.map(toDTO);
  return { items, totalModalAwal: hitungTotalModalAwal(items), jumlahEntri: items.length };
}

async function getModalAwalById(id: number): Promise<ModalAwalDTO | null> {
  const { rows } = await query<ModalAwalRow[]>(`${SELECT_ALL} WHERE id = ? LIMIT 1`, [id]);
  const row = rows[0];
  return row ? toDTO(row) : null;
}

/** Identitas pencatat dari sesi admin (requireAdmin) → kolom dicatat_oleh*. */
export interface PencatatModalAwal {
  nama: string;
  username: string;
}

/**
 * Catat satu setoran modal. `tanggal` dikirim apa adanya sebagai "YYYY-MM-DD"
 * ke kolom DATE; identitas pencatat dari sesi, bukan dari body.
 */
export async function createModalAwal(
  input: CreateModalAwalInput,
  pencatat: PencatatModalAwal,
): Promise<ModalAwalDTO> {
  const result = await execute(
    `INSERT INTO modal_awal (tanggal, jumlah, keterangan, dicatat_oleh, dicatat_oleh_username)
     VALUES (?, ?, ?, ?, ?)`,
    [input.tanggal, input.jumlah, input.keterangan ?? null, pencatat.nama, pencatat.username],
  );
  const created = await getModalAwalById(result.insertId);
  if (!created) throw new Error("Gagal mencatat modal awal.");
  return created;
}

/** Hapus satu entri (koreksi salah input). True bila ada baris terhapus. */
export async function deleteModalAwal(id: number): Promise<boolean> {
  const result = await execute(`DELETE FROM modal_awal WHERE id = ?`, [id]);
  return result.affectedRows > 0;
}

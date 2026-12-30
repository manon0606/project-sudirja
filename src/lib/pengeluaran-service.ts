import "server-only";

import { execute, query } from "@/lib/db";
import type { RowDataPacket } from "mysql2/promise";
import type {
  CreatePengeluaranInput,
  PengeluaranDTO,
  PengeluaranListResponse,
} from "@/lib/pengeluaran-types";

/**
 * Service fitur Pengeluaran — pengeluaran pribadi toko (prive), create + read
 * only (tanpa edit/hapus, persis desain). Nomor server-generated
 * `EXP-YYYYMMDD-XXXXXXXX`, retry maksimal 5x bila tabrakan UNIQUE.
 *
 * Fungsi murni (validasi, generator nomor, "Bulan Ini") ditaruh di sini agar
 * bisa diuji tanpa DB; akses DB hanya di listPengeluaran/createPengeluaran.
 */

// ---------------------------------------------------------------------------
// Validasi (murni) — pesan persis desain
// ---------------------------------------------------------------------------

export const PESAN_KETERANGAN_KOSONG = "Keterangan pengeluaran wajib diisi";
export const PESAN_KETERANGAN_PANJANG = "Keterangan maksimal 200 karakter.";
export const PESAN_TANGGAL_INVALID = "Tanggal pengeluaran tidak valid";
export const PESAN_NOMINAL_INVALID = "Nominal harus berupa rupiah bulat lebih dari 0";
export const PESAN_CATATAN_PANJANG = "Catatan maksimal 500 karakter.";

const KETERANGAN_MAX = 200;
const CATATAN_MAX = 500;

export interface PengeluaranValidation {
  ok: boolean;
  data?: CreatePengeluaranInput;
  /** Pesan validasi pertama yang gagal (persis desain) — dipakai sebagai message envelope. */
  message?: string;
  details?: Record<string, string>;
}

/** True bila `value` = tanggal kalender valid dalam bentuk "YYYY-MM-DD". */
export function isValidTanggalPengeluaran(value: string): boolean {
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
 * Validasi input pengeluaran di boundary. Keterangan di-trim + dipotong 200,
 * catatan di-trim + dipotong 500. Urutan pesan mengikuti desain:
 * keterangan → tanggal → nominal.
 */
export function validatePengeluaran(body: unknown): PengeluaranValidation {
  const b = (body ?? {}) as Record<string, unknown>;

  // Keterangan & catatan TIDAK dipotong diam-diam — kelebihan panjang ditolak
  // dengan pesan jelas agar input pengguna tidak hilang (kontrak maxLength desain).
  const keterangan = typeof b.keterangan === "string" ? b.keterangan.trim() : "";
  const tanggal = typeof b.tanggal === "string" ? b.tanggal.trim() : "";
  const catatan = typeof b.catatan === "string" ? b.catatan.trim() : "";
  const jumlah = typeof b.jumlah === "number"
    ? b.jumlah
    : typeof b.jumlah === "string" && b.jumlah.trim() !== ""
      ? Number(b.jumlah)
      : NaN;

  const details: Record<string, string> = {};
  if (!keterangan) details.keterangan = PESAN_KETERANGAN_KOSONG;
  else if (keterangan.length > KETERANGAN_MAX) details.keterangan = PESAN_KETERANGAN_PANJANG;
  if (!isValidTanggalPengeluaran(tanggal)) details.tanggal = PESAN_TANGGAL_INVALID;
  if (!Number.isInteger(jumlah) || jumlah <= 0) details.jumlah = PESAN_NOMINAL_INVALID;
  if (catatan.length > CATATAN_MAX) details.catatan = PESAN_CATATAN_PANJANG;

  if (Object.keys(details).length) {
    return {
      ok: false,
      message: details.keterangan ?? details.tanggal ?? details.jumlah,
      details,
    };
  }
  return {
    ok: true,
    data: { tanggal, keterangan, jumlah, catatan: catatan || null },
  };
}

// ---------------------------------------------------------------------------
// Nomor pengeluaran: EXP-YYYYMMDD-XXXXXXXX (murni, dapat diuji tanpa DB)
// ---------------------------------------------------------------------------

export const ALFABET_NOMOR = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
export const NO_PENGELUARAN_RE = /^EXP-\d{8}-[A-Z0-9]{8}$/;

/** 8 karakter acak A-Z0-9 dari sumber acak ter-inject (default Math.random). */
export function acakSuffixNomor(rand: () => number = Math.random): string {
  let out = "";
  for (let i = 0; i < 8; i++) {
    const r = rand();
    const idx = Math.min(
      ALFABET_NOMOR.length - 1,
      Math.max(0, Math.floor(r * ALFABET_NOMOR.length)),
    );
    out += ALFABET_NOMOR[idx];
  }
  return out;
}

/** Bentuk nomor dari bagian tanggal (YYYYMMDD) + suffix 8 karakter. */
export function formatNoPengeluaran(ymd: string, suffix: string): string {
  return `EXP-${ymd}-${suffix}`;
}

export function isValidNoPengeluaran(no: string): boolean {
  return NO_PENGELUARAN_RE.test(no);
}

/** Generate satu nomor pengeluaran baru (tanpa cek DB). */
export function generateNoPengeluaran(ymd: string, rand: () => number = Math.random): string {
  return formatNoPengeluaran(ymd, acakSuffixNomor(rand));
}

/** Dilempar saat simpan kena UNIQUE `no_pengeluaran` (nomor tabrak). */
export class NomorTabrakError extends Error {
  readonly nomor: string;

  constructor(nomor: string) {
    super(`Nomor pengeluaran ${nomor} sudah dipakai.`);
    this.name = "NomorTabrakError";
    this.nomor = nomor;
  }
}

/**
 * Simpan data dengan nomor generate server-side: bila `simpan` melempar
 * NomorTabrakError (tabrakan UNIQUE `no_pengeluaran`), nomor baru digenerate
 * dan dicoba ulang — maksimal `maxPercobaan` (default 5) kali.
 */
export async function simpanDenganNomorUnik<T>(
  ymd: string,
  simpan: (nomor: string) => Promise<T>,
  rand: () => number = Math.random,
  maxPercobaan = 5,
): Promise<T> {
  let terakhir: NomorTabrakError | null = null;
  for (let percobaan = 0; percobaan < maxPercobaan; percobaan++) {
    const nomor = generateNoPengeluaran(ymd, rand);
    try {
      return await simpan(nomor);
    } catch (e) {
      if (!(e instanceof NomorTabrakError)) throw e;
      terakhir = e;
    }
  }
  throw terakhir ?? new Error("Gagal membuat nomor pengeluaran unik.");
}

// ---------------------------------------------------------------------------
// Waktu (WIB) & kartu ringkasan (murni)
// ---------------------------------------------------------------------------

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/** "YYYY-MM-DD" hari ini menurut WIB (UTC+7) — bagian tanggal nomor EXP. */
export function ymdWib(now: Date = new Date()): string {
  return new Date(now.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * Item dengan `tanggal` "YYYY-MM-DD" pada bulan berjalan (WIB) menurut `now`.
 * Kartu "Bulan Ini" layar Pengeluaran.
 */
export function filterBulanIni<T extends { tanggal: string }>(items: T[], now: Date): T[] {
  const prefix = ymdWib(now).slice(0, 7);
  return items.filter((it) => it.tanggal.slice(0, 7) === prefix);
}

/** Total nominal item bulan berjalan — rumus kartu "Bulan Ini". */
export function totalBulanIni<T extends { tanggal: string; jumlah: number }>(
  items: T[],
  now: Date,
): number {
  return filterBulanIni(items, now).reduce((sum, it) => sum + it.jumlah, 0);
}

// ---------------------------------------------------------------------------
// Data access
// ---------------------------------------------------------------------------

interface PengeluaranRow extends RowDataPacket {
  id: number;
  no_pengeluaran: string;
  tanggal: Date | string;
  keterangan: string;
  catatan: string | null;
  jumlah: string | number;
  dicatat_oleh: string;
  dicatat_oleh_username: string;
  created_at: Date | string;
}

const SELECT_ALL = `
  SELECT id, no_pengeluaran, tanggal, keterangan, catatan, jumlah,
         dicatat_oleh, dicatat_oleh_username, created_at
  FROM pengeluaran`;

/** Kolom DATE → "YYYY-MM-DD" apa adanya (tanpa geser zona). */
function tanggalYmd(value: Date | string): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function createdAtIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toDTO(row: PengeluaranRow): PengeluaranDTO {
  return {
    id: row.id,
    noPengeluaran: row.no_pengeluaran,
    tanggal: tanggalYmd(row.tanggal),
    keterangan: row.keterangan,
    catatan: row.catatan,
    jumlah: Number(row.jumlah),
    dicatatOleh: row.dicatat_oleh,
    dicatatOlehUsername: row.dicatat_oleh_username,
    createdAt: createdAtIso(row.created_at),
  };
}

/** List lengkap (tanpa pagination, persis desain) — urut tanggal terbaru dulu. */
export async function listPengeluaran(): Promise<PengeluaranListResponse> {
  const { rows } = await query<PengeluaranRow[]>(
    `${SELECT_ALL} ORDER BY tanggal DESC, id DESC`,
  );
  return { items: rows.map(toDTO) };
}

async function getPengeluaranById(id: number): Promise<PengeluaranDTO | null> {
  const { rows } = await query<PengeluaranRow[]>(`${SELECT_ALL} WHERE id = ? LIMIT 1`, [id]);
  const row = rows[0];
  return row ? toDTO(row) : null;
}

/** Identitas pencatat dari sesi admin (requireAdmin) → kolom dicatat_oleh*. */
export interface PencatatPengeluaran {
  nama: string;
  username: string;
}

function isDuplicateEntry(e: unknown): boolean {
  const err = e as { code?: string; errno?: number } | null;
  return err?.code === "ER_DUP_ENTRY" || err?.errno === 1062;
}

/**
 * Create pengeluaran (read-only setelahnya — tanpa edit/hapus). Nomor dibuat
 * server-side `EXP-YYYYMMDD-XXXXXXXX` dari tanggal hari ini (WIB) + 8 karakter
 * acak A-Z0-9; bila UNIQUE `no_pengeluaran` kena, generate ulang (maks 5x).
 */
export async function createPengeluaran(
  input: CreatePengeluaranInput,
  pencatat: PencatatPengeluaran,
): Promise<PengeluaranDTO> {
  const keterangan = input.keterangan.trim().slice(0, KETERANGAN_MAX);
  const catatan = (input.catatan ?? "").trim().slice(0, CATATAN_MAX) || null;
  const nama = (pencatat.nama || pencatat.username).slice(0, 100);
  const username = pencatat.username.slice(0, 50);
  // Bagian tanggal nomor = YYYYMMDD (tanpa strip) — pola EXP-YYYYMMDD-XXXXXXXX.
  const ymd = ymdWib().replace(/-/g, "");

  const id = await simpanDenganNomorUnik(ymd, async (nomor) => {
    try {
      const result = await execute(
        `INSERT INTO pengeluaran
           (no_pengeluaran, tanggal, keterangan, catatan, jumlah, dicatat_oleh, dicatat_oleh_username)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [nomor, input.tanggal, keterangan, catatan, input.jumlah, nama, username],
      );
      return result.insertId;
    } catch (e) {
      if (isDuplicateEntry(e)) throw new NomorTabrakError(nomor);
      throw e;
    }
  });

  const created = await getPengeluaranById(id);
  if (!created) throw new Error("Gagal membuat pengeluaran.");
  return created;
}

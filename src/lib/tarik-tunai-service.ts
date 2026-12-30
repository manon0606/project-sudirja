import "server-only";

import { query, withTransaction } from "@/lib/db";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import type {
  CreateTarikTunaiInput,
  CreateTarikTunaiRincianInput,
  TarikTunaiDTO,
  TarikTunaiKategori,
  TarikTunaiListResponse,
  TarikTunaiRincianDTO,
  TarikTunaiSumberKas,
} from "@/lib/tarik-tunai-types";

/**
 * Tarik Tunai = catatan penarikan kas dengan rincian nominal (create + read
 * only, tanpa edit/hapus — mengikuti desain). Entitas mandiri: TIDAK memengaruhi
 * kas shift maupun laporan keuangan.
 *
 * Nomor server-generated `TT-YYYYMMDD-NNN`, urut per hari (MAX+1 dalam
 * transaksi yang sama dengan insert) — frontend tidak pernah dipercaya.
 */

// ---------------------------------------------------------------------------
// Fungsi murni (diuji tanpa DB)
// ---------------------------------------------------------------------------

/** Total nominal penarikan = jumlah seluruh rincian. */
export function hitungTotal(details: ReadonlyArray<{ jumlah: number }>): number {
  return details.reduce((total, d) => total + (Number.isFinite(d.jumlah) ? d.jumlah : 0), 0);
}

/** Kode tanggal `YYYYMMDD` dari tanggal input `YYYY-MM-DD` (WIB). */
export function dateCodeTarik(tanggal: string): string {
  return String(tanggal ?? "").trim().replace(/-/g, "");
}

/** Format nomor tarik `TT-YYYYMMDD-NNN` (urutan 3 digit per hari). */
export function formatNoTarik(dateCode: string, urut: number): string {
  return `TT-${dateCode}-${String(urut).padStart(3, "0")}`;
}

/**
 * Nomor berikutnya untuk hari `dateCode` berdasarkan urutan terbesar hari itu
 * (pola MAX+1). `urutTerbesar` 0 = belum ada nomor hari itu → mulai `001`.
 * Karena nomor di-scope per hari, hari berikutnya selalu mulai `001` lagi.
 */
export function noTarikBerikutnya(dateCode: string, urutTerbesar: number): string {
  const maks = Number.isFinite(urutTerbesar) && urutTerbesar > 0 ? Math.floor(urutTerbesar) : 0;
  return formatNoTarik(dateCode, maks + 1);
}

/** Instan UTC dari waktu input WIB (`YYYY-MM-DD` + `HH:mm`, UTC+7). */
export function tanggalWibKeUtc(tanggal: string, waktu: string): Date {
  return new Date(`${tanggal}T${waktu}:00+07:00`);
}

// ---------------------------------------------------------------------------
// Validasi (hanya di boundary API)
// ---------------------------------------------------------------------------

const KATEGORI_VALUES: readonly string[] = ["Setoran Bank", "Operasional Toko", "Kas Kecil", "Lainnya"];
const SUMBER_KAS_VALUES: readonly string[] = ["Kas Utama", "Kasir 01", "Kasir 02", "Kas Kecil"];
const TANGGAL_RE = /^\d{4}-\d{2}-\d{2}$/;
const WAKTU_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const JUMLAH_MAKS = 999999999999.99; // batas DECIMAL(14,2)

export interface TarikTunaiValidation {
  ok: boolean;
  data?: CreateTarikTunaiInput;
  /** Pesan error pertama (urutan aturan desain). */
  message?: string;
  details?: Record<string, string>;
}

/**
 * Validasi body create tarik tunai. Pesan untuk tiga aturan utama adalah teks
 * literal desain:
 *  1. "Tanggal dan waktu penarikan wajib diisi."
 *  2. "Setiap rincian wajib memiliki nominal lebih dari 0 dan keterangan."
 *  3. "Keterangan umum wajib diisi."
 * plus minimal 1 rincian dan penjagaan batas panjang kolom.
 */
export function validateTarikTunai(body: unknown): TarikTunaiValidation {
  const details: Record<string, string> = {};
  const b = (body ?? {}) as Record<string, unknown>;

  const tanggal = typeof b.tanggal === "string" ? b.tanggal.trim() : "";
  const waktu = typeof b.waktu === "string" ? b.waktu.trim() : "";
  const kategori = typeof b.kategori === "string" ? b.kategori.trim() : "";
  const sumberKas = typeof b.sumberKas === "string" ? b.sumberKas.trim() : "";
  const referensi = typeof b.referensi === "string" ? b.referensi.trim() : "";
  const keterangan = typeof b.keterangan === "string" ? b.keterangan.trim() : "";
  const rincian = Array.isArray(b.rincian) ? b.rincian : [];

  // 1) Tanggal & waktu penarikan (persis desain).
  const tanggalSah = TANGGAL_RE.test(tanggal) && !Number.isNaN(Date.parse(`${tanggal}T00:00:00+07:00`));
  const waktuSah = WAKTU_RE.test(waktu);
  if (!tanggalSah || !waktuSah) {
    details.tanggal = "Tanggal dan waktu penarikan wajib diisi.";
  }

  // 2) Minimal satu rincian nominal.
  if (!rincian.length) {
    details.rincian = "Minimal satu rincian nominal wajib diisi.";
  }

  // 3) Tiap rincian: nominal > 0 dan keterangan (persis desain).
  const parsedRincian: CreateTarikTunaiRincianInput[] = [];
  rincian.forEach((raw, idx) => {
    const r = (raw ?? {}) as Record<string, unknown>;
    const jumlah = Number(r.jumlah);
    const ket = typeof r.keterangan === "string" ? r.keterangan.trim() : "";
    if (!Number.isFinite(jumlah) || jumlah <= 0 || jumlah > JUMLAH_MAKS || !ket) {
      details[`rincian[${idx}]`] = "Setiap rincian wajib memiliki nominal lebih dari 0 dan keterangan.";
      return;
    }
    if (ket.length > 200) {
      details[`rincian[${idx}]`] = "Keterangan rincian maksimal 200 karakter.";
      return;
    }
    parsedRincian.push({ jumlah, keterangan: ket });
  });

  // 4) Keterangan umum (persis desain).
  if (!keterangan) {
    details.keterangan = "Keterangan umum wajib diisi.";
  } else if (keterangan.length > 500) {
    details.keterangan = "Keterangan umum maksimal 500 karakter.";
  }

  // 5) Kategori & sumber kas harus dari daftar desain.
  if (!KATEGORI_VALUES.includes(kategori)) details.kategori = "Kategori tidak valid.";
  if (!SUMBER_KAS_VALUES.includes(sumberKas)) details.sumberKas = "Sumber kas tidak valid.";

  // 6) Referensi opsional (maks 50 karakter, kosong → null).
  if (referensi.length > 50) details.referensi = "Nomor referensi maksimal 50 karakter.";

  if (Object.keys(details).length) {
    return { ok: false, message: Object.values(details)[0], details };
  }
  return {
    ok: true,
    data: {
      tanggal,
      waktu,
      kategori: kategori as TarikTunaiKategori,
      sumberKas: sumberKas as TarikTunaiSumberKas,
      referensi: referensi || null,
      keterangan,
      rincian: parsedRincian,
    },
  };
}

// ---------------------------------------------------------------------------
// Row & DTO
// ---------------------------------------------------------------------------

interface TarikTunaiRow extends RowDataPacket {
  id: number;
  no_tarik: string;
  tanggal: Date | string;
  kategori: TarikTunaiKategori;
  sumber_kas: string;
  referensi: string | null;
  keterangan: string;
  dicatat_oleh: string;
  dicatat_oleh_username: string;
  created_at: Date | string;
}

interface TarikTunaiDetailRow extends RowDataPacket {
  id: number;
  tarik_tunai_id: number;
  jumlah: string | number;
  keterangan: string;
}

function toIso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toDetailDTO(r: TarikTunaiDetailRow): TarikTunaiRincianDTO {
  return { id: r.id, jumlah: Number(r.jumlah), keterangan: r.keterangan };
}

function toDTO(row: TarikTunaiRow, details: TarikTunaiRincianDTO[]): TarikTunaiDTO {
  return {
    id: row.id,
    noTarik: row.no_tarik,
    tanggal: toIso(row.tanggal),
    kategori: row.kategori,
    sumberKas: row.sumber_kas as TarikTunaiSumberKas,
    referensi: row.referensi,
    keterangan: row.keterangan,
    dicatatOleh: row.dicatat_oleh,
    dicatatOlehUsername: row.dicatat_oleh_username,
    createdAt: toIso(row.created_at),
    details,
    total: hitungTotal(details),
  };
}

async function loadDetails(ids: number[]): Promise<Map<number, TarikTunaiRincianDTO[]>> {
  const map = new Map<number, TarikTunaiRincianDTO[]>();
  if (!ids.length) return map;
  const { rows } = await query<TarikTunaiDetailRow[]>(
    `SELECT * FROM tarik_tunai_detail WHERE tarik_tunai_id IN (${ids.map(() => "?").join(",")}) ORDER BY id ASC`,
    ids,
  );
  for (const r of rows) {
    const key = Number(r.tarik_tunai_id);
    const list = map.get(key) ?? [];
    list.push(toDetailDTO(r));
    map.set(key, list);
  }
  return map;
}

// ---------------------------------------------------------------------------
// List & create
// ---------------------------------------------------------------------------

/** Seluruh catatan tarik tunai, urut tanggal transaksi terbaru lebih dulu. */
export async function listTarikTunai(): Promise<TarikTunaiListResponse> {
  const { rows } = await query<TarikTunaiRow[]>(
    `SELECT * FROM tarik_tunai ORDER BY tanggal DESC, id DESC`,
  );
  if (!rows.length) return { items: [] };
  const detailsMap = await loadDetails(rows.map((r) => r.id));
  return { items: rows.map((r) => toDTO(r, detailsMap.get(r.id) ?? [])) };
}

export async function getTarikTunaiById(id: number): Promise<TarikTunaiDTO | null> {
  const { rows } = await query<TarikTunaiRow[]>(`SELECT * FROM tarik_tunai WHERE id = ? LIMIT 1`, [id]);
  const row = rows[0];
  if (!row) return null;
  const detailsMap = await loadDetails([row.id]);
  return toDTO(row, detailsMap.get(row.id) ?? []);
}

/** Identitas pencatat — diambil dari sesi admin di route (jangan percaya client). */
export interface TarikTunaiPencatat {
  dicatatOleh: string;
  dicatatOlehUsername: string;
}

/**
 * Create header + N rincian dalam satu transaksi. Nomor `no_tarik` dibuat
 * server-side di transaksi yang sama (MAX+1 per hari, lihat
 * `noTarikBerikutnya`). `tanggal`+`waktu` input WIB disimpan sebagai UTC.
 */
/**
 * True bila error MySQL aman di-retry pada transaksi yang sudah rollback:
 * tabrakan UNIQUE (ER_DUP_ENTRY) maupun deadlock (ER_LOCK_DEADLOCK).
 */
function isDuplikat(e: unknown): boolean {
  const code = (e as { code?: string })?.code;
  return code === "ER_DUP_ENTRY" || code === "ER_LOCK_DEADLOCK";
}

/** Ulangi aksi transaksi saat tabrakan nomor — nomor baru tiap percobaan. */
async function ulangSaatDuplikat<T>(aksi: () => Promise<T>, maksPercobaan = 5): Promise<T> {
  let terakhir: unknown = null;
  for (let percobaan = 0; percobaan < maksPercobaan; percobaan++) {
    try {
      return await aksi();
    } catch (e) {
      if (!isDuplikat(e)) throw e;
      terakhir = e;
      if (percobaan < maksPercobaan - 1) {
        await new Promise((r) => setTimeout(r, 15 + Math.floor(Math.random() * 45)));
      }
    }
  }
  throw terakhir;
}

export async function createTarikTunai(
  input: CreateTarikTunaiInput,
  pencatat: TarikTunaiPencatat,
): Promise<TarikTunaiDTO> {
  const tanggalUtc = tanggalWibKeUtc(input.tanggal, input.waktu);
  if (Number.isNaN(tanggalUtc.getTime())) throw new Error("TANGGAL_INVALID");
  const dateCode = dateCodeTarik(input.tanggal);
  const prefix = `TT-${dateCode}-`;

  // Retry seluruh transaksi bila tabrakan nomor (ER_DUP_ENTRY) — MAX+1 di
  // dalam transaksi; nomor baru digenerate tiap percobaan.
  const id = await ulangSaatDuplikat(() => withTransaction<number>(async (conn: PoolConnection) => {
    // Urutan terbesar hari itu (MAX+1 — bukan COUNT, supaya tidak duplikat).
    const [maxRows] = await conn.query<RowDataPacket[]>(
      // FOR UPDATE: current read + kunci rentang — penomoran paralel terserialisasi.
      `SELECT COALESCE(MAX(CAST(SUBSTRING(no_tarik, ?) AS UNSIGNED)), 0) maks
       FROM tarik_tunai WHERE no_tarik LIKE ? FOR UPDATE`,
      [prefix.length + 1, `${prefix}%`],
    );
    const no = noTarikBerikutnya(dateCode, Number(maxRows[0]?.maks ?? 0));
    const [ins] = await conn.query<ResultSetHeader>(
      `INSERT INTO tarik_tunai
         (no_tarik, tanggal, kategori, sumber_kas, referensi, keterangan, dicatat_oleh, dicatat_oleh_username)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        no,
        tanggalUtc,
        input.kategori,
        input.sumberKas,
        input.referensi ?? null,
        input.keterangan,
        pencatat.dicatatOleh,
        pencatat.dicatatOlehUsername,
      ],
    );
    for (const r of input.rincian) {
      await conn.query(
        `INSERT INTO tarik_tunai_detail (tarik_tunai_id, jumlah, keterangan) VALUES (?, ?, ?)`,
        [ins.insertId, r.jumlah, r.keterangan],
      );
    }
    return ins.insertId;
  }));

  const created = await getTarikTunaiById(id);
  if (!created) throw new Error("Gagal mencatat tarik tunai.");
  return created;
}

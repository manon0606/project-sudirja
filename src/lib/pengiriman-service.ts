import "server-only";

import { execute, query, withTransaction } from "@/lib/db";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import type {
  PengirimanAksi,
  PengirimanDTO,
  PengirimanEventDTO,
  PengirimanItemDTO,
  PengirimanKurirDTO,
  PengirimanListParams,
  PengirimanListResponse,
  PengirimanStatus,
  PengirimanStatusPembayaran,
  PesananStatusPengiriman,
  UpdatePengirimanInput,
} from "@/lib/pengiriman-types";

// ---------------------------------------------------------------------------
// Fungsi murni (tanpa DB) — dipakai service & diuji di tests/pengiriman.test.ts
// ---------------------------------------------------------------------------

/**
 * Pemetaan `pesanan.status_pengiriman` → label desain.
 * Menunggu Kurir → "Siap Dikirim", Diantar → "Dalam Perjalanan",
 * Selesai → "Terkirim".
 */
export function labelStatusPengiriman(status: PesananStatusPengiriman | null): PengirimanStatus {
  if (status === "Selesai") return "Terkirim";
  if (status === "Diantar") return "Dalam Perjalanan";
  return "Siap Dikirim";
}

/**
 * Status pembayaran saat baris pengiriman dibuat: pesanan Tunai = bayar di
 * tempat (COD), selain itu sudah lunas.
 */
export function statusPembayaranAwal(metodeBayar: string): PengirimanStatusPembayaran {
  return metodeBayar.trim().toLowerCase() === "tunai" ? "Tagih di Tempat" : "Lunas";
}

/**
 * Efek aksi terhadap status pembayaran baris pengiriman: penyelesaian
 * pengiriman melunasi tagihan "Tagih di Tempat".
 */
export function statusPembayaranSetelahAksi(
  current: PengirimanStatusPembayaran,
  aksi: PengirimanAksi,
): PengirimanStatusPembayaran {
  return aksi === "selesai" ? "Lunas" : current;
}

/** Pesan penolakan transisi yang tidak sah (literal, dipakai API & UI). */
export const PESAN_TRANSISI: Record<PengirimanAksi, string> = {
  kirim: "Pengiriman hanya dapat dikirim dari status Siap Dikirim.",
  selesai: "Pengiriman hanya dapat diselesaikan dari status Dalam Perjalanan.",
  "alih-kurir": "Pengiriman yang sudah Terkirim tidak dapat dialihkan kurirnya.",
};

/**
 * Validasi state machine aksi pengiriman:
 * - "kirim" hanya dari "Siap Dikirim";
 * - "selesai" hanya dari "Dalam Perjalanan";
 * - "alih-kurir" tidak untuk "Terkirim".
 */
export function validasiTransisiAksi(
  status: PengirimanStatus,
  aksi: PengirimanAksi,
): { ok: true } | { ok: false; message: string } {
  if (aksi === "kirim") {
    return status === "Siap Dikirim" ? { ok: true } : { ok: false, message: PESAN_TRANSISI.kirim };
  }
  if (aksi === "selesai") {
    return status === "Dalam Perjalanan" ? { ok: true } : { ok: false, message: PESAN_TRANSISI.selesai };
  }
  if (status === "Terkirim") return { ok: false, message: PESAN_TRANSISI["alih-kurir"] };
  return { ok: true };
}

export const MIN_ALASAN_ALIH_KURIR = 10;
export const PESAN_ALASAN_ALIH_KURIR = "Alasan pengalihan wajib diisi minimal 10 karakter.";

/** Alasan alih-kurir wajib diisi minimal 10 karakter (setelah trim). */
export function validasiAlasanAlihKurir(
  alasan: string | null | undefined,
): { ok: true; alasan: string } | { ok: false; message: string } {
  const bersih = (alasan ?? "").trim();
  if (bersih.length < MIN_ALASAN_ALIH_KURIR) {
    return { ok: false, message: PESAN_ALASAN_ALIH_KURIR };
  }
  return { ok: true, alasan: bersih };
}

/** Error validasi aksi (transisi/alasan/kurir) — dipetakan route ke 422. */
export class PengirimanActionError extends Error {}

export interface UpdatePengirimanValidation {
  ok: boolean;
  data?: UpdatePengirimanInput;
  message?: string;
  details?: Record<string, string>;
}

/** Validasi boundary body PATCH /pengiriman/[id]. */
export function validateUpdatePengirimanInput(body: unknown): UpdatePengirimanValidation {
  const details: Record<string, string> = {};
  const b = (body ?? {}) as Record<string, unknown>;
  const aksi = typeof b.aksi === "string" ? b.aksi.trim() : "";
  if (aksi !== "kirim" && aksi !== "selesai" && aksi !== "alih-kurir") {
    return { ok: false, message: "Aksi harus kirim, selesai, atau alih-kurir.", details: { aksi: "Aksi tidak dikenal." } };
  }

  const input: UpdatePengirimanInput = { aksi };
  if (aksi === "alih-kurir") {
    const kurirId = Number(b.kurirId);
    if (!Number.isInteger(kurirId) || kurirId <= 0) {
      details.kurirId = "Kurir pengganti wajib dipilih.";
    } else {
      input.kurirId = kurirId;
    }
    const alasan = validasiAlasanAlihKurir(typeof b.alasan === "string" ? b.alasan : "");
    if (!alasan.ok) {
      details.alasan = alasan.message;
    } else {
      input.alasan = alasan.alasan;
    }
    if (Object.keys(details).length) return { ok: false, message: Object.values(details)[0], details };
    return { ok: true, data: input };
  }

  return { ok: true, data: input };
}

// ---------------------------------------------------------------------------
// Row & DTO mapping
// ---------------------------------------------------------------------------

interface PengirimanRow extends RowDataPacket {
  id: number;
  no_pengiriman: string;
  pesanan_id: number;
  jadwal_kirim: Date | string;
  estimasi_tiba: string | null;
  penerima_nama: string;
  penerima_telepon: string | null;
  alamat: string | null;
  area: string | null;
  ongkir: number | string;
  status_pembayaran: PengirimanStatusPembayaran;
  catatan: string | null;
  // pesanan ter-join
  no_pesanan: string;
  status_pengiriman: PesananStatusPengiriman | null;
  metode_bayar: string;
  order_total: number | string;
  kurir_id: number | null;
  // kurir ter-join (users)
  kurir_full_name: string | null;
  kurir_phone: string | null;
}

interface ItemRow extends RowDataPacket {
  pesanan_id: number;
  sku: string | null;
  nama_produk: string;
  qty: number;
  satuan_nama: string | null;
  subtotal: number | string;
}

interface EventRow extends RowDataPacket {
  id: number;
  pengiriman_id: number;
  judul: string;
  deskripsi: string;
  occurred_at: Date | string;
}

function toIso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString();
}

function toItemDTO(r: ItemRow): PengirimanItemDTO {
  return {
    sku: r.sku ?? "",
    namaProduk: r.nama_produk,
    qty: Number(r.qty),
    satuanNama: r.satuan_nama,
    subtotal: Number(r.subtotal),
  };
}

function toEventDTO(r: EventRow): PengirimanEventDTO {
  return { id: r.id, judul: r.judul, deskripsi: r.deskripsi, occurredAt: toIso(r.occurred_at) };
}

function toDTO(
  row: PengirimanRow,
  items: PengirimanItemDTO[],
  events: PengirimanEventDTO[],
): PengirimanDTO {
  const kurir: PengirimanKurirDTO | null = row.kurir_id != null && row.kurir_full_name
    ? { id: row.kurir_id, fullName: row.kurir_full_name, phone: row.kurir_phone }
    : null;
  return {
    id: row.id,
    noPengiriman: row.no_pengiriman,
    noPesanan: row.no_pesanan,
    status: labelStatusPengiriman(row.status_pengiriman),
    jadwalKirim: toIso(row.jadwal_kirim),
    estimasiTiba: row.estimasi_tiba,
    penerimaNama: row.penerima_nama,
    penerimaTelepon: row.penerima_telepon,
    alamat: row.alamat,
    area: row.area,
    ongkir: Number(row.ongkir),
    statusPembayaran: row.status_pembayaran,
    catatan: row.catatan,
    metodeBayar: row.metode_bayar,
    orderTotal: Number(row.order_total),
    kurir,
    items,
    events,
  };
}

// ---------------------------------------------------------------------------
// Helper query (pool atau koneksi transaksi)
// ---------------------------------------------------------------------------

async function runQuery<T extends RowDataPacket[]>(
  conn: PoolConnection | undefined,
  sql: string,
  params: unknown[],
): Promise<T> {
  if (conn) {
    const [rows] = await conn.query<RowDataPacket[]>(sql, params);
    return rows as T;
  }
  const { rows } = await query<T>(sql, params);
  return rows;
}

async function runExec(
  conn: PoolConnection | undefined,
  sql: string,
  params: unknown[],
): Promise<ResultSetHeader> {
  if (conn) {
    const [result] = await conn.query<ResultSetHeader>(sql, params);
    return result;
  }
  return execute(sql, params);
}

function isDuplicateEntry(e: unknown): boolean {
  const err = e as { code?: string; errno?: number } | null;
  return err?.code === "ER_DUP_ENTRY" || err?.errno === 1062;
}

/** Batas hari (YYYY-MM-DD) zona WIB (UTC+7) → instan UTC. */
function wibDayBoundary(ymd: string, endOfDay: boolean): Date | string {
  const d = new Date(`${ymd}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}+07:00`);
  return Number.isNaN(d.getTime()) ? `${ymd} ${endOfDay ? "23:59:59" : "00:00:00"}` : d;
}

// ---------------------------------------------------------------------------
// Generate nomor "DLV-YYYYMMDD-NNN" (urut per hari, MAX+1)
// ---------------------------------------------------------------------------

export async function generateNoPengiriman(conn?: PoolConnection): Promise<string> {
  const now = new Date();
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  const prefix = `DLV-${ymd}-`;
  // Nomor berikutnya dari MAX(urutan) — bukan COUNT — supaya penghapusan baris
  // tidak menghasilkan nomor duplikat (pola pembelian-service).
  const rows = await runQuery<RowDataPacket[]>(
    conn,
    // FOR UPDATE bila di dalam transaksi: current read + kunci rentang —
    // penomoran paralel terserialisasi dan tidak menghasilkan duplikat.
    `SELECT COALESCE(MAX(CAST(SUBSTRING(no_pengiriman, ?) AS UNSIGNED)), 0) AS maks
     FROM pengiriman WHERE no_pengiriman LIKE ?${conn ? " FOR UPDATE" : ""}`,
    [prefix.length + 1, `${prefix}%`],
  );
  const maks = Number(rows[0]?.maks ?? 0);
  return `${prefix}${String(maks + 1).padStart(3, "0")}`;
}

// ---------------------------------------------------------------------------
// ensurePengirimanRows — lazy-backfill idempoten (1 pesanan commerce = 1 baris)
// ---------------------------------------------------------------------------

const BACKFILL_SELECT = `
  SELECT p.id AS pesanan_id, p.no_pesanan, p.created_at, p.metode_bayar, p.catatan_pengiriman,
         pg.nama AS pel_nama, pg.telepon AS pel_telepon, pg.alamat AS pel_alamat,
         pg.kecamatan AS pel_kecamatan
  FROM pesanan p
  LEFT JOIN pelanggan pg ON pg.id = p.pelanggan_id
  WHERE p.asal_pesanan = 'commerce'
    AND p.status_pengiriman IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM pengiriman x WHERE x.pesanan_id = p.id)
  ORDER BY p.id ASC`;

/**
 * Buat baris `pengiriman` (+ event awal) untuk setiap pesanan commerce yang
 * punya `status_pengiriman` tetapi belum punya baris pengiriman. Idempoten:
 * balapan UNIQUE(pesanan_id) diabaikan.
 */
export async function ensurePengirimanRows(conn?: PoolConnection): Promise<number> {
  const rows = await runQuery<RowDataPacket[]>(conn, BACKFILL_SELECT, []);
  if (!rows.length) return 0;

  let dibuat = 0;
  for (const r of rows as Array<{
    pesanan_id: number;
    no_pesanan: string;
    created_at: Date | string;
    metode_bayar: string;
    catatan_pengiriman: string | null;
    pel_nama: string | null;
    pel_telepon: string | null;
    pel_alamat: string | null;
    pel_kecamatan: string | null;
  }>) {
    // Ongkir dari pemetaan ongkir_kecamatan (aktif) — 0 bila tidak ketemu.
    const ongkirRows = await runQuery<RowDataPacket[]>(
      conn,
      `SELECT ongkir FROM ongkir_kecamatan WHERE kecamatan = ? AND is_active = 1 LIMIT 1`,
      [r.pel_kecamatan ?? ""],
    );
    const ongkir = ongkirRows.length ? Number(ongkirRows[0].ongkir ?? 0) : 0;

    const penerimaNama = (r.pel_nama ?? "").slice(0, 100);
    const statusBayar = statusPembayaranAwal(r.metode_bayar);

    // Balapan nomor (UNIQUE no_pengiriman) → coba lagi dengan nomor baru,
    // maks 5 percobaan dengan backoff acak kecil (pola sama dgn fitur lain).
    let inserted = false;
    for (let attempt = 0; attempt < 5 && !inserted; attempt++) {
      const no = await generateNoPengiriman(conn);
      try {
        const result = await runExec(
          conn,
          `INSERT INTO pengiriman
             (no_pengiriman, pesanan_id, jadwal_kirim, estimasi_tiba, penerima_nama, penerima_telepon,
              alamat, area, ongkir, status_pembayaran, catatan)
           VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, ?)`,
          [
            no,
            r.pesanan_id,
            new Date(r.created_at),
            penerimaNama,
            r.pel_telepon,
            r.pel_alamat,
            r.pel_kecamatan,
            ongkir,
            statusBayar,
            (r.catatan_pengiriman ?? "").slice(0, 500) || null,
          ],
        );
        await runExec(
          conn,
          `INSERT INTO pengiriman_event (pengiriman_id, judul, deskripsi) VALUES (?, ?, ?)`,
          [
            result.insertId,
            "Pesanan siap dikirim",
            `Paket pesanan ${r.no_pesanan} untuk ${penerimaNama || "pelanggan"} telah diperiksa dan diserahkan ke area dispatch.`.slice(0, 255),
          ],
        );
        dibuat++;
        inserted = true;
      } catch (e) {
        // Deadlock antar INSERT paralel (ER_LOCK_DEADLOCK) → transaksi/statement
        // dibatalkan MySQL, aman dicoba lagi dengan nomor & backoff baru.
        if ((e as { code?: string }).code === "ER_LOCK_DEADLOCK") {
          if (attempt < 4) await new Promise((res) => setTimeout(res, 25 + Math.floor(Math.random() * 75)));
          continue;
        }
        // UNIQUE(pesanan_id): baris sudah dibuat request lain — idempoten, skip.
        if (isDuplicateEntry(e)) {
          const cek = await runQuery<RowDataPacket[]>(
            conn,
            `SELECT id FROM pengiriman WHERE pesanan_id = ? LIMIT 1`,
            [r.pesanan_id],
          );
          if (cek.length) inserted = true; // sudah ada → tidak dihitung
          if (attempt < 4) await new Promise((res) => setTimeout(res, 15 + Math.floor(Math.random() * 45)));
          continue; // duplikat nomor → coba nomor berikutnya
        }
        throw e;
      }
    }
  }
  return dibuat;
}

// ---------------------------------------------------------------------------
// List & get
// ---------------------------------------------------------------------------

const PENGIRIMAN_SELECT = `
  SELECT d.*, p.no_pesanan, p.status_pengiriman, p.metode_bayar, p.total AS order_total,
         p.kurir_id, u.full_name AS kurir_full_name, u.phone AS kurir_phone
  FROM pengiriman d
  JOIN pesanan p ON p.id = d.pesanan_id
  LEFT JOIN users u ON u.id = p.kurir_id`;

export function parsePengirimanListParams(q: URLSearchParams): PengirimanListParams {
  const status = (q.get("status") ?? "").trim();
  return {
    search: (q.get("search") ?? "").trim().slice(0, 100),
    status:
      status === "Siap Dikirim" || status === "Dalam Perjalanan" || status === "Terkirim"
        ? status
        : "",
    dateFrom: (q.get("dateFrom") ?? "").trim(),
    dateTo: (q.get("dateTo") ?? "").trim(),
  };
}

/** Label desain → nilai `pesanan.status_pengiriman`. */
const LABEL_KE_DB: Record<PengirimanStatus, PesananStatusPengiriman> = {
  "Siap Dikirim": "Menunggu Kurir",
  "Dalam Perjalanan": "Diantar",
  Terkirim: "Selesai",
};

async function loadItems(pesananIds: number[]): Promise<Map<number, PengirimanItemDTO[]>> {
  const map = new Map<number, PengirimanItemDTO[]>();
  if (!pesananIds.length) return map;
  const rows = await runQuery<ItemRow[]>(
    undefined,
    `SELECT pi.pesanan_id, pr.sku, pi.nama_produk, pi.qty, s.nama AS satuan_nama, pi.subtotal
     FROM pesanan_item pi
     LEFT JOIN produk pr ON pr.id = pi.produk_id
     LEFT JOIN produk_satuan ps ON ps.id = pi.produk_satuan_id
     LEFT JOIN satuan s ON s.id = ps.satuan_id
     WHERE pi.pesanan_id IN (${pesananIds.map(() => "?").join(",")})
     ORDER BY pi.id ASC`,
    pesananIds,
  );
  for (const r of rows) {
    const list = map.get(Number(r.pesanan_id)) ?? [];
    list.push(toItemDTO(r));
    map.set(Number(r.pesanan_id), list);
  }
  return map;
}

async function loadEvents(pengirimanIds: number[]): Promise<Map<number, PengirimanEventDTO[]>> {
  const map = new Map<number, PengirimanEventDTO[]>();
  if (!pengirimanIds.length) return map;
  const rows = await runQuery<EventRow[]>(
    undefined,
    `SELECT id, pengiriman_id, judul, deskripsi, occurred_at
     FROM pengiriman_event
     WHERE pengiriman_id IN (${pengirimanIds.map(() => "?").join(",")})
     ORDER BY occurred_at ASC, id ASC`,
    pengirimanIds,
  );
  for (const r of rows) {
    const list = map.get(Number(r.pengiriman_id)) ?? [];
    list.push(toEventDTO(r));
    map.set(Number(r.pengiriman_id), list);
  }
  return map;
}

/**
 * Semua baris pengiriman + join pesanan/pelanggan/kurir + items + events,
 * terurut jadwal_kirim desc. Filter search/status/tanggal opsional (server).
 */
export async function listPengiriman(params: PengirimanListParams = {}): Promise<PengirimanListResponse> {
  await ensurePengirimanRows();

  const where: string[] = [];
  const args: unknown[] = [];
  if (params.search) {
    where.push(
      "(d.no_pengiriman LIKE ? OR p.no_pesanan LIKE ? OR d.penerima_nama LIKE ? OR u.full_name LIKE ? OR d.area LIKE ?)",
    );
    const like = `%${params.search}%`;
    args.push(like, like, like, like, like);
  }
  if (params.status === "Siap Dikirim" || params.status === "Dalam Perjalanan" || params.status === "Terkirim") {
    where.push("p.status_pengiriman = ?");
    args.push(LABEL_KE_DB[params.status]);
  }
  if (params.dateFrom) {
    where.push("d.jadwal_kirim >= ?");
    args.push(wibDayBoundary(params.dateFrom, false));
  }
  if (params.dateTo) {
    where.push("d.jadwal_kirim <= ?");
    args.push(wibDayBoundary(params.dateTo, true));
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const rows = await runQuery<PengirimanRow[]>(
    undefined,
    `${PENGIRIMAN_SELECT} ${whereSql} ORDER BY d.jadwal_kirim DESC, d.id DESC`,
    args,
  );
  if (!rows.length) return { items: [] };

  const ids = rows.map((r) => r.id);
  const pesananIds = rows.map((r) => r.pesanan_id);
  const itemsMap = await loadItems(pesananIds);
  const eventsMap = await loadEvents(ids);
  return {
    items: rows.map((r) => toDTO(r, itemsMap.get(r.pesanan_id) ?? [], eventsMap.get(r.id) ?? [])),
  };
}

/** Detail satu pengiriman (dengan lazy-backfill). */
export async function getPengirimanById(id: number): Promise<PengirimanDTO | null> {
  await ensurePengirimanRows();
  const rows = await runQuery<PengirimanRow[]>(
    undefined,
    `${PENGIRIMAN_SELECT} WHERE d.id = ? LIMIT 1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;
  const itemsMap = await loadItems([row.pesanan_id]);
  const eventsMap = await loadEvents([row.id]);
  return toDTO(row, itemsMap.get(row.pesanan_id) ?? [], eventsMap.get(row.id) ?? []);
}

// ---------------------------------------------------------------------------
// Aksi pengiriman (kirim / selesai / alih-kurir) — dalam transaksi
// ---------------------------------------------------------------------------

/**
 * Jalankan aksi pengiriman:
 * - "kirim"        → pesanan.status_pengiriman='Diantar', dikirim_at=NOW()
 *                    + event "Pengiriman dimulai";
 * - "selesai"      → 'Selesai', selesai_at=NOW(), status_pembayaran → 'Lunas'
 *                    + event "Pengiriman terkirim";
 * - "alih-kurir"   → pesanan.kurir_id = kurirId (user kurir aktif)
 *                    + event "Kurir dialihkan" berisi alasan (≥ 10 karakter).
 * Status TIDAK disimpan di tabel pengiriman — selalu berasal dari pesanan.
 */
export async function updatePengiriman(
  id: number,
  input: UpdatePengirimanInput,
): Promise<PengirimanDTO | null> {
  const rowId = await withTransaction<number | null>(async (conn) => {
    const rows = await runQuery<PengirimanRow[]>(
      conn,
      `${PENGIRIMAN_SELECT} WHERE d.id = ? FOR UPDATE`,
      [id],
    );
    const row = rows[0];
    if (!row) return null;

    const status = labelStatusPengiriman(row.status_pengiriman);
    const transisi = validasiTransisiAksi(status, input.aksi);
    if (!transisi.ok) throw new PengirimanActionError(transisi.message);

    if (input.aksi === "kirim") {
      await runExec(
        conn,
        `UPDATE pesanan SET status_pengiriman = 'Diantar', dikirim_at = NOW() WHERE id = ?`,
        [row.pesanan_id],
      );
      await runExec(
        conn,
        `INSERT INTO pengiriman_event (pengiriman_id, judul, deskripsi) VALUES (?, ?, ?)`,
        [
          row.id,
          "Pengiriman dimulai",
          `${row.kurir_full_name ?? "Kurir"} memulai perjalanan menuju penerima.`.slice(0, 255),
        ],
      );
    } else if (input.aksi === "selesai") {
      await runExec(
        conn,
        `UPDATE pesanan SET status_pengiriman = 'Selesai', selesai_at = NOW() WHERE id = ?`,
        [row.pesanan_id],
      );
      const statusBayar = statusPembayaranSetelahAksi(row.status_pembayaran, "selesai");
      await runExec(
        conn,
        `UPDATE pengiriman SET status_pembayaran = ? WHERE id = ?`,
        [statusBayar, row.id],
      );
      await runExec(
        conn,
        `INSERT INTO pengiriman_event (pengiriman_id, judul, deskripsi) VALUES (?, ?, ?)`,
        [
          row.id,
          "Pengiriman terkirim",
          `Paket dikonfirmasi telah diterima oleh ${row.penerima_nama}.`.slice(0, 255),
        ],
      );
    } else {
      // alih-kurir
      const alasan = validasiAlasanAlihKurir(input.alasan);
      if (!alasan.ok) throw new PengirimanActionError(alasan.message);
      const kurirId = Number(input.kurirId);
      if (!Number.isInteger(kurirId) || kurirId <= 0) {
        throw new PengirimanActionError("Kurir pengganti wajib dipilih.");
      }
      // Validasi kurir = user aktif role kurir (definisi listKurir di pesanan-service).
      const kurirRows = await runQuery<RowDataPacket[]>(
        conn,
        `SELECT id, full_name, phone FROM users
         WHERE id = ? AND role = 'kurir' AND is_active = 1 LIMIT 1`,
        [kurirId],
      );
      const kurirBaru = kurirRows[0] as { full_name: string } | undefined;
      if (!kurirBaru) {
        throw new PengirimanActionError("Kurir pengganti tidak ditemukan atau tidak aktif.");
      }
      await runExec(conn, `UPDATE pesanan SET kurir_id = ? WHERE id = ?`, [kurirId, row.pesanan_id]);
      await runExec(
        conn,
        `INSERT INTO pengiriman_event (pengiriman_id, judul, deskripsi) VALUES (?, ?, ?)`,
        [
          row.id,
          "Kurir dialihkan",
          `${row.kurir_full_name ?? "Kurir belum ditugaskan"} dialihkan ke ${kurirBaru.full_name}. Alasan: ${alasan.alasan}`.slice(0, 255),
        ],
      );
    }
    return row.id;
  });

  if (rowId == null) return null;
  return getPengirimanById(rowId);
}

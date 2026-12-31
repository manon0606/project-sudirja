import "server-only";
import { nomorDokumen } from "@/lib/nomor-dokumen";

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
 * tempat (COD), kredit mengikuti saldo, metode lain sudah lunas.
 */
export function statusPembayaranAwal(metodeBayar: string, total = 1): PengirimanStatusPembayaran {
  const metode = metodeBayar.trim().toLowerCase();
  if (metode.startsWith("kredit")) return total > 0 ? "Belum Lunas" : "Lunas";
  return metode === "tunai" ? "Tagih di Tempat" : "Lunas";
}

/**
 * Efek aksi terhadap status pembayaran baris pengiriman: penyelesaian
 * pengiriman melunasi tagihan "Tagih di Tempat".
 */
export function statusPembayaranSetelahAksi(
  current: PengirimanStatusPembayaran,
  aksi: PengirimanAksi,
): PengirimanStatusPembayaran {
  return aksi === "selesai" && current === "Tagih di Tempat" ? "Lunas" : current;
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

/** Batas hari (YYYY-MM-DD) zona WIB (UTC+7) → instan UTC. */
function wibDayBoundary(ymd: string, endOfDay: boolean): Date | string {
  const d = new Date(`${ymd}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}+07:00`);
  return Number.isNaN(d.getTime()) ? `${ymd} ${endOfDay ? "23:59:59" : "00:00:00"}` : d;
}

// ---------------------------------------------------------------------------
// Generate nomor "DLV-YYYYMMDD-NNN" (urut per hari, MAX+1)
// ---------------------------------------------------------------------------

export async function generateNoPengiriman(conn?: PoolConnection): Promise<string> {
  return nomorDokumen("DLV", conn);
}

// ---------------------------------------------------------------------------
// Dibuat bersama pesanan dan stok. Jika nomor bentrok, createPesananTx
// mengulang seluruh transaksi agar event dan pengiriman tidak terpisah.
export async function buatPengirimanTx(conn: PoolConnection, pesananId: number) {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT p.no_pesanan, p.created_at, p.metode_bayar, p.total, p.catatan_pengiriman,
            pg.nama, pg.telepon, pg.alamat, pg.kecamatan,
            (SELECT ongkir FROM ongkir_kecamatan
             WHERE kecamatan = pg.kecamatan AND is_active = 1 LIMIT 1) AS ongkir
     FROM pesanan p LEFT JOIN pelanggan pg ON pg.id = p.pelanggan_id
     WHERE p.id = ? AND p.asal_pesanan = 'commerce'`, [pesananId],
  );
  const r = rows[0];
  if (!r) throw new Error("Pesanan commerce tidak ditemukan.");
  const nama = (r.nama ?? "").slice(0, 100);
  const result = await runExec(conn,
    `INSERT INTO pengiriman
       (no_pengiriman, pesanan_id, jadwal_kirim, penerima_nama, penerima_telepon,
        alamat, area, ongkir, status_pembayaran, catatan)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [await generateNoPengiriman(conn), pesananId, r.created_at, nama, r.telepon?.slice(0, 30) ?? null,
      r.alamat?.slice(0, 255) ?? null, r.kecamatan?.slice(0, 100) ?? null, r.ongkir ?? 0,
      statusPembayaranAwal(r.metode_bayar, Number(r.total)), r.catatan_pengiriman?.slice(0, 500) || null],
  );
  await runExec(conn,
    "INSERT INTO pengiriman_event (pengiriman_id, judul, deskripsi) VALUES (?, ?, ?)",
    [result.insertId, "Pesanan siap dikirim",
      `Paket pesanan ${r.no_pesanan} untuk ${nama || "pelanggan"} telah diperiksa dan diserahkan ke area dispatch.`.slice(0, 255)],
  );
}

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

/** Detail satu pengiriman tanpa perubahan data. */
export async function getPengirimanById(id: number): Promise<PengirimanDTO | null> {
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
 * - "selesai"      → 'Selesai', selesai_at=NOW(), hanya COD otomatis lunas
 *                    + event "Pengiriman terkirim";
 * - "alih-kurir"   → pesanan.kurir_id = kurirId (user kurir aktif)
 *                    + event "Kurir dialihkan" berisi alasan (≥ 10 karakter).
 * Status TIDAK disimpan di tabel pengiriman — selalu berasal dari pesanan.
 */
export async function updatePengiriman(
  id: number,
  input: UpdatePengirimanInput,
): Promise<PengirimanDTO | null> {
  const rowId = await prosesPengiriman({ id }, input);
  return rowId == null ? null : getPengirimanById(rowId);
}

async function kurirAktif(conn: PoolConnection, id: number) {
  const rows = await runQuery<RowDataPacket[]>(conn,
    "SELECT full_name FROM users WHERE id = ? AND role = 'kurir' AND is_active = 1 LIMIT 1 LOCK IN SHARE MODE", [id]);
  if (!rows[0]) throw new PengirimanActionError("Kurir pengganti tidak ditemukan atau tidak aktif.");
  return String(rows[0].full_name);
}

export async function prosesPengiriman(
  target: { id: number } | { noPesanan: string },
  input: UpdatePengirimanInput,
): Promise<number | null> {
  return withTransaction(async (conn) => {
    // Urutan kunci sama dengan angsuran dan retur.
    const [orders] = await conn.query<RowDataPacket[]>(
      `SELECT id, asal_pesanan, status FROM pesanan WHERE ${"id" in target
        ? "id = (SELECT pesanan_id FROM pengiriman WHERE id = ?)"
        : "no_pesanan = ?"} FOR UPDATE`,
      ["id" in target ? target.id : target.noPesanan],
    );
    const order = orders[0];
    if (!order) return null;
    if (order.asal_pesanan !== "commerce") throw new PengirimanActionError("Pesanan bukan dari commerce.");
    if (order.status === "Dikembalikan" || order.status === "Dibatalkan") {
      throw new PengirimanActionError("Pesanan sudah dikembalikan atau dibatalkan.");
    }
    const rows = await runQuery<PengirimanRow[]>(
      conn,
      `${PENGIRIMAN_SELECT} WHERE d.pesanan_id = ? FOR UPDATE`,
      [order.id],
    );
    const row = rows[0];
    if (!row) return null;

    const status = labelStatusPengiriman(row.status_pengiriman);
    const transisi = validasiTransisiAksi(status, input.aksi);
    if (!transisi.ok) throw new PengirimanActionError(transisi.message);

    if (input.aksi === "kirim") {
      const kurirId = input.kurirId ?? row.kurir_id;
      if (row.kurir_id != null && kurirId !== row.kurir_id) {
        throw new PengirimanActionError("Gunakan alih kurir beserta alasan untuk mengganti kurir.");
      }
      const nama = kurirId == null ? "Kurir" : await kurirAktif(conn, kurirId);
      await runExec(
        conn,
        `UPDATE pesanan SET kurir_id = ?, status_pengiriman = 'Diantar', dikirim_at = NOW() WHERE id = ?`,
        [kurirId, row.pesanan_id],
      );
      await runExec(
        conn,
        `INSERT INTO pengiriman_event (pengiriman_id, judul, deskripsi) VALUES (?, ?, ?)`,
        [
          row.id,
          "Pengiriman dimulai",
          `${nama} memulai perjalanan menuju penerima.`.slice(0, 255),
        ],
      );
    } else if (input.aksi === "selesai") {
      const statusBayar = statusPembayaranSetelahAksi(row.status_pembayaran, "selesai");
      await runExec(
        conn,
        `UPDATE pesanan SET status_pengiriman = 'Selesai', selesai_at = NOW(), status = ? WHERE id = ?`,
        [statusBayar === "Lunas" ? "Selesai" : "Diproses", row.pesanan_id],
      );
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
      const kurirBaru = await kurirAktif(conn, kurirId);
      await runExec(conn, `UPDATE pesanan SET kurir_id = ? WHERE id = ?`, [kurirId, row.pesanan_id]);
      await runExec(
        conn,
        `INSERT INTO pengiriman_event (pengiriman_id, judul, deskripsi) VALUES (?, ?, ?)`,
        [
          row.id,
          "Kurir dialihkan",
          `${row.kurir_full_name ?? "Kurir belum ditugaskan"} dialihkan ke ${kurirBaru}. Alasan: ${alasan.alasan}`.slice(0, 255),
        ],
      );
    }
    return row.id;
  });
}

import "server-only";
import { batasHariWib } from "@/lib/periode-wib";
import { mutasiStok } from "@/lib/mutasi-stok";
import { nomorDokumen } from "@/lib/nomor-dokumen";

import { buatPengirimanTx, PengirimanActionError, prosesPengiriman } from "@/lib/pengiriman-service";
import { alasanTundaRetur, hitungRetur, type RiwayatRetur } from "@/lib/retur-calculation";
import { getPool, query, execute, withTransaction } from "@/lib/db";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import type {
  AddKreditPembayaranInput,
  CreatePesananInput,
  CreateReturInput,
  KreditDTO,
  KreditPembayaranDTO,
  KurirDTO,
  PesananDTO,
  PesananItemDTO,
  PesananPaginationMeta,
  PesananProdukOption,
  PesananStatus,
  ReturDTO,
  ReturItemDTO,
  StatusPengiriman,
} from "@/lib/pesanan-types";
import { alokasikanStok, alokasiRetur, StokPesananError } from "@/lib/penjualan-stok";
import { validatePromoVoucher } from "@/lib/promo-service";
import { catatKomisiPesanan } from "@/lib/komisi-service";
import { getUserByUsername } from "@/lib/user-service";
import { getPelanggan } from "@/lib/pelanggan-service";

// ---------------------------------------------------------------------------
// DTO mappers
// ---------------------------------------------------------------------------

export interface PesananRow {
  id: number;
  no_pesanan: string;
  asal_pesanan: "offline" | "commerce";
  pelanggan_id: number | null;
  kasir_nama: string;
  kasir_username: string;
  status: PesananStatus;
  metode_bayar: string;
  periode_kredit: string | null;
  voucher: string | null;
  diskon_persen: number | string;
  subtotal: number | string;
  diskon_amount: number | string;
  total: number | string;
  uang_diterima: number | string;
  kembalian: number | string;
  bayar_tunai: number | string | null;
  bayar_qris: number | string | null;
  local_id: string | null;
  cash_in: number | string | null;
  cash_out: number | string | null;
  catatan: string | null;
  created_at: Date;
  status_pengiriman: "Menunggu Kurir" | "Diantar" | "Selesai" | null;
  kurir_id: number | null;
  catatan_pengiriman: string | null;
  dikirim_at: Date | null;
  selesai_at: Date | null;
  // Pelanggan ter-join (LEFT JOIN pelanggan)
  pel_kode: string | null;
  pel_nama: string | null;
  pel_email: string | null;
  pel_telepon: string | null;
  pel_alamat: string | null;
  pel_kecamatan: string | null;
  pel_is_member: number | null;
  // Kurir ter-join (LEFT JOIN users)
  kurir_username: string | null;
  kurir_full_name: string | null;
  kurir_phone: string | null;
}

interface KurirRow extends RowDataPacket {
  id: number;
  username: string;
  full_name: string;
  phone: string | null;
  role: string;
}

export async function getKurirById(id: number | null): Promise<KurirDTO | null> {
  if (!id) return null;
  const { rows } = await query<KurirRow[]>(
    `SELECT id, username, full_name, phone, role FROM users WHERE id = ? LIMIT 1`,
    [id],
  );
  const r = rows[0];
  return r ? { id: r.id, username: r.username, fullName: r.full_name, phone: r.phone, role: r.role } : null;
}

const KURIR_ROLE = "kurir";

/** Daftar user ber-role kurir (aktif) — untuk dipilih saat memproses pengiriman. */
export async function listKurir(): Promise<KurirDTO[]> {
  const { rows } = await query<KurirRow[]>(
    `SELECT id, username, full_name, phone, role FROM users WHERE role = ? AND is_active = 1 ORDER BY full_name ASC`,
    [KURIR_ROLE],
  );
  return rows.map((r) => ({ id: r.id, username: r.username, fullName: r.full_name, phone: r.phone, role: r.role }));
}

export function toPesananDTO(row: PesananRow, items: PesananItemDTO[], kurir?: KurirDTO | null): PesananDTO {
  const pelanggan = row.pelanggan_id && row.pel_nama
    ? {
        id: row.pelanggan_id,
        kode: row.pel_kode ?? "",
        nama: row.pel_nama,
        email: row.pel_email,
        telepon: row.pel_telepon,
        alamat: row.pel_alamat,
        kecamatan: row.pel_kecamatan,
        isMember: row.pel_is_member === 1,
      }
    : null;
  return {
    id: row.id,
    noPesanan: row.no_pesanan,
    asal: row.asal_pesanan,
    kasirNama: row.kasir_nama,
    kasirUsername: row.kasir_username,
    status: row.status,
    metodeBayar: row.metode_bayar,
    periodeKredit: row.periode_kredit,
    voucher: row.voucher,
    diskonPersen: Number(row.diskon_persen),
    subtotal: Number(row.subtotal),
    diskonAmount: Number(row.diskon_amount),
    total: Number(row.total),
    uangDiterima: Number(row.uang_diterima),
    kembalian: Number(row.kembalian),
    bayarTunai: row.bayar_tunai == null ? null : Number(row.bayar_tunai),
    bayarQris: row.bayar_qris == null ? null : Number(row.bayar_qris),
    cashIn: row.cash_in == null ? null : Number(row.cash_in),
    cashOut: row.cash_out == null ? null : Number(row.cash_out),
    catatan: row.catatan,
    createdAt: row.created_at.toISOString(),
    items,
    pelanggan,
    statusPengiriman: row.status_pengiriman,
    kurir: kurir ?? (row.kurir_full_name ? { id: row.kurir_id as number, username: row.kurir_username ?? "", fullName: row.kurir_full_name, phone: row.kurir_phone, role: "kurir" } : null),
    catatanPengiriman: row.catatan_pengiriman,
    dikirimAt: row.dikirim_at ? (row.dikirim_at instanceof Date ? row.dikirim_at.toISOString() : new Date(row.dikirim_at).toISOString()) : null,
    selesaiAt: row.selesai_at ? (row.selesai_at instanceof Date ? row.selesai_at.toISOString() : new Date(row.selesai_at).toISOString()) : null,
  };
}

export function toPesananItemDTO(row: {
  id: number;
  produk_id: number | null;
  produk_satuan_id?: number | null;
  satuan_nama?: string | null;
  alokasi_stok?: string | null;
  nama_produk: string;
  qty: number;
  harga: number | string;
  subtotal: number | string;
}): PesananItemDTO {
  return {
    id: row.id,
    produkId: row.produk_id,
    produkSatuanId: row.produk_satuan_id ?? null,
    satuanNama: row.satuan_nama ?? null,
    selisihStok: row.alokasi_stok == null ? 0 : row.qty -
      (JSON.parse(row.alokasi_stok) as { qty: number }[]).reduce((sum, part) => sum + part.qty, 0),
    namaProduk: row.nama_produk,
    qty: row.qty,
    harga: Number(row.harga),
    subtotal: Number(row.subtotal),
  };
}

export function toReturItemDTO(row: {
  id: number;
  pesanan_item_id: number | null;
  nama_produk: string;
  qty: number;
  harga: number | string;
  subtotal: number | string;
}): ReturItemDTO {
  return {
    id: row.id,
    pesananItemId: row.pesanan_item_id,
    namaProduk: row.nama_produk,
    qty: row.qty,
    harga: Number(row.harga),
    subtotal: Number(row.subtotal),
  };
}

/** Identitas pencatat retur (admin yang memproses; POS push boleh tanpa). */
export interface ReturPencatat {
  nama: string;
  username: string;
}

export function toReturDTO(
  row: { id: number; no_retur: string; pesanan_id: number; tipe: "semua" | "sebagian"; alasan: string; catatan: string | null; total_refund: number | string; status: "Selesai" | "Diproses"; created_at: Date; no_pesanan: string; kasir_nama?: string; kasir_username?: string },
  items: ReturItemDTO[],
  pencatat?: ReturPencatat,
): ReturDTO {
  return {
    id: row.id,
    noRetur: row.no_retur,
    noPesanan: row.no_pesanan,
    tipe: row.tipe,
    alasan: row.alasan,
    catatan: row.catatan,
    totalRefund: Number(row.total_refund),
    status: row.status,
    createdAt: row.created_at.toISOString(),
    // Identitas pencatat dari pemanggil (sesi admin); fallback ke kolom row
    // (kosong untuk jalur POS push yang tidak mengirim identitas).
    kasirNama: pencatat?.nama ?? row.kasir_nama ?? "",
    kasirUsername: pencatat?.username ?? row.kasir_username ?? "",
    items,
  };
}

// ---------------------------------------------------------------------------
// List (dengan pagination, search no_pesanan / nama pelanggan, filter status & tanggal, sort)
// ---------------------------------------------------------------------------

const PESANAN_SORT_COLUMNS: Record<string, string> = {
  no_pesanan: "p.no_pesanan",
  created_at: "p.created_at",
  kasir_nama: "p.kasir_nama",
  total: "p.total",
  metode_bayar: "p.metode_bayar",
};

/** SELECT pesanan + LEFT JOIN pelanggan & kurir (utk DTO lengkap). */
const PESANAN_SELECT = `
  SELECT p.*,
         pg.kode AS pel_kode, pg.nama AS pel_nama, pg.email AS pel_email,
         pg.telepon AS pel_telepon, pg.alamat AS pel_alamat,
         pg.kecamatan AS pel_kecamatan, pg.is_member AS pel_is_member,
         u.username AS kurir_username, u.full_name AS kurir_full_name, u.phone AS kurir_phone
  FROM pesanan p
  LEFT JOIN pelanggan pg ON pg.id = p.pelanggan_id
  LEFT JOIN users u ON u.id = p.kurir_id`;

export function parsePesananListParams(params: URLSearchParams) {
  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(params.get("pageSize")) || 10));
  const search = (params.get("search") ?? "").trim().slice(0, 50);
  const status = (params.get("status") ?? "").trim();
  const asal = (params.get("asal") ?? "").trim();
  const statusPengiriman = (params.get("statusPengiriman") ?? "").trim();
  const dateFrom = (params.get("dateFrom") ?? "").trim();
  const dateTo = (params.get("dateTo") ?? "").trim();
  const sortByRaw = params.get("sortBy") ?? "created_at";
  const sortBy = sortByRaw in PESANAN_SORT_COLUMNS ? sortByRaw : "created_at";
  const sortOrder = params.get("sortOrder") === "asc" ? "asc" : "desc";
  // Jaga-jaga: tanggal akhir tidak boleh lebih kecil dari tanggal mulai.
  // Bila invalid, filter tanggal diabaikan (semua data) + flag peringatan.
  let dateRangeInvalid = false;
  if (dateFrom && dateTo && dateTo < dateFrom) {
    dateRangeInvalid = true;
    return { page, pageSize, search, status, asal, statusPengiriman, dateFrom: "", dateTo: "", sortBy, sortOrder, dateRangeInvalid };
  }
  return { page, pageSize, search, status, asal, statusPengiriman, dateFrom, dateTo, sortBy, sortOrder, dateRangeInvalid: false };
}

function buildMeta(total: number, page: number, pageSize: number): PesananPaginationMeta {
  return { page, pageSize, total, totalPages: Math.max(1, Math.ceil(total / pageSize)) };
}

export async function listPesanan(
  opts: ReturnType<typeof parsePesananListParams>,
): Promise<{ items: PesananDTO[]; pagination: PesananPaginationMeta }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.search) {
    // Cari di no_pesanan ATAU nama pelanggan (relasi p.pelanggan_id → pelanggan.nama).
    // Subquery EXISTS dipakai agar tetap valid utk query COUNT yang tidak join pelanggan.
    where.push("(p.no_pesanan LIKE ? OR EXISTS (SELECT 1 FROM pelanggan pgc WHERE pgc.id = p.pelanggan_id AND pgc.nama LIKE ?))");
    params.push(`%${opts.search}%`, `%${opts.search}%`);
  }
  if (opts.status) {
    where.push("p.status = ?");
    params.push(opts.status);
  }
  if (opts.asal === "offline" || opts.asal === "commerce") {
    where.push("p.asal_pesanan = ?");
    params.push(opts.asal);
  }
  if (opts.statusPengiriman) {
    where.push("p.status_pengiriman = ?");
    params.push(opts.statusPengiriman);
  }
  if (opts.dateFrom) {
    where.push("p.created_at >= ?");
    params.push(batasHariWib(opts.dateFrom));
  }
  if (opts.dateTo) {
    where.push("p.created_at < ?");
    params.push(batasHariWib(opts.dateTo, true));
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const countResult = await query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM pesanan p ${whereSql}`,
    params,
  );
  const total = Number(countResult.rows[0]?.total ?? 0);

  const sortColumn = PESANAN_SORT_COLUMNS[opts.sortBy] ?? "p.created_at";
  const dir = opts.sortOrder === "asc" ? "ASC" : "DESC";
  const offset = (opts.page - 1) * opts.pageSize;
  const { rows } = await query<PesananRow[]>(
    `${PESANAN_SELECT}
     ${whereSql}
     ORDER BY ${sortColumn} ${dir}, p.id ${dir}
     LIMIT ? OFFSET ?`,
    [...params, opts.pageSize, offset],
  );
  if (rows.length === 0) {
    return { items: [], pagination: buildMeta(total, opts.page, opts.pageSize) };
  }

  // Load items for all rows in one query (avoid N+1).
  const ids = rows.map((r) => r.id);
  const itemResult = await query<RowDataPacket[]>(
    `SELECT pi.id, pi.pesanan_id, pi.produk_id, pi.produk_satuan_id, s.nama AS satuan_nama,
            pi.nama_produk, pi.qty, pi.harga, pi.subtotal, pi.alokasi_stok
     FROM pesanan_item pi
     LEFT JOIN produk_satuan ps ON ps.id = pi.produk_satuan_id
     LEFT JOIN satuan s ON s.id = ps.satuan_id
     WHERE pi.pesanan_id IN (${ids.map(() => "?").join(",")})
     ORDER BY pi.id ASC`,
    ids,
  );
  const byOrder = new Map<number, PesananItemDTO[]>();
  for (const r of itemResult.rows as RowDataPacket[]) {
    const dto = toPesananItemDTO(r as never);
    const list = byOrder.get(Number(r.pesanan_id)) ?? [];
    list.push(dto);
    byOrder.set(Number(r.pesanan_id), list);
  }

  const finalItems = rows.map((row) => toPesananDTO(row, byOrder.get(row.id) ?? []));
  return { items: finalItems, pagination: buildMeta(total, opts.page, opts.pageSize) };
}

// ---------------------------------------------------------------------------
// Get single pesanan (detail + items)
// ---------------------------------------------------------------------------

export async function getPesananByNo(noPesanan: string, untukRetur = false): Promise<PesananDTO | null> {
  const { rows } = await query<PesananRow[]>(`${PESANAN_SELECT} WHERE p.no_pesanan = ? LIMIT 1`, [noPesanan]);
  const row = rows[0];
  if (!row) return null;
  const { rows: itemRows } = await query<RowDataPacket[]>(
    `SELECT pi.id, pi.produk_id, pi.produk_satuan_id, s.nama AS satuan_nama,
            pi.nama_produk, pi.qty, pi.harga, pi.subtotal, pi.alokasi_stok
     FROM pesanan_item pi
     LEFT JOIN produk_satuan ps ON ps.id = pi.produk_satuan_id
     LEFT JOIN satuan s ON s.id = ps.satuan_id
     WHERE pi.pesanan_id = ? ORDER BY pi.id ASC`,
    [row.id],
  );
  const dto = toPesananDTO(row, itemRows.map((r) => toPesananItemDTO(r as never)));
  if (untukRetur) dto.riwayatRetur = await bacaRiwayat(getPool(), row, itemRows as ItemAsli[]);
  return dto;
}

// ---------------------------------------------------------------------------
// Generate nomor urut ("ORD-YYYYMMDD-NNN" / "RTR-YYYYMMDD-NNN")
// ---------------------------------------------------------------------------

/**
 * True bila error MySQL aman di-retry pada transaksi yang sudah rollback:
 * tabrakan UNIQUE (ER_DUP_ENTRY) maupun deadlock (ER_LOCK_DEADLOCK) — dua
 * INSERT paralel bisa saling mengunci di indeks unik nomor pesanan.
 */
function isDuplikat(e: unknown): boolean {
  const code = (e as { code?: string })?.code;
  return code === "ER_DUP_ENTRY" || code === "ER_LOCK_DEADLOCK";
}

/**
 * Ulangi aksi transaksi saat tabrakan UNIQUE nomor (ER_DUP_ENTRY) — nomor baru
 * digenerate tiap percobaan dan transaksi sebelumnya sudah di-rollback.
 * Backoff acak kecil agar request paralel tidak serempak mencoba lagi.
 */
async function ulangSaatDuplikat<T>(aksi: () => Promise<T>, maksPercobaan = 5): Promise<T> {
  let terakhir: unknown = null;
  for (let percobaan = 0; percobaan < maksPercobaan; percobaan++) {
    try {
      return await aksi();
    } catch (e) {
      if (!isDuplikat(e) && (e as { code?: string })?.code !== "ER_LOCK_DEADLOCK") throw e;
      terakhir = e;
      if (percobaan < maksPercobaan - 1) {
        await new Promise((r) => setTimeout(r, 15 + Math.floor(Math.random() * 45)));
      }
    }
  }
  throw terakhir;
}

/**
 * Nomor pesanan `ORD-YYYYMMDD-NNN` — MAX(suffix)+1 per hari (bukan COUNT, agar
 * penghapusan tidak menghasilkan nomor duplikat). Bila `conn` diberikan, MAX
 * dibaca pada koneksi transaksi yang sama sehingga atomik dengan INSERT-nya.
 */
export async function generateNoPesanan(conn?: PoolConnection): Promise<string> {
  return nomorDokumen("ORD", conn);
}

/** Nomor retur `RTR-YYYYMMDD-NNN` — MAX(suffix)+1 per hari (lihat generateNoPesanan). */
export async function generateNoRetur(conn?: PoolConnection): Promise<string> {
  return nomorDokumen("RTR", conn);
}

// ---------------------------------------------------------------------------
// Helper murni POS (diskon eksplisit & idempotensi) — diuji tanpa DB
// ---------------------------------------------------------------------------

/** Terima number atau string numerik ("2000"); null/""/bukan angka → null. */
export function angkaDari(nilai: unknown): number | null {
  if (typeof nilai === "number") return Number.isFinite(nilai) ? nilai : null;
  if (typeof nilai === "string" && nilai.trim() !== "") {
    const n = Number(nilai);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Bulatkan 2 desimal dan jepit ke rentang 0..batas (dipakai untuk diskon). */
export function jepitDiskon(diskon: number, batas: number): number {
  const bulat = Math.round(diskon * 100) / 100;
  const atas = Math.max(0, batas);
  return Math.min(Math.max(bulat, 0), atas);
}

/**
 * Keputusan penomoran pesanan untuk idempotensi push (murni, tanpa DB).
 *
 * Urutan sesuai kontrak POS:
 *  1. `localId` cocok dengan baris yang ada  → "duplikat" (transaksi sama).
 *  2. `noPesanan` sudah terpakai:
 *     - payload lama tanpa `localId`, atau baris lama ber-`localId` sama → "duplikat".
 *     - `noPesanan` bentrok tetapi `localId` BERBEDA (transaksi asli perangkat
 *       lain) → "nomor_baru": buat pesanan dengan nomor baru dari generator server,
 *       JANGAN buang penjualannya.
 *  3. Selain itu → "no_pesanan_sendiri" (pakai nomor dari perangkat).
 */
export function keputusanNomorPesanan(
  input: { noPesanan: string | null; localId: string | null },
  ada: { cocokLocalId: boolean; adaNoPesanan: boolean; localIdBaris: string | null },
): "duplikat" | "nomor_baru" | "no_pesanan_sendiri" {
  if (input.localId && ada.cocokLocalId) return "duplikat";
  if (!input.noPesanan) return "no_pesanan_sendiri";
  if (!ada.adaNoPesanan) return "no_pesanan_sendiri";
  if (!input.localId) return "duplikat"; // payload lama tanpa localId — perilaku lama
  // localId berbeda (atau baris lama tak ber-localId) → transaksi lain, jangan hilangkan.
  return input.localId === ada.localIdBaris ? "duplikat" : "nomor_baru";
}

/** Hasil createPesananTx — `duplicate` true bila transaksi sudah ada (tanpa tulis baru). */
export interface CreatePesananTxResult {
  pesanan: PesananDTO;
  duplicate: boolean;
}

// ---------------------------------------------------------------------------
// Create pesanan (transaksi)
// ---------------------------------------------------------------------------

export async function createPesananTx(
  input: CreatePesananInput,
  kasir: { nama: string; username: string },
  sumber: "langsung" | "sinkron" = "langsung",
  kodeShift: string | null = null,
): Promise<CreatePesananTxResult | null> {
  if (!Array.isArray(input.items) || !input.items.length) throw new StokPesananError("Item pesanan wajib diisi.");
  // Harga POS dapat berupa string desimal.
  const items = input.items.map((it) => {
    const harga = angkaDari(it.harga);
    const qty = angkaDari(it.qty);
    if (qty == null || harga == null || harga < 0 || !Number.isSafeInteger(qty) || qty < 1 || !it.namaProduk?.trim()) {
      throw new StokPesananError("Jumlah, harga, atau nama item tidak valid.");
    }
    return { ...it, qty, harga };
  });
  // Validasi & perhitungan dilakukan SEBELUM transaksi: query read-only tidak
  // menahan koneksi transaksi (penyebab pool habis pada create paralel) dan
  // transaksi menjadi sesingkat mungkin — hanya berisi tulis di koneksinya.
  // Waktu transaksi asli di perangkat (bukan waktu push) — hanya dipakai bila valid.
  const waktuTerjadi = (() => {
    if (!input.terjadiAt) return null;
    const d = new Date(input.terjadiAt);
    return Number.isNaN(d.getTime()) ? null : d;
  })();
  // Items adalah sumber kebenaran subtotal. Bila POS mengirim `subtotal`
  // sendiri, nilai itu hanya untuk validasi silang — selisih dicatat tetapi
  // TIDAK menggagalkan transaksi (offline-first).
  const subtotalItems = items.reduce((sum, it) => sum + it.harga * it.qty, 0);
  const subtotalPos = angkaDari(input.subtotal);
  if (subtotalPos != null && Math.abs(subtotalPos - subtotalItems) > 0.01) {
    console.warn(`[pesanan] subtotal POS (${subtotalPos}) ≠ Σ items (${subtotalItems}) — memakai hitungan items.`);
  }
  const subtotal = subtotalItems;

  // Diskon: bila POS mengirim `diskonAmount` eksplisit, NILAI ITU yang dipakai
  // (diskon benar-benar diberikan di meja kasir — offline-first), dijepit
  // 0..subtotal. Selain itu perilaku lama: voucher → diskon dari tabel promo.
  // `voucher` selalu disimpan apa adanya.
  const diskonEksplisit = angkaDari(input.diskonAmount);
  let diskonPersen = 0;
  let diskonAmount = 0;
  let voucherKode: string | null = null;
  let promoId: number | null = null;
  if (diskonEksplisit != null) {
    diskonAmount = jepitDiskon(diskonEksplisit, subtotal);
    const persenPos = angkaDari(input.diskonPersen);
    diskonPersen = persenPos != null ? Math.min(Math.max(Math.round(persenPos * 100) / 100, 0), 100) : 0;
    voucherKode = typeof input.voucher === "string" && input.voucher.trim()
      ? input.voucher.trim().slice(0, 50)
      : null;
  } else if (input.voucher) {
    const voucherTrim = input.voucher.trim();
    // Guard panjang kolom pesanan.voucher (VARCHAR(50)) — tolak dengan pesan
    // jelas, bukan ER_DATA_TOO_LONG di dalam transaksi.
    if (voucherTrim.length > 50) throw new Error("VOUCHER_INVALID:Kode voucher maksimal 50 karakter.");
    const valid = await validatePromoVoucher(voucherTrim, subtotal);
    if (!valid.valid || !valid.promo) {
      throw new Error(`VOUCHER_INVALID:${valid.message}`);
    }
    voucherKode = valid.promo.kode;
    promoId = valid.promo.id;
    diskonPersen = valid.promo.tipe === "Diskon %" ? valid.promo.nilaiDiskon : 0;
    diskonAmount = valid.promo.diskonAmount;
  }
  const total = subtotal - diskonAmount;
  const uangDiterima = angkaDari(input.uangDiterima) ?? 0;
  const kembalian = metodeBayarTunai(input.metodeBayar) ? Math.max(0, uangDiterima - total) : 0;
  // Pembayaran parsial dari POS — disimpan bila dikirim (null untuk record lama).
  const bulat2 = (n: number) => Math.round(n * 100) / 100;
  const bayarTunaiPos = angkaDari(input.bayarTunai);
  const bayarQrisPos = angkaDari(input.bayarQris);
  const bayarTunai = bayarTunaiPos == null ? null : bulat2(Math.max(0, bayarTunaiPos));
  const bayarQris = bayarQrisPos == null ? null : bulat2(Math.max(0, bayarQrisPos));
  // Kunci idempotensi transaksi lokal perangkat POS (unik, lintas perangkat).
  const localId = typeof input.localId === "string" && input.localId.trim()
    ? input.localId.trim().slice(0, 64)
    : null;

  // Asal pesanan & relasi pelanggan commerce.
  const asal = input.asal === "commerce" ? "commerce" : "offline";
  const isCommerce = asal === "commerce";
  const isKreditBayar = input.metodeBayar.trim().toLowerCase().startsWith("kredit");
  // Status utama:
  //  - commerce       → 'Diproses' (diproses + dikirim kurir)
  //  - kredit (POS)   → 'Diproses' — BELUM lunas, bukan 'Selesai'
  //  - lainnya (tunai dll) → 'Selesai'
  const statusUtama: PesananStatus = isCommerce || isKreditBayar ? "Diproses" : "Selesai";

  // Commerce WAJIB terkait pelanggan dari master (pelanggan_id), bukan input bebas.
  let pelangganId: number | null = null;
  if (isCommerce) {
    if (input.pelangganId == null || !Number.isInteger(input.pelangganId)) {
      throw new Error("PELANGGAN_REQUIRED");
    }
    // Validasi pelanggan terdaftar di master.
    const existing = await getPelanggan(input.pelangganId);
    if (!existing) throw new Error("PELANGGAN_NOT_FOUND");
    pelangganId = existing.id;
  }
  // Identitas kasir untuk komisi — dibaca di luar transaksi.
  const kasirUser = await getUserByUsername(kasir.username);

  const noPesananPos = (input.noPesanan ?? "").trim().slice(0, 32) || null;

  // Retry seluruh transaksi bila tabrakan unik (ER_DUP_ENTRY) — nomor baru
  // digenerate tiap percobaan dan transaksi sebelumnya sudah di-rollback.
  const hasil = await ulangSaatDuplikat(() => withTransaction<
    { noPesanan: string; id: number; duplicate: boolean } | null
  >(async (conn) => {
    // --- Idempotensi push offline ---
    // 1) `localId` (kunci transaksi lokal perangkat) diperiksa lebih dulu —
    //    penjualan perangkat lain tidak pernah dianggap duplikat walau
    //    `no_pesanan`-nya kebetulan sama (fallback device_id sama).
    // 2) Baru fallback `no_pesanan` (perilaku lama untuk payload tanpa localId).
    let cocokLocalId = false;
    let adaNoPesanan = false;
    let localIdBaris: string | null = null;
    let noPesananBaris: string | null = null;
    let idBaris: number | null = null;
    if (localId) {
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT id, no_pesanan, local_id FROM pesanan WHERE local_id = ? LIMIT 1`,
        [localId],
      );
      const r = rows[0] as { id: number; no_pesanan: string; local_id: string | null } | undefined;
      if (r) {
        cocokLocalId = true;
        localIdBaris = r.local_id;
        noPesananBaris = r.no_pesanan;
        idBaris = r.id;
      }
    }
    if (!cocokLocalId && noPesananPos) {
      const [rows] = await conn.query<RowDataPacket[]>(
        `SELECT id, no_pesanan, local_id FROM pesanan WHERE no_pesanan = ? LIMIT 1`,
        [noPesananPos],
      );
      const r = rows[0] as { id: number; no_pesanan: string; local_id: string | null } | undefined;
      if (r) {
        adaNoPesanan = true;
        localIdBaris = r.local_id;
        noPesananBaris = r.no_pesanan;
        idBaris = r.id;
      }
    }
    const keputusan = keputusanNomorPesanan(
      { noPesanan: noPesananPos, localId },
      { cocokLocalId, adaNoPesanan, localIdBaris },
    );
    if (keputusan === "duplikat") {
      // Transaksi yang sama sudah tercatat — balikkan data lama tanpa tulis baru.
      if (noPesananBaris == null || idBaris == null) return null;
      return { noPesanan: noPesananBaris, id: idBaris, duplicate: true };
    }
    // Penomoran DI DALAM transaksi dengan koneksi yang sama dengan INSERT-nya,
    // sehingga MAX+1 tidak bisa dibaca dari state berbeda oleh koneksi lain.
    // Keputusan "nomor_baru": noPesanan bentrok dengan transaksi perangkat LAIN
    // (localId berbeda) → pakai nomor baru dari generator server, jangan buang penjualan.
    const generated = keputusan === "nomor_baru" || !noPesananPos
      ? (await generateNoPesanan(conn))
      : noPesananPos;
    const [result] = await conn.query<ResultSetHeader>(
      `INSERT INTO pesanan
        (no_pesanan, asal_pesanan, pelanggan_id, kasir_nama, kasir_username, status, metode_bayar, periode_kredit,
         voucher, diskon_persen, subtotal, diskon_amount, total, uang_diterima, kembalian, catatan,
         cash_in, cash_out, status_pengiriman, catatan_pengiriman, bayar_tunai, bayar_qris, local_id, kode_shift)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        generated,
        asal,
        pelangganId,
        kasir.nama,
        kasir.username,
        statusUtama,
        input.metodeBayar,
        input.periodeKredit ?? null,
        voucherKode,
        diskonPersen,
        subtotal,
        diskonAmount,
        total,
        uangDiterima,
        kembalian,
        input.catatan?.slice(0, 255) || null,
        input.cashIn != null && Number.isFinite(Number(input.cashIn)) ? Number(input.cashIn) : null,
        input.cashOut != null && Number.isFinite(Number(input.cashOut)) ? Number(input.cashOut) : null,
        isCommerce ? "Menunggu Kurir" : null,
        null,
        bayarTunai,
        bayarQris,
        localId, kodeShift,
      ],
    );

    // Waktu transaksi asli di perangkat POS (bukan waktu push).
    if (waktuTerjadi) {
      await conn.query(`UPDATE pesanan SET created_at = ? WHERE id = ?`, [waktuTerjadi, result.insertId]);
    }

    // Tandai voucher terpakai (kuota berkurang 1).
    if (promoId != null) {
      await conn.query(`UPDATE promo SET jumlah_digunakan = jumlah_digunakan + 1 WHERE id = ?`, [promoId]);
    } else if (sumber === "sinkron" && voucherKode && diskonAmount > 0) {
      // Diskon sudah diberikan saat offline. Catat pemakaian hanya pada
      // INSERT baru, tanpa menolak transaksi bila promo kini berakhir.
      await conn.query(
        "UPDATE promo SET jumlah_digunakan = jumlah_digunakan + 1 WHERE kode = ?",
        [voucherKode],
      );
    }

    // Komisi: jika kasir yang login punya akun user operasional (username sama),
    // catat komisi sesuai aturan role user tersebut (identitas dibaca di luar transaksi).
    if (kasirUser) {
      await catatKomisiPesanan(conn, {
        userId: kasirUser.id,
        pesananId: result.insertId,
        role: kasirUser.role,
        dasarKomisi: subtotal,
      });
    }

    for (const it of items) {
      const { produkId, produkSatuanId, alokasi } = await alokasikanStok(conn, it, generated, sumber === "sinkron");
      const [item] = await conn.query<ResultSetHeader>(
        `INSERT INTO pesanan_item (pesanan_id, produk_id, produk_satuan_id, nama_produk, qty, harga, subtotal, alokasi_stok, konsinyasi_tercatat)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
        [result.insertId, produkId, produkSatuanId, it.namaProduk, it.qty, it.harga, it.harga * it.qty, JSON.stringify(alokasi)],
      );
      if (produkId != null) {
        await catatTerjualKonsinyasi(conn, result.insertId, item.insertId, produkId, produkSatuanId, it.qty);
      }
    }

    if (isCommerce) await buatPengirimanTx(conn, result.insertId);
    return { noPesanan: generated, id: result.insertId, duplicate: false };
  }));
  if (!hasil) return null;
  // Baca ulang SETELAH commit — di dalam transaksi, koneksi pool lain bisa
  // membaca state pre-commit sehingga hasil tampak null/tidak berubah.
  const dto = await getPesananByNo(hasil.noPesanan);
  return dto ? { pesanan: dto, duplicate: hasil.duplicate } : null;
}

/** Catat qty terjual ke konsinyasi aktif (first-in) utk produk & satuan tsb. */
async function catatTerjualKonsinyasi(conn: PoolConnection, pesananId: number, itemId: number, produkId: number, produkSatuanId: number | null, qty: number): Promise<void> {
  if (qty <= 0) return;
  // Konsinyasi aktif yg itemnya memuat produk ini (dan satuan cocok bila ada).
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT ki.id, ki.qty_konsinyasi, ki.qty_terjual, ki.qty_dikembalikan, k.no_konsinyasi,
            ki.harga_beli, (SELECT nama FROM supplier WHERE id=k.supplier_id) AS supplier
     FROM konsinyasi_item ki
     JOIN konsinyasi k ON k.id = ki.konsinyasi_id AND k.status = 'aktif'
     WHERE ki.produk_id = ?
       AND (ki.produk_satuan_id = ? OR (? IS NULL AND ki.produk_satuan_id IS NULL))
     ORDER BY k.tanggal ASC, k.id ASC, ki.id ASC FOR UPDATE`,
    [produkId, produkSatuanId, produkSatuanId],
  );
  let sisa = qty;
  for (const r of rows) {
    if (sisa <= 0) break;
    const sisaKuota = Math.max(0, r.qty_konsinyasi - r.qty_terjual - r.qty_dikembalikan);
    const catat = Math.min(sisa, sisaKuota);
    if (catat > 0) {
      await conn.query(`UPDATE konsinyasi_item SET qty_terjual = qty_terjual + ? WHERE id = ?`, [catat, r.id]);
      await conn.query(
        `INSERT INTO beban_konsinyasi
          (pesanan_id, pesanan_item_id, konsinyasi_item_id, no_konsinyasi, supplier_nama, harga_beli, qty)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [pesananId, itemId, r.id, r.no_konsinyasi, r.supplier ?? "", r.harga_beli, catat],
      );
      sisa -= catat;
    }
  }
}

function metodeBayarTunai(metode: string): boolean {
  return metode.trim().toLowerCase() === "tunai";
}

// ---------------------------------------------------------------------------
// Retur (transaksi) — insert retur + retur_item, update status pesanan.
// ---------------------------------------------------------------------------

/** Error validasi retur — dipetakan route ke 422 (bukan 500). */
export class ReturError extends Error {
  code: "VALIDATION_ERROR";
  details?: Record<string, string>;
  constructor(message: string, details?: Record<string, string>) {
    super(message);
    this.name = "ReturError";
    this.code = "VALIDATION_ERROR";
    this.details = details;
  }
}

interface ItemAsli extends RowDataPacket {
  id: number;
  nama_produk: string;
  harga: string | number;
  qty: number;
  produk_id: number | null;
  produk_satuan_id: number | null;
  alokasi_stok: string | null;
  konsinyasi_tercatat: number;
}

function cocokkanItem(items: ItemAsli[], id: number | null | undefined, nama: string, harga: number) {
  if (id != null) return items.find((i) => i.id === Number(id));
  const calon = items.filter((i) => i.nama_produk.trim().toLowerCase() === nama.trim().toLowerCase());
  if (calon.length === 1) return calon[0];
  const tepat = calon.filter((i) => Number(i.harga) === harga);
  if (tepat.length === 1) return tepat[0];
  if (calon.length) throw new ReturError("Item ambigu. Pilih satuan melalui ID item pesanan.");
}

async function bacaRiwayat(
  conn: PoolConnection | ReturnType<typeof getPool>, order: RowDataPacket | PesananRow, items: ItemAsli[],
): Promise<RiwayatRetur> {
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT ri.pesanan_item_id, ri.nama_produk, ri.harga, ri.qty, ri.subtotal
     FROM retur_item ri JOIN retur_pesanan rp ON rp.id = ri.retur_id WHERE rp.pesanan_id = ?`, [order.id],
  );
  const qty: Record<number, number> = {};
  let nilai = 0;
  for (const r of rows) {
    const item = cocokkanItem(items, r.pesanan_item_id, r.nama_produk, Number(r.harga));
    if (!item) throw new ReturError("Riwayat retur tidak cocok dengan pesanan.");
    qty[item.id] = (qty[item.id] ?? 0) + Number(r.qty);
    nilai += Number(r.subtotal);
  }
  const [[saldo]] = await conn.query<RowDataPacket[]>(
    `SELECT (SELECT SUM(total_refund) FROM retur_pesanan WHERE pesanan_id = ?) AS refund,
            (SELECT SUM(jumlah) FROM kredit_pembayaran WHERE pesanan_id = ?) AS cicilan`,
    [order.id, order.id],
  );
  const gabungan = order.bayar_tunai != null || order.bayar_qris != null
    ? Number(order.bayar_tunai) + Number(order.bayar_qris) : null;
  const tunai = metodeBayarTunai(order.metode_bayar) ? Number(order.uang_diterima) : 0;
  // Transaksi lama tanpa rincian pembayaran dicatat lunas sebesar total.
  const terbayar = order.metode_bayar.toLowerCase().startsWith("kredit")
    ? Number(saldo.cicilan) : Math.min(Number(order.total), gabungan ?? (tunai || Number(order.total)));
  return { qty, nilai, terbayar: Math.max(0, terbayar), refund: Number(saldo.refund) };
}

export class KonflikRetur extends ReturError {}

function cekRefund(input: CreateReturInput, nominal: number) {
  if (input.refundPratinjau !== undefined && input.refundPratinjau !== nominal) {
    throw new KonflikRetur(`Nominal retur berubah. Pratinjau Rp${input.refundPratinjau}, server Rp${nominal}. Periksa kembali sebelum mengembalikan dana.`);
  }
}

function cekReturUlang(input: CreateReturInput, lama: ReturDTO) {
  cekRefund(input, lama.totalRefund);
  // Bandingkan juga isi retur nol rupiah. Dua retur kredit bisa sama-sama tanpa refund.
  if (input.tipe !== lama.tipe || !Array.isArray(input.items) || input.items.length !== lama.items.length ||
    lama.items.some((item, i) => {
      const baru = input.items[i];
      return !baru || baru.namaProduk !== item.namaProduk || angkaDari(baru.qty) !== item.qty ||
        angkaDari(baru.harga) !== item.harga ||
        (baru.pesananItemId != null && baru.pesananItemId !== item.pesananItemId);
    })) {
    throw new KonflikRetur("Nomor retur sudah tercatat dengan rincian berbeda.");
  }
}

async function validasiItemRetur(conn: PoolConnection, order: RowDataPacket, input: CreateReturInput) {
  if (!Array.isArray(input.items) || !input.items.length) throw new ReturError("Item retur wajib diisi.");
  const [items] = await conn.query<ItemAsli[]>(
    `SELECT id, nama_produk, qty, harga, produk_id, produk_satuan_id, alokasi_stok, konsinyasi_tercatat
     FROM pesanan_item WHERE pesanan_id = ? ORDER BY id`, [order.id],
  );
  const riwayat = await bacaRiwayat(conn, order, items);
  const jumlahSebelumnya = Object.values(riwayat.qty).reduce((sum, qty) => sum + qty, 0);
  if (input.qtyReturSebelumnya !== undefined && input.qtyReturSebelumnya !== jumlahSebelumnya) {
    throw new KonflikRetur("Riwayat retur berubah. Tutup formulir dan buka ulang pesanan.");
  }
  const terpakai = { ...riwayat.qty };
  const pilihan = input.items.map((it, index) => {
    const label = `items[${index}]`;
    const harga = angkaDari(it?.harga);
    const qty = angkaDari(it?.qty);
    if (!qty || !Number.isSafeInteger(qty) || qty < 1 || harga == null || harga < 0) {
      throw new ReturError("Harga atau jumlah retur tidak valid.");
    }
    const pi = cocokkanItem(items, it.pesananItemId, it.namaProduk ?? "", harga);
    if (!pi) throw new ReturError("Item retur tidak sesuai dengan pesanan.", { [label]: "Item tidak ditemukan pada pesanan." });
    const sudah = terpakai[pi.id] ?? 0;
    const sisa = pi.qty - sudah;
    if (qty > sisa) {
      throw new ReturError("Qty retur melebihi jumlah pada pesanan.", { [label]: `Maksimal ${Math.max(0, sisa)}.` });
    }
    if (harga > Number(pi.harga)) {
      throw new ReturError("Harga retur melebihi harga pada pesanan.", { [label]: `Maksimal ${Number(pi.harga)}.` });
    }
    terpakai[pi.id] = sudah + qty;
    return { id: pi.id, pi, sudah, qty };
  });
  const asli = items.map((i) => ({ id: i.id, qty: i.qty, harga: Number(i.harga) }));
  return { pilihan, ...hitungRetur(Number(order.total), asli, riwayat, pilihan) };
}

export async function createReturTx(
  noPesanan: string,
  input: CreateReturInput,
  pencatat?: ReturPencatat,
  kodeShift: string | null = null,
  terjadiAt: Date | null = null,
): Promise<{ retur: ReturDTO; created: boolean } | null> {
  // Retry seluruh transaksi bila tabrakan nomor retur (ER_DUP_ENTRY) — nomor
  // auto-generated baru digenerate tiap percobaan; bila noRetur dari POS yang
  // bentrok, percobaan berikutnya menemukannya lewat cek idempotensi.
  return ulangSaatDuplikat(() => withTransaction(async (conn) => {
    const [pesananRows] = await conn.query<RowDataPacket[]>(
      // FOR UPDATE: dua retur bersamaan atas pesanan yang sama diserialisasi
      // di baris pesanan ini, sehingga validasi qty di bawah tidak bisa
      // dilewati oleh request paralel.
      `SELECT id, asal_pesanan, status_pengiriman, total, metode_bayar, uang_diterima, bayar_tunai, bayar_qris, status FROM pesanan WHERE no_pesanan = ? LIMIT 1 FOR UPDATE`,
      [noPesanan],
    );
    const pesananId = (pesananRows as Array<{ id: number }>)[0]?.id;
    if (!pesananId) return null;

    const order = pesananRows[0];
    const kredit = order.metode_bayar.toLowerCase().startsWith("kredit");
    if (!pencatat && kredit && input.refundPratinjau === undefined) {
      throw new KonflikRetur("Nominal refund POS tidak tersedia. Periksa retur di perangkat asal.");
    }

    // Penomoran DI DALAM transaksi dengan koneksi yang sama dengan INSERT-nya.
    const noRetur = (input.noRetur ?? "").trim().slice(0, 32) || (await generateNoRetur(conn));

    // Idempotensi push offline: `noRetur` yang sudah tercatat tidak boleh
    // membuat retur / mengembalikan stok dua kali.
    const [dupRows] = await conn.query<RowDataPacket[]>(
      `SELECT id, pesanan_id FROM retur_pesanan WHERE no_retur = ? LIMIT 1`,
      [noRetur],
    );
    if ((dupRows as RowDataPacket[]).length > 0) {
      if (dupRows[0].pesanan_id !== pesananId) throw new KonflikRetur("Nomor retur sudah dipakai pesanan lain.");
      const sudah = await bacaReturByNo(conn, noRetur, pencatat);
      if (sudah) cekReturUlang(input, sudah);
      return sudah ? { retur: sudah, created: false } : null;
    }

    if (order.status === "Dibatalkan") throw new ReturError("Pesanan sudah dibatalkan.");
    // Periksa setelah retry identik, saat baris pesanan masih terkunci bersama alur pengiriman.
    const tunda = alasanTundaRetur(order.asal_pesanan, order.status_pengiriman);
    if (tunda) throw new ReturError(tunda);
    const { pilihan, subtotal, totalRefund, lengkap, sisaPiutang } = await validasiItemRetur(conn, order, input);
    cekRefund(input, totalRefund);

    const [result] = await conn.query<ResultSetHeader>(
      `INSERT INTO retur_pesanan (no_retur, pesanan_id, tipe, alasan, catatan, total_refund, kode_shift, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))`,
      [noRetur, pesananId, input.tipe, input.alasan, input.catatan?.slice(0, 255) || null, totalRefund, kodeShift, terjadiAt],
    );

    for (const [index, { pi, qty, sudah }] of pilihan.entries()) {
      await conn.query(
        `INSERT INTO retur_item (retur_id, pesanan_item_id, nama_produk, qty, harga, subtotal)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [result.insertId, pi.id, pi.nama_produk, qty, pi.harga, subtotal[index]],
      );
      const catatan = `${noRetur} — retur ${pi.nama_produk}`;
      if (pi.alokasi_stok != null) {
        for (const part of alokasiRetur(pi.alokasi_stok, sudah, qty)) {
          await mutasiStok(conn, part.satuanId, part.qty, catatan);
        }
      } else {
        // Pesanan sebelum migrasi tidak menyimpan rincian pemotongan stok.
        let satuan = pi.produk_satuan_id;
        if (satuan == null && pi.produk_id != null) {
          const [rows] = await conn.query<RowDataPacket[]>(
            "SELECT id FROM produk_satuan WHERE produk_id = ? ORDER BY harga, id LIMIT 1", [pi.produk_id],
          );
          satuan = rows[0]?.id;
        }
        if (satuan != null) await mutasiStok(conn, satuan, qty, catatan);
      }
      if (pi.konsinyasi_tercatat) {
        await balikBebanKonsinyasi(conn, pi.id, result.insertId, sudah, qty);
      } else if (pi.produk_id != null) {
        await batalkanTerjualKonsinyasi(conn, pi.produk_id, pi.produk_satuan_id, qty);
      }
    }

    const commerce = order.asal_pesanan === "commerce";
    if (commerce && kredit) {
      await conn.query("UPDATE pengiriman SET status_pembayaran = ? WHERE pesanan_id = ?",
        [sisaPiutang ? "Belum Lunas" : "Lunas", pesananId]);
    }
    const status = lengkap || !kredit ? "Dikembalikan" : sisaPiutang ? "Diproses" : "Selesai";
    await conn.query("UPDATE pesanan SET status = ? WHERE id = ?", [status, pesananId]);

    // Baca retur lengkap utk respons — pakai conn (koneksi transaksi) agar
    // membaca state yg belum commit, bukan pool lain.
    const dibuat = await bacaReturByNo(conn, noRetur, pencatat);
    return dibuat ? { retur: dibuat, created: true } : null;
  }));
}

/** Baca 1 retur + itemnya (dipakai jalur create dan jalur idempotensi). */
async function bacaReturByNo(conn: PoolConnection, noRetur: string, pencatat?: ReturPencatat): Promise<ReturDTO | null> {
  const [returRows] = await conn.query<RowDataPacket[]>(
    `SELECT r.id, r.no_retur, r.pesanan_id, r.tipe, r.alasan, r.catatan, r.total_refund, r.status, r.created_at,
            p.no_pesanan
     FROM retur_pesanan r JOIN pesanan p ON p.id = r.pesanan_id
     WHERE r.no_retur = ? LIMIT 1`,
    [noRetur],
  );
  const returRow = (returRows as RowDataPacket[])[0];
  if (!returRow) return null;
  const [itemRows] = await conn.query<RowDataPacket[]>(
    `SELECT id, pesanan_item_id, nama_produk, qty, harga, subtotal
     FROM retur_item WHERE retur_id = ? ORDER BY id ASC`,
    [returRow.id],
  );
  return toReturDTO(
    returRow as never,
    (itemRows as RowDataPacket[]).map((r) => toReturItemDTO(r as never)),
    pencatat,
  );
}

/** Kembalikan hanya alokasi asal item, mengikuti urutan penjualan. */
async function balikBebanKonsinyasi(
  conn: PoolConnection, itemId: number, returId: number, sudah: number, qty: number,
) {
  const [alokasi] = await conn.query<RowDataPacket[]>(
    `SELECT id, konsinyasi_item_id, qty FROM beban_konsinyasi
     WHERE pesanan_item_id = ? AND retur_id = 0 ORDER BY id`, [itemId],
  );
  for (const bagian of alokasi) {
    if (!qty) break;
    const lewati = Math.min(sudah, bagian.qty);
    sudah -= lewati;
    const kembali = Math.min(qty, bagian.qty - lewati);
    if (!kembali) continue;
    qty -= kembali;
    const [ubah] = await conn.query<ResultSetHeader>(
      `UPDATE konsinyasi_item ki JOIN konsinyasi k ON k.id = ki.konsinyasi_id
       SET ki.qty_terjual = ki.qty_terjual - ?
       WHERE ki.id = ? AND k.status = 'aktif'`, [kembali, bagian.konsinyasi_item_id],
    );
    if (!ubah.affectedRows) continue;
    await conn.query(
      `INSERT INTO beban_konsinyasi
        (pesanan_id, pesanan_item_id, konsinyasi_item_id, retur_id, no_konsinyasi, supplier_nama, harga_beli, qty)
       SELECT pesanan_id, pesanan_item_id, konsinyasi_item_id, ?, no_konsinyasi, supplier_nama, harga_beli, ?
       FROM beban_konsinyasi WHERE id = ?`, [returId, -kembali, bagian.id],
    );
  }
}

/** Retur pesanan lama hanya mengurangi saldo lama, tanpa mengambil alokasi baru. */
async function batalkanTerjualKonsinyasi(
  conn: PoolConnection,
  produkId: number,
  produkSatuanId: number | null,
  qty: number,
): Promise<void> {
  if (qty <= 0) return;
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT ki.id, ki.qty_terjual_lama AS qty_terjual
     FROM konsinyasi_item ki
     JOIN konsinyasi k ON k.id = ki.konsinyasi_id AND k.status = 'aktif'
     WHERE ki.produk_id = ?
       AND (ki.produk_satuan_id = ? OR (? IS NULL AND ki.produk_satuan_id IS NULL))
     ORDER BY k.tanggal ASC, k.id ASC, ki.id ASC FOR UPDATE`,
    [produkId, produkSatuanId, produkSatuanId],
  );
  let sisa = qty;
  for (const r of rows as Array<{ id: number; qty_terjual: number }>) {
    if (sisa <= 0) break;
    const kembalikan = Math.min(sisa, r.qty_terjual);
    if (kembalikan > 0) {
      await conn.query(`UPDATE konsinyasi_item SET qty_terjual = qty_terjual - ?, qty_terjual_lama = qty_terjual_lama - ? WHERE id = ?`, [
        kembalikan, kembalikan,
        r.id,
      ]);
      sisa -= kembalikan;
    }
  }
}

// ---------------------------------------------------------------------------
// Produk untuk search di form buat pesanan (aktif, dengan harga & stok).
// ---------------------------------------------------------------------------

export async function searchPesananProduk(
  search: string,
  limit = 10,
): Promise<PesananProdukOption[]> {
  const q = search.trim();
  const params: unknown[] = [];
  let whereSql = "WHERE p.status = 'active'";
  if (q) {
    whereSql += " AND (p.sku LIKE ? OR p.nama LIKE ?)";
    params.push(`%${q}%`, `%${q}%`);
  }

  const { rows } = await query<RowDataPacket[]>(
    `SELECT p.id AS produk_id, p.sku, p.nama,
            MIN(ps.harga) AS harga,
            COALESCE((SELECT SUM(st.qty) FROM stok st JOIN produk_satuan ps2 ON ps2.id = st.produk_satuan_id WHERE ps2.produk_id = p.id), 0) AS stok
     FROM produk p
     JOIN produk_satuan ps ON ps.produk_id = p.id
     ${whereSql}
     GROUP BY p.id, p.sku, p.nama
     HAVING stok > 0
     ORDER BY p.nama ASC
     LIMIT ?`,
    [...params, Math.min(50, Math.max(1, limit))],
  );
  const base = rows as Array<{ produk_id: number; sku: string; nama: string; harga: number; stok: number }>;
  // Load satuan utk semua produk hasil (sekali query).
  const ids = base.map((r) => r.produk_id);
  const satuanMap = new Map<number, Array<{ produkSatuanId: number; satuanNama: string; harga: number }>>();
  if (ids.length) {
    const { rows: satRows } = await query<RowDataPacket[]>(
      `SELECT ps.id AS ps_id, ps.produk_id AS pid, s.nama AS satuan_nama, ps.harga
       FROM produk_satuan ps JOIN satuan s ON s.id = ps.satuan_id
       WHERE ps.produk_id IN (${ids.map(() => "?").join(",")})
       ORDER BY ps.id ASC`,
      ids,
    );
    for (const r of satRows as Array<{ ps_id: number; pid: number; satuan_nama: string; harga: number }>) {
      const list = satuanMap.get(r.pid) ?? [];
      list.push({ produkSatuanId: Number(r.ps_id), satuanNama: r.satuan_nama, harga: Number(r.harga) });
      satuanMap.set(r.pid, list);
    }
  }
  return base.map((r) => ({
    produkId: Number(r.produk_id),
    sku: r.sku as string,
    nama: r.nama as string,
    harga: Number(r.harga),
    stok: Number(r.stok),
    satuan: satuanMap.get(Number(r.produk_id)) ?? [],
  }));
}

// ---------------------------------------------------------------------------
// Kredit — list pesanan kredit + agregat pembayaran angsuran
// ---------------------------------------------------------------------------

export function parseKreditListParams(params: URLSearchParams) {
  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(params.get("pageSize")) || 10));
  const search = (params.get("search") ?? "").trim().slice(0, 50);
  const dateFrom = (params.get("dateFrom") ?? "").trim();
  const dateTo = (params.get("dateTo") ?? "").trim();
  const sortByRaw = params.get("sortBy") ?? "created_at";
  const allowed = ["no_pesanan", "created_at", "kasir_nama", "total", "totalDibayar"];
  const sortBy = allowed.includes(sortByRaw) ? sortByRaw : "created_at";
  const sortOrder = params.get("sortOrder") === "asc" ? "asc" : "desc";
  // Sama dgn pesanan: tanggal akhir tidak boleh < tanggal mulai → abaikan filter.
  let dateRangeInvalid = false;
  if (dateFrom && dateTo && dateTo < dateFrom) {
    dateRangeInvalid = true;
    return { page, pageSize, search, dateFrom: "", dateTo: "", sortBy, sortOrder, dateRangeInvalid };
  }
  return { page, pageSize, search, dateFrom, dateTo, sortBy, sortOrder, dateRangeInvalid: false };
}

const NILAI_RETUR = `COALESCE((SELECT SUM(ri.subtotal) FROM retur_pesanan rp
  JOIN retur_item ri ON ri.retur_id = rp.id WHERE rp.pesanan_id = p.id), 0)`;

function saldoKredit(total: number | string, potongan: number | string) {
  return Math.max(0, Math.round(Number(total) * 100) - Math.round(Number(potongan) * 100)) / 100;
}

export async function listKredit(
  opts: ReturnType<typeof parseKreditListParams>,
  nomor?: string,
): Promise<{ items: KreditDTO[]; pagination: PesananPaginationMeta }> {
  const where: string[] = ["p.metode_bayar LIKE 'Kredit%'"];
  const params: unknown[] = [];
  if (nomor) {
    where.push("p.no_pesanan = ?");
    params.push(nomor);
  } else if (opts.search) {
    where.push("p.no_pesanan LIKE ?");
    params.push(`%${opts.search}%`);
  }
  if (opts.dateFrom) {
    where.push("p.created_at >= ?");
    params.push(batasHariWib(opts.dateFrom));
  }
  if (opts.dateTo) {
    where.push("p.created_at < ?");
    params.push(batasHariWib(opts.dateTo, true));
  }
  const whereSql = `WHERE ${where.join(" AND ")}`;

  const countResult = await query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM pesanan p ${whereSql}`,
    params,
  );
  const total = Number(countResult.rows[0]?.total ?? 0);

  const neto = `GREATEST(0, p.total - ${NILAI_RETUR})`;
  const cicilan = "COALESCE((SELECT SUM(jumlah) FROM kredit_pembayaran k WHERE k.pesanan_id = p.id), 0)";
  const sortColumn = opts.sortBy === "totalDibayar" ? `LEAST(${neto}, ${cicilan})`
    : opts.sortBy === "total" ? neto : `p.${opts.sortBy}`;
  const dir = opts.sortOrder === "asc" ? "ASC" : "DESC";
  const offset = (opts.page - 1) * opts.pageSize;
  const { rows } = await query<(PesananRow & { nilai_retur: string })[]>(
    `SELECT p.*, ${NILAI_RETUR} AS nilai_retur FROM pesanan p ${whereSql}
     ORDER BY ${sortColumn} ${dir}, p.id ${dir}
     LIMIT ? OFFSET ?`,
    [...params, opts.pageSize, offset],
  );
  if (rows.length === 0) {
    return { items: [], pagination: buildMeta(total, opts.page, opts.pageSize) };
  }

  // Items + pembayaran utk semua baris dalam 2 query batch (hindari N+1).
  const ids = rows.map((r) => r.id);
  const itemResult = await query<RowDataPacket[]>(
    `SELECT id, produk_id, nama_produk, qty, harga, subtotal, pesanan_id
     FROM pesanan_item WHERE pesanan_id IN (${ids.map(() => "?").join(",")}) ORDER BY id ASC`,
    ids,
  );
  const itemsByOrder = new Map<number, PesananItemDTO[]>();
  for (const r of itemResult.rows as RowDataPacket[]) {
    const dto = toPesananItemDTO(r as never);
    const list = itemsByOrder.get(Number(r.pesanan_id)) ?? [];
    list.push(dto);
    itemsByOrder.set(Number(r.pesanan_id), list);
  }
  const payResult = await query<RowDataPacket[]>(
    `SELECT id, pesanan_id, jumlah, dicatat_oleh, catatan, created_at
     FROM kredit_pembayaran WHERE pesanan_id IN (${ids.map(() => "?").join(",")}) ORDER BY id ASC`,
    ids,
  );
  const payByOrder = new Map<number, KreditPembayaranDTO[]>();
  for (const r of payResult.rows as RowDataPacket[]) {
    const dto: KreditPembayaranDTO = {
      id: Number(r.id),
      jumlah: Number(r.jumlah),
      dicatatOleh: r.dicatat_oleh as string,
      catatan: r.catatan as string | null,
      createdAt: (r.created_at as Date).toISOString(),
    };
    const list = payByOrder.get(Number(r.pesanan_id)) ?? [];
    list.push(dto);
    payByOrder.set(Number(r.pesanan_id), list);
  }

  const items = rows.map((row) => {
    const pembayaran = payByOrder.get(row.id) ?? [];
    const total = saldoKredit(row.total, row.nilai_retur);
    const totalDibayar = Math.min(total, saldoKredit(pembayaran.reduce((s, p) => s + p.jumlah, 0), 0));
    const sisa = saldoKredit(total, totalDibayar);
    return {
      ...toPesananDTO(row, itemsByOrder.get(row.id) ?? []),
      total,
      totalDibayar,
      sisa,
      isLunas: sisa === 0,
      pembayaran,
      periodeKredit: row.periode_kredit,
    } as KreditDTO;
  });
  return { items, pagination: buildMeta(total, opts.page, opts.pageSize) };
}

/** Ambil satu pesanan kredit + pembayarannya. */
export async function getKreditByNo(noPesanan: string): Promise<KreditDTO | null> {
  const list = await listKredit({
    page: 1,
    pageSize: 1,
    search: noPesanan,
    dateFrom: "",
    dateTo: "",
    sortBy: "created_at",
    sortOrder: "desc",
    dateRangeInvalid: false,
  }, noPesanan);
  const found = list.items.find((k) => k.noPesanan === noPesanan);
  return found ?? null;
}

/** Catat pembayaran angsuran kredit (transaksi) — tidak boleh melebihi sisa. */
export async function addKreditPembayaranTx(
  noPesanan: string,
  input: AddKreditPembayaranInput,
  dicatatOleh: string,
  kodeShift: string | null = null,
  terjadiAt: Date | null = null,
): Promise<{ kredit: KreditDTO; duplicate: boolean } | null> {
  const status = await withTransaction<"baru" | "duplikat" | null>(async (conn) => {
    const [pesananRows] = await conn.query<RowDataPacket[]>(
      `SELECT id, total, metode_bayar, asal_pesanan, status_pengiriman FROM pesanan WHERE no_pesanan = ? LIMIT 1 FOR UPDATE`,
      [noPesanan],
    );
    const pesanan = pesananRows[0];
    if (!pesanan) return null;
    if (!pesanan.metode_bayar.toLowerCase().startsWith("kredit")) {
      throw new Error("Pesanan ini bukan pesanan kredit.");
    }
    const jumlah = angkaDari(input.jumlah);
    if (jumlah == null || jumlah <= 0 || Math.round(jumlah * 100) / 100 !== jumlah) {
      throw new Error("Jumlah pembayaran harus lebih dari 0 dan maksimal dua desimal.");
    }
    // Idempotensi push offline: `clientRef` yang sudah tercatat tidak boleh
    // dibukukan dua kali — cukup balikkan keadaan terakhir apa adanya.
    const clientRef = (input.clientRef ?? "").trim() || null;
    if (clientRef && clientRef.length > 64) throw new Error("Referensi pembayaran maksimal 64 karakter.");
    if (clientRef) {
      const [dup] = await conn.query<RowDataPacket[]>(
        `SELECT pesanan_id, jumlah FROM kredit_pembayaran WHERE client_ref = ? LIMIT 1`,
        [clientRef],
      );
      if (dup.length) {
        if (dup[0].pesanan_id !== pesanan.id || Number(dup[0].jumlah) !== jumlah) {
          throw new Error("Referensi pembayaran sudah dipakai transaksi lain.");
        }
        return "duplikat";
      }
    }
    const [[saldo]] = await conn.query<RowDataPacket[]>(
      `SELECT ${NILAI_RETUR} AS nilai_retur,
              (SELECT SUM(jumlah) FROM kredit_pembayaran WHERE pesanan_id = p.id) AS terbayar
       FROM pesanan p WHERE p.id = ?`, [pesanan.id],
    );
    const sisa = saldoKredit(saldoKredit(pesanan.total, saldo.nilai_retur), saldo.terbayar);
    if (jumlah > sisa) throw new Error(`Jumlah pembayaran melebihi sisa (${sisa}).`);
    await conn.query(
      `INSERT INTO kredit_pembayaran (pesanan_id, jumlah, dicatat_oleh, catatan, client_ref, kode_shift, created_at) VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, CURRENT_TIMESTAMP))`,
      [pesanan.id, jumlah, dicatatOleh, input.catatan?.slice(0, 255) || null, clientRef, kodeShift, terjadiAt],
    );
    if (jumlah >= sisa) {
      const commerce = pesanan.asal_pesanan === "commerce";
      if (commerce) {
        await conn.query("UPDATE pengiriman SET status_pembayaran = 'Lunas' WHERE pesanan_id = ?", [pesanan.id]);
      }
      if (!commerce || pesanan.status_pengiriman === "Selesai") {
        await conn.query("UPDATE pesanan SET status = 'Selesai' WHERE id = ?", [pesanan.id]);
      }
    }
    return "baru";
  });
  if (!status) return null;
  const kredit = await getKreditByNo(noPesanan);
  return kredit ? { kredit, duplicate: status === "duplikat" } : null;
}

// ---------------------------------------------------------------------------
// Pengembalian (retur) — list
// ---------------------------------------------------------------------------

export function parseReturListParams(params: URLSearchParams) {
  const page = Math.max(1, Number(params.get("page")) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(params.get("pageSize")) || 10));
  const search = (params.get("search") ?? "").trim().slice(0, 50);
  const dateFrom = (params.get("dateFrom") ?? "").trim();
  const dateTo = (params.get("dateTo") ?? "").trim();
  const sortByRaw = params.get("sortBy") ?? "created_at";
  const allowed = ["no_retur", "created_at", "no_pesanan", "total_refund"];
  const sortBy = allowed.includes(sortByRaw) ? sortByRaw : "created_at";
  const sortOrder = params.get("sortOrder") === "asc" ? "asc" : "desc";
  return { page, pageSize, search, dateFrom, dateTo, sortBy, sortOrder };
}

export async function listRetur(
  opts: ReturnType<typeof parseReturListParams>,
): Promise<{ items: ReturDTO[]; pagination: PesananPaginationMeta }> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (opts.search) {
    where.push("(r.no_retur LIKE ? OR p.no_pesanan LIKE ?)");
    params.push(`%${opts.search}%`, `%${opts.search}%`);
  }
  if (opts.dateFrom) {
    where.push("r.created_at >= ?");
    params.push(batasHariWib(opts.dateFrom));
  }
  if (opts.dateTo) {
    where.push("r.created_at < ?");
    params.push(batasHariWib(opts.dateTo, true));
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";

  const countResult = await query<RowDataPacket[]>(
    `SELECT COUNT(*) AS total FROM retur_pesanan r JOIN pesanan p ON p.id = r.pesanan_id ${whereSql}`,
    params,
  );
  const total = Number(countResult.rows[0]?.total ?? 0);

  const sortColumn =
    opts.sortBy === "total_refund" ? "r.total_refund"
      : opts.sortBy === "no_pesanan" ? "p.no_pesanan"
      : opts.sortBy === "no_retur" ? "r.no_retur"
      : "r.created_at";
  const dir = opts.sortOrder === "asc" ? "ASC" : "DESC";
  const offset = (opts.page - 1) * opts.pageSize;
  const { rows } = await query<RowDataPacket[]>(
    `SELECT r.id, r.no_retur, r.pesanan_id, r.tipe, r.alasan, r.catatan, r.total_refund, r.status, r.created_at,
            p.no_pesanan, p.kasir_nama, p.kasir_username
     FROM retur_pesanan r JOIN pesanan p ON p.id = r.pesanan_id
     ${whereSql}
     ORDER BY ${sortColumn} ${dir}, r.id ${dir}
     LIMIT ? OFFSET ?`,
    [...params, opts.pageSize, offset],
  );
  if (rows.length === 0) {
    return { items: [], pagination: buildMeta(total, opts.page, opts.pageSize) };
  }

  const returIds = (rows as RowDataPacket[]).map((r) => Number(r.id));
  const itemResult = await query<RowDataPacket[]>(
    `SELECT id, retur_id, pesanan_item_id, nama_produk, qty, harga, subtotal
     FROM retur_item WHERE retur_id IN (${returIds.map(() => "?").join(",")}) ORDER BY id ASC`,
    returIds,
  );
  const itemsByRetur = new Map<number, ReturItemDTO[]>();
  for (const r of itemResult.rows as RowDataPacket[]) {
    const dto = toReturItemDTO(r as never);
    const list = itemsByRetur.get(Number(r.retur_id)) ?? [];
    list.push(dto);
    itemsByRetur.set(Number(r.retur_id), list);
  }

  const items = (rows as RowDataPacket[]).map((r) =>
    toReturDTO(
      r as never,
      itemsByRetur.get(Number(r.id)) ?? [],
    ),
  );
  return { items, pagination: buildMeta(total, opts.page, opts.pageSize) };
}

// ---------------------------------------------------------------------------
// Commerce — proses pengiriman (assign kurir & ubah status pengiriman)
// ---------------------------------------------------------------------------

/**
 * Assign kurir / ubah status pengiriman untuk pesanan commerce.
 * - kurirId diberikan & status menjadi 'Diantar' (atau status yang diminta)
 * - status 'Selesai' → set selesai_at
 * Hanya berlaku utk pesanan asal='commerce'.
 */
export async function updatePengirimanPesanan(
  noPesanan: string,
  input: { kurirId?: number | null; statusPengiriman?: StatusPengiriman },
): Promise<PesananDTO | null> {
  if (input.statusPengiriman === "Menunggu Kurir" ||
      (input.statusPengiriman === undefined && input.kurirId == null)) {
    throw new PengirimanActionError("Status pengiriman tidak dapat direset.");
  }
  const selesai = input.statusPengiriman === "Selesai";
  if (selesai && input.kurirId !== undefined) {
    throw new PengirimanActionError("Kurir tidak dapat diganti saat menyelesaikan pengiriman.");
  }
  const id = await prosesPengiriman({ noPesanan }, {
    aksi: selesai ? "selesai" : "kirim",
    kurirId: input.kurirId ?? undefined,
  });
  return id == null ? null : getPesananByNo(noPesanan);
}

export { execute };

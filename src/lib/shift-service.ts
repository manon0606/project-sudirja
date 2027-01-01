import "server-only";

import { getPool, query, withTransaction } from "@/lib/db";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type {
  BukaShiftInput,
  RekapShiftDTO,
  ShiftDetailDTO,
  ShiftDTO,
  ShiftKasDTO,
  ShiftKasInput,
  TutupShiftInput,
} from "@/lib/shift-types";

interface ShiftRow extends RowDataPacket {
  id: number;
  kode: string;
  device_id: string;
  client_ref_tutup: string | null;
  cashier_id: number | null;
  cashier_username: string;
  cashier_nama: string;
  status: "Buka" | "Tutup";
  opening_balance: string;
  closing_balance: string | null;
  setoran: string | null;
  selisih: string | null;
  catatan: string | null;
  opened_at: Date | string;
  closed_at: Date | string | null;
}

interface ShiftKasRow extends RowDataPacket {
  id: number;
  tipe: "masuk" | "keluar";
  jumlah: string;
  catatan: string | null;
  dicatat_oleh: string;
  occurred_at: Date | string;
}

/** Nilai uang selalu string desimal 2 angka (mengikuti `decimal(14,2)`). */
function uang(v: unknown): string {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n.toFixed(2) : "0.00";
}

function iso(v: Date | string): string {
  return v instanceof Date ? v.toISOString() : new Date(v).toISOString();
}

function isoOrNull(v: Date | string | null): string | null {
  return v === null ? null : iso(v);
}

function toDTO(row: ShiftRow): ShiftDTO {
  return {
    id: row.id,
    kode: row.kode,
    deviceId: row.device_id,
    cashierId: row.cashier_id,
    cashierUsername: row.cashier_username,
    cashierNama: row.cashier_nama,
    status: row.status,
    openingBalance: uang(row.opening_balance),
    closingBalance: row.closing_balance === null ? null : uang(row.closing_balance),
    setoran: row.setoran === null ? null : uang(row.setoran),
    selisih: row.selisih === null ? null : uang(row.selisih),
    catatan: row.catatan,
    openedAt: iso(row.opened_at),
    closedAt: isoOrNull(row.closed_at),
  };
}

function toKasDTO(row: ShiftKasRow): ShiftKasDTO {
  return {
    id: row.id,
    tipe: row.tipe,
    jumlah: uang(row.jumlah),
    catatan: row.catatan,
    dicatatOleh: row.dicatat_oleh,
    occurredAt: iso(row.occurred_at),
  };
}

const SELECT_SHIFT = `SELECT id, kode, device_id, client_ref_tutup, cashier_id, cashier_username, cashier_nama,
        status, opening_balance, closing_balance, setoran, selisih, catatan, opened_at, closed_at
  FROM shift`;

async function ambilShift(kode: string): Promise<ShiftRow | null> {
  const { rows } = await query<ShiftRow[]>(`${SELECT_SHIFT} WHERE kode = ? LIMIT 1`, [kode]);
  return rows[0] ?? null;
}

/**
 * Rekap satu shift: transaksi dari `pesanan` pada jendela shift, refund yang
 * selesai, dan pergerakan kas dari `shift_kas`.
 */
export async function hitungRekap(shiftId: number, cashierUsername: string, openedAt: Date | string, closedAt: Date | string | null, openingBalance: unknown, db: PoolConnection | ReturnType<typeof getPool> = getPool()): Promise<RekapShiftDTO> {
  const mulai = new Date(openedAt);
  const [[shift]] = await db.query<RowDataPacket[]>("SELECT kode FROM shift WHERE id = ?", [shiftId]);
  if (!shift) throw new Error("Shift tidak ditemukan.");
  const selesai = closedAt ? new Date(closedAt) : new Date();

  const [jualRows] = await db.query<(RowDataPacket & { jumlah_transaksi: number; total_penjualan: string; total_tunai: string; total_kredit: string })[]>(
    `SELECT COUNT(*) AS jumlah_transaksi,
            COALESCE(SUM(p.total), 0) AS total_penjualan,
            COALESCE(SUM(CASE
              WHEN LOWER(p.metode_bayar) LIKE 'kredit%' THEN 0
              WHEN p.bayar_tunai IS NOT NULL THEN LEAST(p.total, GREATEST(0, p.bayar_tunai))
              WHEN p.bayar_qris IS NOT NULL THEN LEAST(p.total, GREATEST(0, p.total - p.bayar_qris))
              WHEN LOWER(p.metode_bayar) = 'tunai' THEN p.total
              WHEN LOWER(p.metode_bayar) LIKE 'parsial%' THEN LEAST(p.total, GREATEST(0, COALESCE(p.uang_diterima, 0)))
              ELSE 0 END), 0) AS total_tunai,
            COALESCE(SUM(CASE WHEN LOWER(p.metode_bayar) LIKE 'kredit%' THEN p.total ELSE 0 END), 0) AS total_kredit
     FROM pesanan p
     WHERE (p.kode_shift = ? OR (p.kode_shift IS NULL AND p.kasir_username = ? AND p.created_at >= ? AND p.created_at < ?))
       AND p.status <> 'Dibatalkan'`,
    [shift.kode, cashierUsername, mulai, selesai],
  );
  const j = jualRows[0];

  const [retRows] = await db.query<(RowDataPacket & { retur: string })[]>(
    `SELECT COALESCE(SUM(r.total_refund), 0) AS retur
     FROM retur_pesanan r
     JOIN pesanan p ON p.id = r.pesanan_id
     WHERE (r.kode_shift = ? OR (r.kode_shift IS NULL AND p.kasir_username = ? AND r.created_at >= ? AND r.created_at < ?))
       AND r.status = 'Selesai'`,
    [shift.kode, cashierUsername, mulai, selesai],
  );

  const [[kredit]] = await db.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(jumlah), 0) AS angsuran FROM kredit_pembayaran
     WHERE kode_shift = ? OR (kode_shift IS NULL AND dicatat_oleh = ? AND created_at >= ? AND created_at < ?)`,
    [shift.kode, cashierUsername, mulai, selesai],
  );
  const angsuran = Number(kredit.angsuran);
  const [kasRows] = await db.query<(RowDataPacket & { kas_masuk: string; kas_keluar: string })[]>(
    `SELECT COALESCE(SUM(CASE WHEN tipe = 'masuk' THEN jumlah ELSE 0 END), 0) AS kas_masuk,
            COALESCE(SUM(CASE WHEN tipe = 'keluar' THEN jumlah ELSE 0 END), 0) AS kas_keluar
     FROM shift_kas WHERE shift_id = ?`,
    [shiftId],
  );

  const totalPenjualan = Number(j.total_penjualan);
  const totalTunai = Number(j.total_tunai);
  const totalKredit = Number(j.total_kredit);
  const retur = Number(retRows[0].retur);
  const kasMasuk = Number(kasRows[0].kas_masuk);
  const kasKeluar = Number(kasRows[0].kas_keluar);
  const harapanKas = Number(openingBalance ?? 0) + totalTunai + angsuran + kasMasuk - kasKeluar - retur;

  return {
    jumlahTransaksi: Number(j.jumlah_transaksi),
    totalPenjualan: uang(totalPenjualan),
    totalTunai: uang(totalTunai),
    totalNonTunai: uang(totalPenjualan - totalTunai - totalKredit),
    totalKredit: uang(totalKredit),
    retur: uang(retur),
    angsuran: uang(angsuran),
    kasMasuk: uang(kasMasuk),
    kasKeluar: uang(kasKeluar),
    harapanKas: uang(harapanKas),
  };
}

/** Kode shift server: `SHIFT-YYYYMMDD-NNN` (urut per hari). */
async function generateKodeShift(conn: PoolConnection): Promise<string> {
  const now = new Date();
  const tgl = now.toISOString().slice(0, 10).replace(/-/g, "");
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS n FROM shift WHERE kode LIKE ?`,
    [`SHIFT-${tgl}-%`],
  );
  const n = Number(rows[0]?.n ?? 0) + 1;
  return `SHIFT-${tgl}-${String(n).padStart(3, "0")}`;
}

export class ShiftError extends Error {}

function nominal(nilai: string, nama: string): string {
  const n = Number(nilai);
  if (!nilai.trim() || !Number.isFinite(n) || n < 0 || n >= 1e12 || Number(n.toFixed(2)) !== n) {
    throw new ShiftError(`${nama} harus nominal nonnegatif dengan maksimal dua angka desimal.`);
  }
  return uang(n);
}

function referensi(nilai?: string | null) {
  const ref = nilai?.trim() || null;
  if (ref && ref.length > 64) throw new ShiftError("clientRef maksimal 64 karakter.");
  return ref;
}

// Belum ada baris yang dapat dikunci saat kasir pertama kali membuka shift.
// Kunci per database juga melindungi nomor urut otomatis lintas proses Next.
export async function bukaShift(input: BukaShiftInput): Promise<{ shift: ShiftDTO; created: boolean }> {
  const conn = await getPool().getConnection();
  let terkunci = false;
  try {
    const [[lock]] = await conn.query<RowDataPacket[]>(
      "SELECT GET_LOCK(CONCAT('shift:', LEFT(DATABASE(), 58)), 5) AS berhasil",
    );
    if (lock.berhasil !== 1) throw new ShiftError("Pembukaan shift sedang sibuk. Coba lagi.");
    terkunci = true;
    return await bukaTerkunci(conn, input);
  } finally {
    try {
      if (terkunci) await conn.query("SELECT RELEASE_LOCK(CONCAT('shift:', LEFT(DATABASE(), 58)))");
      conn.release();
    } catch (error) {
      conn.destroy();
      throw error;
    }
  }
}

async function bukaTerkunci(conn: PoolConnection, input: BukaShiftInput) {
  const clientRef = referensi(input.clientRef);
  const kasir = input.cashierUsername.trim();
  const device = input.deviceId.trim();
  const modal = nominal(input.openingBalance, "Modal awal");
  const kodeAsal = input.kode?.trim();
  if (kasir.length > 50 || device.length > 32 || (kodeAsal && kodeAsal.length > 32)) {
    throw new ShiftError("Identitas kasir, perangkat, atau kode shift terlalu panjang.");
  }
  if (clientRef) {
    const [[lama]] = await conn.query<ShiftRow[]>(`${SELECT_SHIFT} WHERE client_ref = ? LIMIT 1`, [clientRef]);
    if (lama) {
      if (lama.cashier_username !== kasir || lama.device_id !== device ||
          uang(lama.opening_balance) !== modal || (kodeAsal && lama.kode !== kodeAsal)) {
        throw new ShiftError("clientRef sudah dipakai untuk pembukaan shift berbeda.");
      }
      return { shift: toDTO(lama), created: false };
    }
  }
  const [[aktif]] = await conn.query<ShiftRow[]>(
    `${SELECT_SHIFT} WHERE cashier_username = ? AND status = 'Buka' LIMIT 1`, [kasir],
  );
  if (aktif) throw new ShiftError(`Shift ${aktif.kode} masih Buka untuk kasir ini. Tutup dulu sebelum membuka yang baru.`);
  const kode = kodeAsal || await generateKodeShift(conn);
  const [[lama]] = await conn.query<ShiftRow[]>(`${SELECT_SHIFT} WHERE kode = ? LIMIT 1`, [kode]);
  if (lama) throw new ShiftError(`Kode shift ${kode} sudah dipakai.`);
  const awal = input.openedAt ? new Date(input.openedAt) : new Date();
  if (!Number.isFinite(awal.getTime())) throw new ShiftError("Waktu buka shift tidak valid.");
  await conn.query(
    `INSERT INTO shift (kode, device_id, cashier_id, cashier_username, cashier_nama, opening_balance, client_ref, opened_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [kode, device, input.cashierId ?? null, kasir, input.cashierNama.trim().slice(0, 100), modal, clientRef, awal],
  );
  const [[baris]] = await conn.query<ShiftRow[]>(`${SELECT_SHIFT} WHERE kode = ?`, [kode]);
  return { shift: toDTO(baris), created: true };
}

async function kunciShift(conn: PoolConnection, kode: string) {
  const [[baris]] = await conn.query<ShiftRow[]>(`${SELECT_SHIFT} WHERE kode = ? LIMIT 1 FOR UPDATE`, [kode.trim()]);
  if (!baris) throw new ShiftError(`Shift ${kode} tidak ditemukan.`);
  return baris;
}

export function tutupShift(input: TutupShiftInput) {
  return withTransaction(conn => tutupTerkunci(conn, input));
}

async function tutupTerkunci(conn: PoolConnection, input: TutupShiftInput) {
  const clientRef = referensi(input.clientRef);
  const baris = await kunciShift(conn, input.kode);
  const closing = nominal(input.closingBalance, "Saldo akhir");
  const setor = input.setoran?.trim() ? nominal(input.setoran, "Setoran") : null;
  const catatan = input.catatan?.trim().slice(0, 255) || null;
  if (baris.status === "Tutup") {
    const sebelumnya = uang(Number(baris.closing_balance) - Number(baris.selisih));
    if (clientRef !== baris.client_ref_tutup || closing !== uang(baris.closing_balance) ||
        (setor ?? sebelumnya) !== uang(baris.setoran) || catatan !== baris.catatan) {
      throw new ShiftError("Shift sudah ditutup dengan referensi atau rincian berbeda. Periksa setoran.");
    }
    return { shift: toDTO(baris), duplicate: true };
  }

  // POS offline dapat mengirim penutupan setelah shift berikutnya dimulai.
  const waktuTutup = input.closedAt ? new Date(input.closedAt) : new Date();
  if (!Number.isFinite(waktuTutup.getTime())) throw new ShiftError("Waktu tutup shift tidak valid.");
  // Samakan presisi dengan opened_at dan closed_at sesuai pembulatan server MySQL.
  const [rows] = await conn.query<(RowDataPacket & { tutup: Date })[]>(
    "SELECT CAST(? AS DATETIME) AS tutup", [waktuTutup],
  );
  const closedAt = rows[0].tutup;
  if (closedAt < new Date(baris.opened_at)) {
    throw new ShiftError("Waktu tutup shift tidak valid.");
  }
  const rekap = await hitungRekap(
    baris.id,
    baris.cashier_username,
    baris.opened_at,
    closedAt,
    baris.opening_balance,
    conn,
  );
  const setoran = setor ?? rekap.harapanKas;
  const selisih = uang(Number(closing) - Number(rekap.harapanKas));

  await conn.query(
    `UPDATE shift
     SET status = 'Tutup', closing_balance = ?, setoran = ?, selisih = ?, catatan = ?,
         client_ref_tutup = ?, closed_at = ?
     WHERE id = ? AND status = 'Buka'`,
    [
      closing,
      setoran,
      selisih,
      catatan,
      clientRef,
      closedAt,
      baris.id,
    ],
  );

  const [[sesudah]] = await conn.query<ShiftRow[]>(`${SELECT_SHIFT} WHERE id = ?`, [baris.id]);
  return { shift: { ...toDTO(sesudah), rekap }, duplicate: false };
}

/**
 * Catat kas masuk/keluar pada shift yang sedang berjalan.
 * Idempoten pada `clientRef`.
 */
export function catatKas(input: ShiftKasInput) {
  return withTransaction(conn => catatKasTerkunci(conn, input));
}

async function catatKasTerkunci(conn: PoolConnection, input: ShiftKasInput) {
  const clientRef = referensi(input.clientRef);
  if (!clientRef) throw new ShiftError("clientRef wajib diisi.");
  const baris = await kunciShift(conn, input.kode);
  const jumlah = nominal(input.jumlah, "Jumlah kas");
  const waktu = input.occurredAt ? new Date(input.occurredAt) : new Date();
  if (!Number.isFinite(waktu.getTime())) throw new ShiftError("Waktu kas tidak valid.");
  const [sudah] = await conn.query<ShiftKasRow[]>(
    `SELECT id, shift_id, tipe, jumlah, catatan, dicatat_oleh, occurred_at FROM shift_kas WHERE client_ref = ? LIMIT 1`,
    [clientRef],
  );
  const lama = sudah[0];
  if (lama) {
    if (lama.shift_id !== baris.id || lama.tipe !== input.tipe || Number(lama.jumlah) !== Number(input.jumlah)
      || lama.dicatat_oleh !== input.dicatatOleh.trim().slice(0, 100)
      || lama.catatan !== (input.catatan?.trim().slice(0, 255) || null)) {
      throw new ShiftError("clientRef sudah dipakai untuk transaksi kas berbeda.");
    }
    return { kas: toKasDTO(lama), duplicate: true };
  }
  if (baris.status === "Tutup") throw new ShiftError(`Shift ${baris.kode} sudah ditutup.`);

  if (!["masuk", "keluar"].includes(input.tipe)) throw new ShiftError("Tipe kas harus 'masuk' atau 'keluar'.");
  if (Number(jumlah) <= 0) throw new ShiftError("Jumlah kas harus lebih dari nol.");

  await conn.query(
    `INSERT INTO shift_kas (shift_id, tipe, jumlah, catatan, dicatat_oleh, client_ref, occurred_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      baris.id,
      input.tipe,
      jumlah,
      input.catatan?.trim().slice(0, 255) || null,
      input.dicatatOleh.trim().slice(0, 100),
      clientRef,
      waktu,
    ],
  );
  const [rows] = await conn.query<ShiftKasRow[]>(
    `SELECT id, tipe, jumlah, catatan, dicatat_oleh, occurred_at FROM shift_kas WHERE client_ref = ? LIMIT 1`,
    [clientRef],
  );
  return { kas: toKasDTO(rows[0]), duplicate: false };
}

export interface ListShiftParams {
  status?: "Buka" | "Tutup" | null;
  cashierUsername?: string | null;
  limit?: number;
}

export async function listShift(params: ListShiftParams = {}): Promise<ShiftDTO[]> {
  const where: string[] = [];
  const args: unknown[] = [];
  if (params.status) {
    where.push("status = ?");
    args.push(params.status);
  }
  if (params.cashierUsername) {
    where.push("cashier_username = ?");
    args.push(params.cashierUsername.trim());
  }
  args.push(Math.min(Math.max(params.limit ?? 50, 1), 200));
  const { rows } = await query<ShiftRow[]>(
    `${SELECT_SHIFT} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ?`,
    args,
  );
  return rows.map(toDTO);
}

/** Detail satu shift + rekap + seluruh pergerakan kas di dalamnya. */
export async function getShiftDetail(kode: string): Promise<ShiftDetailDTO | null> {
  const baris = await ambilShift(kode.trim());
  if (!baris) return null;
  const rekap = await hitungRekap(
    baris.id,
    baris.cashier_username,
    baris.opened_at,
    baris.closed_at,
    baris.opening_balance,
  );
  const { rows } = await query<ShiftKasRow[]>(
    `SELECT id, tipe, jumlah, catatan, dicatat_oleh, occurred_at
     FROM shift_kas WHERE shift_id = ? ORDER BY id ASC`,
    [baris.id],
  );
  return { ...toDTO(baris), rekap, kas: rows.map(toKasDTO) };
}

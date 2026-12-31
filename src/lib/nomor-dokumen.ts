import "server-only";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import { query } from "@/lib/db";

// Identitas tabel dan kolom hanya berasal dari daftar tetap ini.
const dokumen = {
  ORD: ["pesanan", "no_pesanan"],
  RTR: ["retur_pesanan", "no_retur"],
  DLV: ["pengiriman", "no_pengiriman"],
  KON: ["konsinyasi", "no_konsinyasi"],
  PO: ["pembelian", "no_pembelian"],
} as const;

/** Pertahankan tanggal lokal server dan pola penguncian masing-masing transaksi. */
export async function nomorDokumen(kode: keyof typeof dokumen, conn?: PoolConnection) {
  const [tabel, kolom] = dokumen[kode];
  const now = new Date();
  const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}`;
  const prefix = `${kode}-${ymd}-`;
  const kunci = conn && kode !== "PO" ? " FOR UPDATE" : "";
  const sql = `SELECT COALESCE(MAX(CAST(SUBSTRING(${kolom}, ?) AS UNSIGNED)), 0) AS maks
               FROM ${tabel} WHERE ${kolom} LIKE ?${kunci}`;
  const args = [prefix.length + 1, `${prefix}%`];
  const rows = conn ? (await conn.query<RowDataPacket[]>(sql, args))[0] : (await query<RowDataPacket[]>(sql, args)).rows;
  return prefix + String(Number(rows[0].maks) + 1).padStart(3, "0");
}

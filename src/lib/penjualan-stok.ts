import "server-only";
import { catatRiwayatStok } from "@/lib/mutasi-stok";
import type { PoolConnection, RowDataPacket } from "mysql2/promise";
import type { CreatePesananItemInput } from "@/lib/pesanan-types";

export class StokPesananError extends Error {
  readonly detail: string;
  constructor(message: string, detail = message) {
    super(message);
    this.detail = detail;
  }
}

type Alokasi = { satuanId: number; qty: number };
interface Pilihan extends RowDataPacket {
  satuan_id: number;
  produk_id: number;
  stok_id: number | null;
  qty: number;
}

/** Semua pembacaan saldo dilakukan setelah cek duplikat, di transaksi penjualan. */
export async function alokasikanStok(
  conn: PoolConnection, item: CreatePesananItemInput, nomor: string, sinkron: boolean,
) {
  const ps = item.produkSatuanId;
  const produk = item.produkId;
  const [rows] = await conn.query<Pilihan[]>(
    `SELECT ps.id AS satuan_id, ps.produk_id, st.id AS stok_id, COALESCE(st.qty,0) AS qty
     FROM produk_satuan ps LEFT JOIN stok st ON st.produk_satuan_id = ps.id
     WHERE ${ps != null ? "ps.id = ?" : "ps.produk_id = ?"}
     ORDER BY ps.harga, ps.id FOR UPDATE`,
    [ps ?? produk ?? null],
  );
  const cocok = rows.length > 0 && (produk == null || rows[0].produk_id === Number(produk));
  if (!cocok && !sinkron) throw new StokPesananError("Produk atau satuan pesanan tidak valid.");
  const alokasi: Alokasi[] = [];
  let sisa = item.qty;
  for (const row of cocok ? rows : []) {
    if (!sisa) break;
    const qty = Math.min(sisa, Number(row.qty));
    if (!row.stok_id || qty <= 0) continue;
    const sesudah = row.qty - qty;
    await conn.query("UPDATE stok SET qty = ? WHERE id = ?", [sesudah, row.stok_id]);
    await catatRiwayatStok(conn, row.stok_id, row.qty, sesudah, nomor + " — jual " + item.namaProduk);
    alokasi.push({ satuanId: row.satuan_id, qty });
    sisa -= qty;
  }
  if (sisa && !sinkron) {
    if (!alokasi.length) throw new StokPesananError(
      `Produk "${item.namaProduk}" stok habis (0) dan tidak dapat ditambahkan ke pesanan.`,
      `Stok ${item.namaProduk} = 0.`,
    );
    throw new StokPesananError(`Stok ${item.namaProduk} tidak cukup. Tersedia ${item.qty - sisa}, diminta ${item.qty}.`);
  }
  // Transaksi POS yang sudah terjadi tetap masuk. Selisih tidak boleh menjadi stok saat retur.
  return {
    produkId: cocok ? rows[0].produk_id : null,
    produkSatuanId: cocok && ps != null ? rows[0].satuan_id : null,
    alokasi,
  };
}

/** Batasi pengembalian kumulatif ke setiap satuan asal, termasuk penjualan lintas satuan. */
export function alokasiRetur(raw: string, sudah: number, qty: number): Alokasi[] {
  const alokasi: Alokasi[] = JSON.parse(raw);
  const hasil: Alokasi[] = [];
  for (const bagian of alokasi) {
    if (!Number.isSafeInteger(bagian.qty) || bagian.qty <= 0 || !Number.isSafeInteger(bagian.satuanId)) {
      throw new Error("Alokasi stok tidak valid.");
    }
    const lewati = Math.min(sudah, bagian.qty);
    sudah -= lewati;
    const kembali = Math.min(qty, bagian.qty - lewati);
    if (kembali) hasil.push({ satuanId: bagian.satuanId, qty: kembali });
    qty -= kembali;
  }
  return hasil;
}

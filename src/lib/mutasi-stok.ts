import "server-only";
import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";

/** Gunakan koneksi transaksi pemilik perubahan. Delta mencerminkan jumlah yang benar-benar berubah. */
export async function catatRiwayatStok(
  conn: PoolConnection, id: number, sebelum: number, sesudah: number, catatan: string | null,
  tipe: "in" | "out" = sesudah > sebelum ? "in" : "out",
) {
  await conn.query(
    `INSERT INTO stok_history (stok_id, tipe, qty_delta, qty_sebelum, qty_sesudah, catatan)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, tipe, sesudah - sebelum, sebelum, sesudah, catatan?.slice(0, 255) ?? null],
  );
}

/** Pembelian, konsinyasi dan retur. Penjualan mengunci semua satuan sebelum alokasi. */
export async function mutasiStok(conn: PoolConnection, produkSatuanId: number, delta: number, catatan: string | null): Promise<void> {
  if (delta === 0) return;
  const [stokRows] = await conn.query<RowDataPacket[]>(`SELECT id, qty FROM stok WHERE produk_satuan_id = ? LIMIT 1 FOR UPDATE`, [produkSatuanId]);
  let stok = stokRows[0] as { id: number; qty: number } | undefined;
  if (!stok) {
    const [ins] = await conn.query<ResultSetHeader>(`INSERT INTO stok (produk_satuan_id, qty, buffer_stok) VALUES (?, 0, 0)`, [produkSatuanId]);
    stok = { id: ins.insertId, qty: 0 };
  }
  const qtyBaru = Math.max(0, stok.qty + delta);
  await conn.query(`UPDATE stok SET qty = ? WHERE id = ?`, [qtyBaru, stok.id]);
  await catatRiwayatStok(conn, stok.id, stok.qty, qtyBaru, catatan ?? "", delta > 0 ? "in" : "out");
}

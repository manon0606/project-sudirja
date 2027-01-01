import "server-only";
import type { RowDataPacket } from "mysql2/promise";
import { query, withTransaction } from "@/lib/db";

/** Satu snapshot konsisten untuk setiap kelompok pesanan asal perangkat. */
export function riwayatPos(ids: string[]) {
  return withTransaction(async (conn) => {
    const [orders] = await conn.query<RowDataPacket[]>(
      "SELECT id, local_id, no_pesanan, status FROM pesanan WHERE local_id IN (?)", [ids],
    );
    if (!orders.length) return [];
    const orderIds = orders.map(p => p.id);
    const [bayar] = await conn.query<RowDataPacket[]>(
      `SELECT id, pesanan_id, jumlah, client_ref, dicatat_oleh, catatan, created_at
       FROM kredit_pembayaran WHERE pesanan_id IN (?) ORDER BY id`, [orderIds],
    );
    const [retur] = await conn.query<RowDataPacket[]>(
      `SELECT id, pesanan_id, no_retur, tipe, alasan, catatan, total_refund, created_at
       FROM retur_pesanan WHERE pesanan_id IN (?) AND status='Selesai' ORDER BY id`, [orderIds],
    );
    const [items] = await conn.query<RowDataPacket[]>(
      `SELECT i.retur_id, i.nama_produk, i.qty, i.harga, i.subtotal, p.produk_satuan_id
       FROM retur_item i JOIN retur_pesanan r ON r.id=i.retur_id
       LEFT JOIN pesanan_item p ON p.id=i.pesanan_item_id AND p.pesanan_id=r.pesanan_id
       WHERE r.pesanan_id IN (?) AND r.status='Selesai' ORDER BY i.id`, [orderIds],
    );
    return orders.map(p => ({
      localId: p.local_id, noPesanan: p.no_pesanan, status: p.status,
      pembayaran: bayar.filter(k => k.pesanan_id === p.id).map(k => ({
        id: k.id, clientRef: k.client_ref, jumlah: String(k.jumlah),
        dicatatOleh: k.dicatat_oleh, catatan: k.catatan, terjadiAt: k.created_at,
      })),
      retur: retur.filter(r => r.pesanan_id === p.id).map(r => ({
        id: r.id, noRetur: r.no_retur, tipe: r.tipe, alasan: r.alasan, catatan: r.catatan,
        totalRefund: String(r.total_refund), terjadiAt: r.created_at,
        items: items.filter(i => i.retur_id === r.id).map(i => ({
          namaProduk: i.nama_produk, produkSatuanId: i.produk_satuan_id,
          qty: i.qty, harga: String(i.harga), subtotal: String(i.subtotal),
        })),
      })),
    }));
  });
}

// Angsuran dan retur ditambahkan, bukan ditimpa. ID dan jumlah mencakup
// transaksi offline bertanggal mundur, termasuk commit yang tidak berurutan.
export async function versiRiwayat(ids: string[]) {
  const { rows } = await query<RowDataPacket[]>(
    `SELECT p.local_id, p.id, p.no_pesanan, p.status,
       (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(k.id),0))
        FROM kredit_pembayaran k WHERE k.pesanan_id=p.id) AS bayar,
       (SELECT CONCAT(COUNT(*), ':', COALESCE(MAX(r.id),0))
        FROM retur_pesanan r WHERE r.pesanan_id=p.id AND r.status='Selesai') AS retur
     FROM pesanan p WHERE p.local_id IN (?)`, [ids],
  );
  return Object.fromEntries(rows.map(p => [p.local_id,
    JSON.stringify([p.id, p.no_pesanan, p.status, p.bayar, p.retur])]));
}

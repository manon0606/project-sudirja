import "server-only";
import { fmtDt, WIB_OFFSET_MS, wibInstant } from "@/lib/periode-wib";
import { returSampai } from "@/lib/retur-periode";

import { query } from "@/lib/db";
import type { RowDataPacket } from "mysql2/promise";
import type {
  DashboardDTO,
  DashboardStatusRingkasan,
  DashboardSummary,
  GrafikPenjualanPoint,
  PesananTerbaruRow,
} from "@/lib/dashboard-types";

/** Hasil parse parameter dashboard — tidak valid → { ok:false, message } (route → 422). */
export type DashboardParamsResult =
  | { ok: true; range: "7" | "30" | "year" }
  | { ok: false; message: string };

/**
 * Parse `?range=7|30|year`. Tanpa parameter (atau kosong) → default "7".
 * Nilai lain → error "Range harus 7, 30, atau year." (dulu diam-diam fallback
 * ke "7" dengan respons 200 — menutupi salah ketik pemanggil).
 */
export function parseDashboardParams(q: URLSearchParams): DashboardParamsResult {
  const raw = q.get("range");
  if (raw == null || raw === "") return { ok: true, range: "7" };
  if (raw === "7" || raw === "30" || raw === "year") return { ok: true, range: raw };
  return { ok: false, message: "Range harus 7, 30, atau year." };
}

/** Rentang [mulai, batas) dalam UTC, mengikuti kalender toko di WIB. */
export function periodeDashboard(range: "7" | "30" | "year", now = new Date()) {
  const wib = new Date(now.getTime() + WIB_OFFSET_MS);
  const y = wib.getUTCFullYear();
  const m = wib.getUTCMonth();
  const d = wib.getUTCDate();
  const today = wibInstant(y, m, d);
  const end = wibInstant(y, m, d + 1);
  if (range === "year") {
    // Pada 29 Februari bandingkan sampai akhir Februari tahun sebelumnya.
    const hariLalu = Math.min(d, new Date(Date.UTC(y - 1, m + 1, 0)).getUTCDate());
    return { today, start: wibInstant(y, 0, 1), end,
      prevStart: wibInstant(y - 1, 0, 1), prevEnd: wibInstant(y - 1, m, hariLalu + 1) };
  }
  const days = Number(range);
  const start = wibInstant(y, m, d + 1 - days);
  return { today, start, end, prevStart: wibInstant(y, m, d + 1 - 2 * days), prevEnd: start };
}

interface AgregatRow extends RowDataPacket {
  total: string | number;
  jumlah: number;
}

// Status Dikembalikan juga dipakai retur sebagian. Hitung sisa per pesanan
// sebelum dikelompokkan agar baris retur tidak menggandakan penjualan.
const PENJUALAN_BERSIH = `(
  SELECT p.id, p.created_at,
         GREATEST(0, p.total - ${returSampai("subtotal")}) AS total,
         (SELECT SUM(pi.qty) FROM pesanan_item pi WHERE pi.pesanan_id = p.id)
           - ${returSampai("qty")} AS qty
  FROM pesanan p WHERE p.created_at >= ? AND p.created_at < ? AND p.status <> 'Dibatalkan'
) p WHERE p.qty > 0`;

async function agregatPenjualan(from: string, to: string): Promise<{ total: number; jumlah: number; produkTerjual: number }> {
  const { rows } = await query<AgregatRow[]>(
    `SELECT COALESCE(SUM(p.total),0) AS total, COUNT(p.id) AS jumlah,
            COALESCE(SUM(p.qty),0) AS produk_terjual
     FROM ${PENJUALAN_BERSIH}`,
    [to, to, from, to],
  );
  const r = rows[0] as AgregatRow & { produk_terjual: number };
  return { total: Number(r?.total ?? 0), jumlah: Number(r?.jumlah ?? 0), produkTerjual: Number(r?.produk_terjual ?? 0) };
}

async function pelangganBaru(from: string, to: string): Promise<number> {
  const { rows } = await query<RowDataPacket[]>(
    `SELECT COUNT(*) total FROM pelanggan WHERE created_at >= ? AND created_at < ?`,
    [from, to],
  );
  return Number(rows[0]?.total ?? 0);
}

/** Grafik penjualan per hari utk rentang (maks ~31 titik; year digabung per bulan). */
async function grafikPenjualan(range: "7" | "30" | "year", start: Date, end: Date): Promise<GrafikPenjualanPoint[]> {
  const from = fmtDt(start);
  const to = fmtDt(end);
  if (range === "year") {
    const { rows } = await query<RowDataPacket[]>(
      `SELECT DATE_FORMAT(DATE_ADD(p.created_at, INTERVAL 7 HOUR), '%Y-%m') AS bln, COALESCE(SUM(p.total),0) AS total, COUNT(p.id) AS jumlah
       FROM ${PENJUALAN_BERSIH}
       GROUP BY bln ORDER BY bln ASC`,
      [to, to, from, to],
    );
    return (rows as Array<{ bln: string; total: number; jumlah: number }>).map((r) => {
      const [, m] = r.bln.split("-");
      const bulan = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"][Number(m) - 1] ?? m;
      return { label: bulan, tanggal: r.bln, total: Number(r.total), jumlah: Number(r.jumlah) };
    });
  }
  const { rows } = await query<RowDataPacket[]>(
    `SELECT DATE_FORMAT(DATE_ADD(p.created_at, INTERVAL 7 HOUR), '%Y-%m-%d') AS tgl, COALESCE(SUM(p.total),0) AS total, COUNT(p.id) AS jumlah
     FROM ${PENJUALAN_BERSIH}
     GROUP BY tgl ORDER BY tgl ASC`,
    [to, to, from, to],
  );
  const map = new Map(rows.map(r => [String(r.tgl), { total: Number(r.total), jumlah: Number(r.jumlah) }]));
  // Kalender WIB untuk label grafik, terlepas dari zona waktu host.
  const out: GrafikPenjualanPoint[] = [];
  const cursor = new Date(start.getTime() + WIB_OFFSET_MS);
  const endDate = new Date(end.getTime() + WIB_OFFSET_MS);
  const bln = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  while (cursor < endDate) {
    const key = fmtDt(cursor).slice(0, 10);
    const v = map.get(key) ?? { total: 0, jumlah: 0 };
    out.push({ label: `${cursor.getUTCDate()} ${bln[cursor.getUTCMonth()]}`, tanggal: key, total: v.total, jumlah: v.jumlah });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return out;
}

/** Status pesanan HARI INI (untuk donut ringkasan). */
async function statusHariIni(from: string, to: string): Promise<DashboardStatusRingkasan> {
  const { rows } = await query<RowDataPacket[]>(
    `SELECT p.status, COUNT(*) AS jumlah FROM pesanan p
     WHERE p.created_at >= ? AND p.created_at < ?
     GROUP BY p.status`,
    [from, to],
  );
  const map = new Map<string, number>();
  for (const r of rows as Array<{ status: string; jumlah: number }>) map.set(r.status, Number(r.jumlah));
  const selesai = map.get("Selesai") ?? 0;
  const diproses = (map.get("Diproses") ?? 0) + (map.get("Menunggu Pembayaran") ?? 0);
  const lain = (map.get("Dibatalkan") ?? 0) + (map.get("Dikembalikan") ?? 0) + (map.get("Menunggu Konfirmasi") ?? 0);
  return { selesai, diproses, lainnya: lain, total: selesai + diproses + lain };
}

/** Pesanan terbaru (maks 8) utk tabel aktivitas. */
async function pesananTerbaru(limit = 8): Promise<PesananTerbaruRow[]> {
  const { rows } = await query<RowDataPacket[]>(
    `SELECT p.no_pesanan, p.asal_pesanan, p.created_at, p.total, p.status,
            COALESCE(pg.nama, p.kasir_nama) AS nama
     FROM pesanan p
     LEFT JOIN pelanggan pg ON pg.id = p.pelanggan_id
     ORDER BY p.created_at DESC
     LIMIT ?`,
    [limit],
  );
  return (rows as Array<{ no_pesanan: string; asal_pesanan: "offline" | "commerce"; created_at: Date; total: number; status: string; nama: string }>)
    .map((r) => ({
      noPesanan: r.no_pesanan,
      asal: r.asal_pesanan,
      nama: r.nama ?? "-",
      total: Number(r.total),
      status: r.status,
      waktu: r.created_at instanceof Date ? r.created_at.toISOString() : new Date(r.created_at).toISOString(),
    }));
}

function pct(cur: number, prev: number): number | null {
  if (prev <= 0) return cur > 0 ? null : null;
  return Math.round(((cur - prev) / prev) * 1000) / 10;
}

export async function getDashboard(params: { range: "7" | "30" | "year" }): Promise<DashboardDTO> {
  const { start, end, prevStart, prevEnd, today } = periodeDashboard(params.range);
  const fromS = fmtDt(start);
  const toS = fmtDt(end);
  const prevFromS = fmtDt(prevStart);
  const prevToS = fmtDt(prevEnd);

  const [cur, prev, pelangganCur, pelangganPrev, grafik, statusHariIniData, terbaru] = await Promise.all([
    agregatPenjualan(fromS, toS),
    agregatPenjualan(prevFromS, prevToS),
    pelangganBaru(fromS, toS),
    pelangganBaru(prevFromS, prevToS),
    grafikPenjualan(params.range, start, end),
    statusHariIni(fmtDt(today), toS),
    pesananTerbaru(8),
  ]);

  const summary: DashboardSummary = {
    totalPenjualan: cur.total,
    totalPesanan: cur.jumlah,
    produkTerjual: cur.produkTerjual,
    pelangganBaru: pelangganCur,
    pertumbuhan: {
      totalPenjualan: pct(cur.total, prev.total),
      totalPesanan: pct(cur.jumlah, prev.jumlah),
      produkTerjual: pct(cur.produkTerjual, prev.produkTerjual),
      pelangganBaru: pct(pelangganCur, pelangganPrev),
    },
  };

  return {
    range: params.range,
    summary,
    grafik,
    statusHariIni: statusHariIniData,
    pesananTerbaru: terbaru,
  };
}

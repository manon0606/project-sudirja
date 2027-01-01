import "server-only";
import { fmtDt, WIB_OFFSET_MS, wibInstant } from "@/lib/periode-wib";
import { returSampai } from "@/lib/retur-periode";
import { hitungTotalPembelian, hitungSisaHutangPiutang, round2 } from "@/lib/perhitungan-pembelian";
export { hitungSisaHutangPiutang };

import { query } from "@/lib/db";
import type { RowDataPacket } from "mysql2/promise";
import type {
  LaporanCashRow,
  LaporanDTO,
  LaporanHutangRow,
  LaporanKonsinyasiRow,
  LaporanModalAwalRow,
  LaporanParamsInput,
  LaporanPembelianRow,
  LaporanPengeluaranRow,
  LaporanPenjualanRow,
  LaporanPiutangRow,
  LaporanSummary,
  LaporanTipe,
} from "@/lib/laporan-types";

interface PesananRow2 extends RowDataPacket {
  no_pesanan: string;
  created_at: Date | string;
  asal_pesanan: "offline" | "commerce";
  kasir_nama: string;
  nama_pelanggan: string | null;
  metode_bayar: string;
  subtotal: string | number;
  diskon_amount: string | number;
  total: string | number;
  cash_in: string | number | null;
  cash_out: string | number | null;
  status: string;
  nilai_retur: string | number;
}

interface PembelianRow2 extends RowDataPacket {
  no_pembelian: string;
  tanggal: Date | string;
  supplier_nama: string;
  ppn: string | number;
  subtotal_total: string | number;
  biaya_repack: string | number;
  estimasi_laba: string | number;
}

interface KonsinyasiRow2 extends RowDataPacket {
  no_konsinyasi: string;
  tanggal: Date | string;
  supplier_nama: string;
  total_nilai: string | number;
  total_dibayar: string | number;
  total_dikembalikan: string | number;
}

interface PengeluaranRow2 extends RowDataPacket {
  no_pengeluaran: string;
  /** DATE → "YYYY-MM-DD" via DATE_FORMAT (zonanya murni tanggal kalender). */
  tanggal: string;
  keterangan: string;
  jumlah: string | number;
}

interface ModalAwalRow2 extends RowDataPacket {
  /** DATE → "YYYY-MM-DD" via DATE_FORMAT (murni tanggal kalender). */
  tanggal: string;
  keterangan: string | null;
  jumlah: string | number;
}

interface HutangRow2 extends RowDataPacket {
  no_pembelian: string;
  tanggal: Date | string;
  supplier_nama: string;
  /** DATE → "YYYY-MM-DD" atau null (pembelian lama/kredit tanpa jatuh tempo). */
  jatuh_tempo: string | null;
  ppn: string | number;
  subtotal_total: string | number;
  biaya_repack: string | number;
  total_dibayar: string | number;
}

interface PiutangRow2 extends RowDataPacket {
  no_pesanan: string;
  created_at: Date | string;
  nama_pelanggan: string | null;
  total: string | number;
  total_dibayar: string | number;
}

const iso = (v: Date | string) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

// ---------------------------------------------------------------------------
// Fungsi murni posisi aset (tanpa DB — diuji langsung)
// ---------------------------------------------------------------------------



/** Awal waktu untuk perhitungan kumulatif (posisi berjalan s.d. akhir periode). */
const AWAL_WAKTU = "1970-01-01 00:00:00";

/**
 * Aset = Modal Awal + Pemasukan (kumulatif) − Pengeluaran (kumulatif).
 * Hutang & piutang sengaja TIDAK masuk rumus ini: pembelian tempo sudah
 * terhitung pada Pengeluaran dan penjualan kredit sudah terhitung pada
 * Pemasukan, jadi menambah/mengurangi aset dengan sisa hutang/piutang akan
 * double counting (laporan jadi tidak valid).
 */
export function hitungAset(input: {
  modalAwal: number;
  pemasukanKumulatif: number;
  pengeluaranKumulatif: number;
}): number {
  return round2(input.modalAwal + input.pemasukanKumulatif - input.pengeluaranKumulatif);
}

/**
 * Grand total pembelian (PO) — definisi SAMA dgn `computeRingkasan` di
 * pembelian-service: subtotal item + biaya bahan repack, lalu + PPN.
 */
export function hitungGrandTotalPembelian(input: { subtotal: number; biayaRepack: number; ppn: number }): number {
  return hitungTotalPembelian(input).grandTotal;
}

/**
 * Susun bagian "Posisi Aset" pada ringkasan dari angka kumulatif + baris
 * hutang/piutang (yang sudah difilter sisa > 0). Murni — tanpa DB.
 * `totalHutang`/`totalPiutang` dijumlah dari sisa baris dan TIDAK mengubah
 * `aset` (anti double counting).
 */
export function hitungPosisiAset(input: {
  modalAwal: number;
  pemasukanKumulatif: number;
  pengeluaranKumulatif: number;
  hutang: Array<{ sisaHutang: number }>;
  piutang: Array<{ sisaPiutang: number }>;
}): {
  totalModalAwal: number;
  totalPemasukanKumulatif: number;
  totalPengeluaranKumulatif: number;
  aset: number;
  totalHutang: number;
  totalPiutang: number;
} {
  const totalHutang = round2(input.hutang.reduce((s, r) => s + r.sisaHutang, 0));
  const totalPiutang = round2(input.piutang.reduce((s, r) => s + r.sisaPiutang, 0));
  return {
    totalModalAwal: round2(input.modalAwal),
    totalPemasukanKumulatif: round2(input.pemasukanKumulatif),
    totalPengeluaranKumulatif: round2(input.pengeluaranKumulatif),
    aset: hitungAset(input),
    totalHutang,
    totalPiutang,
  };
}

const TIPE_LAPORAN: readonly LaporanTipe[] = ["daily", "monthly", "yearly", "custom"];

/** "YYYY-MM-DD" / "YYYY-MM" / "YYYY" yang benar-benar tanggal kalender sah. */
export function isValidTanggalLaporan(value: string): boolean {
  const m = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  if (y < 1000 || y > 9999) return false;
  if (!m[2]) return true; // "YYYY"
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return false;
  if (!m[3]) return true; // "YYYY-MM"
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** Hasil parse parameter laporan — tidak valid → { ok:false, message } (route → 422). */
export type LaporanParamsResult =
  | { ok: true; params: LaporanParamsInput }
  | { ok: false; message: string };

/**
 * Parse `?tipe=daily|monthly|yearly|custom&dateFrom=&dateTo=`.
 * Tanpa `tipe` → default "daily" (perilaku lama). `tipe` di luar daftar atau
 * tanggal yang tidak sah → error 422 (dulu diam-diam 200 dengan fallback,
 * menutupi salah ketik pemanggil). Tanggal terbalik (dateTo < dateFrom) tetap
 * diterima seperti dulu — rentangnya kosong, bukan input tidak valid.
 */
export function parseLaporanParams(q: URLSearchParams): LaporanParamsResult {
  const rawTipe = q.get("tipe");
  const tipe = (rawTipe == null ? "daily" : rawTipe.trim()) as LaporanTipe;
  if (!TIPE_LAPORAN.includes(tipe)) {
    return { ok: false, message: "Tipe laporan harus daily, monthly, yearly, atau custom." };
  }
  const dateFrom = (q.get("dateFrom") ?? "").trim();
  const dateTo = (q.get("dateTo") ?? "").trim();
  if (dateFrom !== "" && !isValidTanggalLaporan(dateFrom)) {
    return { ok: false, message: "Tanggal laporan tidak valid." };
  }
  if (dateTo !== "" && !isValidTanggalLaporan(dateTo)) {
    return { ok: false, message: "Tanggal laporan tidak valid." };
  }
  return { ok: true, params: { tipe, dateFrom, dateTo } };
}

function resolveRange(params: LaporanParamsInput, now = new Date()) {
  // Wall-clock "hari ini" menurut WIB (bukan UTC server).
  const wibNow = new Date(now.getTime() + WIB_OFFSET_MS);
  const todayY = wibNow.getUTCFullYear();
  const todayM = wibNow.getUTCMonth();
  const todayD = wibNow.getUTCDate();
  const parseYmd = (s: string): [number, number, number] => {
    // Terima "YYYY-MM-DD", "YYYY-MM", atau "YYYY" (kompatibel mundur).
    const m = s.match(/^(\d{4})(?:-(\d{2}))?(?:-(\d{2}))?/);
    if (!m) return [todayY, todayM, todayD];
    return [Number(m[1]), m[2] ? Number(m[2]) - 1 : 0, m[3] ? Number(m[3]) : 1];
  };

  let from: Date;
  let to: Date;
  switch (params.tipe) {
    case "monthly": {
      const [y, m] = params.dateFrom ? parseYmd(params.dateFrom) : [todayY, todayM, 1];
      from = wibInstant(y, m, 1);
      to = wibInstant(y, m + 1, 0, 23, 59, 59, 999);
      break;
    }
    case "yearly": {
      const [y] = params.dateFrom ? parseYmd(params.dateFrom) : [todayY, 0, 1];
      from = wibInstant(y, 0, 1);
      to = wibInstant(y, 11, 31, 23, 59, 59, 999);
      break;
    }
    default: {
      if (params.tipe === "daily") {
        const [y, m, d] = parseYmd(params.dateFrom);
        from = wibInstant(y, m, d);
        to = wibInstant(y, m, d, 23, 59, 59, 999);
      } else {
        const [fy, fm, fd] = params.dateFrom ? parseYmd(params.dateFrom) : [todayY, todayM, 1];
        const [ty, tm, td] = params.dateTo ? parseYmd(params.dateTo) : [todayY, todayM + 1, 0];
        from = wibInstant(fy, fm, fd);
        to = wibInstant(ty, tm, td, 23, 59, 59, 999);
      }
    }
  }
  // Batas SQL eksklusif pada awal hari berikutnya, termasuk bila kolom menyimpan mikrodetik.
  const batas = new Date(to.getTime() + 1);
  return { from, to, fromStr: fmtDt(from), toStr: fmtDt(batas) };
}

/** Ambil pesanan (penjualan + cash) pada rentang — kecuali dibatalkan.
 *  Pesanan berstatus 'Dikembalikan' TETAP dihitung: nilai retur dipotong dari
 *  totalnya (retur semua → sisa 0), sesuai keputusan laporan = nilai bersih. */
async function queryPesanan(from: string, to: string): Promise<PesananRow2[]> {
  const { rows } = await query<PesananRow2[]>(
    `SELECT p.no_pesanan, p.created_at, p.asal_pesanan, p.kasir_nama,
            pg.nama AS nama_pelanggan,
            p.metode_bayar, p.subtotal, p.diskon_amount, p.total,
            p.cash_in, p.cash_out, p.status,
            ${returSampai("subtotal")} AS nilai_retur
     FROM pesanan p
     LEFT JOIN pelanggan pg ON pg.id = p.pelanggan_id
     WHERE p.created_at >= ? AND p.created_at < ?
       AND p.status <> 'Dibatalkan'
     ORDER BY p.created_at ASC`,
    [to, from, to],
  );
  return rows;
}

async function queryPembelian(from: string, to: string): Promise<PembelianRow2[]> {
  const { rows } = await query<PembelianRow2[]>(
    `SELECT pb.no_pembelian, pb.tanggal, s.nama AS supplier_nama, pb.ppn,
            (SELECT COALESCE(SUM(pi.subtotal),0) FROM pembelian_item pi WHERE pi.pembelian_id = pb.id) AS subtotal_total,
            (SELECT COALESCE(SUM(b.biaya),0) FROM pembelian_item_bahan b
               JOIN pembelian_item pi ON pi.id = b.pembelian_item_id
              WHERE pi.pembelian_id = pb.id) AS biaya_repack,
            (SELECT COALESCE(SUM(
                CASE WHEN EXISTS (SELECT 1 FROM pembelian_item_pecahan pc WHERE pc.pembelian_item_id = pi.id)
                     THEN (SELECT COALESCE(SUM((pc2.harga_jual_satuan - pc2.harga_beli_alokasi) * pc2.qty),0)
                             FROM pembelian_item_pecahan pc2 WHERE pc2.pembelian_item_id = pi.id)
                     /* Alokasi HPP pecahan sudah memuat biaya bahan → jangan dikurangi lagi. */
                     ELSE (pi.harga_jual - pi.harga_beli * (1 - pi.diskon / 100)) * pi.qty
                          - (SELECT COALESCE(SUM(b2.biaya),0) FROM pembelian_item_bahan b2 WHERE b2.pembelian_item_id = pi.id)
                END
              ),0) FROM pembelian_item pi WHERE pi.pembelian_id = pb.id) AS estimasi_laba
     FROM pembelian pb
     LEFT JOIN supplier s ON s.id = pb.supplier_id
     WHERE pb.tanggal >= ? AND pb.tanggal < ?
     ORDER BY pb.tanggal ASC`,
    [from, to],
  );
  return rows;
}

// Batas pembalikan selalu akhir laporan, termasuk untuk beban sebelum periode.
const SUMBER_BEBAN = `FROM beban_konsinyasi b
  JOIN pesanan p ON p.id = b.pesanan_id
  LEFT JOIN retur_pesanan r ON r.id = b.retur_id
  WHERE p.created_at >= ? AND p.created_at < ? AND p.status <> 'Dibatalkan'
    AND (b.retur_id = 0 OR (r.status='Selesai' AND r.created_at < ?))`;

async function queryKonsinyasi(from: string, to: string): Promise<KonsinyasiRow2[]> {
  const [masuk, terjual] = await Promise.all([
    query<KonsinyasiRow2[]>(
      `SELECT k.no_konsinyasi, k.tanggal, s.nama AS supplier_nama,
              COALESCE(SUM(ki.qty_konsinyasi * ki.harga_beli),0) AS total_nilai,
              COALESCE(SUM(ki.qty_terjual_lama * ki.harga_beli),0) AS total_dibayar,
              COALESCE(SUM(ki.qty_dikembalikan * ki.harga_beli),0) AS total_dikembalikan
       FROM konsinyasi k LEFT JOIN supplier s ON s.id = k.supplier_id
       LEFT JOIN konsinyasi_item ki ON ki.konsinyasi_id = k.id
       WHERE k.tanggal >= ? AND k.tanggal < ?
       GROUP BY k.id, k.no_konsinyasi, k.tanggal, s.nama`, [from, to]),
    query<KonsinyasiRow2[]>(
      `SELECT b.no_konsinyasi, p.created_at AS tanggal, b.supplier_nama, 0 AS total_nilai,
              SUM(b.qty * b.harga_beli) AS total_dibayar, 0 AS total_dikembalikan
       ${SUMBER_BEBAN}
       GROUP BY p.id, p.created_at, b.no_konsinyasi, b.supplier_nama
       HAVING SUM(b.qty) > 0`, [from, to, to]),
  ]);
  return [...masuk.rows, ...terjual.rows].sort((a, b) => +new Date(a.tanggal) - +new Date(b.tanggal));
}

async function bebanSebelumnya(from: string, to: string) {
  const { rows } = await query<RowDataPacket[]>(
    `SELECT COALESCE((SELECT SUM(ki.qty_terjual_lama * ki.harga_beli)
       FROM konsinyasi k JOIN konsinyasi_item ki ON ki.konsinyasi_id = k.id
       WHERE k.tanggal >= ? AND k.tanggal < ?), 0)
     + COALESCE((SELECT SUM(b.qty * b.harga_beli) ${SUMBER_BEBAN}), 0) AS beban`,
    [AWAL_WAKTU, from, AWAL_WAKTU, from, to],
  );
  return Number(rows[0].beban);
}

/**
 * Pengeluaran pribadi toko (prive) dari fitur Pengeluaran pada rentang — ikut
 * hitungan Laporan (Tarik Tunai TIDAK ikut). Kolom `tanggal` bertipe DATE;
 * rentangnya memakai batas hari WIB yang sama dengan seksi lain (midnight
 * tanggal kalender selalu berada di dalam hari WIB-nya sendiri), sehingga
 * hasilnya konsisten dengan seksi penjualan/pembelian/konsinyasi.
 */
async function queryPengeluaran(from: string, to: string): Promise<PengeluaranRow2[]> {
  const { rows } = await query<PengeluaranRow2[]>(
    `SELECT e.no_pengeluaran, DATE_FORMAT(e.tanggal, '%Y-%m-%d') AS tanggal,
            e.keterangan, e.jumlah
     FROM pengeluaran e
     WHERE e.tanggal >= ? AND e.tanggal < ?
     ORDER BY e.tanggal ASC, e.id ASC`,
    [from, to],
  );
  return rows;
}

/**
 * Semua entri modal awal s.d. akhir periode (kumulatif). Kolom `tanggal`
 * bertipe DATE — batas atas memakai `toStr` yang sama dengan `queryPengeluaran`
 * (midnight tanggal kalender selalu berada di dalam hari WIB-nya sendiri).
 */
async function queryModalAwal(to: string): Promise<ModalAwalRow2[]> {
  const { rows } = await query<ModalAwalRow2[]>(
    `SELECT DATE_FORMAT(m.tanggal, '%Y-%m-%d') AS tanggal, m.keterangan, m.jumlah
     FROM modal_awal m
     WHERE m.tanggal < ?
     ORDER BY m.tanggal ASC, m.id ASC`,
    [to],
  );
  return rows;
}

/**
 * Pembelian Kredit (tempo) s.d. akhir periode beserta agregat angsuran dari
 * `pembelian_bayar`. Sisa hutang dihitung di JS lewat fungsi murni
 * (`hitungGrandTotalPembelian` + `hitungSisaHutangPiutang`) supaya definisinya
 * sama dgn layar Hutang dan bisa diuji tanpa DB.
 */
async function queryHutang(to: string): Promise<HutangRow2[]> {
  const { rows } = await query<HutangRow2[]>(
    `SELECT pb.no_pembelian, pb.tanggal, s.nama AS supplier_nama,
            DATE_FORMAT(pb.jatuh_tempo, '%Y-%m-%d') AS jatuh_tempo, pb.ppn,
            (SELECT COALESCE(SUM(pi.subtotal),0) FROM pembelian_item pi WHERE pi.pembelian_id = pb.id) AS subtotal_total,
            (SELECT COALESCE(SUM(b.biaya),0) FROM pembelian_item_bahan b
               JOIN pembelian_item pi ON pi.id = b.pembelian_item_id
              WHERE pi.pembelian_id = pb.id) AS biaya_repack,
            COALESCE((SELECT SUM(x.jumlah) FROM pembelian_bayar x WHERE x.pembelian_id = pb.id AND x.created_at < ?), 0) AS total_dibayar
     FROM pembelian pb
     LEFT JOIN supplier s ON s.id = pb.supplier_id
     WHERE pb.metode_bayar = 'Kredit' AND pb.tanggal < ?
     ORDER BY pb.tanggal ASC, pb.id ASC`,
    [to, to],
  );
  return rows;
}

/**
 * Penjualan Kredit (metode_bayar LIKE 'Kredit%') s.d. akhir periode beserta
 * agregat angsuran dari `kredit_pembayaran` — definisi sisa sama dgn
 * `listKredit` di pesanan-service.
 */
async function queryPiutang(to: string): Promise<PiutangRow2[]> {
  const { rows } = await query<PiutangRow2[]>(
    `SELECT p.no_pesanan, p.created_at, pg.nama AS nama_pelanggan,
            GREATEST(0, p.total - ${returSampai("subtotal")}) AS total,
            COALESCE((SELECT SUM(k.jumlah) FROM kredit_pembayaran k WHERE k.pesanan_id = p.id AND k.created_at < ?), 0) AS total_dibayar
     FROM pesanan p
     LEFT JOIN pelanggan pg ON pg.id = p.pelanggan_id
     WHERE p.metode_bayar LIKE 'Kredit%' AND p.status <> 'Dibatalkan' AND p.created_at < ?
     ORDER BY p.created_at ASC, p.id ASC`,
    [to, to, to],
  );
  return rows;
}

/** Pemetaan baris pembelian (rumus existing — dipakai periode DAN kumulatif). */
function toPembelianRow(pb: PembelianRow2): LaporanPembelianRow {
  const subtotalItems = Number(pb.subtotal_total);
  const biayaRepack = Number(pb.biaya_repack ?? 0);
  const ppn = Number(pb.ppn);
  const { totalPembelian, grandTotal } = hitungTotalPembelian({ subtotal: subtotalItems, biayaRepack, ppn });
  return {
    noPembelian: pb.no_pembelian,
    tanggal: iso(pb.tanggal),
    supplier: pb.supplier_nama ?? "",
    totalPembelian,
    biayaRepack,
    ppn,
    grandTotal,
    estimasiLaba: Number(pb.estimasi_laba ?? 0),
  };
}

/** Dokumen masuk dan beban penjualan memakai tanggal masing-masing. */
function toKonsinyasiRow(k: KonsinyasiRow2): LaporanKonsinyasiRow {
  return {
    noKonsinyasi: k.no_konsinyasi,
    historis: Number(k.total_nilai) > 0 && Number(k.total_dibayar) > 0,
    tanggal: iso(k.tanggal),
    supplier: k.supplier_nama ?? "",
    totalNilaiKonsinyasi: Number(k.total_nilai),
    totalDibayar: Number(k.total_dibayar),
    totalDikembalikan: Number(k.total_dikembalikan),
  };
}

async function kasShift(from: string, to: string) {
  const [{ rows }, awal] = await Promise.all([
    query<RowDataPacket[]>(
      `SELECT k.occurred_at, k.tipe, k.jumlah, k.catatan, s.kode
       FROM shift_kas k JOIN shift s ON s.id = k.shift_id
       WHERE k.occurred_at >= ? AND k.occurred_at < ? ORDER BY k.occurred_at, k.id`, [from, to]),
    query<RowDataPacket[]>(
      `SELECT tipe, SUM(jumlah) AS jumlah FROM shift_kas WHERE occurred_at < ? GROUP BY tipe`, [from]),
  ]);
  const detail = rows.map((r): LaporanCashRow => ({
    tanggal: iso(r.occurred_at), tipe: r.tipe === "masuk" ? "in" : "out",
    noPesanan: "", kodeShift: r.kode, jumlah: Number(r.jumlah),
    keterangan: [`Shift ${r.kode}`, r.catatan].filter(Boolean).join(" · "),
  }));
  const saldo = (tipe: string) => Number(awal.rows.find(r => r.tipe === tipe)?.jumlah ?? 0)
    + rows.reduce((sum, r) => sum + (r.tipe === tipe ? Number(r.jumlah) : 0), 0);
  return { detail, masuk: saldo("masuk"), keluar: saldo("keluar") };
}

/** Generate laporan real-time untuk periode tertentu. */
export async function generateLaporan(params: LaporanParamsInput): Promise<LaporanDTO> {
  const { from, to, fromStr, toStr } = resolveRange(params);
  const [pesananRows, pembelianRows, konsinyasiRows, pengeluaranRows, kas] = await Promise.all([
    queryPesanan(fromStr, toStr),
    queryPembelian(fromStr, toStr),
    queryKonsinyasi(fromStr, toStr),
    queryPengeluaran(fromStr, toStr),
    kasShift(fromStr, toStr),
  ]);
  // Posisi aset: kumulatif dari awal waktu s.d. akhir periode + hutang/piutang/modal awal.
  const [
    pesananKumulatif, pembelianKumulatif, bebanAwal, pengeluaranKumulatif,
    modalAwalRows, hutangRows, piutangRows,
  ] = await Promise.all([
    queryPesanan(AWAL_WAKTU, toStr),
    queryPembelian(AWAL_WAKTU, toStr),
    bebanSebelumnya(fromStr, toStr),
    queryPengeluaran(AWAL_WAKTU, toStr),
    queryModalAwal(toStr),
    queryHutang(toStr),
    queryPiutang(toStr),
  ]);

  // Rincian penjualan (per pesanan).
  const penjualan: LaporanPenjualanRow[] = pesananRows.map((p) => ({
    noPesanan: p.no_pesanan,
    tanggal: iso(p.created_at),
    asal: p.asal_pesanan,
    kasir: p.kasir_nama,
    namaPelanggan: p.nama_pelanggan,
    metodeBayar: p.metode_bayar,
    subtotal: Number(p.subtotal),
    diskon: Number(p.diskon_amount),
    // Retur memotong nilai penjualan (retur semua = 0). Pesanan dibatalkan dikecualikan.
    total: Math.max(0, Number(p.total) - Number(p.nilai_retur ?? 0)),
  }));

  // Rincian pembelian.
  const pembelian: LaporanPembelianRow[] = pembelianRows.map(toPembelianRow);

  // Rincian konsinyasi.
  const konsinyasi: LaporanKonsinyasiRow[] = konsinyasiRows.map(toKonsinyasiRow);

  // Rincian pengeluaran pribadi toko (prive).
  const pengeluaran: LaporanPengeluaranRow[] = pengeluaranRows.map((e) => ({
    noPengeluaran: e.no_pengeluaran,
    tanggal: e.tanggal,
    keterangan: e.keterangan,
    jumlah: Number(e.jumlah),
  }));

  // Rincian posisi aset (kumulatif s.d. akhir periode — bukan per segmen).
  const modalAwal: LaporanModalAwalRow[] = modalAwalRows.map((m) => ({
    tanggal: m.tanggal,
    keterangan: m.keterangan ?? null,
    jumlah: Number(m.jumlah),
  }));
  const hutang: LaporanHutangRow[] = hutangRows
    .map((pb) => {
      // Grand total mengikuti definisi `computeRingkasan` pembelian-service
      // (sama dgn layar Hutang): subtotal item + biaya repack + PPN.
      const grandTotal = hitungGrandTotalPembelian({
        subtotal: Number(pb.subtotal_total),
        biayaRepack: Number(pb.biaya_repack ?? 0),
        ppn: Number(pb.ppn),
      });
      const totalDibayar = Number(pb.total_dibayar ?? 0);
      return {
        noPembelian: pb.no_pembelian,
        tanggal: iso(pb.tanggal),
        supplier: pb.supplier_nama ?? "",
        jatuhTempo: pb.jatuh_tempo ?? null,
        grandTotal,
        totalDibayar,
        sisaHutang: hitungSisaHutangPiutang(grandTotal, totalDibayar),
      };
    })
    .filter((r) => r.sisaHutang > 0);
  const piutang: LaporanPiutangRow[] = piutangRows
    .map((p) => {
      const total = Number(p.total);
      const totalDibayar = Number(p.total_dibayar ?? 0);
      return {
        noPesanan: p.no_pesanan,
        tanggal: iso(p.created_at),
        pelanggan: p.nama_pelanggan,
        total,
        totalDibayar,
        sisaPiutang: hitungSisaHutangPiutang(total, totalDibayar),
      };
    })
    .filter((r) => r.sisaPiutang > 0);

  // Mutasi kas shift dan kas pada pesanan. Saldo buka dan setoran tidak dihitung.
  const cashFlow: LaporanCashRow[] = [...kas.detail];
  for (const p of pesananRows) {
    const cashIn = p.cash_in == null ? 0 : Number(p.cash_in);
    const cashOut = p.cash_out == null ? 0 : Number(p.cash_out);
    if (cashIn > 0) cashFlow.push({ tanggal: iso(p.created_at), noPesanan: p.no_pesanan, tipe: "in", jumlah: cashIn, keterangan: `Cash in (pesanan ${p.no_pesanan})` });
    if (cashOut > 0) cashFlow.push({ tanggal: iso(p.created_at), noPesanan: p.no_pesanan, tipe: "out", jumlah: cashOut, keterangan: `Cash out (pesanan ${p.no_pesanan})` });
  }
  cashFlow.sort((a, b) => a.tanggal.localeCompare(b.tanggal));

  // Summary.
  const totalOffline = penjualan.filter((p) => p.asal === "offline").reduce((s, p) => s + p.total, 0);
  const totalOnline = penjualan.filter((p) => p.asal === "commerce").reduce((s, p) => s + p.total, 0);
  const totalCashIn = cashFlow.reduce((s, r) => s + (r.tipe === "in" ? r.jumlah : 0), 0);
  const totalPembelian = pembelian.reduce((s, pb) => s + pb.grandTotal, 0);
  const totalKonsinyasiDibayar = konsinyasi.reduce((s, k) => s + k.totalDibayar, 0);
  const totalCashOut = cashFlow.reduce((s, r) => s + (r.tipe === "out" ? r.jumlah : 0), 0);
  const totalPengeluaranPrive = pengeluaran.reduce((s, e) => s + e.jumlah, 0);

  // Kumulatif s.d. akhir periode — rumus SAMA dgn summary periode di atas
  // (termasuk retur yg memotong penjualan), tapi rentangnya dari awal waktu.
  // Penjualan kredit ikut Pemasukan & pembelian tempo ikut Pengeluaran, maka
  // hutang/piutang TIDAK dihitung ulang di sini (lihat `hitungAset`).
  const totalPemasukanKumulatif = round2(
    pesananKumulatif.reduce((s, p) => s + (Math.max(0, Number(p.total) - Number(p.nilai_retur ?? 0))), 0) +
    pesananKumulatif.reduce((s, p) => s + (p.cash_in == null ? 0 : Number(p.cash_in)), kas.masuk),
  );
  const totalPembelianKumulatif = pembelianKumulatif.map(toPembelianRow).reduce((s, pb) => s + pb.grandTotal, 0);
  const totalKonsinyasiDibayarKumulatif = bebanAwal + totalKonsinyasiDibayar;
  const totalCashOutKumulatif = pesananKumulatif.reduce((s, p) => s + (p.cash_out == null ? 0 : Number(p.cash_out)), kas.keluar);
  const totalPengeluaranPriveKumulatif = pengeluaranKumulatif.reduce((s, e) => s + Number(e.jumlah), 0);
  const totalPengeluaranKumulatif = round2(
    totalPembelianKumulatif + totalKonsinyasiDibayarKumulatif + totalCashOutKumulatif + totalPengeluaranPriveKumulatif,
  );
  const posisi = hitungPosisiAset({
    modalAwal: modalAwal.reduce((s, m) => s + m.jumlah, 0),
    pemasukanKumulatif: totalPemasukanKumulatif,
    pengeluaranKumulatif: totalPengeluaranKumulatif,
    hutang,
    piutang,
  });

  const summary: LaporanSummary = {
    totalPenjualanOffline: Math.round(totalOffline * 100) / 100,
    totalPenjualanOnline: Math.round(totalOnline * 100) / 100,
    totalPenjualan: Math.round((totalOffline + totalOnline) * 100) / 100,
    totalCashIn: Math.round(totalCashIn * 100) / 100,
    totalPemasukan: Math.round((totalOffline + totalOnline + totalCashIn) * 100) / 100,
    totalPembelian: Math.round(totalPembelian * 100) / 100,
    totalKonsinyasiDibayar: Math.round(totalKonsinyasiDibayar * 100) / 100,
    totalCashOut: Math.round(totalCashOut * 100) / 100,
    totalPengeluaran: Math.round((totalPembelian + totalKonsinyasiDibayar + totalCashOut + totalPengeluaranPrive) * 100) / 100,
    labaBersih: 0,
    jumlahTransaksi: pesananRows.length,
    ...posisi,
  };
  summary.labaBersih = Math.round((summary.totalPemasukan - summary.totalPengeluaran) * 100) / 100;

  // Posisi aset ikut menentukan: periode tanpa transaksi tetap menampilkan
  // laporan bila ada modal awal/hutang/piutang (pemantauan aset tidak boleh
  // disembunyikan hanya karena periodenya sepi).
  const dataKosong =
    cashFlow.length === 0 && penjualan.length === 0 && pembelian.length === 0 && konsinyasi.length === 0 && pengeluaran.length === 0 &&
    modalAwal.length === 0 && hutang.length === 0 && piutang.length === 0;

  const now = new Date();
  const id = `LAP-${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}${String(now.getMinutes()).padStart(2, "0")}${String(now.getSeconds()).padStart(2, "0")}`;

  return {
    id,
    tipe: params.tipe,
    tanggalPembuatan: now.toISOString(),
    periodeMulai: from.toISOString(),
    periodeAkhir: to.toISOString(),
    summary,
    dataKosong,
    rincian: { penjualan, pembelian, konsinyasi, cashFlow, pengeluaran, modalAwal, hutang, piutang },
  };
}

/**
 * Shared API contract untuk fitur admin laporan keuangan.
 *
 * Laporan mencatat semua pemasukan & pengeluaran agar keuangan bisa
 * dimonitor jelas. Nilai dihitung REAL-TIME dari data transaksi (pesanan,
 * pembelian, konsinyasi, cash in/out) pada periode tertentu — bukan mock.
 *
 * Definisi:
 *  - Pemasukan  = total penjualan (offline + commerce) + kas masuk pesanan dan shift
 *  - Pengeluaran = total pembelian (PO incl. PPN) + beban konsinyasi terjual
 *                  + kas keluar pesanan dan shift + pengeluaran pribadi toko
 *                  (prive, dari fitur Pengeluaran)
 *  - Laba bersih = Pemasukan − Pengeluaran
 *  - Posisi aset (kumulatif s.d. akhir periode) = Modal Awal + Pemasukan −
 *    Pengeluaran. Hutang supplier & piutang pelanggan ditampilkan terpisah
 *    sebagai informasi posisi dan TIDAK dihitung ulang pada Aset (anti double
 *    counting: pembelian tempo sudah masuk pos Pembelian, penjualan kredit sudah
 *    masuk pos Pemasukan).
 *
 * Envelope konsisten: { ok: true, data } / { ok: false, error }.
 * Client-safe: type-only, tanpa server imports.
 */

export type LaporanTipe = "daily" | "monthly" | "yearly" | "custom";

/** Input parameter laporan yang sudah tervalidasi (hasil parseLaporanParams). */
export interface LaporanParamsInput {
  tipe: LaporanTipe;
  /** "YYYY-MM-DD" / "YYYY-MM" / "YYYY" — string kosong berarti pakai default. */
  dateFrom: string;
  dateTo: string;
}

export type LaporanErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "INTERNAL_ERROR";

// ---------------------------------------------------------------------------
// Baris rincian
// ---------------------------------------------------------------------------

export interface LaporanPenjualanRow {
  noPesanan: string;
  tanggal: string;
  asal: "offline" | "commerce";
  kasir: string;
  namaPelanggan: string | null;
  metodeBayar: string;
  subtotal: number;
  diskon: number;
  total: number;
}

export interface LaporanPembelianRow {
  noPembelian: string;
  tanggal: string;
  supplier: string;
  totalPembelian: number;   // subtotal item + biaya bahan repack
  biayaRepack: number;      // Σ biaya bahan repack
  ppn: number;
  grandTotal: number;
  estimasiLaba: number;     // memakai alokasi pecahan (alokasi sudah termasuk biaya repack)
}

export interface LaporanKonsinyasiRow {
  historis?: boolean;
  noKonsinyasi: string;
  tanggal: string;
  supplier: string;
  totalNilaiKonsinyasi: number;   // Σ harga_beli × qty_konsinyasi
  totalDibayar: number;           // Beban terjual, dikurangi pembalikan sampai akhir periode
  totalDikembalikan: number;      // Σ harga_beli × qty_dikembalikan
}

export interface LaporanCashRow {
  kodeShift?: string;
  tanggal: string;
  noPesanan: string;
  tipe: "in" | "out";
  jumlah: number;
  keterangan: string;
}

/** Baris pengeluaran pribadi toko (prive) dari fitur Pengeluaran. */
export interface LaporanPengeluaranRow {
  noPengeluaran: string;
  tanggal: string;
  keterangan: string;
  jumlah: number;
}

/** Entri modal awal / setoran modal toko (kumulatif s.d. akhir periode laporan). */
export interface LaporanModalAwalRow {
  /** Tanggal entri, "YYYY-MM-DD" (DATE murni — tanpa zona waktu). */
  tanggal: string;
  keterangan: string | null;
  jumlah: number;
}

/**
 * Baris hutang usaha ke supplier (pembelian Kredit/tempo) yang belum lunas
 * pada akhir periode laporan. INFORMASI POSISI — pembeliannya sudah tercatat
 * penuh pada pos Pembelian, jadi sisa hutang TIDAK mengurangi angka Aset.
 */
export interface LaporanHutangRow {
  noPembelian: string;
  tanggal: string;
  supplier: string;
  /** Jatuh tempo, "YYYY-MM-DD" (DATE) — null bila tidak ada. */
  jatuhTempo: string | null;
  grandTotal: number;
  totalDibayar: number;
  sisaHutang: number;
}

/**
 * Baris piutang pelanggan (penjualan Kredit) yang belum lunas pada akhir
 * periode laporan. INFORMASI POSISI — penjualannya sudah tercatat penuh pada
 * pos Pemasukan, jadi sisa piutang TIDAK menambah angka Aset.
 */
export interface LaporanPiutangRow {
  noPesanan: string;
  tanggal: string;
  pelanggan: string | null;
  total: number;
  totalDibayar: number;
  sisaPiutang: number;
}

// ---------------------------------------------------------------------------
// Ringkasan
// ---------------------------------------------------------------------------

export interface LaporanSummary {
  totalPenjualanOffline: number;
  totalPenjualanOnline: number;
  totalPenjualan: number;
  totalCashIn: number;
  totalPemasukan: number;
  totalPembelian: number;
  totalKonsinyasiDibayar: number;
  totalCashOut: number;
  totalPengeluaran: number;
  labaBersih: number;
  jumlahTransaksi: number;    // total pesanan (bukan dibatalkan/dikembalikan)
  /**
   * Posisi aset kumulatif s.d. akhir periode laporan.
   * `aset = totalModalAwal + totalPemasukanKumulatif − totalPengeluaranKumulatif`.
   * Hutang/piutang TIDAK ikut dihitung di sini (anti double counting — lihat
   * `LaporanHutangRow`/`LaporanPiutangRow`); keduanya informasi posisi saja.
   */
  totalModalAwal: number;
  totalPemasukanKumulatif: number;
  totalPengeluaranKumulatif: number;
  aset: number;
  totalHutang: number;
  totalPiutang: number;
}

// ---------------------------------------------------------------------------
// DTO laporan
// ---------------------------------------------------------------------------

export interface LaporanDTO {
  id: string;                 // "LAP-YYYYMMDD-HHMMSS"
  tipe: LaporanTipe;
  tanggalPembuatan: string;
  periodeMulai: string;
  periodeAkhir: string;
  summary: LaporanSummary;
  /** true bila tidak ada transaksi apa pun pada periode ini. */
  dataKosong?: boolean;
  rincian: {
    penjualan: LaporanPenjualanRow[];
    pembelian: LaporanPembelianRow[];
    konsinyasi: LaporanKonsinyasiRow[];
    cashFlow: LaporanCashRow[];
    pengeluaran: LaporanPengeluaranRow[];
    /** Semua entri modal awal s.d. akhir periode (kumulatif, bukan per segmen). */
    modalAwal: LaporanModalAwalRow[];
    /** Hutang supplier belum lunas s.d. akhir periode — informasi posisi. */
    hutang: LaporanHutangRow[];
    /** Piutang pelanggan belum lunas s.d. akhir periode — informasi posisi. */
    piutang: LaporanPiutangRow[];
  };
}

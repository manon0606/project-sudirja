/**
 * Generator PDF laporan keuangan (client-side, jsPDF + jspdf-autotable).
 *
 * Format mengikuti contoh laporan desain V3.1 (modal detail Laporan.tsx):
 * header "Laporan Keuangan" + ID + periode + tanggal cetak, lalu seksi
 * Ringkasan Total, Ringkasan Penjualan, Metode Pembayaran, Laporan Per Jam,
 * dan tabel rincian per seksi (Transaksi POS, Transaksi Online, Pembelian
 * Stok, Konsinyasi, Cash In, Cash Out, Pengeluaran) dengan total berwarna di
 * baris judul.
 *
 * Seksi desain yang datanya tidak ada di LaporanDTO dilewati (lihat notes
 * di task): "Produk Terlaris" (butuh data per item produk) dan kolom
 * "Status" transaksi online (tidak ada di DTO). Kolom "Repack" tersedia di
 * DTO sebagai `biayaRepack` dan ikut ditampilkan pada tabel Pembelian Stok
 * bersama `estimasiLaba`; `totalPembelian`/`grandTotal` dari API sudah
 * memuat biaya bahan repack sehingga tidak dihitung ulang di klien.
 */
import type { CellInput, RowInput, UserOptions } from "jspdf-autotable";
import { fmtWib } from "@/lib/date-utils";
import { grafikLaporan } from "./laporan-grafik";
import type { LaporanDTO, LaporanPenjualanRow, LaporanTipe } from "@/lib/laporan-types";

/** RGB triple untuk API jsPDF & style autoTable. */
type RGB = [number, number, number];

// Warna brand V3.1
const GREEN: RGB = [39, 180, 70];
const RED: RGB = [228, 11, 24];
const BLACK: RGB = [0, 0, 0];
const DARK: RGB = [26, 4, 8];
const GRAY: RGB = [107, 114, 128];
const HEAD_BG: RGB = [249, 250, 251]; // #f9fafb — header tabel desain
const ZEBRA_BG: RGB = [252, 250, 255]; // #fcfaff — stripe halus
const LINE: RGB = [229, 231, 235];

const MARGIN = 14;
const TOP = 47; // ruang header tetap di setiap halaman
const BOTTOM = 16;

function rp(n: number): string {
  return `Rp ${n.toLocaleString("id-ID")}`;
}

function tipeLabel(tipe: LaporanTipe): string {
  switch (tipe) {
    case "daily": return "Harian";
    case "monthly": return "Bulanan";
    case "yearly": return "Tahunan";
    default: return "Custom";
  }
}

function periodeText(report: LaporanDTO): string {
  switch (report.tipe) {
    case "daily":
      return fmtWib(report.periodeMulai, "dd MMMM yyyy");
    case "monthly":
      return fmtWib(report.periodeMulai, "MMMM yyyy");
    case "yearly":
      return fmtWib(report.periodeMulai, "yyyy");
    default:
      return `${fmtWib(report.periodeMulai, "dd MMM yyyy")} - ${fmtWib(report.periodeAkhir, "dd MMM yyyy")}`;
  }
}

/** Agregasi Metode Pembayaran dari rincian penjualan. */
function aggregateMetode(rows: LaporanPenjualanRow[]): Array<[string, number, number]> {
  const map = new Map<string, { n: number; total: number }>();
  for (const r of rows) {
    const key = r.metodeBayar || "-";
    const cur = map.get(key) ?? { n: 0, total: 0 };
    cur.n += 1;
    cur.total += r.total;
    map.set(key, cur);
  }
  return [...map.entries()]
    .map(([metode, v]) => [metode, v.n, v.total] as [string, number, number])
    .sort((a, b) => b[2] - a[2]);
}

/** Agregasi Laporan Per Jam (per jam WIB) dari rincian penjualan. */
function aggregatePerJam(rows: LaporanPenjualanRow[]): Array<[string, number, number]> {
  const map = new Map<number, { n: number; total: number }>();
  for (const r of rows) {
    const hour = Number(fmtWib(r.tanggal, "HH"));
    const key = Number.isNaN(hour) ? 0 : hour;
    const cur = map.get(key) ?? { n: 0, total: 0 };
    cur.n += 1;
    cur.total += r.total;
    map.set(key, cur);
  }
  return [...map.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([hour, v]) => [`${String(hour).padStart(2, "0")}:00 - ${String(hour).padStart(2, "0")}:59`, v.n, v.total] as [string, number, number]);
}

interface Emphasis {
  color: RGB;
  bold?: boolean;
  size?: number;
}

interface SectionOpts {
  title: string;
  titleColor?: RGB;
  /** Total yang tampil di sisi kanan baris judul (gaya DataSection desain). */
  total?: { value: number; color: RGB };
  head: string[];
  rows: CellInput[][];
  widths: number[];
  /** Indeks kolom rata kanan (angka rupiah). */
  rightCols?: number[];
  /** Penekanan baris (mis. baris TOTAL berwarna). */
  emphasize?: (rowIndex: number) => Emphasis | null;
  /** Teks pengganti "Tidak ada data" saat tabel kosong. */
  emptyText?: string;
}

export async function exportLaporanPdf(report: LaporanDTO): Promise<void> {
  const [{ jsPDF }, autoTableMod] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const autoTable = autoTableMod.autoTable;

  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const headedPages = new Set<number>();
  let y = TOP;

  const drawHeader = () => {
    const page = doc.getNumberOfPages();
    if (headedPages.has(page)) return;
    headedPages.add(page);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(15);
    doc.setTextColor(BLACK[0], BLACK[1], BLACK[2]);
    doc.text("LAPORAN KEUANGAN", MARGIN, 17);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    doc.setTextColor(GREEN[0], GREEN[1], GREEN[2]);
    doc.text(`${report.id}  ·  ${tipeLabel(report.tipe)}`, MARGIN, 24);

    doc.setFontSize(9);
    doc.setTextColor(DARK[0], DARK[1], DARK[2]);
    doc.text(`Periode: ${periodeText(report)}`, MARGIN, 30);

    doc.setFontSize(8);
    doc.setTextColor(GRAY[0], GRAY[1], GRAY[2]);
    doc.text(`Dicetak: ${fmtWib(new Date(), "dd MMMM yyyy, HH:mm")} WIB`, MARGIN, 35.5);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(DARK[0], DARK[1], DARK[2]);
    doc.text("Sudirja", pageW - MARGIN, 17, { align: "right" });

    doc.setDrawColor(GREEN[0], GREEN[1], GREEN[2]);
    doc.setLineWidth(0.6);
    doc.line(MARGIN, 39, pageW - MARGIN, 39);
  };
  drawHeader();

  const lastY = (): number => {
    const t = (doc as unknown as { lastAutoTable?: { finalY?: number } }).lastAutoTable;
    return t?.finalY ?? y;
  };

  const newPage = () => {
    doc.addPage();
    y = TOP;
    drawHeader();
  };

  const addSection = (opts: SectionOpts) => {
    // Ruang minimal untuk judul + 1 baris tabel
    if (y + 24 > pageH - BOTTOM) newPage();

    const titleY = y + 5;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    const tc = opts.titleColor ?? GREEN;
    doc.setTextColor(tc[0], tc[1], tc[2]);
    doc.text(opts.title, MARGIN, titleY);
    if (opts.total && opts.rows.length > 0) {
      doc.text(rp(opts.total.value), pageW - MARGIN, titleY, { align: "right" });
    }

    if (opts.rows.length === 0) {
      doc.setFont("helvetica", "italic");
      doc.setFontSize(8.5);
      doc.setTextColor(GRAY[0], GRAY[1], GRAY[2]);
      doc.text(opts.emptyText ?? "Tidak ada data", MARGIN, titleY + 6);
      y = titleY + 12;
      return;
    }

    const columnStyles: UserOptions["columnStyles"] = {};
    opts.widths.forEach((w, i) => {
      columnStyles[i] = {
        cellWidth: w,
        halign: opts.rightCols?.includes(i) ? "right" : "left",
      };
    });

    autoTable(doc, {
      head: [opts.head],
      body: opts.rows as RowInput[],
      startY: titleY + 3,
      theme: "grid",
      margin: { top: TOP, right: MARGIN, bottom: BOTTOM, left: MARGIN },
      styles: {
        font: "helvetica",
        fontSize: 8.5,
        cellPadding: 1.8,
        textColor: [DARK[0], DARK[1], DARK[2]],
        lineColor: [LINE[0], LINE[1], LINE[2]],
        lineWidth: 0.1,
        valign: "middle",
      },
      headStyles: {
        fillColor: [HEAD_BG[0], HEAD_BG[1], HEAD_BG[2]],
        textColor: [BLACK[0], BLACK[1], BLACK[2]],
        fontStyle: "bold",
        lineColor: [LINE[0], LINE[1], LINE[2]],
        lineWidth: 0.2,
      },
      alternateRowStyles: {
        fillColor: [ZEBRA_BG[0], ZEBRA_BG[1], ZEBRA_BG[2]],
      },
      columnStyles,
      didParseCell: (data) => {
        if (data.section !== "body" || !opts.emphasize) return;
        const em = opts.emphasize(data.row.index);
        if (!em) return;
        data.cell.styles.textColor = em.color;
        if (em.bold) data.cell.styles.fontStyle = "bold";
        if (em.size) data.cell.styles.fontSize = em.size;
      },
      didDrawPage: () => drawHeader(),
    });

    y = lastY() + 8;
  };

  const s = report.summary;
  // Dua grafik vektor di halaman pertama, dengan skala yang sama seperti modal.
  const lebarKolom = (pageW - 2 * MARGIN - 10) / 2;
  grafikLaporan(s).forEach(({ judul, baris, nol }, kolom) => {
    const x = MARGIN + kolom * (lebarKolom + 10);
    doc.setTextColor(...DARK).setFont("helvetica", "bold").setFontSize(10);
    doc.text(judul, x, y + 4);
    doc.setFont("helvetica", "normal").setFontSize(8);
    baris.forEach(({ label, nominal, warna, awal, lebar }, i) => {
      const top = y + 11 + i * 11;
      doc.text(label, x, top);
      doc.text(nominal, x + lebarKolom, top, { align: "right" });
      doc.setFillColor(...LINE).rect(x, top + 2, lebarKolom, 2.5, "F");
      if (lebar > 0) {
        doc.setFillColor(warna).rect(x + awal * lebarKolom, top + 2, lebar * lebarKolom, 2.5, "F");
      }
      const titikNol = x + nol * lebarKolom;
      doc.setDrawColor(...GRAY).setLineWidth(0.2).line(titikNol, top + 1.5, titikNol, top + 5);
    });
  });
  y += 43;
  const penjualan = report.rincian.penjualan;
  const posRows = penjualan.filter((r) => r.asal === "offline");
  const onlineRows = penjualan.filter((r) => r.asal === "commerce");
  const cashIn = report.rincian.cashFlow.filter((r) => r.tipe === "in");
  const cashOut = report.rincian.cashFlow.filter((r) => r.tipe === "out");
  // Riwayat laporan lama bisa belum punya `pengeluaran`.
  const pengeluaran = report.rincian.pengeluaran ?? [];
  const totalPengeluaranPrive = pengeluaran.reduce((a, r) => a + r.jumlah, 0);
  // Riwayat laporan lama bisa belum punya rincian posisi aset.
  const modalAwal = report.rincian.modalAwal ?? [];
  const hutang = report.rincian.hutang ?? [];
  const piutang = report.rincian.piutang ?? [];
  const totalModalAwal = modalAwal.reduce((a, r) => a + r.jumlah, 0);
  const totalHutang = hutang.reduce((a, r) => a + r.sisaHutang, 0);
  const totalPiutang = piutang.reduce((a, r) => a + r.sisaPiutang, 0);

  // Pembelian: totalPembelian sudah termasuk biaya bahan repack, grandTotal
  // = totalPembelian + PPN, estimasiLaba sudah dihitung server (alokasi HPP
  // pecahan dikurangi biaya repack). Jangan hitung ulang di klien.
  const pembelian = report.rincian.pembelian;
  const totalPembelianStok = pembelian.reduce((a, r) => a + r.totalPembelian, 0);
  const totalBiayaRepack = pembelian.reduce((a, r) => a + r.biayaRepack, 0);
  const totalGrandPembelian = pembelian.reduce((a, r) => a + r.grandTotal, 0);
  const totalLabaPembelian = pembelian.reduce((a, r) => a + r.estimasiLaba, 0);

  // ------------------------------------------------------------------
  // 1. Ringkasan Total (mengikuti box "Ringkasan Total" desain + tabel
  //    rekap di tab Ringkasan)
  // ------------------------------------------------------------------
  addSection({
    title: "Ringkasan Total",
    titleColor: BLACK,
    head: ["Keterangan", "Jumlah"],
    widths: [150, 119],
    rightCols: [1],
    rows: [
      ["Total Penjualan Offline", rp(s.totalPenjualanOffline)],
      ["Total Penjualan Online", rp(s.totalPenjualanOnline)],
      ["+ Cash In", rp(s.totalCashIn)],
      ["TOTAL PEMASUKAN", rp(s.totalPemasukan)],
      ["Total Pembelian (PO)", rp(s.totalPembelian)],
      ["   ↳ termasuk biaya bahan repack", rp(totalBiayaRepack)],
      ["Beban konsinyasi terjual", rp(s.totalKonsinyasiDibayar)],
      ["+ Cash Out", rp(s.totalCashOut)],
      ["+ Pengeluaran pribadi (prive)", rp(totalPengeluaranPrive)],
      ["TOTAL PENGELUARAN", rp(s.totalPengeluaran)],
      [`LABA BERSIH (${s.jumlahTransaksi} transaksi)`, rp(s.labaBersih)],
      ["Modal Awal (kumulatif)", rp(s.totalModalAwal ?? totalModalAwal)],
      ["Pemasukan (kumulatif s.d. akhir periode)", rp(s.totalPemasukanKumulatif ?? 0)],
      ["Pengeluaran (kumulatif s.d. akhir periode)", rp(s.totalPengeluaranKumulatif ?? 0)],
      ["ASET", rp(s.aset ?? 0)],
      ["Hutang (kewajiban) — informasi posisi", rp(s.totalHutang ?? totalHutang)],
      ["Piutang (tagihan) — informasi posisi", rp(s.totalPiutang ?? totalPiutang)],
      [{
        content: "Hutang berasal dari pembelian tempo yang sudah tercatat pada pos Pembelian, dan piutang berasal dari penjualan kredit yang sudah tercatat pada Pemasukan — keduanya ditampilkan sebagai informasi dan tidak dihitung ulang pada Aset.",
        colSpan: 2,
        styles: { fontStyle: "italic" as const, textColor: GRAY, halign: "left" as const },
      }],
    ],
    emphasize: (i) => {
      if (i === 3) return { color: GREEN, bold: true };
      if (i === 5) return { color: GRAY };
      if (i === 9) return { color: RED, bold: true };
      if (i === 10) return { color: s.labaBersih >= 0 ? GREEN : RED, bold: true, size: 10 };
      if (i === 13) return { color: (s.aset ?? 0) >= 0 ? GREEN : RED, bold: true, size: 10 };
      if (i === 14 || i === 15) return { color: GRAY };
      if (i === 16) return { color: GRAY, size: 7 };
      return null;
    },
  });

  // ------------------------------------------------------------------
  // 2. Ringkasan Penjualan
  // ------------------------------------------------------------------
  addSection({
    title: "Ringkasan Penjualan",
    head: ["Keterangan", "Jumlah"],
    widths: [150, 119],
    rightCols: [1],
    rows: [
      ["Penjualan Offline (POS)", rp(s.totalPenjualanOffline)],
      ["Penjualan Online", rp(s.totalPenjualanOnline)],
      ["Total Penjualan", rp(s.totalPenjualan)],
      ["Jumlah Transaksi", `${s.jumlahTransaksi} transaksi`],
    ],
    emphasize: (i) => (i === 2 ? { color: GREEN, bold: true } : null),
  });

  // ------------------------------------------------------------------
  // 3. Metode Pembayaran (agregat dari rincian penjualan)
  // ------------------------------------------------------------------
  const metodeRows: CellInput[][] = aggregateMetode(penjualan).map(([m, n, total]) => [m, `${n} transaksi`, rp(total)]);
  addSection({
    title: "Metode Pembayaran",
    head: ["Metode Pembayaran", "Jumlah Transaksi", "Total"],
    widths: [109, 80, 80],
    rightCols: [1, 2],
    rows: metodeRows,
  });

  // ------------------------------------------------------------------
  // 4. Laporan Per Jam (agregat penjualan per jam WIB)
  // ------------------------------------------------------------------
  const jamRows: CellInput[][] = aggregatePerJam(penjualan).map(([jam, n, total]) => [jam, `${n} transaksi`, rp(total)]);
  addSection({
    title: "Laporan Per Jam",
    head: ["Jam", "Jumlah Transaksi", "Total Penjualan"],
    widths: [109, 80, 80],
    rightCols: [1, 2],
    rows: jamRows,
  });

  // ------------------------------------------------------------------
  // 5. Transaksi POS (desain: ID / Tanggal / Kasir / Metode / Total)
  // ------------------------------------------------------------------
  addSection({
    title: "Transaksi POS",
    total: { value: posRows.reduce((a, r) => a + r.total, 0), color: GREEN },
    head: ["No. Pesanan", "Tanggal", "Kasir", "Metode", "Subtotal", "Diskon", "Total"],
    widths: [40, 42, 50, 34, 34, 30, 39],
    rightCols: [4, 5, 6],
    rows: posRows.map((r) => [
      r.noPesanan,
      fmtWib(r.tanggal, "dd MMM yyyy HH:mm"),
      r.kasir,
      r.metodeBayar,
      rp(r.subtotal),
      r.diskon > 0 ? `-${rp(r.diskon)}` : "-",
      rp(r.total),
    ]),
  });

  // ------------------------------------------------------------------
  // 6. Transaksi Online (kolom Status desain dilewati — tidak ada di DTO)
  // ------------------------------------------------------------------
  addSection({
    title: "Transaksi Online",
    total: { value: onlineRows.reduce((a, r) => a + r.total, 0), color: GREEN },
    head: ["No. Pesanan", "Tanggal", "Pelanggan", "Metode", "Subtotal", "Diskon", "Total"],
    widths: [40, 42, 50, 34, 34, 30, 39],
    rightCols: [4, 5, 6],
    rows: onlineRows.map((r) => [
      r.noPesanan,
      fmtWib(r.tanggal, "dd MMM yyyy HH:mm"),
      r.namaPelanggan ?? "-",
      r.metodeBayar,
      rp(r.subtotal),
      r.diskon > 0 ? `-${rp(r.diskon)}` : "-",
      rp(r.total),
    ]),
  });

  // ------------------------------------------------------------------
  // 7. Pembelian Stok (kolom Biaya Repack + Estimasi Laba; total baris akhir
  //    memakai totalPembelian/grandTotal dari API sehingga repack ikut terhitung)
  // ------------------------------------------------------------------
  const pembelianRows: CellInput[][] = pembelian.map((r) => [
    r.noPembelian,
    fmtWib(r.tanggal, "dd MMM yyyy"),
    r.supplier,
    rp(r.totalPembelian),
    r.biayaRepack > 0 ? rp(r.biayaRepack) : "-",
    r.ppn > 0 ? `${r.ppn}%` : "-",
    rp(r.grandTotal),
    rp(r.estimasiLaba),
  ]);
  if (pembelianRows.length > 0) {
    pembelianRows.push([
      `TOTAL (${pembelian.length} pembelian)`,
      "",
      "",
      rp(totalPembelianStok),
      totalBiayaRepack > 0 ? rp(totalBiayaRepack) : "-",
      "",
      rp(totalGrandPembelian),
      rp(totalLabaPembelian),
    ]);
  }

  addSection({
    title: "Pembelian Stok",
    titleColor: RED,
    total: { value: totalGrandPembelian, color: RED },
    head: ["No. Pembelian", "Tanggal", "Supplier", "Total Pembelian", "Biaya Repack", "PPN", "Grand Total", "Estimasi Laba"],
    widths: [34, 30, 42, 36, 32, 14, 40, 41],
    rightCols: [3, 4, 5, 6, 7],
    rows: pembelianRows,
    emphasize: (i) => (i === pembelianRows.length - 1 ? { color: BLACK, bold: true } : null),
  });

  // ------------------------------------------------------------------
  // 8. Konsinyasi (desain: Nilai Konsinyasi / Beban Terjual / Dikembalikan)
  // ------------------------------------------------------------------
  addSection({
    title: "Konsinyasi",
    titleColor: RED,
    total: { value: report.rincian.konsinyasi.reduce((a, r) => a + r.totalDibayar, 0), color: RED },
    head: ["No. Konsinyasi", "Tanggal", "Vendor", "Nilai Konsinyasi", "Beban Terjual", "Dikembalikan"],
    widths: [42, 34, 55, 46, 46, 46],
    rightCols: [3, 4, 5],
    rows: report.rincian.konsinyasi.map((r) => [
      r.historis ? `${r.noKonsinyasi} (historis)` : r.noKonsinyasi,
      fmtWib(r.tanggal, "dd MMM yyyy"),
      r.supplier,
      rp(r.totalNilaiKonsinyasi),
      rp(r.totalDibayar),
      rp(r.totalDikembalikan),
    ]),
  });

  // ------------------------------------------------------------------
  // 9-10. Cash In / Cash Out (desain: Tanggal / Keterangan / Jumlah)
  // ------------------------------------------------------------------
  addSection({
    title: "Cash In",
    total: { value: cashIn.reduce((a, r) => a + r.jumlah, 0), color: GREEN },
    head: ["Tanggal", "Pesanan / Shift", "Keterangan", "Jumlah"],
    widths: [38, 42, 129, 60],
    rightCols: [3],
    rows: cashIn.map((r) => [
      fmtWib(r.tanggal, "dd MMM yyyy HH:mm"),
      r.kodeShift || r.noPesanan || "-",
      r.keterangan,
      rp(r.jumlah),
    ]),
  });

  addSection({
    title: "Cash Out",
    titleColor: RED,
    total: { value: cashOut.reduce((a, r) => a + r.jumlah, 0), color: RED },
    head: ["Tanggal", "Pesanan / Shift", "Keterangan", "Jumlah"],
    widths: [38, 42, 129, 60],
    rightCols: [3],
    rows: cashOut.map((r) => [
      fmtWib(r.tanggal, "dd MMM yyyy HH:mm"),
      r.kodeShift || r.noPesanan || "-",
      r.keterangan,
      rp(r.jumlah),
    ]),
  });

  // ------------------------------------------------------------------
  // 11. Pengeluaran (pengeluaran pribadi toko / prive) — desain: kolom
  //     Nomor | Tanggal | Keterangan | Nilai Pengeluaran + baris TOTAL.
  // ------------------------------------------------------------------
  const pengeluaranRows: CellInput[][] = pengeluaran.map((r) => [
    r.noPengeluaran,
    fmtWib(r.tanggal, "dd MMM yyyy"),
    r.keterangan,
    rp(r.jumlah),
  ]);
  if (pengeluaranRows.length > 0) {
    pengeluaranRows.push([
      { content: "TOTAL", colSpan: 3, styles: { halign: "left" } },
      rp(totalPengeluaranPrive),
    ]);
  }

  addSection({
    title: "Pengeluaran",
    titleColor: RED,
    total: { value: totalPengeluaranPrive, color: RED },
    emptyText: "Belum ada transaksi Pengeluaran pada laporan",
    head: ["Nomor", "Tanggal", "Keterangan", "Nilai Pengeluaran"],
    widths: [55, 34, 130, 50],
    rightCols: [3],
    rows: pengeluaranRows,
    emphasize: (i) => (i === pengeluaranRows.length - 1 ? { color: BLACK, bold: true } : null),
  });

  // ------------------------------------------------------------------
  // 12. Modal Awal (kumulatif s.d. akhir periode) — Tanggal | Keterangan | Jumlah + TOTAL
  // ------------------------------------------------------------------
  const modalAwalRows: CellInput[][] = modalAwal.map((r) => [
    fmtWib(r.tanggal, "dd MMM yyyy"),
    r.keterangan ?? "-",
    rp(r.jumlah),
  ]);
  if (modalAwalRows.length > 0) {
    modalAwalRows.push([
      { content: "TOTAL", colSpan: 2, styles: { halign: "left" } },
      rp(totalModalAwal),
    ]);
  }
  addSection({
    title: "Modal Awal",
    titleColor: GREEN,
    total: { value: totalModalAwal, color: GREEN },
    emptyText: "Belum ada catatan Modal Awal",
    head: ["Tanggal", "Keterangan", "Jumlah"],
    widths: [40, 179, 50],
    rightCols: [2],
    rows: modalAwalRows,
    emphasize: (i) => (i === modalAwalRows.length - 1 ? { color: BLACK, bold: true } : null),
  });

  // ------------------------------------------------------------------
  // 13. Hutang (kewajiban — informasi posisi) — No. Pembelian | Tanggal |
  //     Supplier | Jatuh Tempo | Total | Dibayar | Sisa Hutang + TOTAL
  // ------------------------------------------------------------------
  const hutangRows: CellInput[][] = hutang.map((r) => [
    r.noPembelian,
    fmtWib(r.tanggal, "dd MMM yyyy"),
    r.supplier || "-",
    r.jatuhTempo ? fmtWib(r.jatuhTempo, "dd MMM yyyy") : "-",
    rp(r.grandTotal),
    rp(r.totalDibayar),
    rp(r.sisaHutang),
  ]);
  if (hutangRows.length > 0) {
    hutangRows.push([
      { content: "TOTAL", colSpan: 6, styles: { halign: "left" } },
      rp(totalHutang),
    ]);
  }
  addSection({
    title: "Hutang (kewajiban — informasi posisi)",
    titleColor: RED,
    total: { value: totalHutang, color: RED },
    emptyText: "Tidak ada hutang",
    head: ["No. Pembelian", "Tanggal", "Supplier", "Jatuh Tempo", "Total", "Dibayar", "Sisa Hutang"],
    widths: [38, 28, 52, 30, 38, 34, 49],
    rightCols: [4, 5, 6],
    rows: hutangRows,
    emphasize: (i) => (i === hutangRows.length - 1 ? { color: BLACK, bold: true } : null),
  });

  // ------------------------------------------------------------------
  // 14. Piutang (tagihan — informasi posisi) — No. Pesanan | Tanggal |
  //     Pelanggan | Total | Dibayar | Sisa Piutang + TOTAL
  // ------------------------------------------------------------------
  const piutangRows: CellInput[][] = piutang.map((r) => [
    r.noPesanan,
    fmtWib(r.tanggal, "dd MMM yyyy"),
    r.pelanggan || "-",
    rp(r.total),
    rp(r.totalDibayar),
    rp(r.sisaPiutang),
  ]);
  if (piutangRows.length > 0) {
    piutangRows.push([
      { content: "TOTAL", colSpan: 5, styles: { halign: "left" } },
      rp(totalPiutang),
    ]);
  }
  addSection({
    title: "Piutang (tagihan — informasi posisi)",
    titleColor: GREEN,
    total: { value: totalPiutang, color: GREEN },
    emptyText: "Tidak ada piutang",
    head: ["No. Pesanan", "Tanggal", "Pelanggan", "Total", "Dibayar", "Sisa Piutang"],
    widths: [42, 30, 62, 42, 38, 45],
    rightCols: [3, 4, 5],
    rows: piutangRows,
    emphasize: (i) => (i === piutangRows.length - 1 ? { color: BLACK, bold: true } : null),
  });

  // Nomor halaman di kaki setiap halaman
  const pageCount = doc.getNumberOfPages();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(GRAY[0], GRAY[1], GRAY[2]);
    doc.text(`Halaman ${i} dari ${pageCount}`, pageW / 2, pageH - 6, { align: "center" });
  }

  doc.save(`laporan-${report.id}.pdf`);
}

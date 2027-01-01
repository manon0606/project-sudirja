"use client";
import { createContext, useContext } from "react";
import { GREEN, RED, INK, periodeText, formatRp } from "./laporan-format";
import Modal from "./Modal";
import { grafikLaporan } from "./laporan-grafik";
import type { LaporanDTO, LaporanHutangRow, LaporanModalAwalRow, LaporanPengeluaranRow, LaporanPiutangRow } from "@/lib/laporan-types";
import { id as locale } from "date-fns/locale";
import { format, eachMonthOfInterval, eachWeekOfInterval, endOfMonth, endOfWeek, isWithinInterval, startOfMonth } from "date-fns";
import { fmtWib, toWibDate } from "@/lib/date-utils";
import { X } from "lucide-react";

// ---------------------------------------------------------------------------
// Modal lihat laporan (detail, mengikuti desain V3.1)
// ---------------------------------------------------------------------------

/** Tanggal periode laporan (ISO UTC dari API / YYYY-MM-DD) → Date lokal (WIB) untuk segmentasi. */
function parsePeriode(value: string): Date {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (m) return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  // ISO UTC (…Z) dari API: geser ke komponen WIB dulu (2025-12-31T17:00Z = 1 Jan 00:00 WIB),
  // jangan dibaca sebagai tanggal-nya saja (bikin segmen geser 1 bulan).
  const d = toWibDate(value);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

function weeksInRange(start: Date, end: Date) {
  return eachWeekOfInterval({ start, end }, { weekStartsOn: 1 }).map((weekStart, index) => {
    const weekEnd = endOfWeek(weekStart, { weekStartsOn: 1 });
    const s = weekStart < start ? start : weekStart;
    const e = weekEnd > end ? end : weekEnd;
    return {
      title: `Minggu ${index + 1} (${format(s, "dd MMM", { locale })} - ${format(e, "dd MMM", { locale })})`,
      start: s,
      end: e,
    };
  });
}

function monthsInRange(start: Date, end: Date) {
  return eachMonthOfInterval({ start, end }).map((monthStart) => {
    const monthEnd = endOfMonth(monthStart);
    return {
      title: format(monthStart, "MMMM yyyy", { locale }),
      start: monthStart < start ? start : startOfMonth(monthStart),
      end: monthEnd > end ? end : monthEnd,
    };
  });
}

/** Potong rincian laporan ke rentang tanggal tertentu (per segmen). */
function sliceRincian(rincian: LaporanDTO["rincian"], start: Date, end: Date): LaporanDTO["rincian"] {
  const inRange = (t: string) => {
    const d = toWibDate(t);
    return !Number.isNaN(d.getTime()) && isWithinInterval(d, { start, end });
  };
  return {
    penjualan: rincian.penjualan.filter((r) => inRange(r.tanggal)),
    pembelian: rincian.pembelian.filter((r) => inRange(r.tanggal)),
    konsinyasi: rincian.konsinyasi.filter((r) => inRange(r.tanggal)),
    cashFlow: rincian.cashFlow.filter((r) => inRange(r.tanggal)),
    // Riwayat lama bisa belum punya `pengeluaran`.
    pengeluaran: (rincian.pengeluaran ?? []).filter((r) => inRange(r.tanggal)),
    // Modal awal / hutang / piutang adalah POSISI KUMULATIF s.d. akhir periode —
    // sengaja tidak dipotong per segmen (dan riwayat lama bisa belum memilikinya).
    modalAwal: rincian.modalAwal ?? [],
    hutang: rincian.hutang ?? [],
    piutang: rincian.piutang ?? [],
  };
}

export default function ViewReportModal({ report, onClose }: { report: LaporanDTO; onClose: () => void }) {
  const { summary } = report;
  const start = parsePeriode(report.periodeMulai);
  const end = parsePeriode(report.periodeAkhir);

  return (
    <Modal onClose={onClose} className="bg-white rounded-2xl w-full max-w-6xl mx-4 h-[90vh] flex flex-col overflow-hidden shadow-2xl">
      {/* Header */}
      <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between flex-shrink-0">
        <div>
          <h2 style={{ color: '#000000' }}>Laporan Keuangan</h2>
          <p style={{ color: GREEN }}>{report.id}</p>
          <p className="text-sm mt-1" style={{ color: INK, opacity: 0.6 }}>
            Periode: {periodeText(report)}
          </p>
        </div>
        <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100 transition-colors" style={{ color: INK }}>
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-6 py-4">
        <div className="mb-6 grid gap-6 lg:grid-cols-2">
          {grafikLaporan(summary).map(({ judul, baris, nol }) => (
            <figure key={judul} className="min-w-0 text-gray-900">
              <figcaption className="font-semibold">{judul}</figcaption>
              {baris.map(({ label, nominal, warna, awal, lebar }) => (
                <div key={label} className="mt-3">
                  <div className="flex flex-wrap justify-between gap-x-2 text-sm">
                    <span>{label}</span>
                    <span className="font-medium tabular-nums">{nominal}</span>
                  </div>
                  <div aria-hidden="true" className="relative mt-1 h-2 bg-gray-100">
                    <div className="absolute h-full" style={{
                      left: `${awal * 100}%`, width: `${lebar * 100}%`, backgroundColor: warna,
                    }} />
                    <div className="absolute -inset-y-0.5 w-px bg-gray-500" style={{ left: `${nol * 100}%` }} />
                  </div>
                </div>
              ))}
            </figure>
          ))}
        </div>
        <div className="mb-6 p-6 rounded-lg border-2" style={{ borderColor: GREEN, backgroundColor: 'rgba(39, 180, 70, 0.05)' }}>
          <h3 className="mb-4" style={{ color: '#000000' }}>Ringkasan Total</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            <div>
              <p className="text-sm mb-1" style={{ color: INK, opacity: 0.6 }}>Total Pendapatan</p>
              <p className="text-2xl" style={{ color: GREEN }}>{formatRp(summary.totalPemasukan)}</p>
            </div>
            <div>
              <p className="text-sm mb-1" style={{ color: INK, opacity: 0.6 }}>Total Pengeluaran</p>
              <p className="text-2xl" style={{ color: RED }}>{formatRp(summary.totalPengeluaran)}</p>
            </div>
            <div>
              <p className="text-sm mb-1" style={{ color: INK, opacity: 0.6 }}>Laba Bersih</p>
              <p className="text-2xl" style={{ color: summary.labaBersih >= 0 ? GREEN : RED }}>
                {formatRp(summary.labaBersih)}
              </p>
            </div>
          </div>
        </div>

        {/* Posisi Aset — kumulatif s.d. akhir periode laporan (lihat keterangan anti double counting). */}
        <div className="mb-6 p-6 rounded-lg border-2" style={{ borderColor: GREEN, backgroundColor: 'rgba(39, 180, 70, 0.05)' }}>
          <h3 className="mb-4" style={{ color: '#000000' }}>Posisi Aset</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
            <div>
              <p className="text-sm mb-1" style={{ color: INK, opacity: 0.6 }}>Modal Awal (kumulatif)</p>
              <p className="text-2xl" style={{ color: GREEN }}>{formatRp(summary.totalModalAwal ?? 0)}</p>
            </div>
            <div>
              <p className="text-sm mb-1" style={{ color: INK, opacity: 0.6 }}>Pemasukan (kumulatif s.d. akhir periode)</p>
              <p className="text-2xl" style={{ color: GREEN }}>{formatRp(summary.totalPemasukanKumulatif ?? 0)}</p>
            </div>
            <div>
              <p className="text-sm mb-1" style={{ color: INK, opacity: 0.6 }}>Pengeluaran (kumulatif s.d. akhir periode)</p>
              <p className="text-2xl" style={{ color: RED }}>{formatRp(summary.totalPengeluaranKumulatif ?? 0)}</p>
            </div>
            <div>
              <p className="text-sm mb-1" style={{ color: INK, opacity: 0.6 }}>Aset</p>
              <p className="text-3xl" style={{ color: (summary.aset ?? 0) >= 0 ? GREEN : RED }}>
                {formatRp(summary.aset ?? 0)}
              </p>
            </div>
            <div>
              <p className="text-sm mb-1" style={{ color: INK, opacity: 0.6 }}>Hutang (kewajiban)</p>
              <p className="text-2xl" style={{ color: INK }}>{formatRp(summary.totalHutang ?? 0)}</p>
              <p className="text-xs mt-1" style={{ color: INK, opacity: 0.6 }}>informasi posisi</p>
            </div>
            <div>
              <p className="text-sm mb-1" style={{ color: INK, opacity: 0.6 }}>Piutang (tagihan)</p>
              <p className="text-2xl" style={{ color: INK }}>{formatRp(summary.totalPiutang ?? 0)}</p>
              <p className="text-xs mt-1" style={{ color: INK, opacity: 0.6 }}>informasi posisi</p>
            </div>
          </div>
          <p className="text-sm mt-5 pt-4 border-t border-gray-200" style={{ color: INK, opacity: 0.7 }}>
            Hutang berasal dari pembelian tempo yang sudah tercatat pada pos Pembelian, dan piutang berasal dari penjualan kredit yang sudah tercatat pada Pemasukan — keduanya ditampilkan sebagai informasi dan tidak dihitung ulang pada Aset.
          </p>
        </div>

        <PosisiAsetSections
          modalAwal={report.rincian.modalAwal ?? []}
          hutang={report.rincian.hutang ?? []}
          piutang={report.rincian.piutang ?? []}
        />

        {report.tipe === "daily" ? (
          <RincianSections data={report.rincian} />
        ) : report.tipe === "monthly" ? (
          <div className="space-y-6">
            {weeksInRange(start, end).map((week, i) => (
              <div key={i} className="border-2 border-gray-200 rounded-lg p-4" style={{ backgroundColor: 'rgba(0, 0, 0, 0.01)' }}>
                <h3 className="mb-4 pb-2 border-b-2" style={{ color: GREEN, borderColor: GREEN }}>{week.title}</h3>
                <RincianSections data={sliceRincian(report.rincian, week.start, week.end)} />
              </div>
            ))}
          </div>
        ) : (
          <div className="space-y-6">
            {monthsInRange(start, end).map((month, i) => (
              <div key={i} className="border-2 border-gray-300 rounded-lg p-5" style={{ backgroundColor: 'rgba(39, 180, 70, 0.03)' }}>
                <h2 className="mb-4 pb-3 border-b-2 text-xl" style={{ color: GREEN, borderColor: GREEN }}>{month.title}</h2>
                <div className="space-y-5">
                  {weeksInRange(month.start, month.end).map((week, j) => (
                    <div key={j} className="border border-gray-200 rounded-lg p-4 bg-white">
                      <h4 className="mb-3 pb-2 border-b" style={{ color: INK, borderColor: '#e5e7eb' }}>{week.title}</h4>
                      <RincianSections data={sliceRincian(report.rincian, week.start, week.end)} compact />
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Footer */}
      <div className="px-6 py-4 border-t border-gray-200 flex-shrink-0">
        <button
          onClick={onClose}
          className="w-full py-3 rounded-lg border transition-colors"
          style={{ borderColor: RED, color: RED }}
        >
          Tutup
        </button>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Seksi data rincian (gaya DataSection desain V3.1)
// ---------------------------------------------------------------------------

interface SectionHead {
  label: string;
  align?: 'left' | 'right' | 'center';
}

/** Mode ringkas (segmen minggu dalam laporan tahunan/custom) ala `compact` desain V3.1. */
const CompactCtx = createContext(false);

function Section({ title, color, total, head, rows, emptyText }: {
  title: string;
  color: string;
  total?: string;
  head: SectionHead[];
  rows: React.ReactNode[][];
  /** Teks saat tabel kosong (default "Tidak ada data"). */
  emptyText?: string;
}) {
  const compact = useContext(CompactCtx);
  return (
    <div className={compact ? "mb-3" : "mb-6"}>
      <div className="flex items-center justify-between mb-2">
        <h4 className={compact ? "text-sm font-semibold" : ""} style={{ color: '#000000' }}>{title}</h4>
        {total != null && <p className={compact ? "text-sm" : ""} style={{ color }}>{total}</p>}
      </div>
      <div className="border border-gray-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] lg:min-w-0">
          <thead style={{ backgroundColor: '#f9fafb' }}>
            <tr>
              {head.map((h, i) => (
                <th
                  key={i}
                  className={`px-3 py-2${compact ? ' text-xs' : ''}`}
                  style={{ color: '#000000', textAlign: h.align ?? 'left' }}
                >
                  {h.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={head.length} className={`px-3 py-4 text-center${compact ? ' text-xs' : ''}`} style={{ color: INK, opacity: 0.4 }}>
                  {emptyText ?? "Tidak ada data"}
                </td>
              </tr>
            ) : rows.map((cells, i) => (
              <tr key={i} className="border-t border-gray-200">{cells}</tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  );
}

function Td({ children, align = 'left', color = INK, bold = false }: {
  children: React.ReactNode;
  align?: 'left' | 'right' | 'center';
  color?: string;
  bold?: boolean;
}) {
  const compact = useContext(CompactCtx);
  return (
    <td className={`px-3 py-2${compact ? ' text-xs' : ''}${bold ? ' font-medium' : ''}`} style={{ color, textAlign: align }}>
      {children}
    </td>
  );
}

/** Badge hijau "Ya" untuk pembelian dengan biaya bahan repack. */
function RepackBadge({ value }: { value: number }) {
  if (value <= 0) return <>-</>;
  return (
    <span className="inline-block px-2 py-0.5 rounded text-xs text-white" style={{ backgroundColor: GREEN }}>
      Ya
    </span>
  );
}

function RincianSections({ data, compact = false }: { data: LaporanDTO["rincian"]; compact?: boolean }) {
  const pos = data.penjualan.filter((r) => r.asal === "offline");
  const online = data.penjualan.filter((r) => r.asal === "commerce");
  const cashIn = data.cashFlow.filter((r) => r.tipe === "in");
  const cashOut = data.cashFlow.filter((r) => r.tipe === "out");
  // Riwayat lama bisa belum punya `pengeluaran`.
  const pengeluaran = data.pengeluaran ?? [];
  const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
  /** Format tanggal ala desain: ringkas "dd/MM HH:mm" (cash "dd/MM"), penuh "dd MMM yyyy, HH:mm". */
  const tgl = (value: string, withTime = true) =>
    withTime
      ? fmtWib(value, compact ? "dd/MM HH:mm" : "dd MMM yyyy, HH:mm")
      : fmtWib(value, compact ? "dd/MM" : "dd MMM yyyy");

  return (
    <CompactCtx.Provider value={compact}>
    <>
      <Section
        title="Transaksi POS"
        color={GREEN}
        total={formatRp(sum(pos.map((r) => r.total)))}
        head={[{ label: 'ID' }, { label: 'Tanggal' }, { label: 'Kasir' }, { label: 'Metode' }, { label: 'Total', align: 'right' }]}
        rows={pos.map((r) => [
          <Td key="id">{r.noPesanan}</Td>,
          <Td key="tgl">{tgl(r.tanggal)}</Td>,
          <Td key="kasir">{r.kasir || '-'}</Td>,
          <Td key="metode">{r.metodeBayar || '-'}</Td>,
          <Td key="total" align="right">{formatRp(r.total)}</Td>,
        ])}
      />

      <Section
        title="Transaksi Online"
        color={GREEN}
        total={formatRp(sum(online.map((r) => r.total)))}
        head={[{ label: 'ID' }, { label: 'Tanggal' }, { label: 'Pelanggan' }, { label: 'Asal' }, { label: 'Total', align: 'right' }]}
        rows={online.map((r) => [
          <Td key="id">{r.noPesanan}</Td>,
          <Td key="tgl">{tgl(r.tanggal)}</Td>,
          <Td key="pelanggan">{r.namaPelanggan || '-'}</Td>,
          <Td key="asal">{r.asal === "commerce" ? 'Commerce' : 'Offline'}</Td>,
          <Td key="total" align="right">{formatRp(r.total)}</Td>,
        ])}
      />

      <Section
        title="Pembelian Stok"
        color={RED}
        total={formatRp(sum(data.pembelian.map((r) => r.grandTotal)))}
        head={[
          { label: 'No. Pembelian' }, { label: 'Tanggal' }, { label: 'Supplier' },
          { label: 'Repack', align: 'center' }, { label: 'Total', align: 'right' }, { label: 'Laba', align: 'right' },
        ]}
        rows={data.pembelian.map((r) => [
          <Td key="no">{r.noPembelian}</Td>,
          <Td key="tgl">{tgl(r.tanggal)}</Td>,
          <Td key="supplier">{r.supplier || '-'}</Td>,
          <Td key="repack" align="center"><RepackBadge value={r.biayaRepack} /></Td>,
          <Td key="total" align="right" color={RED}>
            {formatRp(r.grandTotal)}
            {r.biayaRepack > 0 && (
              <span className="block text-xs" style={{ color: INK, opacity: 0.6 }}>
                (Repack: {formatRp(r.biayaRepack)})
              </span>
            )}
          </Td>,
          <Td key="laba" align="right" color={r.estimasiLaba >= 0 ? GREEN : RED}>{formatRp(r.estimasiLaba)}</Td>,
        ])}
      />

      <Section
        title="Konsinyasi"
        color={RED}
        total={formatRp(sum(data.konsinyasi.map((r) => r.totalDibayar)))}
        head={[
          { label: 'No. Konsinyasi' }, { label: 'Tanggal' }, { label: 'Vendor' },
          { label: 'Nilai Konsinyasi', align: 'right' }, { label: 'Beban Terjual', align: 'right' },
          { label: 'Dikembalikan', align: 'right' },
        ]}
        rows={data.konsinyasi.map((r) => [
          <Td key="no">{r.noKonsinyasi}{r.historis && " (historis)"}</Td>,
          <Td key="tgl">{tgl(r.tanggal)}</Td>,
          <Td key="vendor">{r.supplier || '-'}</Td>,
          <Td key="nilai" align="right">{formatRp(r.totalNilaiKonsinyasi)}</Td>,
          <Td key="bayar" align="right" color={RED}>{formatRp(r.totalDibayar)}</Td>,
          <Td key="kembali" align="right" color="#3b82f6">{formatRp(r.totalDikembalikan)}</Td>,
        ])}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Section
          title="Cash In"
          color={GREEN}
          total={formatRp(sum(cashIn.map((r) => r.jumlah)))}
          head={[{ label: 'Tanggal' }, { label: 'Keterangan' }, { label: 'Jumlah', align: 'right' }]}
          rows={cashIn.map((r) => [
            <Td key="tgl">{tgl(r.tanggal, false)}</Td>,
            <Td key="ket">{r.keterangan || '-'}</Td>,
            <Td key="jml" align="right" color={GREEN}>{formatRp(r.jumlah)}</Td>,
          ])}
        />

        <Section
          title="Cash Out"
          color={RED}
          total={formatRp(sum(cashOut.map((r) => r.jumlah)))}
          head={[{ label: 'Tanggal' }, { label: 'Keterangan' }, { label: 'Jumlah', align: 'right' }]}
          rows={cashOut.map((r) => [
            <Td key="tgl">{tgl(r.tanggal, false)}</Td>,
            <Td key="ket">{r.keterangan || '-'}</Td>,
            <Td key="jml" align="right" color={RED}>{formatRp(r.jumlah)}</Td>,
          ])}
        />
      </div>

      <PengeluaranSection rows={pengeluaran} />
    </>
    </CompactCtx.Provider>
  );
}

// ---------------------------------------------------------------------------
// Seksi Pengeluaran (pengeluaran pribadi toko / prive) — mengikuti desain:
// subtitle, tabel Nomor | Tanggal | Keterangan | Nilai Pengeluaran, baris TOTAL.
// ---------------------------------------------------------------------------

function PengeluaranSection({ rows }: { rows: LaporanPengeluaranRow[] }) {
  const compact = useContext(CompactCtx);
  const total = rows.reduce((a, r) => a + r.jumlah, 0);
  const cell = `px-3 py-2${compact ? ' text-xs' : ''}`;
  return (
    <div className={compact ? "mb-3" : "mb-6"}>
      <div className="mb-2">
        <h4 className={compact ? "text-sm font-semibold" : ""} style={{ color: '#000000' }}>Pengeluaran</h4>
        <p className={`mt-1${compact ? ' text-xs' : ' text-sm'}`} style={{ color: INK, opacity: 0.6 }}>
          Pengeluaran pribadi toko, tersinkron otomatis dari transaksi Pengeluaran
        </p>
      </div>
      <div className="border border-gray-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] lg:min-w-0">
          <thead style={{ backgroundColor: '#f9fafb' }}>
            <tr>
              <th className={cell} style={{ color: '#000000', textAlign: 'left' }}>Nomor</th>
              <th className={cell} style={{ color: '#000000', textAlign: 'left' }}>Tanggal</th>
              <th className={cell} style={{ color: '#000000', textAlign: 'left' }}>Keterangan</th>
              <th className={cell} style={{ color: '#000000', textAlign: 'right' }}>Nilai Pengeluaran</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={4} className={`px-3 py-4 text-center${compact ? ' text-xs' : ''}`} style={{ color: INK, opacity: 0.4 }}>
                  Belum ada transaksi Pengeluaran pada laporan
                </td>
              </tr>
            ) : (
              <>
                {rows.map((r) => (
                  <tr key={r.noPengeluaran} className="border-t border-gray-200">
                    <Td color={GREEN}>{r.noPengeluaran}</Td>
                    <Td>{fmtWib(r.tanggal, compact ? "dd/MM" : "dd MMM yyyy")}</Td>
                    <Td>{r.keterangan || '-'}</Td>
                    <Td align="right" color={RED}>{formatRp(r.jumlah)}</Td>
                  </tr>
                ))}
                <tr className="border-t border-gray-200" style={{ backgroundColor: '#f9fafb' }}>
                  <td colSpan={3} className={`${cell} font-medium`} style={{ color: '#000000', textAlign: 'left' }}>TOTAL</td>
                  <td className={`${cell} font-medium`} style={{ color: RED, textAlign: 'right' }}>{formatRp(total)}</td>
                </tr>
              </>
            )}
          </tbody>
        </table>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Seksi posisi aset (kumulatif s.d. akhir periode): Modal Awal, Hutang, Piutang.
// Seluruhnya ditampilkan SEKALI di modal Lihat (bukan per segmen minggu/bulan),
// karena posisinya kumulatif — bukan transaksi dalam periode.
// ---------------------------------------------------------------------------

function PosisiAsetSections({ modalAwal, hutang, piutang }: {
  modalAwal: LaporanModalAwalRow[];
  hutang: LaporanHutangRow[];
  piutang: LaporanPiutangRow[];
}) {
  const totalModal = modalAwal.reduce((a, r) => a + r.jumlah, 0);
  const totalHutang = hutang.reduce((a, r) => a + r.sisaHutang, 0);
  const totalPiutang = piutang.reduce((a, r) => a + r.sisaPiutang, 0);

  const modalRows: React.ReactNode[][] = modalAwal.map((r, i) => [
    <Td key={`tgl-${i}`}>{fmtWib(r.tanggal, "dd MMM yyyy")}</Td>,
    <Td key={`ket-${i}`}>{r.keterangan || '-'}</Td>,
    <Td key={`jml-${i}`} align="right" color={GREEN}>{formatRp(r.jumlah)}</Td>,
  ]);
  if (modalAwal.length > 0) {
    modalRows.push([
      <Td key="total-lbl" bold>TOTAL</Td>,
      <Td key="total-ket">-</Td>,
      <Td key="total-nilai" align="right" bold color={GREEN}>{formatRp(totalModal)}</Td>,
    ]);
  }

  const hutangRows: React.ReactNode[][] = hutang.map((r, i) => [
    <Td key={`no-${i}`} color={GREEN}>{r.noPembelian}</Td>,
    <Td key={`tgl-${i}`}>{fmtWib(r.tanggal, "dd MMM yyyy")}</Td>,
    <Td key={`sup-${i}`}>{r.supplier || '-'}</Td>,
    <Td key={`jt-${i}`}>{r.jatuhTempo ? fmtWib(r.jatuhTempo, "dd MMM yyyy") : '-'}</Td>,
    <Td key={`gt-${i}`} align="right">{formatRp(r.grandTotal)}</Td>,
    <Td key={`by-${i}`} align="right">{formatRp(r.totalDibayar)}</Td>,
    <Td key={`ss-${i}`} align="right" bold color={RED}>{formatRp(r.sisaHutang)}</Td>,
  ]);
  if (hutang.length > 0) {
    hutangRows.push([
      <Td key="total-lbl" bold>TOTAL</Td>,
      <Td key="total-tgl">-</Td>,
      <Td key="total-sup">-</Td>,
      <Td key="total-jt">-</Td>,
      <Td key="total-gt">-</Td>,
      <Td key="total-by">-</Td>,
      <Td key="total-ss" align="right" bold color={RED}>{formatRp(totalHutang)}</Td>,
    ]);
  }

  const piutangRows: React.ReactNode[][] = piutang.map((r, i) => [
    <Td key={`no-${i}`} color={GREEN}>{r.noPesanan}</Td>,
    <Td key={`tgl-${i}`}>{fmtWib(r.tanggal, "dd MMM yyyy")}</Td>,
    <Td key={`plg-${i}`}>{r.pelanggan || '-'}</Td>,
    <Td key={`tt-${i}`} align="right">{formatRp(r.total)}</Td>,
    <Td key={`by-${i}`} align="right">{formatRp(r.totalDibayar)}</Td>,
    <Td key={`ss-${i}`} align="right" bold color={GREEN}>{formatRp(r.sisaPiutang)}</Td>,
  ]);
  if (piutang.length > 0) {
    piutangRows.push([
      <Td key="total-lbl" bold>TOTAL</Td>,
      <Td key="total-tgl">-</Td>,
      <Td key="total-plg">-</Td>,
      <Td key="total-tt">-</Td>,
      <Td key="total-by">-</Td>,
      <Td key="total-ss" align="right" bold color={GREEN}>{formatRp(totalPiutang)}</Td>,
    ]);
  }

  return (
    <>
      <Section
        title="Modal Awal"
        color={GREEN}
        total={formatRp(totalModal)}
        emptyText="Belum ada catatan Modal Awal"
        head={[{ label: 'Tanggal' }, { label: 'Keterangan' }, { label: 'Jumlah', align: 'right' }]}
        rows={modalRows}
      />

      <Section
        title="Hutang"
        color={RED}
        total={formatRp(totalHutang)}
        emptyText="Tidak ada hutang"
        head={[
          { label: 'No. Pembelian' }, { label: 'Tanggal' }, { label: 'Supplier' },
          { label: 'Jatuh Tempo' }, { label: 'Total', align: 'right' },
          { label: 'Dibayar', align: 'right' }, { label: 'Sisa Hutang', align: 'right' },
        ]}
        rows={hutangRows}
      />

      <Section
        title="Piutang"
        color={GREEN}
        total={formatRp(totalPiutang)}
        emptyText="Tidak ada piutang"
        head={[
          { label: 'No. Pesanan' }, { label: 'Tanggal' }, { label: 'Pelanggan' },
          { label: 'Total', align: 'right' }, { label: 'Dibayar', align: 'right' },
          { label: 'Sisa Piutang', align: 'right' },
        ]}
        rows={piutangRows}
      />
    </>
  );
}

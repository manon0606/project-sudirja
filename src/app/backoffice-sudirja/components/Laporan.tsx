"use client";
import { useCallback, useRef, useMemo, useSyncExternalStore, useState } from "react";
import { REPORT_KEY } from "@/lib/browser-session";
import AdminSidebar from "./AdminSidebar";
import DatePicker from "./DatePicker";
import { GREEN, RED, INK, periodeText } from "./laporan-format";
import { ApiClientError } from "@/lib/api-client";
import { generateLaporan } from "@/lib/laporan-api";
import type { LaporanDTO, LaporanTipe } from "@/lib/laporan-types";
import { exportLaporanPdf } from "./laporan-pdf";
import { format } from "date-fns";
import { fmtWib, toWibDate } from "@/lib/date-utils";
import { ArrowDown, ArrowUp, ArrowUpDown, Calendar, ChevronDown, ChevronLeft, ChevronRight, Download, Eye, FileText, RefreshCw, Search, X } from "lucide-react";
import dynamic from "next/dynamic";

const ViewReportModal = dynamic(() => import("./ViewReportModal"));

const HISTORY_MAX = 50;

const MONTHS_ID = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember"
];

/** Pilihan tahun dropdown: 6 tahun terakhir (termasuk tahun berjalan). */
const YEAR_OPTIONS = Array.from({ length: 6 }, (_, i) => new Date().getFullYear() - i);

const TYPE_TILES: Array<{ key: LaporanTipe; label: string; desc: string }> = [
  { key: "daily", label: "Harian", desc: "Laporan per hari" },
  { key: "monthly", label: "Bulanan", desc: "Laporan per bulan" },
  { key: "yearly", label: "Tahunan", desc: "Laporan per tahun" },
  { key: "custom", label: "Custom", desc: "Tentukan periode" },
];

interface HistoryEntry {
  id: string;
  tipe: LaporanTipe;
  periodeMulai: string;
  periodeAkhir: string;
  tanggalPembuatan: string;
  report: LaporanDTO;
}

const EMPTY_HISTORY: HistoryEntry[] = [];

function parseHistory(raw: string | null, scope: string): HistoryEntry[] {
  if (!raw) return EMPTY_HISTORY;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !("scope" in parsed) || parsed.scope !== scope ||
        !("entries" in parsed) || !Array.isArray(parsed.entries)) return EMPTY_HISTORY;
    const valid = parsed.entries.filter((e): e is HistoryEntry => {
      const entry = e as HistoryEntry | null;
      return !!entry && typeof entry.id === "string" && !!entry.report;
    });
    return valid.length ? valid : EMPTY_HISTORY;
  } catch {
    return EMPTY_HISTORY;
  }
}

// Snapshot stabil per instance halaman, hanya untuk tab dan sesi terverifikasi ini.
function createHistoryStore(scope: string) {
  let snapshot = EMPTY_HISTORY;
  if (typeof window !== "undefined") {
    try { snapshot = parseHistory(sessionStorage.getItem(REPORT_KEY), scope); }
    catch { /* Riwayat tetap tersedia di memori. */ }
  }
  const listeners = new Set<() => void>();
  return {
    read: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    write(entries: HistoryEntry[]) {
      snapshot = entries;
      try { sessionStorage.setItem(REPORT_KEY, JSON.stringify({ scope, entries })); }
      catch { /* Storage penuh atau diblokir. */ }
      listeners.forEach((listener) => listener());
    },
  };
}

/** Nomor halaman yang tampil (maks 5, mengikuti desain). */
function pageWindow(current: number, total: number, size = 5): number[] {
  if (total <= size) return Array.from({ length: total }, (_, i) => i + 1);
  let start = Math.max(1, current - Math.floor(size / 2));
  if (start + size - 1 > total) start = total - size + 1;
  return Array.from({ length: size }, (_, i) => start + i);
}

export default function Laporan({ scope }: { scope: string }) {
  const now = toWibDate(new Date());
  const [reportType, setReportType] = useState<LaporanTipe>("daily");
  const [selectedDate, setSelectedDate] = useState(format(now, "yyyy-MM-dd"));
  const [selectedMonth, setSelectedMonth] = useState(String(now.getMonth()));
  const [selectedYear, setSelectedYear] = useState(String(now.getFullYear()));
  const [customDateFrom, setCustomDateFrom] = useState("");
  const [customDateTo, setCustomDateTo] = useState("");
  const [latest, setLatest] = useState<LaporanDTO | null>(null);
  const [viewing, setViewing] = useState<LaporanDTO | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [exportingId, setExportingId] = useState("");
  const [exportError, setExportError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [sortKey, setSortKey] = useState<"tanggalPembuatan" | "periodeMulai">("tanggalPembuatan");
  const [sortAsc, setSortAsc] = useState(false);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);

  const [store] = useState(() => createHistoryStore(scope));
  const history = useSyncExternalStore(store.subscribe, store.read, () => EMPTY_HISTORY);

  const generation = useRef(0);
  function resetResult() {
    generation.current++;
    setLatest(null);
    setError("");
    setLoading(false);
  }

  const handleGenerate = useCallback(async () => {
    const request = ++generation.current;
    setLatest(null);
    setError("");
    let dateFrom = selectedDate;
    let dateTo: string | undefined;
    if (reportType === "monthly") {
      dateFrom = `${selectedYear}-${String(Number(selectedMonth) + 1).padStart(2, "0")}-01`;
    } else if (reportType === "yearly") {
      dateFrom = `${selectedYear}-01-01`;
    } else if (reportType === "custom") {
      if (!customDateFrom || !customDateTo) {
        setError("Pilih rentang tanggal laporan custom terlebih dahulu.");
        return;
      }
      if (customDateFrom > customDateTo) {
        setError("Tanggal mulai tidak boleh lebih besar dari tanggal akhir.");
        return;
      }
      dateFrom = customDateFrom;
      dateTo = customDateTo;
    }
    setLoading(true);
    try {
      const result = await generateLaporan({ tipe: reportType, dateFrom, dateTo });
      if (request !== generation.current) return;
      if (result.dataKosong) {
        setError("Data tidak ditemukan untuk periode yang dipilih.");
        return;
      }
      const entry: HistoryEntry = {
        id: result.id,
        tipe: result.tipe,
        periodeMulai: result.periodeMulai,
        periodeAkhir: result.periodeAkhir,
        tanggalPembuatan: result.tanggalPembuatan,
        report: result,
      };
      setLatest(result);
      setCurrentPage(1);
      store.write([entry, ...history.filter((e) => e.id !== entry.id)].slice(0, HISTORY_MAX));
    } catch (e) {
      if (request !== generation.current) return;
      setError(e instanceof ApiClientError ? e.message : "Gagal membuat laporan.");
    } finally {
      if (request === generation.current) setLoading(false);
    }
  }, [reportType, selectedDate, selectedMonth, selectedYear, customDateFrom, customDateTo, history, store]);

  const handleExport = useCallback(async (r: LaporanDTO, key: string) => {
    setExportingId(key);
    setExportError("");
    try {
      await exportLaporanPdf(r);
    } catch {
      setExportError("Gagal membuat file PDF. Silakan coba lagi.");
    } finally {
      setExportingId("");
    }
  }, []);

  const toggleSort = useCallback((key: "tanggalPembuatan" | "periodeMulai") => {
    if (key === sortKey) {
      setSortAsc((prev) => !prev);
      return;
    }
    setSortKey(key);
    setSortAsc(false);
  }, [sortKey]);

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = q ? history.filter((e) => e.id.toLowerCase().includes(q)) : [...history];
    list.sort((a, b) => {
      const va = sortKey === "tanggalPembuatan" ? a.tanggalPembuatan : a.periodeMulai;
      const vb = sortKey === "tanggalPembuatan" ? b.tanggalPembuatan : b.periodeMulai;
      return sortAsc ? va.localeCompare(vb) : vb.localeCompare(va);
    });
    return list;
  }, [history, searchQuery, sortKey, sortAsc]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / itemsPerPage));
  const page = Math.min(currentPage, totalPages);
  const startIndex = (page - 1) * itemsPerPage;
  const pageRows = filtered.slice(startIndex, startIndex + itemsPerPage);

  const sortIcon = (key: "tanggalPembuatan" | "periodeMulai") =>
    sortKey !== key
      ? <ArrowUpDown className="w-4 h-4" style={{ opacity: 0.4 }} />
      : sortAsc ? <ArrowUp className="w-4 h-4" /> : <ArrowDown className="w-4 h-4" />;

  const inputStyle = { color: INK, '--tw-ring-color': GREEN } as React.CSSProperties;

  return (
    <div className="flex h-screen flex-col md:flex-row" style={{ backgroundColor: '#fcfaff' }}>
      <AdminSidebar activePage="laporan" />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Header */}
        <div className="border-b border-gray-200 bg-white px-4 md:px-8 py-6">
          <h1 style={{ color: '#000000' }}>Laporan</h1>
          <p className="mt-1" style={{ color: INK, opacity: 0.6 }}>
            Buat dan kelola laporan keuangan toko
          </p>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-auto px-4 md:px-8 py-6">
          <div className="space-y-6">
            {exportError && (
              <div className="p-3 rounded-lg text-sm" style={{ backgroundColor: '#fee2e2', color: '#991b1b' }}>
                ⚠ {exportError}
              </div>
            )}

            {/* Buat Laporan Baru */}
            <div className="bg-white rounded-lg border border-gray-200 p-6">
              <h2 className="mb-4" style={{ color: '#000000' }}>Buat Laporan Baru</h2>

              <div className="mb-6">
                <label className="block mb-3" style={{ color: '#000000' }}>Pilih Tipe Laporan</label>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {TYPE_TILES.map((t) => (
                    <button
                      key={t.key}
                      onClick={() => { setReportType(t.key); resetResult(); }}
                      className="p-4 rounded-lg border-2 transition-colors text-left"
                      style={{
                        borderColor: reportType === t.key ? GREEN : '#e5e7eb',
                        backgroundColor: reportType === t.key ? 'rgba(39, 180, 70, 0.05)' : 'transparent'
                      }}
                    >
                      <p style={{ color: '#000000' }}>{t.label}</p>
                      <p className="text-sm mt-1" style={{ color: INK, opacity: 0.6 }}>{t.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-end gap-2">
                {reportType === "daily" && (
                  <div className="flex-1 max-w-xs">
                    <label className="block mb-2" style={{ color: '#000000' }}>Pilih Tanggal</label>
                    <div className="relative">
                      <DatePicker
                        value={selectedDate}
                        onChange={(v) => { setSelectedDate(v); resetResult(); }}
                        className="w-full px-4 py-3 pr-10 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                        style={inputStyle}
                      />
                      <Calendar className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 pointer-events-none" style={{ color: INK, opacity: 0.4 }} />
                    </div>
                  </div>
                )}

                {reportType === "monthly" && (
                  <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-lg">
                    <div>
                      <label className="block mb-2" style={{ color: '#000000' }}>Pilih Bulan</label>
                      <div className="relative">
                        <select
                          value={selectedMonth}
                          onChange={(e) => { setSelectedMonth(e.target.value); resetResult(); }}
                          className="appearance-none w-full px-4 py-3 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 cursor-pointer"
                          style={inputStyle}
                        >
                          {MONTHS_ID.map((month, index) => (
                            <option key={month} value={String(index)}>{month}</option>
                          ))}
                        </select>
                        <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 pointer-events-none" style={{ color: INK, opacity: 0.6 }} />
                      </div>
                    </div>

                    <div>
                      <label className="block mb-2" style={{ color: '#000000' }}>Pilih Tahun</label>
                      <div className="relative">
                        <select
                          value={selectedYear}
                          onChange={(e) => { setSelectedYear(e.target.value); resetResult(); }}
                          className="appearance-none w-full px-4 py-3 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 cursor-pointer"
                          style={inputStyle}
                        >
                          {YEAR_OPTIONS.map((year) => (
                            <option key={year} value={String(year)}>{year}</option>
                          ))}
                        </select>
                        <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 pointer-events-none" style={{ color: INK, opacity: 0.6 }} />
                      </div>
                    </div>
                  </div>
                )}

                {reportType === "yearly" && (
                  <div className="flex-1 max-w-xs">
                    <label className="block mb-2" style={{ color: '#000000' }}>Pilih Tahun</label>
                    <div className="relative">
                      <select
                        value={selectedYear}
                        onChange={(e) => { setSelectedYear(e.target.value); resetResult(); }}
                        className="appearance-none w-full px-4 py-3 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 cursor-pointer"
                        style={inputStyle}
                      >
                        {YEAR_OPTIONS.map((year) => (
                          <option key={year} value={String(year)}>{year}</option>
                        ))}
                      </select>
                      <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 pointer-events-none" style={{ color: INK, opacity: 0.6 }} />
                    </div>
                  </div>
                )}

                {reportType === "custom" && (
                  <div className="flex-1 grid grid-cols-1 sm:grid-cols-2 gap-4 max-w-lg">
                    <div>
                      <label className="block mb-2" style={{ color: '#000000' }}>Dari Tanggal</label>
                      <div className="relative">
                        <DatePicker
                          value={customDateFrom}
                          max={customDateTo || undefined}
                          onChange={(v) => { setCustomDateFrom(v); resetResult(); }}
                          className="w-full px-4 py-3 pr-10 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                          style={inputStyle}
                        />
                        <Calendar className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 pointer-events-none" style={{ color: INK, opacity: 0.4 }} />
                      </div>
                    </div>

                    <div>
                      <label className="block mb-2" style={{ color: '#000000' }}>Sampai Tanggal</label>
                      <div className="relative">
                        <DatePicker
                          value={customDateTo}
                          min={customDateFrom || undefined}
                          onChange={(v) => { setCustomDateTo(v); resetResult(); }}
                          className="w-full px-4 py-3 pr-10 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                          style={inputStyle}
                        />
                        <Calendar className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 pointer-events-none" style={{ color: INK, opacity: 0.4 }} />
                      </div>
                    </div>
                  </div>
                )}

                <button
                  onClick={() => void handleGenerate()}
                  disabled={loading}
                  className="flex items-center gap-2 px-6 py-3 rounded-lg text-white transition-opacity hover:opacity-90 disabled:opacity-60"
                  style={{ backgroundColor: GREEN }}
                >
                  {loading ? <RefreshCw className="w-5 h-5 animate-spin" /> : <FileText className="w-5 h-5" />}
                  {loading ? "Memproses..." : "Buat Laporan"}
                </button>
              </div>

              {error && (
                <p className="mt-4 text-sm" style={{ color: RED }}>⚠ {error}</p>
              )}

              {latest && (
                <div className="mt-6 p-4 rounded-lg border-2" style={{ borderColor: GREEN, backgroundColor: 'rgba(39, 180, 70, 0.05)' }}>
                  <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                    <div>
                      <p style={{ color: '#000000' }}>Laporan berhasil dibuat!</p>
                      <p className="text-sm mt-1" style={{ color: INK, opacity: 0.6 }}>
                        Periode: {periodeText(latest)}
                      </p>
                    </div>
                    <button
                      onClick={() => setLatest(null)}
                      className="p-1 rounded-lg hover:bg-gray-100 transition-colors"
                      style={{ color: INK }}
                      title="Tutup preview"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-3">
                    <button
                      onClick={() => setViewing(latest)}
                      className="flex items-center gap-2 px-4 py-2 rounded-lg text-white transition-opacity hover:opacity-90"
                      style={{ backgroundColor: GREEN }}
                    >
                      <Eye className="w-4 h-4" />
                      Lihat
                    </button>

                    <button
                      onClick={() => void handleExport(latest, latest.id)}
                      disabled={exportingId === latest.id}
                      className="flex items-center gap-2 px-4 py-2 rounded-lg border-2 transition-colors hover:bg-white disabled:opacity-60"
                      style={{ borderColor: GREEN, color: GREEN }}
                    >
                      <Download className="w-4 h-4" />
                      {exportingId === latest.id ? "Membuat PDF..." : "Unduh"}
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Riwayat Laporan */}
            <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
              <div className="px-6 py-4 border-b border-gray-200">
                <h2 style={{ color: '#000000' }}>Riwayat Laporan</h2>
                <p className="text-sm mt-1" style={{ color: INK, opacity: 0.6 }}>
                  Daftar laporan yang pernah dibuat
                </p>
              </div>

              <div className="px-6 py-4 border-b border-gray-200">
                <div className="relative max-w-md">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5" style={{ color: INK, opacity: 0.4 }} />
                  <input
                    type="text"
                    placeholder="Cari ID Laporan..."
                    value={searchQuery}
                    onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
                    className="w-full pl-10 pr-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                    style={inputStyle}
                  />
                </div>
              </div>

              <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] lg:min-w-0">
                <thead style={{ backgroundColor: '#f9fafb', borderBottom: '2px solid #e5e7eb' }}>
                  <tr>
                    <th className="px-6 py-4 text-left">
                      <button
                        onClick={() => toggleSort("tanggalPembuatan")}
                        className="flex items-center gap-2 hover:opacity-70 transition-opacity"
                        style={{ color: '#000000' }}
                      >
                        Tanggal Pembuatan
                        {sortIcon("tanggalPembuatan")}
                      </button>
                    </th>
                    <th className="px-6 py-4 text-left">
                      <button
                        onClick={() => toggleSort("periodeMulai")}
                        className="flex items-center gap-2 hover:opacity-70 transition-opacity"
                        style={{ color: '#000000' }}
                      >
                        Periode Laporan
                        {sortIcon("periodeMulai")}
                      </button>
                    </th>
                    <th className="px-6 py-4 text-center" style={{ color: '#000000' }}>Aksi</th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-6 py-12 text-center" style={{ color: INK, opacity: 0.4 }}>
                        Belum ada riwayat laporan
                      </td>
                    </tr>
                  ) : (
                    pageRows.map((row) => (
                      <tr key={row.id} className="border-b border-gray-200 transition-colors hover:bg-gray-50">
                        <td className="px-6 py-4">
                          <p style={{ color: GREEN }}>{row.id}</p>
                          <p className="text-sm" style={{ color: INK, opacity: 0.6 }}>
                            {fmtWib(row.tanggalPembuatan, "dd MMM yyyy, HH:mm")}
                          </p>
                        </td>
                        <td className="px-6 py-4" style={{ color: INK }}>
                          {periodeText(row)}
                        </td>
                        <td className="px-6 py-4">
                          <div className="flex items-center justify-center gap-2">
                            <button
                              onClick={() => setViewing(row.report)}
                              className="p-2 rounded-lg border transition-colors hover:bg-gray-50"
                              style={{ borderColor: GREEN, color: GREEN }}
                              title="Lihat Laporan"
                            >
                              <Eye className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => void handleExport(row.report, row.id)}
                              disabled={exportingId === row.id}
                              className="p-2 rounded-lg border transition-colors hover:bg-gray-50 disabled:opacity-60"
                              style={{ borderColor: GREEN, color: GREEN }}
                              title="Unduh Laporan"
                            >
                              <Download className="w-4 h-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              </div>

              {filtered.length > 0 && (
                <div className="border-t border-gray-200 px-6 py-4 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <span style={{ color: INK, opacity: 0.7 }}>Tampilkan</span>
                    <div className="relative">
                      <select
                        value={itemsPerPage}
                        onChange={(e) => { setItemsPerPage(Number(e.target.value)); setCurrentPage(1); }}
                        className="appearance-none pl-3 pr-8 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 cursor-pointer"
                        style={inputStyle}
                      >
                        {[10, 25, 50, 100].map((n) => (
                          <option key={n} value={n}>{n}</option>
                        ))}
                      </select>
                      <ChevronDown className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none" style={{ color: INK, opacity: 0.6 }} />
                    </div>
                    <span style={{ color: INK, opacity: 0.7 }}>
                      Menampilkan {startIndex + 1} - {Math.min(startIndex + itemsPerPage, filtered.length)} dari {filtered.length} laporan
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => setCurrentPage(Math.max(1, page - 1))}
                      disabled={page === 1}
                      className="p-2 rounded-lg border border-gray-200 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50 transition-colors"
                      style={{ color: INK }}
                    >
                      <ChevronLeft className="w-5 h-5" />
                    </button>

                    <div className="flex gap-1">
                      {pageWindow(page, totalPages).map((num) => (
                        <button
                          key={num}
                          onClick={() => setCurrentPage(num)}
                          className="w-10 h-10 rounded-lg transition-colors"
                          style={{
                            backgroundColor: page === num ? GREEN : 'transparent',
                            color: page === num ? 'white' : INK,
                            border: page === num ? 'none' : '1px solid #e5e7eb'
                          }}
                        >
                          {num}
                        </button>
                      ))}
                    </div>

                    <button
                      onClick={() => setCurrentPage(Math.min(totalPages, page + 1))}
                      disabled={page === totalPages}
                      className="p-2 rounded-lg border border-gray-200 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50 transition-colors"
                      style={{ color: INK }}
                    >
                      <ChevronRight className="w-5 h-5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {viewing && (
        <ViewReportModal report={viewing} onClose={() => setViewing(null)} />
      )}
    </div>
  );
}

"use client";
import { usePemuatan } from "./usePemuatan";
import { useCallback, useEffect, useRef, useState } from "react";
import { alasanTundaRetur, hitungRetur } from "@/lib/retur-calculation";
import AdminSidebar from "./AdminSidebar";
import { useOutsideClickClose } from "./useOutsideClickClose";
import Modal from "./Modal";
import DatePicker from "./DatePicker";
import { ApiClientError } from "@/lib/api-client";
import { listPesanan, getPesanan, createRetur } from "@/lib/pesanan-api";
import type { PesananDTO } from "@/lib/pesanan-types";
import { Search, Calendar, ArrowUpDown, ArrowUp, ArrowDown, X, ChevronLeft, ChevronRight, ChevronDown, Plus, RotateCcw, AlertTriangle, CheckCircle2, Printer, Download } from "lucide-react";
import { fmtWib } from "@/lib/date-utils";
import dynamic from "next/dynamic";

const CreateOrderModal = dynamic(() => import("./CreateOrderModal"));

function getPaymentBadge(method: string) {
  if (method === "Tunai") return { bg: "#fef3c7", text: "#92400e" };
  if (method === "QRIS") return { bg: "#dbeafe", text: "#1e40af" };
  if (method === "Bank Transfer") return { bg: "#f3e8ff", text: "#6b21a8" };
  if (method.startsWith("Kredit")) return { bg: "#fce7f3", text: "#9d174d" };
  return { bg: "#f3f4f6", text: "#374151" };
}

function getStatusBadge(status: string) {
  switch (status) {
    case "Selesai":           return { bg: "#dcfce7", text: "#166534" };
    case "Diproses":          return { bg: "#dbeafe", text: "#1e40af" };
    case "Aktif":             return { bg: "#e0f2fe", text: "#0369a1" };
    case "Menunggu Pembayaran": return { bg: "#fef9c3", text: "#854d0e" };
    case "Menunggu Konfirmasi": return { bg: "#ffedd5", text: "#9a3412" };
    case "Dibatalkan":        return { bg: "#fee2e2", text: "#991b1b" };
    case "Dikembalikan":      return { bg: "#fde8d8", text: "#7c2d12" };
    default:                  return { bg: "#f3f4f6", text: "#374151" };
  }
}

type SortField = "no_pesanan" | "created_at" | "kasir_nama" | "total" | "metode_bayar";
type SortDirection = "asc" | "desc" | null;

export default function Pesanan() {

  // State untuk data (dari API)
  const [orders, setOrders] = useState<PesananDTO[]>([]);
  const [pagination, setPagination] = useState({ page: 1, pageSize: 10, total: 0, totalPages: 1 });
  const [loading, setLoading] = useState(true);
  const [listError, setListError] = useState("");

  // State untuk filter
  const [searchId, setSearchId] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [showDateFilter, setShowDateFilter] = useState(false);

  // State untuk sorting
  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortDirection, setSortDirection] = useState<SortDirection>(null);

  // State untuk detail pesanan
  const [selectedOrder, setSelectedOrder] = useState<PesananDTO | null>(null);
  const [returOrder, setReturOrder] = useState<PesananDTO | null>(null);

  // State untuk buat pesanan manual
  const [showCreateOrderModal, setShowCreateOrderModal] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchId);
      setPagination(prev => ({ ...prev, page: 1 }));
    }, 300);
    return () => clearTimeout(timer);
  }, [searchId]);

  // Load data dari API (server-side search/filter/sort/pagination).
  const load = usePemuatan(useCallback(async (signal: AbortSignal) => {
    setLoading(true);
    setListError("");
    try {
      const result = await listPesanan({
        page: pagination.page,
        pageSize: pagination.pageSize,
        search: debouncedSearch || undefined,
        dateFrom: dateFrom || undefined,
        dateTo: dateTo || undefined,
        sortBy: sortField ?? undefined,
        sortOrder: sortDirection === "desc" ? "desc" : "asc",
      });
      if (signal.aborted) return;
      setOrders(result.items);
      setPagination(prev => ({ ...prev, total: result.pagination.total, totalPages: result.pagination.totalPages }));
    } catch (err) {
      if (signal.aborted) return;
      setListError(err instanceof ApiClientError ? err.message : "Gagal memuat data pesanan.");
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [debouncedSearch, dateFrom, dateTo, sortField, sortDirection, pagination.page, pagination.pageSize]));

  const handleSort = (field: SortField) => {
    if (sortField === field) {
      // Toggle direction
      if (sortDirection === "asc") {
        setSortDirection("desc");
      } else if (sortDirection === "desc") {
        setSortDirection(null);
        setSortField(null);
      }
    } else {
      setSortField(field);
      setSortDirection("asc");
    }
  };

  const getSortIcon = (field: SortField) => {
    if (sortField !== field) return <ArrowUpDown className="w-4 h-4" />;
    if (sortDirection === "asc") return <ArrowUp className="w-4 h-4" />;
    return <ArrowDown className="w-4 h-4" />;
  };

  const clearFilters = () => {
    setSearchId("");
    setDateFrom("");
    setDateTo("");
    setPagination(prev => ({ ...prev, page: 1 }));
  };

  const hasActiveFilters = searchId || dateFrom || dateTo;

  // Panel filter tanggal: tertutup saat klik di luar.
  const dateFilterRef = useRef<HTMLDivElement>(null);
  const dateFilterToggleRef = useRef<HTMLButtonElement>(null);
  useOutsideClickClose(dateFilterRef, () => setShowDateFilter(false), dateFilterToggleRef);

  const totalPages = pagination.totalPages;
  const startIndex = (pagination.page - 1) * pagination.pageSize;
  const sortedOrders = orders;
  const paginatedOrders = orders;
  const currentPage = pagination.page;
  const itemsPerPage = pagination.pageSize;
  const setCurrentPage = (updater: number | ((p: number) => number)) => {
    setPagination(prev => {
      const next = typeof updater === "function" ? updater(prev.page) : updater;
      return { ...prev, page: Math.max(1, next) };
    });
  };

  // Export seluruh data pesanan (semua halaman) ke CSV.
  const handleExportPesanan = async () => {
    try {
      const all: PesananDTO[] = [];
      let page = 1;
      for (;;) {
        const res = await listPesanan({ page, pageSize: 100, search: debouncedSearch || undefined });
        all.push(...res.items);
        if (page >= res.pagination.totalPages) break;
        page++;
      }
      const headers = ["No. Pesanan", "Tanggal", "Kasir", "Metode Bayar", "Status", "Subtotal", "Diskon", "Total", "Uang Diterima", "Kembalian"];
      const rows = all.map((o) => [
        o.noPesanan,
        fmtWib(o.createdAt, "dd MMM yyyy, HH:mm"),
        o.kasirNama,
        o.metodeBayar,
        o.status,
        String(o.subtotal),
        String(o.diskonAmount),
        String(o.total),
        String(o.uangDiterima),
        String(o.kembalian),
      ]);
      const csv = [headers.join(","), ...rows.map((r) => r.map((c) => `"${c.replace(/"/g, '""')}"`).join(","))].join("\n");
      const blob = new Blob(["\uFEFF" + csv], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement("a");
      const url = URL.createObjectURL(blob);
      link.setAttribute("href", url);
      link.setAttribute("download", `data-pesanan-${new Date().toISOString().split('T')[0]}.csv`);
      link.style.visibility = 'hidden';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
    } catch (err) {
      setListError(err instanceof ApiClientError ? err.message : "Gagal mengekspor data pesanan.");
    }
  };

  return (
    <div className="flex h-screen flex-col md:flex-row" style={{ backgroundColor: '#fcfaff' }}>
      <AdminSidebar activePage="daftar-pesanan" />
      
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Header */}
        <div className="border-b border-gray-200 bg-white px-4 md:px-8 py-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 style={{ color: '#000000' }}>Pesanan</h1>
              <p className="mt-1" style={{ color: '#1a0408', opacity: 0.6 }}>
                Kelola dan lihat seluruh riwayat pesanan
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={() => void handleExportPesanan()}
                className="flex items-center gap-2 px-5 py-3 rounded-lg border-2 transition-all hover:opacity-90"
                style={{
                  borderColor: '#27b446',
                  color: '#27b446',
                  backgroundColor: 'rgba(39, 180, 70, 0.05)'
                }}
                title="Export seluruh data pesanan (CSV)"
              >
                <Download className="w-5 h-5" />
                Export Data
              </button>
              <button
                onClick={() => setShowCreateOrderModal(true)}
                className="flex items-center gap-2 px-6 py-3 rounded-lg text-white transition-opacity hover:opacity-90"
                style={{ backgroundColor: '#27b446' }}
              >
                <Plus className="w-5 h-5" />
                Buat Pesanan Manual
              </button>
            </div>
          </div>
        </div>

        {/* Filter Section */}
        <div className="bg-white border-b border-gray-200 px-4 md:px-8 py-4">
          <div className="flex flex-wrap items-center gap-4">
            {/* Search by ID */}
            <div className="flex-1 min-w-[250px]">
              <div className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5" style={{ color: '#1a0408', opacity: 0.4 }} />
                <input
                  type="text"
                  placeholder="Cari ID Pesanan..."
                  value={searchId}
                  onChange={(e) => {
                    setSearchId(e.target.value);
                    setCurrentPage(1);
                  }}
                  className="w-full pl-10 pr-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                  style={{ 
                    color: '#1a0408',
                    '--tw-ring-color': '#27b446'
                  }}
                />
              </div>
            </div>

            {/* Date Filter Toggle */}
            <button
              ref={dateFilterToggleRef}
              onClick={() => setShowDateFilter(!showDateFilter)}
              className={`flex items-center gap-2 px-4 py-2 rounded-lg border-2 transition-colors ${
                showDateFilter ? 'text-white' : ''
              }`}
              style={{ 
                backgroundColor: showDateFilter ? '#27b446' : 'white',
                borderColor: '#27b446',
                color: showDateFilter ? 'white' : '#27b446'
              }}
            >
              <Calendar className="w-5 h-5" />
              Filter Tanggal
            </button>

            {/* Clear Filters */}
            {hasActiveFilters && (
              <button
                onClick={clearFilters}
                className="flex items-center gap-2 px-4 py-2 rounded-lg border transition-colors"
                style={{ 
                  borderColor: '#e40b18',
                  color: '#e40b18'
                }}
              >
                <X className="w-4 h-4" />
                Hapus Filter
              </button>
            )}
          </div>

          {/* Date Range Filter */}
          {showDateFilter && (
            <div ref={dateFilterRef} className="mt-4 flex flex-wrap items-center gap-4 p-4 rounded-lg border-2" style={{ borderColor: '#27b446', backgroundColor: 'rgba(39, 180, 70, 0.05)' }}>
              <div className="w-full sm:w-auto sm:flex-1">
                <label className="block mb-2 text-sm" style={{ color: '#1a0408' }}>
                  Dari Tanggal
                </label>
                <DatePicker
                  value={dateFrom}
                  max={dateTo || undefined}
                  onChange={(v) => {
                    setDateFrom(v);
                    if (dateTo && v && v > dateTo) setDateTo("");
                    setCurrentPage(1);
                  }}
                  className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                  style={{
                    color: '#1a0408',
                    '--tw-ring-color': '#27b446'
                  }}
                />
              </div>
              <div className="w-full sm:w-auto sm:flex-1">
                <label className="block mb-2 text-sm" style={{ color: '#1a0408' }}>
                  Sampai Tanggal
                </label>
                <DatePicker
                  value={dateTo}
                  min={dateFrom || undefined}
                  onChange={(v) => {
                    setDateTo(v);
                    if (dateFrom && v && v < dateFrom) setDateFrom("");
                    setCurrentPage(1);
                  }}
                  className="w-full px-4 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                  style={{
                    color: '#1a0408',
                    '--tw-ring-color': '#27b446'
                  }}
                />
              </div>
            </div>
          )}

          {/* Results count */}
          <div className="mt-4">
            <p style={{ color: '#1a0408', opacity: 0.6 }}>
              Menampilkan {paginatedOrders.length} dari {pagination.total} pesanan
              {hasActiveFilters && ` (difilter dari ${pagination.total} total)`}
            </p>
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 overflow-auto px-4 md:px-8 py-6">
          <div className="bg-white rounded-lg border border-gray-200 overflow-hidden">
            {listError && (
              <div className="px-6 py-3" style={{ backgroundColor: '#fee2e2' }}>
                <p className="text-sm" style={{ color: '#991b1b' }}>⚠ {listError}</p>
              </div>
            )}
            {loading ? (
              <div className="py-16 text-center">
                <p style={{ color: '#1a0408', opacity: 0.6 }}>Memuat data pesanan...</p>
              </div>
            ) : (
            <>
            <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] lg:min-w-0">
              <thead style={{ backgroundColor: '#f9fafb', borderBottom: '2px solid #e5e7eb' }}>
                <tr>
                  <th className="px-6 py-4 text-left">
                    <button
                      onClick={() => handleSort("no_pesanan")}
                      className="flex items-center gap-2 hover:opacity-70 transition-opacity"
                      style={{ color: '#000000' }}
                    >
                      ID Pesanan
                      {getSortIcon("no_pesanan")}
                    </button>
                  </th>
                  <th className="px-6 py-4 text-left">
                    <button
                      onClick={() => handleSort("created_at")}
                      className="flex items-center gap-2 hover:opacity-70 transition-opacity"
                      style={{ color: '#000000' }}
                    >
                      Tanggal & Waktu
                      {getSortIcon("created_at")}
                    </button>
                  </th>
                  <th className="px-6 py-4 text-left">
                    <button
                      onClick={() => handleSort("kasir_nama")}
                      className="flex items-center gap-2 hover:opacity-70 transition-opacity"
                      style={{ color: '#000000' }}
                    >
                      Kasir
                      {getSortIcon("kasir_nama")}
                    </button>
                  </th>
                  <th className="px-6 py-4 text-right">
                    <button
                      onClick={() => handleSort("total")}
                      className="flex items-center gap-2 ml-auto hover:opacity-70 transition-opacity"
                      style={{ color: '#000000' }}
                    >
                      Total
                      {getSortIcon("total")}
                    </button>
                  </th>
                  <th className="px-6 py-4 text-left">
                    <button
                      onClick={() => handleSort("metode_bayar")}
                      className="flex items-center gap-2 hover:opacity-70 transition-opacity"
                      style={{ color: '#000000' }}
                    >
                      Metode Pembayaran
                      {getSortIcon("metode_bayar")}
                    </button>
                  </th>
                  <th className="px-6 py-4 text-center" style={{ color: '#000000' }}>
                    Status
                  </th>
                </tr>
              </thead>
              <tbody>
                {paginatedOrders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-12 text-center">
                      <div style={{ color: '#1a0408', opacity: 0.4 }}>
                        {hasActiveFilters ? "Tidak ada pesanan yang sesuai dengan filter" : "Belum ada data pesanan"}
                      </div>
                    </td>
                  </tr>
                ) : (
                  paginatedOrders.map((order) => (
                    <tr
                      key={order.noPesanan}
                      onClick={() => setSelectedOrder(order)}
                      className="border-b border-gray-200 cursor-pointer transition-colors hover:bg-gray-50"
                    >
                      <td className="px-6 py-4" style={{ color: '#27b446' }}>
                        {order.noPesanan}
                      </td>
                      <td className="px-6 py-4" style={{ color: '#1a0408' }}>
                        {fmtWib(order.createdAt, "dd MMM yyyy, HH:mm")}
                      </td>
                      <td className="px-6 py-4" style={{ color: '#1a0408' }}>
                        <div>
                          <div>{order.kasirNama}</div>
                          <div style={{ opacity: 0.6, fontSize: '0.875rem' }}>{order.kasirUsername}</div>
                        </div>
                      </td>
                      <td className="px-6 py-4 text-right" style={{ color: '#000000' }}>
                        Rp {order.total.toLocaleString('id-ID')}
                      </td>
                      <td className="px-6 py-4" style={{ color: '#1a0408' }}>
                        <span className="px-3 py-1 rounded-full text-sm whitespace-nowrap" style={{
                          backgroundColor: getPaymentBadge(order.metodeBayar).bg,
                          color: getPaymentBadge(order.metodeBayar).text
                        }}>
                          {order.metodeBayar}
                        </span>
                      </td>
                      <td className="px-6 py-4 text-center">
                        <span className="px-3 py-1 rounded-full text-sm whitespace-nowrap" style={{
                          backgroundColor: getStatusBadge(order.status).bg,
                          color: getStatusBadge(order.status).text
                        }}>
                          {order.status}
                        </span>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            </div>

            {/* Pagination */}
            {sortedOrders.length > 0 && (
              <div className="border-t border-gray-200 px-6 py-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span style={{ color: '#1a0408', opacity: 0.7 }}>Tampilkan</span>
                  <div className="relative">
                    <select
                      value={itemsPerPage}
                      onChange={(e) => {
                        setPagination(prev => ({ ...prev, pageSize: Number(e.target.value), page: 1 }));
                      }}
                      className="appearance-none pl-3 pr-8 py-2 rounded-lg border border-gray-200 focus:outline-none focus:ring-2 cursor-pointer"
                      style={{
                        color: '#1a0408',
                        '--tw-ring-color': '#27b446'
                      }}
                    >
                      <option value={10}>10</option>
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                    </select>
                    <ChevronDown
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none"
                      style={{ color: '#1a0408', opacity: 0.6 }}
                    />
                  </div>
                  <span style={{ color: '#1a0408', opacity: 0.7 }}>
                    Menampilkan {startIndex + 1} - {Math.min(currentPage * itemsPerPage, pagination.total)} dari {pagination.total} pesanan
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                    disabled={currentPage === 1}
                    className="p-2 rounded-lg border border-gray-200 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50 transition-colors"
                    style={{ color: '#1a0408' }}
                  >
                    <ChevronLeft className="w-5 h-5" />
                  </button>

                  <div className="flex gap-1">
                    {Array.from({ length: Math.min(5, totalPages) }, (_, i) => {
                      let pageNum;
                      if (totalPages <= 5) {
                        pageNum = i + 1;
                      } else if (currentPage <= 3) {
                        pageNum = i + 1;
                      } else if (currentPage >= totalPages - 2) {
                        pageNum = totalPages - 4 + i;
                      } else {
                        pageNum = currentPage - 2 + i;
                      }

                      return (
                        <button
                          key={pageNum}
                          onClick={() => setCurrentPage(pageNum)}
                          className="w-10 h-10 rounded-lg transition-colors"
                          style={{
                            backgroundColor: currentPage === pageNum ? '#27b446' : 'transparent',
                            color: currentPage === pageNum ? 'white' : '#1a0408',
                            border: currentPage === pageNum ? 'none' : '1px solid #e5e7eb'
                          }}
                        >
                          {pageNum}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                    disabled={currentPage === totalPages}
                    className="p-2 rounded-lg border border-gray-200 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50 transition-colors"
                    style={{ color: '#1a0408' }}
                  >
                    <ChevronRight className="w-5 h-5" />
                  </button>
                </div>
              </div>
            )}
            </>
            )}
          </div>
        </div>
      </div>

      {/* Detail Pesanan Modal */}
      {selectedOrder && !returOrder && (
        <OrderDetailModal
          order={selectedOrder}
          onClose={() => setSelectedOrder(null)}
          onRetur={setReturOrder}
        />
      )}

      {/* Retur Modal */}
      {returOrder && (
        <ReturnModal
          order={returOrder}
          onClose={() => { setReturOrder(null); setSelectedOrder(null); }}
          onSubmit={() => {
            setReturOrder(null);
            setSelectedOrder(null);
            void load();
          }}
        />
      )}

      {/* Buat Pesanan Manual Modal */}
      {showCreateOrderModal && (
        <CreateOrderModal
          onClose={() => setShowCreateOrderModal(false)}
          onCreated={() => void load()}
        />
      )}
    </div>
  );
}

interface OrderDetailModalProps {
  order: PesananDTO;
  onClose: () => void;
  onRetur: (detail: PesananDTO) => void;
}

function OrderDetailModal({ order, onClose, onRetur }: OrderDetailModalProps) {
  const tunda = alasanTundaRetur(order.asal, order.statusPengiriman);
  const [loadingRetur, setLoadingRetur] = useState(false);
  const [pesanRetur, setPesanRetur] = useState("");
  async function bukaRetur() {
    setLoadingRetur(true);
    try {
      const detail = await getPesanan(order.noPesanan, true);
      const alasan = alasanTundaRetur(detail.asal, detail.statusPengiriman);
      if (alasan) {
        setPesanRetur(alasan);
        return;
      }
      const qty = detail.riwayatRetur?.qty;
      if (!qty) throw new Error();
      if (detail.items.every((i) => i.qty <= (qty[i.id] ?? 0))) {
        setPesanRetur("Semua barang sudah diretur.");
        return;
      }
      onRetur(detail);
    } catch {
      setPesanRetur("Riwayat retur tidak dapat dimuat. Periksa pesanan dan coba lagi.");
    } finally {
      setLoadingRetur(false);
    }
  }
  // Total & diskon dihitung server & tersimpan di DTO.
  const subtotalAmount = order.subtotal;
  const discountAmount = order.diskonAmount;
  const grandTotal = order.total;

  return (
    <Modal onClose={onClose} className="bg-white rounded-2xl w-full max-w-3xl mx-4 max-h-[90vh] overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <div>
            <h2 style={{ color: '#000000' }}>Detail Pesanan</h2>
            <p style={{ color: '#27b446' }}>{order.noPesanan}</p>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-gray-100 transition-colors"
            style={{ color: '#1a0408' }}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="overflow-y-auto max-h-[calc(90vh-160px)] px-6 py-4">
          {/* Info Umum */}
          <div className="mb-6 p-4 rounded-lg border border-gray-200" style={{ backgroundColor: '#f9fafb' }}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <p className="text-sm mb-1" style={{ color: '#1a0408', opacity: 0.6 }}>Tanggal & Waktu</p>
                <p style={{ color: '#000000' }}>
                  {fmtWib(order.createdAt, "dd MMMM yyyy, HH:mm")}
                </p>
              </div>
              <div>
                <p className="text-sm mb-1" style={{ color: '#1a0408', opacity: 0.6 }}>Kasir</p>
                <p style={{ color: '#000000' }}>{order.kasirNama}</p>
                <p className="text-sm" style={{ color: '#1a0408', opacity: 0.6 }}>{order.kasirUsername}</p>
              </div>
              <div>
                <p className="text-sm mb-1" style={{ color: '#1a0408', opacity: 0.6 }}>Metode Pembayaran</p>
                <p style={{ color: '#000000' }}>{order.metodeBayar}</p>
              </div>
              <div>
                <p className="text-sm mb-1" style={{ color: '#1a0408', opacity: 0.6 }}>Status</p>
                <span className="px-3 py-1 rounded-full text-sm inline-block" style={{
                  backgroundColor: getStatusBadge(order.status).bg,
                  color: getStatusBadge(order.status).text
                }}>
                  {order.status}
                </span>
              </div>
            </div>
          </div>

          {/* Items */}
          <div className="mb-6">
            <h3 className="mb-3" style={{ color: '#000000' }}>Produk</h3>
            <div className="border border-gray-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] lg:min-w-0">
                <thead style={{ backgroundColor: '#f9fafb' }}>
                  <tr>
                    <th className="px-4 py-3 text-left" style={{ color: '#000000' }}>Nama Produk</th>
                    <th className="px-4 py-3 text-center" style={{ color: '#000000' }}>Qty</th>
                    <th className="px-4 py-3 text-right" style={{ color: '#000000' }}>Harga</th>
                    <th className="px-4 py-3 text-right" style={{ color: '#000000' }}>Subtotal</th>
                  </tr>
                </thead>
                <tbody>
                  {order.items.map((item, index) => (
                    <tr key={index} className="border-t border-gray-200">
                      <td className="px-4 py-3" style={{ color: '#1a0408' }}>{item.namaProduk} {item.satuanNama}
                        {!!item.selisihStok && <p className="text-xs text-amber-800">Selisih stok saat sinkronisasi {item.selisihStok}</p>}
                      </td>
                      <td className="px-4 py-3 text-center" style={{ color: '#1a0408' }}>{item.qty}</td>
                      <td className="px-4 py-3 text-right" style={{ color: '#1a0408' }}>
                        Rp {item.harga.toLocaleString('id-ID')}
                      </td>
                      <td className="px-4 py-3 text-right" style={{ color: '#000000' }}>
                        Rp {item.subtotal.toLocaleString('id-ID')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </div>
          </div>

          {/* Ringkasan Pembayaran */}
          <div className="mb-6">
            <h3 className="mb-3" style={{ color: '#000000' }}>Ringkasan Pembayaran</h3>
            <div className="p-4 rounded-lg border border-gray-200" style={{ backgroundColor: '#f9fafb' }}>
              <div className="space-y-3">
                {/* Total */}
                <div className="flex justify-between items-center pb-3 border-b border-gray-200">
                  <div>
                    <p style={{ color: '#1a0408' }}>Total</p>
                    <p className="text-sm" style={{ color: '#1a0408', opacity: 0.6 }}>
                      Jumlah dari semua subtotal
                    </p>
                  </div>
                  <p style={{ color: '#000000' }}>
                    Rp {subtotalAmount.toLocaleString('id-ID')}
                  </p>
                </div>

                {/* Voucher/Diskon */}
                {order.voucher && discountAmount > 0 && (
                  <div className="flex justify-between items-center pb-3 border-b border-gray-200">
                    <div>
                      <p style={{ color: '#1a0408' }}>Diskon</p>
                      <p className="text-sm" style={{ color: '#27b446' }}>
                        Voucher: {order.voucher}
                      </p>
                    </div>
                    <p style={{ color: '#e40b18' }}>
                      - Rp {discountAmount.toLocaleString('id-ID')}
                    </p>
                  </div>
                )}

                {/* Grand Total */}
                <div className="flex justify-between items-center pt-2">
                  <div>
                    <p style={{ color: '#000000' }}>Grand Total</p>
                    <p className="text-sm" style={{ color: '#1a0408', opacity: 0.6 }}>
                      Total yang dibayarkan
                    </p>
                  </div>
                  <p className="text-2xl" style={{ color: '#27b446' }}>
                    Rp {grandTotal.toLocaleString('id-ID')}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Detail Pembayaran untuk Tunai */}
          {order.metodeBayar === 'Tunai' && (
            <div className="p-4 rounded-lg border-2" style={{ borderColor: '#27b446', backgroundColor: 'rgba(39, 180, 70, 0.05)' }}>
              <h3 className="mb-3" style={{ color: '#000000' }}>Detail Pembayaran Tunai</h3>
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <span style={{ color: '#1a0408' }}>Uang Diterima</span>
                  <span style={{ color: '#1a0408' }}>
                    Rp {order.uangDiterima.toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="flex justify-between items-center pt-2 border-t border-gray-200">
                  <span style={{ color: '#1a0408' }}>Kembalian</span>
                  <span style={{ color: '#27b446' }}>
                    Rp {order.kembalian.toLocaleString('id-ID')}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Pembayaran parsial dari POS (tunai + QRIS) — tampil bila datanya ada */}
          {(order.bayarTunai != null || order.bayarQris != null) && (
            <div className="p-4 rounded-lg border-2" style={{ borderColor: '#27b446', backgroundColor: 'rgba(39, 180, 70, 0.05)' }}>
              <h3 className="mb-3" style={{ color: '#000000' }}>Pembayaran Parsial (POS)</h3>
              <div className="space-y-2">
                <div className="flex justify-between items-center">
                  <span style={{ color: '#1a0408' }}>Dibayar Cash</span>
                  <span style={{ color: '#1a0408' }}>
                    Rp {(order.bayarTunai ?? 0).toLocaleString('id-ID')}
                  </span>
                </div>
                <div className="flex justify-between items-center pt-2 border-t border-gray-200">
                  <span style={{ color: '#1a0408' }}>Sisa Pembayaran QRIS</span>
                  <span style={{ color: '#27b446' }}>
                    Rp {(order.bayarQris ?? 0).toLocaleString('id-ID')}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 flex flex-wrap items-center gap-3">
          {pesanRetur && <p role="alert">{pesanRetur}</p>}
          {tunda && order.status !== "Dibatalkan" && <p className="text-sm text-gray-600">{tunda}</p>}
          {!tunda && (order.status === "Selesai" || order.status === "Dikembalikan" ||
            (order.status === "Diproses" && order.metodeBayar.startsWith("Kredit"))) && (
            <button
              disabled={loadingRetur}
              onClick={bukaRetur}
              className="flex items-center gap-2 px-5 py-3 rounded-lg border-2 transition-colors hover:bg-orange-50"
              style={{ borderColor: '#27b446', color: '#27b446' }}
            >
              <RotateCcw className="w-4 h-4" />
              Retur Pesanan
            </button>
          )}
          <div className="flex-1" />
          <button
            onClick={onClose}
            className="px-6 py-3 rounded-lg border-2 transition-colors hover:bg-red-50"
            style={{ borderColor: '#e40b18', color: '#e40b18' }}
          >
            Tutup
          </button>
          <button
            onClick={() => alert(`Mencetak invoice untuk ${order.noPesanan}`)}
            className="px-6 py-3 rounded-lg text-white transition-opacity hover:opacity-90 flex items-center gap-2"
            style={{ backgroundColor: '#27b446' }}
          >
            <Printer className="w-4 h-4" />
            Cetak Invoice
          </button>
        </div>
    </Modal>
  );
}

// ─── Return Modal ────────────────────────────────────────────────────────────

const RETURN_REASONS = [
  "Produk rusak / cacat",
  "Produk tidak sesuai pesanan",
  "Produk kadaluarsa",
  "Produk salah kirim",
  "Kelebihan pesanan",
  "Lainnya",
];

interface ReturnModalProps {
  order: PesananDTO;
  onClose: () => void;
  onSubmit: (data: unknown) => void;
}

function ReturnModal({ order, onClose, onSubmit }: ReturnModalProps) {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [returnType, setReturnType] = useState<"sebagian" | "semua" | null>(null);
  const [checkedItems, setCheckedItems] = useState<Set<number>>(new Set());
  const [quantities, setQuantities] = useState<Record<number, number | "">>({});
  const [reason, setReason] = useState("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  const riwayat = order.riwayatRetur!;
  const tersedia = order.items.map((item) => ({
    ...item, qty: item.qty - (riwayat.qty[item.id] ?? 0),
  })).filter((item) => item.qty > 0);
  const selectedItems = returnType === "semua"
    ? tersedia.map((item, i) => ({ ...item, returnQty: item.qty, index: i }))
    : tersedia
        .map((item, i) => ({ ...item, returnQty: (quantities[i] as number) || 0, index: i }))
        .filter((_, i) => checkedItems.has(i));

  const { totalRefund, subtotal, nilai } = hitungRetur(
    order.total, order.items, riwayat, selectedItems.map((i) => ({ id: i.id, qty: i.returnQty })),
  );

  const canGoStep2 = returnType !== null;
  const canGoStep3 = reason !== "" &&
    (returnType === "semua" || (checkedItems.size > 0 && [...checkedItems].every(i => Number(quantities[i]) > 0)));

  const handleSubmit = async () => {
    if (!returnType) return;
    setSubmitting(true);
    setSubmitError("");
    try {
      const retur = await createRetur(order.noPesanan, {
        tipe: returnType,
        refundPratinjau: totalRefund,
        qtyReturSebelumnya: Object.values(riwayat.qty).reduce((sum, qty) => sum + qty, 0),
        alasan: reason,
        catatan: notes || null,
        items: selectedItems.map(item => ({
          pesananItemId: item.id,
          namaProduk: item.namaProduk,
          qty: item.returnQty,
          harga: item.harga,
        })),
      });
      onSubmit(retur);
    } catch (err) {
      setSubmitError(err instanceof ApiClientError ? err.message : "Gagal memproses retur.");
      setSubmitting(false);
    }
  };

  return (
    <Modal onClose={onClose} className="bg-white rounded-2xl shadow-2xl w-full max-w-[600px] mx-4 max-h-[90vh] overflow-hidden flex flex-col">

        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <RotateCcw className="w-5 h-5" style={{ color: '#27b446' }} />
              <h2 style={{ color: '#000000' }}>Retur Pesanan</h2>
            </div>
            <p className="text-sm mt-0.5" style={{ color: '#27b446' }}>{order.noPesanan}</p>
          </div>
          {/* Step indicator */}
          <div className="flex items-center gap-2">
            {[1, 2, 3].map(s => (
              <div key={s} className="flex items-center gap-2">
                <div
                  className="w-7 h-7 rounded-full flex items-center justify-center text-sm"
                  style={{
                    backgroundColor: step >= s ? (step > s ? '#27b446' : '#27b446') : '#e5e7eb',
                    color: step >= s ? 'white' : '#9ca3af',
                  }}
                >
                  {step > s ? <CheckCircle2 className="w-4 h-4" /> : s}
                </div>
                {s < 3 && <div className="w-6 h-0.5" style={{ backgroundColor: step > s ? '#27b446' : '#e5e7eb' }} />}
              </div>
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="overflow-y-auto flex-1 px-6 py-5">
          {submitError && (
            <div className="mb-4 px-4 py-3 rounded-lg" style={{ backgroundColor: '#fee2e2' }}>
              <p className="text-sm" style={{ color: '#991b1b' }}>⚠ {submitError}</p>
            </div>
          )}

          {/* ── STEP 1 ── */}
          {step === 1 && (
            <div>
              <p className="mb-5" style={{ color: '#1a0408', opacity: 0.7 }}>
                Tentukan apakah Anda ingin meretur sebagian atau seluruh produk dari pesanan ini.
              </p>
              <div className="flex flex-col gap-3">
                {([
                  {
                    value: "sebagian" as const,
                    title: "Sebagian Produk",
                    desc: "Pilih produk tertentu dan tentukan jumlah yang akan diretur.",
                  },
                  {
                    value: "semua" as const,
                    title: "Semua Produk",
                    desc: "Semua barang yang belum diretur akan dikembalikan.",
                  },
                ]).map(opt => (
                  <button
                    key={opt.value}
                    onClick={() => setReturnType(opt.value)}
                    className="flex items-start gap-4 p-5 rounded-xl border-2 text-left transition-all"
                    style={{
                      borderColor: returnType === opt.value ? '#27b446' : '#e5e7eb',
                      backgroundColor: returnType === opt.value ? 'rgba(39,180,70,0.07)' : 'white',
                    }}
                  >
                    <div
                      className="w-5 h-5 rounded-full border-2 flex-shrink-0 mt-0.5 flex items-center justify-center"
                      style={{ borderColor: returnType === opt.value ? '#27b446' : '#d1d5db' }}
                    >
                      {returnType === opt.value && (
                        <div className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: '#27b446' }} />
                      )}
                    </div>
                    <div>
                      <p style={{ color: '#000000', fontWeight: 600 }}>{opt.title}</p>
                      <p className="text-sm mt-1" style={{ color: '#1a0408', opacity: 0.6 }}>{opt.desc}</p>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* ── STEP 2 ── */}
          {step === 2 && (
            <div>
              <p className="mb-5" style={{ color: '#1a0408', opacity: 0.7 }}>
                {returnType === "sebagian"
                  ? "Centang produk yang ingin diretur, lalu masukkan jumlahnya. Gunakan tombol Max untuk mengisi jumlah maksimal."
                  : "Semua barang yang belum diretur akan dikembalikan."}
              </p>

              {/* Product table */}
              <div className="border border-gray-200 rounded-xl overflow-hidden mb-5">
                <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] lg:min-w-0">
                  <thead style={{ backgroundColor: '#f9fafb' }}>
                    <tr>
                      {returnType === "sebagian" && <th className="px-4 py-3 text-center w-10" style={{ color: '#000000' }}></th>}
                      <th className="px-4 py-3 text-left" style={{ color: '#000000' }}>Produk</th>
                      <th className="px-4 py-3 text-center" style={{ color: '#000000' }}>Jml Beli</th>
                      <th className="px-4 py-3 text-center" style={{ color: '#000000' }}>
                        {returnType === "sebagian" ? "Jml Retur" : "Jml Diretur"}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {tersedia.map((item, i) => {
                      const isChecked = checkedItems.has(i);
                      const qty = quantities[i];
                      return (
                        <tr key={i} className="border-t border-gray-100"
                          style={{ opacity: returnType === "sebagian" && !isChecked ? 0.45 : 1 }}>
                          {returnType === "sebagian" && (
                            <td className="px-4 py-3 text-center">
                              <label className="inline-flex items-center justify-center cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={e => {
                                    setCheckedItems(prev => {
                                      const s = new Set(prev);
                                      if (e.target.checked) s.add(i);
                                      else s.delete(i);
                                      return s;
                                    });
                                  }}
                                  className="sr-only"
                                />
                                <div
                                  className="w-5 h-5 rounded flex items-center justify-center flex-shrink-0 transition-all"
                                  style={{
                                    backgroundColor: isChecked ? '#27b446' : 'white',
                                    border: `2px solid ${isChecked ? '#27b446' : '#d1d5db'}`,
                                  }}
                                >
                                  {isChecked && (
                                    <svg width="11" height="9" viewBox="0 0 11 9" fill="none">
                                      <path d="M1 4L4 7L10 1" stroke="white" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
                                    </svg>
                                  )}
                                </div>
                              </label>
                            </td>
                          )}
                          <td className="px-4 py-3" style={{ color: '#1a0408' }}>
                            <p>{item.namaProduk}</p>
                            <p className="text-xs mt-0.5" style={{ opacity: 0.5 }}>
                              Rp {item.harga.toLocaleString('id-ID')} / {item.satuanNama ?? "pcs"}
                            </p>
                          </td>
                          <td className="px-4 py-3 text-center" style={{ color: '#1a0408' }}>{item.qty}</td>
                          <td className="px-4 py-3">
                            {returnType === "semua" ? (
                              <div className="flex justify-center">
                                <span className="px-3 py-1 rounded-lg text-sm font-medium"
                                  style={{ backgroundColor: 'rgba(39,180,70,0.07)', color: '#27b446' }}>
                                  {item.qty}
                                </span>
                              </div>
                            ) : (
                              <div className="flex items-center justify-center gap-2">
                                <input
                                  type="number"
                                  min={1}
                                  max={item.qty}
                                  value={qty === undefined ? "" : qty}
                                  disabled={!isChecked}
                                  placeholder="0"
                                  onChange={e => {
                                    const raw = e.target.value;
                                    if (raw === "") { setQuantities(prev => ({ ...prev, [i]: "" })); return; }
                                    const val = Math.min(item.qty, Math.max(1, parseInt(raw) || 1));
                                    setQuantities(prev => ({ ...prev, [i]: val }));
                                  }}
                                  className="w-16 text-center px-2 py-1.5 rounded-lg border focus:outline-none"
                                  style={{ borderColor: isChecked ? '#27b446' : '#e5e7eb', color: '#1a0408' }}
                                />
                                <button
                                  disabled={!isChecked}
                                  onClick={() => setQuantities(prev => ({ ...prev, [i]: item.qty }))}
                                  className="px-2 py-1.5 rounded-lg text-xs font-semibold transition-colors"
                                  style={{
                                    backgroundColor: isChecked ? 'rgba(39,180,70,0.07)' : '#f9fafb',
                                    color: isChecked ? '#27b446' : '#9ca3af',
                                    border: `1px solid ${isChecked ? '#27b446' : '#e5e7eb'}`,
                                  }}
                                >
                                  Max
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                </div>
              </div>

              {/* Refund preview */}
              {selectedItems.length > 0 && (
                <div className="flex justify-between items-center px-4 py-3 rounded-lg mb-5"
                  style={{ backgroundColor: 'rgba(39,180,70,0.07)', border: '1px solid #fed7aa' }}>
                  <span style={{ color: '#1a0408' }}>Estimasi Pengembalian Dana</span>
                  <span style={{ color: '#27b446', fontWeight: 700, fontSize: '16px' }}>
                    Rp {totalRefund.toLocaleString('id-ID')}
                  </span>
                </div>
              )}

              {/* Reason */}
              <div className="space-y-3">
                <div>
                  <label className="block mb-1.5 text-sm font-medium" style={{ color: '#000000' }}>
                    Alasan Retur <span style={{ color: '#e40b18' }}>*</span>
                  </label>
                  <select
                    value={reason}
                    onChange={e => setReason(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 appearance-none"
                    style={{ color: reason ? '#1a0408' : '#9ca3af', '--tw-ring-color': '#27b446' }}
                  >
                    <option value="">-- Pilih alasan retur --</option>
                    {RETURN_REASONS.map(r => <option key={r} value={r}>{r}</option>)}
                  </select>
                </div>
                <div>
                  <label className="block mb-1.5 text-sm font-medium" style={{ color: '#000000' }}>
                    Catatan Tambahan <span style={{ color: '#1a0408', opacity: 0.4, fontWeight: 400 }}>(opsional)</span>
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Jelaskan kondisi produk atau keterangan lainnya..."
                    value={notes}
                    onChange={e => setNotes(e.target.value)}
                    className="w-full px-4 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 resize-none"
                    style={{ color: '#1a0408', '--tw-ring-color': '#27b446' }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* ── STEP 3 ── Confirmation */}
          {step === 3 && (
            <div>
              <div className="flex items-start gap-3 p-4 rounded-xl mb-5"
                style={{ backgroundColor: 'rgba(39,180,70,0.07)', border: '1px solid #fed7aa' }}>
                <AlertTriangle className="w-5 h-5 flex-shrink-0 mt-0.5" style={{ color: '#27b446' }} />
                <p className="text-sm" style={{ color: '#1a0408' }}>
                  Periksa kembali detail retur di bawah sebelum diproses. Tindakan ini <strong>tidak dapat dibatalkan</strong> setelah dikonfirmasi.
                </p>
              </div>

              {/* Summary info */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-5">
                {[
                  { label: "No. Pesanan", value: order.noPesanan },
                  { label: "Jenis Retur", value: returnType === "semua" ? "Semua Produk" : "Sebagian Produk" },
                  { label: "Alasan", value: reason },
                  { label: "Jumlah Produk", value: `${selectedItems.length} produk` },
                ].map(({ label, value }) => (
                  <div key={label} className="p-3 rounded-lg" style={{ backgroundColor: '#f9fafb' }}>
                    <p className="text-xs mb-1" style={{ color: '#1a0408', opacity: 0.5 }}>{label}</p>
                    <p style={{ color: '#000000', fontWeight: 500 }}>{value}</p>
                  </div>
                ))}
              </div>

              {/* Items to return */}
              <div className="border border-gray-200 rounded-xl overflow-hidden mb-5">
                <div className="px-4 py-3 border-b border-gray-100" style={{ backgroundColor: '#f9fafb' }}>
                  <p style={{ color: '#000000', fontWeight: 600 }}>Produk yang Diretur</p>
                </div>
                {selectedItems.map((item, i) => (
                  <div key={i} className="flex items-center justify-between px-4 py-3 border-b border-gray-100 last:border-0">
                    <div>
                      <p style={{ color: '#1a0408' }}>{item.namaProduk}</p>
                      <p className="text-xs mt-0.5" style={{ color: '#1a0408', opacity: 0.5 }}>
                        {item.returnQty} {item.satuanNama ?? "pcs"} setelah diskon
                      </p>
                    </div>
                    <p style={{ color: '#27b446', fontWeight: 600 }}>
                      Rp {subtotal[i].toLocaleString('id-ID')}
                    </p>
                  </div>
                ))}
                {nilai > totalRefund && <div className="flex justify-between px-4 py-3">
                  <span>Pengurangan tagihan</span><span>Rp {(nilai - totalRefund).toLocaleString("id-ID")}</span>
                </div>}
                <div className="flex justify-between items-center px-4 py-3"
                  style={{ backgroundColor: 'rgba(39,180,70,0.07)', borderTop: '2px solid #fed7aa' }}>
                  <span style={{ color: '#000000', fontWeight: 600 }}>Dana dikembalikan</span>
                  <span style={{ color: '#27b446', fontWeight: 700, fontSize: '18px' }}>
                    Rp {totalRefund.toLocaleString('id-ID')}
                  </span>
                </div>
              </div>

              {notes && (
                <div className="px-4 py-3 rounded-lg" style={{ backgroundColor: '#f9fafb' }}>
                  <p className="text-xs mb-1" style={{ color: '#1a0408', opacity: 0.5 }}>Catatan</p>
                  <p className="text-sm" style={{ color: '#1a0408' }}>{notes}</p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 flex flex-wrap gap-3">
          {step === 1 ? (
            <>
              <button onClick={onClose}
                className="flex-1 py-3 rounded-lg border-2 transition-colors hover:bg-red-50"
                style={{ borderColor: '#e40b18', color: '#e40b18' }}>
                Batalkan
              </button>
              <button
                onClick={() => setStep(2)}
                disabled={!canGoStep2}
                className="flex-1 py-3 rounded-lg text-white transition-opacity hover:opacity-90 disabled:opacity-30"
                style={{ backgroundColor: '#27b446' }}>
                Lanjut
              </button>
            </>
          ) : step === 2 ? (
            <>
              <button onClick={() => setStep(1)}
                className="flex-1 py-3 rounded-lg border-2 transition-colors hover:bg-red-50"
                style={{ borderColor: '#e40b18', color: '#e40b18' }}>
                Kembali
              </button>
              <button
                onClick={() => setStep(3)}
                disabled={!canGoStep3}
                className="flex-1 py-3 rounded-lg text-white transition-opacity hover:opacity-90 disabled:opacity-30"
                style={{ backgroundColor: '#27b446' }}>
                Lanjut
              </button>
            </>
          ) : (
            <>
              <button onClick={() => setStep(2)}
                className="flex-1 py-3 rounded-lg border-2 transition-colors hover:bg-red-50"
                style={{ borderColor: '#e40b18', color: '#e40b18' }}>
                Kembali
              </button>
              <button
                onClick={() => void handleSubmit()}
                disabled={submitting}
                className="flex-1 py-3 rounded-lg text-white transition-opacity hover:opacity-90 flex items-center justify-center gap-2 disabled:opacity-60"
                style={{ backgroundColor: '#27b446' }}>
                <RotateCcw className="w-4 h-4" />
                {submitting ? "Memproses..." : "Proses Retur"}
              </button>
            </>
          )}
        </div>
    </Modal>
  );
}

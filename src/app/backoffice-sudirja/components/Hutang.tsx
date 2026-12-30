"use client";

import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { differenceInCalendarDays } from "date-fns";
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle,
  CreditCard,
  Eye,
  Landmark,
  Plus,
  Search,
  WalletCards,
  X,
} from "lucide-react";
import AdminSidebar from "./AdminSidebar";
import Modal from "./Modal";
import { ApiClientError } from "@/lib/api-client";
import { bayarPembelian, getPembelian, listPembelian } from "@/lib/pembelian-api";
import { fmtWib, toWibDate } from "@/lib/date-utils";
import type { PembelianBayarDTO, PembelianDTO } from "@/lib/pembelian-types";

const formatCurrency = (value: number) => `Rp ${value.toLocaleString("id-ID")}`;

function getDueState(purchase: PembelianDTO) {
  if (purchase.statusHutang === "Lunas") {
    return { label: "Lunas", className: "bg-green-100 text-green-700" };
  }
  const days = purchase.jatuhTempo
    ? differenceInCalendarDays(toWibDate(purchase.jatuhTempo), toWibDate(new Date()))
    : 0;
  if (days < 0) return { label: `Terlambat ${Math.abs(days)} hari`, className: "bg-red-100 text-red-700" };
  if (days <= 7) return { label: days === 0 ? "Jatuh tempo hari ini" : `${days} hari lagi`, className: "bg-amber-100 text-amber-700" };
  return { label: "Belum Lunas", className: "bg-blue-100 text-blue-700" };
}

/** Hari menuju jatuh tempo (negatif = lewat); null bila tidak ada jatuh tempo. */
function daysToDue(purchase: PembelianDTO): number | null {
  return purchase.jatuhTempo
    ? differenceInCalendarDays(toWibDate(purchase.jatuhTempo), toWibDate(new Date()))
    : null;
}

export default function Hutang() {
  const [purchases, setPurchases] = useState<PembelianDTO[]>([]);
  const [selectedPurchase, setSelectedPurchase] = useState<PembelianDTO | null>(null);
  const [bayarPurchase, setBayarPurchase] = useState<PembelianDTO | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      // Semua pembelian Kredit = daftar hutang; muat per halaman sampai habis.
      const all: PembelianDTO[] = [];
      let page = 1;
      let totalPages = 1;
      do {
        const res = await listPembelian({ metodeBayar: "Kredit", page, pageSize: 100, sortOrder: "desc" });
        all.push(...res.items);
        totalPages = res.pagination.totalPages;
        page += 1;
      } while (page <= totalPages && page <= 20);
      setPurchases(all);
      setLoadError("");
    } catch (err) {
      setLoadError(err instanceof ApiClientError ? err.message : "Gagal memuat Hutang");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  const filteredPurchases = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return purchases;
    return purchases.filter(
      (purchase) =>
        purchase.noPembelian.toLowerCase().includes(query) ||
        purchase.supplier.nama.toLowerCase().includes(query) ||
        purchase.items.some((item) => item.namaProduk.toLowerCase().includes(query)),
    );
  }, [purchases, searchQuery]);

  const outstandingPurchases = purchases.filter((purchase) => purchase.statusHutang !== "Lunas");
  const totalOutstanding = outstandingPurchases.reduce(
    (sum, purchase) => sum + purchase.sisaHutang,
    0,
  );
  const overdueCount = outstandingPurchases.filter(
    (purchase) => (daysToDue(purchase) ?? 0) < 0,
  ).length;

  return (
    <div className="flex h-screen flex-col md:flex-row bg-[#fcfaff]">
      <AdminSidebar activePage="hutang" />
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="border-b border-gray-200 bg-white px-4 py-6 md:px-8">
          <div>
            <h1 className="text-black">Hutang</h1>
            <p className="mt-1 text-[#1a0408]/60">
              Pantau pembelian Kredit dan jadwal pembayarannya
            </p>
          </div>
        </header>

        <div className="flex-1 overflow-auto px-4 py-6 md:px-8">
          <section className="mb-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <SummaryCard
              label="Total Sisa Hutang"
              value={formatCurrency(totalOutstanding)}
              description={`${outstandingPurchases.length} transaksi belum lunas`}
              icon={<WalletCards className="h-6 w-6" />}
            />
            <SummaryCard
              label="Pembelian Kredit"
              value={purchases.length.toLocaleString("id-ID")}
              description="Seluruh transaksi kredit"
              icon={<Landmark className="h-6 w-6" />}
            />
            <SummaryCard
              label="Lewat Jatuh Tempo"
              value={overdueCount.toLocaleString("id-ID")}
              description={overdueCount ? "Perlu segera ditindaklanjuti" : "Tidak ada tunggakan"}
              icon={<CalendarClock className="h-6 w-6" />}
              danger={overdueCount > 0}
            />
          </section>

          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-6 py-4">
              <div>
                <h2 className="text-black">Daftar Hutang Pembelian</h2>
                <p className="mt-1 text-sm text-[#1a0408]/55">
                  Otomatis tercatat dari Pembelian dengan metode Kredit
                </p>
              </div>
              <div className="relative w-full sm:w-96">
                <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-[#1a0408]/40" />
                <input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Cari nomor, supplier, atau produk..."
                  className="w-full rounded-lg border border-gray-300 py-2.5 pl-10 pr-4 text-[#1a0408] outline-none focus:border-[#27b446] focus:ring-2 focus:ring-[#27b446]/20"
                />
              </div>
            </div>

            {loadError && (
              <div className="m-6 flex items-start gap-3 rounded-lg bg-red-50 p-4 text-red-800">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                <p>{loadError}</p>
              </div>
            )}

            <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] lg:min-w-0">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-6 py-4 text-left text-black">Nomor Pembelian</th>
                  <th className="px-6 py-4 text-left text-black">Supplier</th>
                  <th className="px-6 py-4 text-left text-black">Jatuh Tempo</th>
                  <th className="px-6 py-4 text-right text-black">Total</th>
                  <th className="px-6 py-4 text-right text-black">Sisa Hutang</th>
                  <th className="px-6 py-4 text-center text-black">Status</th>
                  <th className="px-6 py-4 text-center text-black">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr><td colSpan={7} className="px-6 py-14 text-center text-[#1a0408]/50">Memuat data...</td></tr>
                ) : filteredPurchases.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-6 py-14 text-center">
                      <Landmark className="mx-auto mb-3 h-10 w-10 text-[#1a0408]/20" />
                      <p className="text-[#1a0408]/55">
                        {searchQuery ? "Tidak ada hutang yang sesuai pencarian" : "Belum ada pembelian Kredit"}
                      </p>
                    </td>
                  </tr>
                ) : (
                  filteredPurchases.map((purchase) => {
                    const dueState = getDueState(purchase);
                    return (
                      <tr key={purchase.id} className="border-t border-gray-200 hover:bg-gray-50">
                        <td className="px-6 py-4 font-medium text-[#27b446]">{purchase.noPembelian}</td>
                        <td className="px-6 py-4 text-[#1a0408]">{purchase.supplier.nama}</td>
                        <td className="px-6 py-4 text-[#1a0408]">
                          {purchase.jatuhTempo ? fmtWib(purchase.jatuhTempo, "dd MMM yyyy") : "-"}
                        </td>
                        <td className="px-6 py-4 text-right text-[#1a0408]">{formatCurrency(purchase.grandTotal)}</td>
                        <td className="px-6 py-4 text-right font-semibold text-[#e40b18]">
                          {formatCurrency(purchase.sisaHutang)}
                        </td>
                        <td className="px-6 py-4 text-center">
                          <span className={`inline-flex rounded-full px-3 py-1 text-sm font-medium ${dueState.className}`}>
                            {dueState.label}
                          </span>
                        </td>
                        <td className="px-6 py-4 text-center">
                          <div className="flex items-center justify-center gap-2">
                            <button
                              type="button"
                              onClick={() => setSelectedPurchase(purchase)}
                              title="Lihat detail pembelian"
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#27b446] text-[#27b446] hover:bg-green-50"
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                            {purchase.statusHutang !== "Lunas" && (
                              <button
                                type="button"
                                onClick={() => setBayarPurchase(purchase)}
                                title="Catat pembayaran angsuran"
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[#27b446] px-3 py-2 text-sm font-medium text-white hover:opacity-90"
                              >
                                <CreditCard className="h-4 w-4" />
                                Catat Pembayaran
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
            </div>
          </section>
        </div>
      </main>

      {selectedPurchase && (
        <DebtDetailModal
          purchase={selectedPurchase}
          onClose={() => setSelectedPurchase(null)}
          onBayar={purchase => { setSelectedPurchase(null); setBayarPurchase(purchase); }}
        />
      )}
      {bayarPurchase && (
        <CatatPembayaranModal
          purchase={bayarPurchase}
          onClose={() => setBayarPurchase(null)}
          onRecorded={updated => {
            setBayarPurchase(updated.statusHutang === "Lunas" ? null : updated);
            void load();
          }}
        />
      )}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  description,
  icon,
  danger = false,
}: {
  label: string;
  value: string;
  description: string;
  icon: React.ReactNode;
  danger?: boolean;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm text-[#1a0408]/55">{label}</p>
          <p className={`mt-2 text-2xl font-semibold ${danger ? "text-[#e40b18]" : "text-black"}`}>{value}</p>
          <p className="mt-1 text-sm text-[#1a0408]/50">{description}</p>
        </div>
        <div className={`flex h-11 w-11 items-center justify-center rounded-lg ${danger ? "bg-red-100 text-[#e40b18]" : "bg-[#27b446]/10 text-[#27b446]"}`}>
          {icon}
        </div>
      </div>
    </div>
  );
}

function DebtDetailModal({ purchase, onClose, onBayar }: {
  purchase: PembelianDTO;
  onClose: () => void;
  onBayar: (purchase: PembelianDTO) => void;
}) {
  const dueState = getDueState(purchase);
  return (
    <Modal onClose={onClose} className="mx-4 max-h-[90vh] w-full max-w-4xl overflow-hidden rounded-2xl bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-gray-200 px-6 py-5">
        <div>
          <h2 className="text-black">Detail Pembelian Kredit</h2>
          <p className="mt-1 text-sm text-[#27b446]">{purchase.noPembelian}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg p-2 hover:bg-gray-100">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="max-h-[calc(90vh-150px)] overflow-y-auto px-6 py-5">
        <div className="mb-6 grid grid-cols-1 gap-4 rounded-xl bg-[#fcfaff] p-4 sm:grid-cols-2 lg:grid-cols-4">
          <Info label="Tanggal Pembelian" value={fmtWib(purchase.tanggal, "dd MMMM yyyy")} />
          <Info label="Supplier" value={purchase.supplier.nama} />
          <Info label="Periode Kredit" value={purchase.periodeKredit ?? "-"} />
          <Info
            label="Jatuh Tempo"
            value={purchase.jatuhTempo ? fmtWib(purchase.jatuhTempo, "dd MMMM yyyy") : "-"}
          />
        </div>

        <h3 className="mb-3 text-black">Detail Produk</h3>
        <div className="mb-6 overflow-hidden rounded-lg border border-gray-200">
          <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] lg:min-w-0">
            <thead className="bg-gray-50">
              <tr>
                <th className="px-4 py-3 text-left text-black">Produk</th>
                <th className="px-4 py-3 text-center text-black">Qty</th>
                <th className="px-4 py-3 text-right text-black">Harga Beli</th>
                <th className="px-4 py-3 text-center text-black">Diskon</th>
                <th className="px-4 py-3 text-right text-black">Subtotal</th>
              </tr>
            </thead>
            <tbody>
              {purchase.items.map((item) => (
                <tr key={item.id} className="border-t border-gray-200">
                  <td className="px-4 py-3">
                    <p className="font-medium text-[#1a0408]">{item.namaProduk}</p>
                    <p className="text-sm text-[#1a0408]/50">{item.sku}</p>
                  </td>
                  <td className="px-4 py-3 text-center text-[#1a0408]">{item.qty}</td>
                  <td className="px-4 py-3 text-right text-[#1a0408]">{formatCurrency(item.hargaBeli)}</td>
                  <td className="px-4 py-3 text-center text-[#1a0408]">{item.diskon ? `${item.diskon}%` : "-"}</td>
                  <td className="px-4 py-3 text-right font-medium text-black">{formatCurrency(item.subtotal)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        </div>

        <div className="ml-auto w-full max-w-md space-y-3 rounded-xl border-2 border-[#27b446] bg-[#27b446]/5 p-4">
          <div className="flex justify-between text-[#1a0408]/70">
            <span>Grand Total</span>
            <span>{formatCurrency(purchase.grandTotal)}</span>
          </div>
          <div className="flex justify-between text-[#1a0408]/70">
            <span>Sudah Dibayar</span>
            <span>{formatCurrency(purchase.totalDibayar)}</span>
          </div>
          <div className="flex justify-between border-t border-gray-300 pt-3">
            <span className="font-semibold text-black">Sisa Hutang</span>
            <span className="text-xl font-semibold text-[#e40b18]">{formatCurrency(purchase.sisaHutang)}</span>
          </div>
          <div className="flex justify-end">
            <span className={`rounded-full px-3 py-1 text-sm font-medium ${dueState.className}`}>{dueState.label}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-3 border-t border-gray-200 px-6 py-4">
        {purchase.statusHutang !== "Lunas" && (
          <button
            type="button"
            onClick={() => onBayar(purchase)}
            className="flex-1 rounded-lg bg-[#27b446] py-3 font-medium text-white hover:opacity-90"
          >
            Catat Pembayaran
          </button>
        )}
        <button type="button" onClick={onClose} className="flex-1 rounded-lg border border-[#e40b18] py-3 font-medium text-[#e40b18]">
          Tutup
        </button>
      </div>
    </Modal>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-sm text-[#1a0408]/50">{label}</p>
      <p className="mt-1 font-medium text-black">{value}</p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal angsuran (mengikuti pola pembayaran kredit di PesananKredit)
// ---------------------------------------------------------------------------

function CatatPembayaranModal({ purchase, onClose, onRecorded }: {
  purchase: PembelianDTO;
  onClose: () => void;
  onRecorded: (updated: PembelianDTO) => void;
}) {
  const [detail, setDetail] = useState<PembelianDTO | null>(null);
  const [loadError, setLoadError] = useState("");
  const [inputAmount, setInputAmount] = useState("");
  const [catatan, setCatatan] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  // Detail terbaru (riwayat pembayaran + sisa) diambil dari server saat modal dibuka.
  useEffect(() => {
    let cancelled = false;
    void getPembelian(purchase.id)
      .then((fresh) => { if (!cancelled) setDetail(fresh); })
      .catch((err) => {
        if (cancelled) return;
        setLoadError(err instanceof ApiClientError ? err.message : "Gagal memuat detail pembelian.");
        setDetail(purchase);
      });
    return () => { cancelled = true; };
  }, [purchase]);

  const data = detail ?? purchase;
  const paid = data.totalDibayar;
  const sisa = data.sisaHutang;
  const isLunas = data.statusHutang === "Lunas";
  const pct = data.grandTotal > 0 ? Math.min(100, Math.round((paid / data.grandTotal) * 100)) : 0;

  const numInput = parseFloat(inputAmount.replace(/\D/g, "")) || 0;
  const canSubmit = numInput > 0 && numInput <= sisa && !submitting;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setError("");
    try {
      const updated = await bayarPembelian(data.id, { jumlah: numInput, catatan: catatan || null });
      setInputAmount("");
      setCatatan("");
      setDetail(updated);
      onRecorded(updated);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Gagal mencatat pembayaran.");
    } finally {
      setSubmitting(false);
    }
  };

  // Kumulatif berjalan untuk tabel riwayat (immutable — tanpa mutasi saat render).
  const riwayat: PembelianBayarDTO[] = data.pembayaran ?? [];
  const riwayatKumulatif = useMemo(
    () =>
      (data.pembayaran ?? []).reduce<Array<{ p: PembelianBayarDTO; kumulatif: number }>>(
        (acc, p) => [...acc, { p, kumulatif: (acc.length > 0 ? acc[acc.length - 1].kumulatif : 0) + p.jumlah }],
        [],
      ),
    [data],
  );

  return (
    <Modal onClose={onClose} className="bg-white rounded-2xl shadow-2xl w-full mx-4 overflow-hidden flex flex-col max-w-[520px] max-h-[90vh]">
      <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
        <div>
          <h2 style={{ color: '#000000' }}>Catat Pembayaran</h2>
          <p className="text-sm mt-0.5" style={{ color: '#27b446', fontFamily: 'monospace' }}>{data.noPembelian}</p>
        </div>
        <button
          onClick={onClose}
          className="p-2 rounded-lg hover:bg-gray-100 transition-colors"
          style={{ color: '#1a0408' }}
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="overflow-y-auto flex-1 px-6 py-4 space-y-4">
        {(error || loadError) && (
          <div className="px-4 py-3 rounded-lg" style={{ backgroundColor: '#fee2e2' }}>
            <p className="text-sm" style={{ color: '#991b1b' }}>⚠ {error || loadError}</p>
          </div>
        )}

        {/* Ringkasan hutang */}
        <div className="grid grid-cols-1 gap-2">
          <div className="flex justify-between items-center px-4 py-3 rounded-lg" style={{ backgroundColor: '#f9fafb' }}>
            <span className="text-sm" style={{ color: '#1a0408', opacity: 0.7 }}>Total Kredit</span>
            <span className="font-semibold" style={{ color: '#000000' }}>{formatCurrency(data.grandTotal)}</span>
          </div>
          <div className="flex justify-between items-center px-4 py-3 rounded-lg" style={{ backgroundColor: 'rgba(39,180,70,0.07)' }}>
            <span className="text-sm" style={{ color: '#1a0408', opacity: 0.7 }}>Sudah Dibayar</span>
            <span className="font-semibold" style={{ color: '#27b446' }}>{formatCurrency(paid)}</span>
          </div>
          <div className="flex justify-between items-center px-4 py-3 rounded-lg" style={{ backgroundColor: isLunas ? 'rgba(39,180,70,0.07)' : '#fee2e2' }}>
            <span className="text-sm" style={{ color: '#1a0408', opacity: 0.7 }}>Sisa Hutang</span>
            <span className="font-bold" style={{ color: isLunas ? '#27b446' : '#991b1b', fontSize: '16px' }}>
              {isLunas ? "Lunas" : formatCurrency(sisa)}
            </span>
          </div>
        </div>

        {/* Progress pembayaran */}
        <div>
          <div className="flex justify-between text-xs mb-1" style={{ color: '#1a0408', opacity: 0.6 }}>
            <span>Progress Pembayaran</span>
            <span>{pct}%</span>
          </div>
          <div className="w-full h-2.5 rounded-full" style={{ backgroundColor: '#e5e7eb' }}>
            <div className="h-2.5 rounded-full transition-all" style={{ width: `${pct}%`, backgroundColor: '#27b446' }} />
          </div>
        </div>

        {/* Input angsuran */}
        {!isLunas && (
          <div className="p-4 rounded-xl border-2 space-y-3" style={{ borderColor: '#27b446' }}>
            <p className="text-sm font-medium" style={{ color: '#000000' }}>Catat Angsuran</p>
            <p className="text-xs" style={{ color: '#1a0408', opacity: 0.6 }}>
              Maks: {formatCurrency(sisa)}
            </p>
            <div className="flex gap-2">
              <div className="flex-1 min-w-[220px] relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm"
                  style={{ color: '#1a0408', opacity: 0.5 }}>Rp</span>
                <input
                  type="number"
                  min={1}
                  max={sisa}
                  value={inputAmount}
                  onChange={e => {
                    const val = Math.min(sisa, Math.max(0, parseFloat(e.target.value) || 0));
                    setInputAmount(val === 0 && e.target.value === "" ? "" : String(val));
                  }}
                  placeholder="0"
                  className="w-full pl-9 pr-3 py-2.5 rounded-lg border focus:outline-none focus:ring-2 text-sm"
                  style={{ color: '#1a0408', borderColor: '#d1d5db', '--tw-ring-color': '#27b446' } as CSSProperties}
                />
              </div>
              <button
                onClick={() => setInputAmount(String(sisa))}
                className="px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors"
                style={{ backgroundColor: 'rgba(39,180,70,0.1)', color: '#27b446', border: '1px solid #27b446' }}>
                Max
              </button>
            </div>
            <input
              type="text"
              value={catatan}
              onChange={e => setCatatan(e.target.value)}
              placeholder="Catatan (opsional)"
              className="w-full px-3 py-2 rounded-lg border border-gray-300 focus:outline-none focus:ring-2 text-sm"
              style={{ color: '#1a0408', '--tw-ring-color': '#27b446' } as CSSProperties}
            />
            <button
              onClick={() => void handleSubmit()}
              disabled={!canSubmit}
              className="w-full py-2.5 rounded-lg text-white text-sm font-medium flex items-center justify-center gap-2 transition-opacity hover:opacity-90 disabled:opacity-30"
              style={{ backgroundColor: '#27b446' }}>
              <Plus className="w-4 h-4" />
              {submitting ? "Menyimpan..." : "Catat Pembayaran"}
            </button>
          </div>
        )}

        {isLunas && (
          <div className="flex items-center gap-2 px-4 py-3 rounded-xl"
            style={{ backgroundColor: 'rgba(39,180,70,0.07)', border: '2px solid #27b446' }}>
            <CheckCircle className="w-5 h-5 flex-shrink-0" style={{ color: '#27b446' }} />
            <p className="text-sm font-medium" style={{ color: '#27b446' }}>
              Hutang telah dilunasi sepenuhnya.
            </p>
          </div>
        )}

        {/* Riwayat pembayaran */}
        <div>
          <p className="text-sm font-medium mb-2" style={{ color: '#000000' }}>
            Riwayat Pembayaran ({riwayat.length} transaksi)
          </p>
          {riwayat.length === 0 ? (
            <p className="text-sm text-center py-4" style={{ color: '#1a0408', opacity: 0.4 }}>
              Belum ada pembayaran
            </p>
          ) : (
            <div className="border border-gray-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] lg:min-w-0">
                <thead style={{ backgroundColor: '#f9fafb' }}>
                  <tr>
                    <th className="px-3 py-2 text-left text-xs" style={{ color: '#000000' }}>Tanggal</th>
                    <th className="px-3 py-2 text-left text-xs" style={{ color: '#000000' }}>Dicatat oleh</th>
                    <th className="px-3 py-2 text-right text-xs" style={{ color: '#000000' }}>Jumlah</th>
                    <th className="px-3 py-2 text-right text-xs" style={{ color: '#000000' }}>Kumulatif</th>
                  </tr>
                </thead>
                <tbody>
                  {riwayatKumulatif.map(({ p, kumulatif }) => {
                    return (
                      <tr key={p.id} className="border-t border-gray-100">
                        <td className="px-3 py-2 text-xs" style={{ color: '#1a0408' }}>
                          {fmtWib(p.createdAt, "dd MMM yy, HH:mm")}
                        </td>
                        <td className="px-3 py-2 text-xs" style={{ color: '#1a0408', opacity: 0.7 }}>
                          {p.dicatatOleh || "-"}
                        </td>
                        <td className="px-3 py-2 text-right text-xs font-medium" style={{ color: '#27b446' }}>
                          {formatCurrency(p.jumlah)}
                        </td>
                        <td className="px-3 py-2 text-right text-xs" style={{ color: '#1a0408', opacity: 0.7 }}>
                          {formatCurrency(kumulatif)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="px-6 py-4 border-t border-gray-200">
        <button
          onClick={onClose}
          className="w-full py-3 rounded-lg border-2 transition-colors hover:bg-red-50"
          style={{ borderColor: '#e40b18', color: '#e40b18' }}>
          Tutup
        </button>
      </div>
    </Modal>
  );
}

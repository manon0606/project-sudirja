"use client";
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import AdminSidebar from "./AdminSidebar";
import Modal from "./Modal";
import DatePicker from "./DatePicker";
import { useUser } from "./useUser";
import { ApiClientError } from "@/lib/api-client";
import { createTarikTunai, downloadTarikTunaiCsv, listTarikTunai } from "@/lib/tarik-tunai-api";
import { fmtWib } from "@/lib/date-utils";
import type {
  CreateTarikTunaiInput,
  TarikTunaiDTO,
  TarikTunaiKategori,
  TarikTunaiSumberKas,
} from "@/lib/tarik-tunai-types";
import {
  Banknote,
  Calendar,
  ChevronDown,
  Download,
  Plus,
  Search,
  Trash2,
  User,
  Wallet,
  X,
} from "lucide-react";

type SummaryPeriod = "harian" | "bulanan" | "tahunan";

function formatCurrency(value: number) {
  return `Rp ${value.toLocaleString("id-ID")}`;
}

export default function TarikTunai() {
  const user = useUser();
  const [withdrawals, setWithdrawals] = useState<TarikTunaiDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [summaryPeriod, setSummaryPeriod] = useState<SummaryPeriod>("harian");
  const [selectedWithdrawal, setSelectedWithdrawal] = useState<TarikTunaiDTO | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      setWithdrawals((await listTarikTunai()).items);
    } catch (e) {
      setLoadError(e instanceof ApiClientError ? e.message : "Gagal memuat data tarik tunai.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  const sortedWithdrawals = useMemo(
    () => [...withdrawals].sort((a, b) => new Date(b.tanggal).getTime() - new Date(a.tanggal).getTime()),
    [withdrawals],
  );

  const filteredWithdrawals = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return sortedWithdrawals.filter((withdrawal) => {
      const matchesQuery = !query || [
        withdrawal.noTarik,
        withdrawal.referensi ?? "",
        withdrawal.keterangan,
        withdrawal.kategori,
        withdrawal.sumberKas,
        withdrawal.dicatatOleh,
        withdrawal.dicatatOlehUsername,
      ].some((value) => value.toLowerCase().includes(query));
      const date = fmtWib(withdrawal.tanggal, "yyyy-MM-dd");
      const matchesFrom = !dateFrom || date >= dateFrom;
      const matchesTo = !dateTo || date <= dateTo;
      return matchesQuery && matchesFrom && matchesTo;
    });
  }, [dateFrom, dateTo, searchQuery, sortedWithdrawals]);

  // Kartu statistik berpatokan tanggal transaksi TERBARU (bukan hari ini).
  const latestTanggal = sortedWithdrawals[0]?.tanggal || new Date().toISOString();
  const latestHarian = fmtWib(latestTanggal, "yyyy-MM-dd");
  const latestBulanan = fmtWib(latestTanggal, "yyyy-MM");
  const latestTahunan = fmtWib(latestTanggal, "yyyy");
  const dailyTotal = withdrawals
    .filter((item) => fmtWib(item.tanggal, "yyyy-MM-dd") === latestHarian)
    .reduce((total, item) => total + item.total, 0);
  const monthlyTotal = withdrawals
    .filter((item) => fmtWib(item.tanggal, "yyyy-MM") === latestBulanan)
    .reduce((total, item) => total + item.total, 0);
  const yearlyTotal = withdrawals
    .filter((item) => fmtWib(item.tanggal, "yyyy") === latestTahunan)
    .reduce((total, item) => total + item.total, 0);

  const summaryGroups = useMemo(() => {
    const groups = new Map<string, { label: string; total: number; count: number; order: number }>();

    sortedWithdrawals.forEach((withdrawal) => {
      const key = summaryPeriod === "harian"
        ? fmtWib(withdrawal.tanggal, "yyyy-MM-dd")
        : summaryPeriod === "bulanan"
          ? fmtWib(withdrawal.tanggal, "yyyy-MM")
          : fmtWib(withdrawal.tanggal, "yyyy");
      const label = summaryPeriod === "harian"
        ? fmtWib(withdrawal.tanggal, "dd MMM yyyy")
        : summaryPeriod === "bulanan"
          ? fmtWib(withdrawal.tanggal, "MMMM yyyy")
          : fmtWib(withdrawal.tanggal, "yyyy");
      const existing = groups.get(key) || { label, total: 0, count: 0, order: new Date(withdrawal.tanggal).getTime() };
      existing.total += withdrawal.total;
      existing.count += 1;
      groups.set(key, existing);
    });

    return [...groups.values()].sort((a, b) => b.order - a.order).slice(0, 5);
  }, [summaryPeriod, sortedWithdrawals]);

  const clearFilters = () => {
    setSearchQuery("");
    setDateFrom("");
    setDateTo("");
  };

  const handleExportAll = () => {
    downloadTarikTunaiCsv(sortedWithdrawals);
  };

  const hasActiveFilters = searchQuery || dateFrom || dateTo;
  const maxSummary = Math.max(...summaryGroups.map((group) => group.total), 1);

  return (
    <div className="flex h-screen flex-col md:flex-row" style={{ backgroundColor: "#fcfaff" }}>
      <AdminSidebar activePage="tarik-tunai" />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="border-b border-gray-200 bg-white px-4 py-6 md:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 style={{ color: "#000000" }}>Tarik Tunai</h1>
              <p className="mt-1" style={{ color: "#1a0408", opacity: 0.6 }}>
                Catat penarikan dari kas dengan rincian nominal dan jejak akun penginput
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={handleExportAll}
                className="flex items-center gap-2 px-5 py-3 rounded-lg border-2"
                style={{ borderColor: "#27b446", color: "#27b446" }}
              >
                <Download className="w-5 h-5" />
                Export Semua Data
              </button>
              <button
                onClick={() => setShowAddModal(true)}
                className="flex items-center gap-2 px-5 py-3 rounded-lg text-white hover:opacity-90"
                style={{ backgroundColor: "#27b446" }}
              >
                <Plus className="w-5 h-5" />
                Catat Tarik Tunai
              </button>
            </div>
          </div>
        </div>

        <div className="flex-1 overflow-auto">
          <div className="grid grid-cols-1 gap-4 px-4 pt-6 sm:grid-cols-2 md:px-8 lg:grid-cols-3">
            <SummaryCard
              label="Total Harian"
              value={formatCurrency(dailyTotal)}
              helper={fmtWib(latestTanggal, "dd MMMM yyyy")}
              icon={Calendar}
            />
            <SummaryCard
              label="Total Bulanan"
              value={formatCurrency(monthlyTotal)}
              helper={fmtWib(latestTanggal, "MMMM yyyy")}
              icon={Wallet}
            />
            <SummaryCard
              label="Total Tahunan"
              value={formatCurrency(yearlyTotal)}
              helper={`Tahun ${fmtWib(latestTanggal, "yyyy")}`}
              icon={Banknote}
            />
          </div>

          <div className="px-4 pt-5 md:px-8">
            <div className="bg-white rounded-xl border border-gray-200 p-5">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
                <div>
                  <h3 style={{ color: "#000000" }}>Ringkasan Penarikan</h3>
                  <p className="text-sm mt-1" style={{ color: "#1a0408", opacity: 0.55 }}>
                    Perbandingan total dan jumlah transaksi berdasarkan periode
                  </p>
                </div>
                <div className="flex p-1 rounded-lg" style={{ backgroundColor: "#f3f4f6" }}>
                  {(["harian", "bulanan", "tahunan"] as SummaryPeriod[]).map((period) => (
                    <button
                      key={period}
                      onClick={() => setSummaryPeriod(period)}
                      className="px-4 py-2 rounded-md capitalize transition-colors"
                      style={{
                        backgroundColor: summaryPeriod === period ? "#ffffff" : "transparent",
                        color: summaryPeriod === period ? "#000000" : "#1a0408",
                        boxShadow: summaryPeriod === period ? "0 1px 3px rgba(0,0,0,0.08)" : "none",
                        opacity: summaryPeriod === period ? 1 : 0.6,
                      }}
                    >
                      {period}
                    </button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
                {summaryGroups.map((group) => (
                  <div key={group.label} className="rounded-lg border border-gray-200 p-4">
                    <p className="text-sm truncate" style={{ color: "#1a0408", opacity: 0.6 }}>{group.label}</p>
                    <p className="mt-1" style={{ color: "#000000" }}>{formatCurrency(group.total)}</p>
                    <div className="h-1.5 rounded-full mt-3 overflow-hidden" style={{ backgroundColor: "#e5e7eb" }}>
                      <div className="h-full rounded-full" style={{ backgroundColor: "#27b446", width: `${Math.max(8, (group.total / maxSummary) * 100)}%` }} />
                    </div>
                    <p className="text-xs mt-2" style={{ color: "#1a0408", opacity: 0.5 }}>{group.count} transaksi</p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="px-4 py-5 md:px-8">
            <div className="bg-white rounded-xl border border-gray-200 p-4">
              <div className="flex flex-wrap items-end gap-3">
                <div className="relative flex-1 min-w-[220px]">
                  <label className="block text-xs mb-1.5" style={{ color: "#1a0408", opacity: 0.6 }}>Pencarian</label>
                  <Search className="absolute left-3 bottom-3 w-5 h-5" style={{ color: "#1a0408", opacity: 0.4 }} />
                  <input
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    placeholder="Cari ID, keterangan, referensi, atau akun..."
                    className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                    style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as CSSProperties}
                  />
                </div>
                <div className="w-full sm:w-56">
                  <label className="block text-xs mb-1.5" style={{ color: "#1a0408", opacity: 0.6 }}>Dari Tanggal</label>
                  <DatePicker
                    value={dateFrom}
                    onChange={setDateFrom}
                    placeholder="Pilih tanggal"
                    max={dateTo || undefined}
                    className="w-full px-4 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                    style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as CSSProperties}
                  />
                </div>
                <div className="w-full sm:w-56">
                  <label className="block text-xs mb-1.5" style={{ color: "#1a0408", opacity: 0.6 }}>Sampai Tanggal</label>
                  <DatePicker
                    value={dateTo}
                    onChange={setDateTo}
                    placeholder="Pilih tanggal"
                    min={dateFrom || undefined}
                    className="w-full px-4 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                    style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as CSSProperties}
                  />
                </div>
                {hasActiveFilters && (
                  <button
                    onClick={clearFilters}
                    className="flex items-center gap-2 px-4 py-2.5 rounded-lg border"
                    style={{ borderColor: "#e40b18", color: "#e40b18" }}
                  >
                    <X className="w-4 h-4" />
                    Hapus Filter
                  </button>
                )}
              </div>
              <p className="text-sm mt-3" style={{ color: "#1a0408", opacity: 0.55 }}>
                Menampilkan {filteredWithdrawals.length} dari {withdrawals.length} transaksi
              </p>
            </div>
          </div>

          <div className="px-4 pb-8 md:px-8">
            {loadError && (
              <div className="mb-4 px-4 py-3 rounded-lg" style={{ backgroundColor: "#fee2e2" }}>
                <p className="text-sm" style={{ color: "#991b1b" }}>⚠ {loadError}</p>
              </div>
            )}
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] lg:min-w-0">
                <thead style={{ backgroundColor: "#f9fafb", borderBottom: "2px solid #e5e7eb" }}>
                  <tr>
                    <th className="px-5 py-4 text-left" style={{ color: "#000000" }}>ID Penarikan</th>
                    <th className="px-5 py-4 text-left" style={{ color: "#000000" }}>Tanggal & Waktu</th>
                    <th className="px-5 py-4 text-left" style={{ color: "#000000" }}>Kategori</th>
                    <th className="px-5 py-4 text-left" style={{ color: "#000000" }}>Sumber Kas</th>
                    <th className="px-5 py-4 text-center" style={{ color: "#000000" }}>Rincian</th>
                    <th className="px-5 py-4 text-right" style={{ color: "#000000" }}>Total Penarikan</th>
                    <th className="px-5 py-4 text-left" style={{ color: "#000000" }}>Akun Penginput</th>
                  </tr>
                </thead>
                <tbody>
                  {loading ? (
                    <tr>
                      <td colSpan={7} className="px-6 py-16 text-center">
                        <p style={{ color: "#1a0408", opacity: 0.55 }}>Memuat data penarikan tunai...</p>
                      </td>
                    </tr>
                  ) : filteredWithdrawals.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-6 py-16 text-center">
                        <Banknote className="w-10 h-10 mx-auto mb-3" style={{ color: "#1a0408", opacity: 0.25 }} />
                        <p style={{ color: "#1a0408", opacity: 0.55 }}>Tidak ada data penarikan tunai yang sesuai.</p>
                      </td>
                    </tr>
                  ) : (
                    filteredWithdrawals.map((withdrawal) => (
                      <tr
                        key={withdrawal.id}
                        onClick={() => setSelectedWithdrawal(withdrawal)}
                        className="border-b border-gray-200 cursor-pointer hover:bg-gray-50 transition-colors"
                      >
                        <td className="px-5 py-4">
                          <p style={{ color: "#27b446" }}>{withdrawal.noTarik}</p>
                          <p className="text-xs mt-1" style={{ color: "#1a0408", opacity: 0.5 }}>{withdrawal.referensi}</p>
                        </td>
                        <td className="px-5 py-4 whitespace-nowrap" style={{ color: "#1a0408" }}>
                          {fmtWib(withdrawal.tanggal, "dd MMM yyyy, HH.mm")}
                        </td>
                        <td className="px-5 py-4">
                          <span className="px-3 py-1 rounded-full text-sm whitespace-nowrap" style={{ backgroundColor: "rgba(39,180,70,0.1)", color: "#166534" }}>
                            {withdrawal.kategori}
                          </span>
                        </td>
                        <td className="px-5 py-4" style={{ color: "#1a0408" }}>{withdrawal.sumberKas}</td>
                        <td className="px-5 py-4 text-center" style={{ color: "#1a0408" }}>{withdrawal.details.length} nominal</td>
                        <td className="px-5 py-4 text-right whitespace-nowrap text-lg" style={{ color: "#000000" }}>
                          {formatCurrency(withdrawal.total)}
                        </td>
                        <td className="px-5 py-4">
                          <p style={{ color: "#1a0408" }}>{withdrawal.dicatatOleh}</p>
                          <p className="text-xs mt-1" style={{ color: "#1a0408", opacity: 0.5 }}>@{withdrawal.dicatatOlehUsername}</p>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
              </div>
            </div>
          </div>
        </div>
      </div>

      {selectedWithdrawal && (
        <WithdrawalDetailModal withdrawal={selectedWithdrawal} onClose={() => setSelectedWithdrawal(null)} />
      )}

      {showAddModal && (
        <AddWithdrawalModal
          currentUser={{ fullName: user.fullName, username: user.username }}
          onClose={() => setShowAddModal(false)}
          onSaved={() => {
            setShowAddModal(false);
            void load();
          }}
        />
      )}
    </div>
  );
}

interface SummaryCardProps {
  label: string;
  value: string;
  helper: string;
  icon: typeof Banknote;
}

function SummaryCard({ label, value, helper, icon: Icon }: SummaryCardProps) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5 flex items-center gap-4">
      <div className="w-12 h-12 rounded-xl flex items-center justify-center" style={{ backgroundColor: "rgba(39,180,70,0.1)", color: "#27b446" }}>
        <Icon className="w-6 h-6" />
      </div>
      <div>
        <p className="text-sm" style={{ color: "#1a0408", opacity: 0.6 }}>{label}</p>
        <p className="text-xl mt-0.5" style={{ color: "#000000" }}>{value}</p>
        <p className="text-xs mt-0.5" style={{ color: "#1a0408", opacity: 0.45 }}>{helper}</p>
      </div>
    </div>
  );
}

function WithdrawalDetailModal({ withdrawal, onClose }: { withdrawal: TarikTunaiDTO; onClose: () => void }) {
  return (
    <Modal onClose={onClose} className="bg-white rounded-2xl w-full max-w-3xl mx-4 max-h-[90vh] overflow-hidden shadow-2xl">
      <div className="px-6 py-5 border-b border-gray-200 flex items-center justify-between">
        <div>
          <h2 style={{ color: "#000000" }}>Detail Tarik Tunai</h2>
          <p className="mt-1" style={{ color: "#27b446" }}>{withdrawal.noTarik}</p>
        </div>
        <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100" style={{ color: "#1a0408" }} aria-label="Tutup detail tarik tunai">
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="overflow-y-auto max-h-[calc(90vh-150px)] px-6 py-5 space-y-5">
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-gray-200 p-5 sm:grid-cols-2" style={{ backgroundColor: "#f9fafb" }}>
          <DetailField label="Tanggal & Waktu Penarikan" value={fmtWib(withdrawal.tanggal, "dd MMMM yyyy, HH.mm") + " WIB"} />
          <DetailField label="Kategori" value={withdrawal.kategori} />
          <DetailField label="Sumber Kas" value={withdrawal.sumberKas} />
          <DetailField label="Nomor Referensi" value={withdrawal.referensi || "—"} />
        </div>

        <div>
          <h3 className="mb-3" style={{ color: "#000000" }}>Rincian Nominal</h3>
          <div className="rounded-xl border border-gray-200 overflow-hidden">
            <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] lg:min-w-0">
              <thead style={{ backgroundColor: "#f9fafb" }}>
                <tr>
                  <th className="px-4 py-3 text-left" style={{ color: "#000000" }}>Keterangan</th>
                  <th className="px-4 py-3 text-right" style={{ color: "#000000" }}>Nominal</th>
                </tr>
              </thead>
              <tbody>
                {withdrawal.details.map((detail) => (
                  <tr key={detail.id} className="border-t border-gray-200">
                    <td className="px-4 py-3" style={{ color: "#1a0408" }}>{detail.keterangan}</td>
                    <td className="px-4 py-3 text-right" style={{ color: "#000000" }}>{formatCurrency(detail.jumlah)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot style={{ backgroundColor: "rgba(39,180,70,0.06)" }}>
                <tr className="border-t-2 border-gray-200">
                  <td className="px-4 py-4" style={{ color: "#000000" }}>Total Penarikan</td>
                  <td className="px-4 py-4 text-right text-xl" style={{ color: "#27b446" }}>{formatCurrency(withdrawal.total)}</td>
                </tr>
              </tfoot>
            </table>
            </div>
          </div>
        </div>

        <div>
          <p className="text-sm mb-1" style={{ color: "#1a0408", opacity: 0.55 }}>Keterangan Umum</p>
          <p className="rounded-lg border border-gray-200 p-4" style={{ color: "#1a0408" }}>{withdrawal.keterangan}</p>
        </div>

        <div className="rounded-xl border-l-4 p-4" style={{ borderColor: "#27b446", backgroundColor: "rgba(39,180,70,0.05)" }}>
          <div className="flex items-start gap-3">
            <User className="w-5 h-5 mt-0.5" style={{ color: "#27b446" }} />
            <div>
              <p className="text-sm" style={{ color: "#1a0408", opacity: 0.55 }}>Dicatat oleh</p>
              <p className="mt-1" style={{ color: "#000000" }}>{withdrawal.dicatatOleh} · @{withdrawal.dicatatOlehUsername}</p>
              <p className="text-xs mt-1" style={{ color: "#1a0408", opacity: 0.55 }}>
                {fmtWib(withdrawal.createdAt, "dd MMMM yyyy, HH.mm")} WIB
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="px-6 py-4 border-t border-gray-200">
        <button onClick={onClose} className="w-full py-3 rounded-lg border" style={{ borderColor: "#e40b18", color: "#e40b18" }}>
          Tutup
        </button>
      </div>
    </Modal>
  );
}

function DetailField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-sm mb-1" style={{ color: "#1a0408", opacity: 0.55 }}>{label}</p>
      <p style={{ color: "#000000" }}>{value}</p>
    </div>
  );
}

interface DraftDetail {
  id: string;
  amount: string;
  description: string;
}

interface AddWithdrawalModalProps {
  currentUser: { fullName?: string; username?: string };
  onClose: () => void;
  onSaved: () => void;
}

function AddWithdrawalModal({ currentUser, onClose, onSaved }: AddWithdrawalModalProps) {
  const now = new Date();
  const [date, setDate] = useState(fmtWib(now, "yyyy-MM-dd"));
  const [time, setTime] = useState(fmtWib(now, "HH:mm"));
  const [category, setCategory] = useState<TarikTunaiKategori>("Setoran Bank");
  const [cashSource, setCashSource] = useState<TarikTunaiSumberKas>("Kas Utama");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [details, setDetails] = useState<DraftDetail[]>([{ id: "new-1", amount: "", description: "" }]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const total = details.reduce((sum, detail) => sum + (Number(detail.amount) || 0), 0);

  const addDetail = () => {
    setDetails((current) => [...current, { id: `new-${Date.now()}`, amount: "", description: "" }]);
  };

  const removeDetail = (id: string) => {
    if (details.length === 1) return;
    setDetails((current) => current.filter((detail) => detail.id !== id));
  };

  const handleSubmit = async () => {
    if (!date || !time) {
      setError("Tanggal dan waktu penarikan wajib diisi.");
      return;
    }
    if (details.some((detail) => !detail.amount || Number(detail.amount) <= 0 || !detail.description.trim())) {
      setError("Setiap rincian wajib memiliki nominal lebih dari 0 dan keterangan.");
      return;
    }
    if (!notes.trim()) {
      setError("Keterangan umum wajib diisi.");
      return;
    }

    setBusy(true);
    setError("");
    try {
      const input: CreateTarikTunaiInput = {
        tanggal: date,
        waktu: time,
        kategori: category,
        sumberKas: cashSource,
        referensi: reference.trim() || null,
        keterangan: notes.trim(),
        rincian: details.map((detail) => ({
          jumlah: Number(detail.amount),
          keterangan: detail.description.trim(),
        })),
      };
      await createTarikTunai(input);
      onSaved();
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : "Gagal menyimpan pencatatan tarik tunai.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal onClose={onClose} className="bg-white rounded-2xl w-full max-w-4xl mx-4 max-h-[92vh] overflow-hidden shadow-2xl">
      <div className="px-6 py-5 border-b border-gray-200 flex items-center justify-between">
        <div>
          <h2 style={{ color: "#000000" }}>Catat Tarik Tunai</h2>
          <p className="text-sm mt-1" style={{ color: "#1a0408", opacity: 0.55 }}>Tambahkan satu atau beberapa rincian nominal penarikan</p>
        </div>
        <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100" style={{ color: "#1a0408" }} aria-label="Tutup pencatatan tarik tunai">
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="overflow-y-auto max-h-[calc(92vh-170px)] px-6 py-5 space-y-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="block mb-2" style={{ color: "#000000" }}>Tanggal Penarikan <span style={{ color: "#e40b18" }}>*</span></label>
            <DatePicker
              value={date}
              onChange={setDate}
              className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
              style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as CSSProperties}
            />
          </div>
          <div>
            <label className="block mb-2" style={{ color: "#000000" }}>Waktu Penarikan <span style={{ color: "#e40b18" }}>*</span></label>
            <input
              type="time"
              value={time}
              onChange={(event) => setTime(event.target.value)}
              className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
              style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as CSSProperties}
            />
          </div>
          <div>
            <label className="block mb-2" style={{ color: "#000000" }}>Kategori <span style={{ color: "#e40b18" }}>*</span></label>
            <div className="relative">
              <select
                value={category}
                onChange={(event) => setCategory(event.target.value as TarikTunaiKategori)}
                className="w-full appearance-none px-4 py-3 pr-10 rounded-lg border border-gray-300 bg-white focus:outline-none focus:ring-2"
                style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as CSSProperties}
              >
                <option value="Setoran Bank">Setoran Bank</option>
                <option value="Operasional Toko">Operasional Toko</option>
                <option value="Kas Kecil">Kas Kecil</option>
                <option value="Lainnya">Lainnya</option>
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none" style={{ color: "#1a0408", opacity: 0.6 }} />
            </div>
          </div>
          <div>
            <label className="block mb-2" style={{ color: "#000000" }}>Sumber Kas <span style={{ color: "#e40b18" }}>*</span></label>
            <div className="relative">
              <select
                value={cashSource}
                onChange={(event) => setCashSource(event.target.value as TarikTunaiSumberKas)}
                className="w-full appearance-none px-4 py-3 pr-10 rounded-lg border border-gray-300 bg-white focus:outline-none focus:ring-2"
                style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as CSSProperties}
              >
                <option value="Kas Utama">Kas Utama</option>
                <option value="Kasir 01">Kasir 01</option>
                <option value="Kasir 02">Kasir 02</option>
                <option value="Kas Kecil">Kas Kecil</option>
              </select>
              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none" style={{ color: "#1a0408", opacity: 0.6 }} />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className="block mb-2" style={{ color: "#000000" }}>Nomor Referensi</label>
            <input
              value={reference}
              onChange={(event) => setReference(event.target.value)}
              placeholder="Contoh: DEP-BCA-150626 atau OPS-150626-01"
              className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
              style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as CSSProperties}
            />
          </div>
        </div>

        <div className="border-t border-gray-200 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div>
              <h3 style={{ color: "#000000" }}>Rincian Nominal</h3>
              <p className="text-sm mt-1" style={{ color: "#1a0408", opacity: 0.55 }}>Pisahkan nominal berdasarkan kebutuhan atau tujuan penarikan.</p>
            </div>
            <button onClick={addDetail} className="flex items-center gap-2 px-4 py-2 rounded-lg border-2" style={{ borderColor: "#27b446", color: "#27b446" }}>
              <Plus className="w-4 h-4" />
              Tambah Nominal
            </button>
          </div>
          <div className="space-y-3">
            {details.map((detail, index) => (
              <div key={detail.id} className="grid grid-cols-[36px_1fr_44px] gap-3 items-center sm:grid-cols-[44px_1fr_220px_44px]">
                <div className="w-9 h-9 rounded-full flex items-center justify-center text-sm" style={{ backgroundColor: "#f3f4f6", color: "#1a0408" }}>{index + 1}</div>
                <input
                  value={detail.description}
                  onChange={(event) => setDetails((current) => current.map((item) => item.id === detail.id ? { ...item, description: event.target.value } : item))}
                  placeholder="Keterangan nominal"
                  className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                  style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as CSSProperties}
                />
                <div className="relative col-span-3 sm:col-span-1">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2" style={{ color: "#1a0408", opacity: 0.55 }}>Rp</span>
                  <input
                    type="number"
                    min={1}
                    value={detail.amount}
                    onChange={(event) => setDetails((current) => current.map((item) => item.id === detail.id ? { ...item, amount: event.target.value } : item))}
                    placeholder="0"
                    className="w-full pl-11 pr-4 py-3 rounded-lg border border-gray-300 text-right focus:outline-none focus:ring-2"
                    style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as CSSProperties}
                  />
                </div>
                <button
                  onClick={() => removeDetail(detail.id)}
                  disabled={details.length === 1}
                  className="p-3 rounded-lg disabled:opacity-25 hover:bg-red-50 col-start-3 row-start-1 sm:col-start-auto sm:row-start-auto"
                  style={{ color: "#e40b18" }}
                  aria-label={`Hapus nominal ${index + 1}`}
                >
                  <Trash2 className="w-5 h-5" />
                </button>
              </div>
            ))}
          </div>
          <div className="mt-4 rounded-xl px-5 py-4 flex justify-between items-center" style={{ backgroundColor: "rgba(39,180,70,0.07)" }}>
            <span style={{ color: "#000000" }}>Total Penarikan</span>
            <span className="text-2xl" style={{ color: "#27b446" }}>{formatCurrency(total)}</span>
          </div>
        </div>

        <div>
          <label className="block mb-2" style={{ color: "#000000" }}>Keterangan Umum <span style={{ color: "#e40b18" }}>*</span></label>
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={3}
            maxLength={500}
            placeholder="Jelaskan tujuan penarikan dan informasi pendukung lainnya"
            className="w-full px-4 py-3 rounded-lg border border-gray-300 resize-none focus:outline-none focus:ring-2"
            style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as CSSProperties}
          />
        </div>

        <div className="rounded-xl p-4 flex items-start gap-3" style={{ backgroundColor: "#f9fafb" }}>
          <User className="w-5 h-5 mt-0.5" style={{ color: "#27b446" }} />
          <div>
            <p className="text-sm" style={{ color: "#1a0408", opacity: 0.55 }}>Akun penginput otomatis tercatat</p>
            <p className="mt-1" style={{ color: "#000000" }}>
              {currentUser.fullName || "Administrator"} · @{currentUser.username || "admin"}
            </p>
          </div>
        </div>

        {error && (
          <div className="rounded-lg px-4 py-3 text-sm" style={{ backgroundColor: "#fee2e2", color: "#991b1b" }}>{error}</div>
        )}
      </div>

      <div className="px-6 py-5 border-t border-gray-200 flex flex-wrap gap-3">
        <button onClick={onClose} className="flex-1 py-3 rounded-lg border" style={{ borderColor: "#e40b18", color: "#e40b18" }}>
          Batal
        </button>
        <button onClick={handleSubmit} disabled={busy} className="flex-1 py-3 rounded-lg text-white hover:opacity-90 disabled:opacity-60" style={{ backgroundColor: "#27b446" }}>
          Simpan Pencatatan
        </button>
      </div>
    </Modal>
  );
}

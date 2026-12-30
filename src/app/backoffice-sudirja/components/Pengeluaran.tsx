"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import AdminSidebar from "./AdminSidebar";
import DatePicker from "./DatePicker";
import Modal from "./Modal";
import { ApiClientError } from "@/lib/api-client";
import { createPengeluaran, listPengeluaran } from "@/lib/pengeluaran-api";
import type { PengeluaranDTO } from "@/lib/pengeluaran-types";
import { fmtWib } from "@/lib/date-utils";
import {
  AlertTriangle,
  ArrowDownRight,
  CalendarDays,
  CheckCircle2,
  Eye,
  Plus,
  ReceiptText,
  Search,
  WalletCards,
  X,
} from "lucide-react";

const formatCurrency = (amount: number) => `Rp ${amount.toLocaleString("id-ID")}`;

/** Pesan validasi — satu sumber kebenaran dengan `validatePengeluaran` (server). */
const PESAN_KETERANGAN_KOSONG = "Keterangan pengeluaran wajib diisi";
const PESAN_TANGGAL_INVALID = "Tanggal pengeluaran tidak valid";
const PESAN_NOMINAL_INVALID = "Nominal harus berupa rupiah bulat lebih dari 0";

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

/** Transaksi pada bulan berjalan (WIB) — rumus kartu "Bulan Ini". */
function bulanIni(items: PengeluaranDTO[], now: Date): PengeluaranDTO[] {
  const prefix = new Date(now.getTime() + WIB_OFFSET_MS).toISOString().slice(0, 7);
  return items.filter((item) => item.tanggal.slice(0, 7) === prefix);
}

export default function Pengeluaran() {
  const [records, setRecords] = useState<PengeluaranDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState<PengeluaranDTO | null>(null);

  const loadData = useCallback(async () => {
    try {
      const result = await listPengeluaran();
      setRecords(result.items);
      setLoadError("");
    } catch (err) {
      setLoadError(err instanceof ApiClientError ? err.message : "Gagal memuat Pengeluaran");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    // Pemuatan awal: lewat callback promise agar tidak ada setState sinkron di effect.
    void Promise.resolve().then(loadData);
  }, [loadData]);

  const filteredRecords = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return records;
    return records.filter(
      (record) =>
        record.noPengeluaran.toLowerCase().includes(query) ||
        record.keterangan.toLowerCase().includes(query) ||
        (record.catatan ?? "").toLowerCase().includes(query),
    );
  }, [records, searchQuery]);

  const currentMonthRecords = bulanIni(records, new Date());
  const currentMonthTotal = currentMonthRecords.reduce((sum, record) => sum + record.jumlah, 0);
  const allTimeTotal = records.reduce((sum, record) => sum + record.jumlah, 0);

  return (
    <div className="flex h-screen flex-col md:flex-row bg-[#fcfaff]">
      <AdminSidebar activePage="pengeluaran" />

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="border-b border-gray-200 bg-white px-4 py-6 md:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-black">Pengeluaran</h1>
              <p className="mt-1 text-[#1a0408]/60">
                Catat pengeluaran pribadi toko dengan cepat dan rapi
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="flex items-center gap-2 rounded-lg bg-[#27b446] px-6 py-3 font-medium text-white transition-opacity hover:opacity-90"
            >
              <Plus className="h-5 w-5" />
              Tambah Pengeluaran
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-auto px-4 py-6 md:px-8">
          <section className="mb-6 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <SummaryCard
              label="Bulan Ini"
              value={formatCurrency(currentMonthTotal)}
              description={`${currentMonthRecords.length} transaksi`}
              icon={<CalendarDays className="h-6 w-6" />}
            />
            <SummaryCard
              label="Total Transaksi"
              value={records.length.toLocaleString("id-ID")}
              description="Seluruh transaksi tercatat"
              icon={<ReceiptText className="h-6 w-6" />}
            />
            <SummaryCard
              label="Total Pengeluaran"
              value={formatCurrency(allTimeTotal)}
              description="Sepanjang waktu"
              icon={<ArrowDownRight className="h-6 w-6" />}
            />
          </section>

          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-6 py-4">
              <div>
                <h2 className="text-black">Riwayat Pengeluaran</h2>
                <p className="mt-1 text-sm text-[#1a0408]/55">
                  Semua transaksi otomatis masuk ke Laporan
                </p>
              </div>
              <div className="relative w-full sm:w-96">
                <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-[#1a0408]/40" />
                <input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Cari nomor atau keterangan..."
                  className="w-full rounded-lg border border-gray-300 py-2.5 pl-10 pr-4 text-[#1a0408] outline-none focus:border-[#27b446] focus:ring-2 focus:ring-[#27b446]/20"
                />
              </div>
            </div>

            {loadError && (
              <div className="m-6 flex items-start gap-3 rounded-lg bg-red-50 p-4 text-[#991b1b]">
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
                <div>
                  <p>{loadError}</p>
                  <button
                    type="button"
                    onClick={() => { setLoading(true); void loadData(); }}
                    className="mt-2 text-sm underline"
                  >
                    Coba lagi
                  </button>
                </div>
              </div>
            )}

            <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] lg:min-w-0">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-6 py-4 text-left text-black">Nomor</th>
                  <th className="px-6 py-4 text-left text-black">Tanggal</th>
                  <th className="px-6 py-4 text-left text-black">Keterangan</th>
                  <th className="px-6 py-4 text-right text-black">Nominal</th>
                  <th className="px-6 py-4 text-center text-black">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-14 text-center text-[#1a0408]/50">
                      Memuat data...
                    </td>
                  </tr>
                ) : filteredRecords.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-6 py-14 text-center">
                      <WalletCards className="mx-auto mb-3 h-10 w-10 text-[#1a0408]/20" />
                      <p className="text-[#1a0408]/55">
                        {searchQuery
                          ? "Tidak ada transaksi yang sesuai pencarian"
                          : "Belum ada pengeluaran"}
                      </p>
                    </td>
                  </tr>
                ) : (
                  filteredRecords.map((record) => (
                    <tr key={record.id} className="border-t border-gray-200 hover:bg-gray-50">
                      <td className="px-6 py-4 font-medium text-[#27b446]">
                        {record.noPengeluaran}
                      </td>
                      <td className="px-6 py-4 text-[#1a0408]">
                        {fmtWib(record.tanggal, "dd MMM yyyy")}
                      </td>
                      <td className="max-w-lg px-6 py-4 text-[#1a0408]">
                        <p className="truncate font-medium">{record.keterangan}</p>
                        {record.catatan && <p className="mt-1 truncate text-sm text-[#1a0408]/50">{record.catatan}</p>}
                      </td>
                      <td className="px-6 py-4 text-right font-medium text-[#e40b18]">
                        {formatCurrency(record.jumlah)}
                      </td>
                      <td className="px-6 py-4 text-center">
                        <button
                          type="button"
                          title="Lihat detail"
                          onClick={() => setSelectedRecord(record)}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#27b446] text-[#27b446] transition-colors hover:bg-green-50"
                        >
                          <Eye className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
            </div>
          </section>
        </div>
      </main>

      {showCreateModal && (
        <CreateExpenseModal
          onClose={() => setShowCreateModal(false)}
          onCreated={async () => {
            setShowCreateModal(false);
            await loadData();
          }}
        />
      )}
      {selectedRecord && (
        <ExpenseDetailModal record={selectedRecord} onClose={() => setSelectedRecord(null)} />
      )}
    </div>
  );
}

function SummaryCard({
  label,
  value,
  description,
  icon,
}: {
  label: string;
  value: string;
  description: string;
  icon: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-gray-200 bg-white p-5">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm text-[#1a0408]/55">{label}</p>
          <p className="mt-2 text-2xl font-semibold text-black">{value}</p>
          <p className="mt-1 text-sm text-[#1a0408]/50">{description}</p>
        </div>
        <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#27b446]/10 text-[#27b446]">
          {icon}
        </div>
      </div>
    </div>
  );
}

function CreateExpenseModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [transactionNumber, setTransactionNumber] = useState("");

  const parsedAmount = Number(amount);

  const handleSubmit = async () => {
    setError("");
    if (!date || Number.isNaN(new Date(date).getTime())) return setError(PESAN_TANGGAL_INVALID);
    if (!description.trim()) return setError(PESAN_KETERANGAN_KOSONG);
    if (!Number.isInteger(parsedAmount) || parsedAmount <= 0) {
      return setError(PESAN_NOMINAL_INVALID);
    }

    setSaving(true);
    try {
      const created = await createPengeluaran({
        tanggal: date,
        keterangan: description,
        jumlah: parsedAmount,
        catatan: notes || null,
      });
      setTransactionNumber(created.noPengeluaran);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Gagal menyimpan Pengeluaran");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      onClose={saving ? () => undefined : onClose}
      className="mx-4 w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-gray-200 px-6 py-5">
        <div>
          <h2 className="text-black">{transactionNumber ? "Pengeluaran Tercatat" : "Tambah Pengeluaran"}</h2>
          <p className="mt-1 text-sm text-[#1a0408]/60">
            {transactionNumber ? transactionNumber : "Isi keterangan dan nominal pengeluaran"}
          </p>
        </div>
        <button type="button" onClick={onClose} disabled={saving} className="rounded-lg p-2 hover:bg-gray-100">
          <X className="h-5 w-5" />
        </button>
      </div>

      {transactionNumber ? (
        <div className="px-6 py-10 text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-[#27b446]/10">
            <CheckCircle2 className="h-9 w-9 text-[#27b446]" />
          </div>
          <h3 className="text-xl font-semibold text-black">Berhasil disimpan</h3>
          <p className="mt-2 text-[#1a0408]/60">Transaksi otomatis tersedia di menu Laporan.</p>
          <div className="mt-6 rounded-xl bg-[#fcfaff] p-4">
            <p className="text-sm text-[#1a0408]/55">{description}</p>
            <p className="mt-1 text-2xl font-semibold text-[#e40b18]">{formatCurrency(parsedAmount)}</p>
          </div>
          <button
            type="button"
            onClick={() => void onCreated()}
            className="mt-6 w-full rounded-lg bg-[#27b446] py-3 font-medium text-white"
          >
            Selesai
          </button>
        </div>
      ) : (
        <>
          <div className="space-y-5 px-6 py-5">
            <div>
              <label className="mb-2 block font-medium text-black">Tanggal</label>
              <DatePicker
                value={date}
                onChange={setDate}
                className="w-full rounded-lg border border-gray-300 px-4 py-3 text-[#1a0408] outline-none focus:border-[#27b446] focus:ring-2 focus:ring-[#27b446]/20"
              />
            </div>
            <div>
              <label className="mb-2 block font-medium text-black">Keterangan</label>
              <input
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                maxLength={200}
                placeholder="Contoh: Keperluan keluarga pemilik"
                className="w-full rounded-lg border border-gray-300 px-4 py-3 text-[#1a0408] outline-none focus:border-[#27b446] focus:ring-2 focus:ring-[#27b446]/20"
              />
            </div>
            <div>
              <label className="mb-2 block font-medium text-black">Nominal</label>
              <div className="relative">
                <span className="absolute left-4 top-1/2 -translate-y-1/2 font-medium text-[#1a0408]/55">Rp</span>
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  placeholder="0"
                  className="w-full rounded-lg border border-gray-300 py-3 pl-12 pr-4 text-lg font-semibold text-[#1a0408] outline-none focus:border-[#27b446] focus:ring-2 focus:ring-[#27b446]/20"
                />
              </div>
            </div>
            <div>
              <label className="mb-2 block font-medium text-black">Catatan <span className="font-normal text-[#1a0408]/45">(Opsional)</span></label>
              <textarea
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                maxLength={500}
                rows={3}
                placeholder="Tambahkan informasi pendukung..."
                className="w-full resize-none rounded-lg border border-gray-300 px-4 py-3 text-[#1a0408] outline-none focus:border-[#27b446] focus:ring-2 focus:ring-[#27b446]/20"
              />
            </div>
            {error && (
              <div className="flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-[#991b1b]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <p>{error}</p>
              </div>
            )}
          </div>
          <div className="flex flex-wrap gap-3 border-t border-gray-200 px-6 py-5">
            <button type="button" onClick={onClose} disabled={saving} className="flex-1 rounded-lg border border-[#e40b18] py-3 font-medium text-[#e40b18]">
              Batal
            </button>
            <button type="button" onClick={() => void handleSubmit()} disabled={saving} className="flex-1 rounded-lg bg-[#27b446] py-3 font-medium text-white disabled:opacity-50">
              {saving ? "Menyimpan..." : "Simpan Pengeluaran"}
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}

function ExpenseDetailModal({
  record,
  onClose,
}: {
  record: PengeluaranDTO;
  onClose: () => void;
}) {
  return (
    <Modal onClose={onClose} className="mx-4 w-full max-w-xl overflow-hidden rounded-2xl bg-white shadow-2xl">
      <div className="flex items-center justify-between border-b border-gray-200 px-6 py-5">
        <div>
          <h2 className="text-black">Detail Pengeluaran</h2>
          <p className="mt-1 text-sm text-[#27b446]">{record.noPengeluaran}</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg p-2 hover:bg-gray-100">
          <X className="h-5 w-5" />
        </button>
      </div>
      <div className="space-y-5 px-6 py-5">
        <div className="grid grid-cols-1 gap-4 rounded-xl bg-[#fcfaff] p-4 sm:grid-cols-2">
          <Info label="Tanggal" value={fmtWib(record.tanggal, "dd MMMM yyyy")} />
          <Info label="Nominal" value={formatCurrency(record.jumlah)} accent />
        </div>
        <Info label="Keterangan" value={record.keterangan} />
        {record.catatan && <Info label="Catatan" value={record.catatan} />}
      </div>
      <div className="border-t border-gray-200 px-6 py-5">
        <button type="button" onClick={onClose} className="w-full rounded-lg border border-[#e40b18] py-3 font-medium text-[#e40b18]">
          Tutup
        </button>
      </div>
    </Modal>
  );
}

function Info({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div>
      <p className="text-sm text-[#1a0408]/50">{label}</p>
      <p className={`mt-1 font-medium ${accent ? "text-[#e40b18]" : "text-black"}`}>{value}</p>
    </div>
  );
}

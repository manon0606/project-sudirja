"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { format } from "date-fns";
import AdminSidebar from "./AdminSidebar";
import DatePicker from "./DatePicker";
import Modal from "./Modal";
import { ApiClientError } from "@/lib/api-client";
import { createModalAwal, deleteModalAwal, listModalAwal } from "@/lib/modal-awal-api";
import type { ModalAwalDTO } from "@/lib/modal-awal-types";
import { fmtWib } from "@/lib/date-utils";
import {
  AlertTriangle,
  Landmark,
  Plus,
  Search,
  Trash2,
  Wallet,
  X,
} from "lucide-react";

const formatCurrency = (amount: number) => `Rp ${amount.toLocaleString("id-ID")}`;

/** Pesan validasi — satu sumber kebenaran dengan `validateModalAwal` (server). */
const PESAN_TANGGAL_INVALID = "Tanggal modal wajib diisi dan valid.";
const PESAN_JUMLAH_INVALID = "Jumlah modal harus lebih dari Rp 0.";
const PESAN_KETERANGAN_PANJANG = "Keterangan maksimal 255 karakter.";

const KETERANGAN_MAX = 255;

export default function ModalAwal() {
  const [records, setRecords] = useState<ModalAwalDTO[]>([]);
  const [totalModalAwal, setTotalModalAwal] = useState(0);
  const [jumlahEntri, setJumlahEntri] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [deletingRecord, setDeletingRecord] = useState<ModalAwalDTO | null>(null);

  const loadData = useCallback(async () => {
    try {
      const result = await listModalAwal();
      setRecords(result.items);
      setTotalModalAwal(result.totalModalAwal);
      setJumlahEntri(result.jumlahEntri);
      setLoadError("");
    } catch (err) {
      setLoadError(err instanceof ApiClientError ? err.message : "Gagal memuat modal awal");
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
        (record.keterangan ?? "").toLowerCase().includes(query) ||
        record.dicatatOleh.toLowerCase().includes(query) ||
        record.dicatatOlehUsername.toLowerCase().includes(query),
    );
  }, [records, searchQuery]);

  return (
    <div className="flex h-screen flex-col md:flex-row bg-[#fcfaff]">
      <AdminSidebar activePage="modal-awal" />

      <main className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="border-b border-gray-200 bg-white px-4 py-6 md:px-8">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-black">Modal Awal</h1>
              <p className="mt-1 text-[#1a0408]/60">
                Catat setoran modal toko untuk memantau aset usaha
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="flex items-center gap-2 rounded-lg bg-[#27b446] px-6 py-3 font-medium text-white transition-opacity hover:opacity-90"
            >
              <Plus className="h-5 w-5" />
              Tambah Modal Awal
            </button>
          </div>
        </header>

        <div className="flex-1 overflow-auto px-4 py-6 md:px-8">
          <section className="mb-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SummaryCard
              label="Total Modal Awal"
              value={formatCurrency(totalModalAwal)}
              description="Akumulasi seluruh setoran modal"
              icon={<Landmark className="h-6 w-6" />}
            />
            <SummaryCard
              label="Jumlah Entri"
              value={jumlahEntri.toLocaleString("id-ID")}
              description="Catatan modal tercatat"
              icon={<Wallet className="h-6 w-6" />}
            />
          </section>

          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-6 py-4">
              <div>
                <h2 className="text-black">Riwayat Modal Awal</h2>
                <p className="mt-1 text-sm text-[#1a0408]/55">
                  Seluruh entri dihitung sebagai modal toko pada laporan aset
                </p>
              </div>
              <div className="relative w-full sm:w-96">
                <Search className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-[#1a0408]/40" />
                <input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Cari keterangan atau pencatat..."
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
                    <th className="px-6 py-4 text-left text-black">Tanggal</th>
                    <th className="px-6 py-4 text-left text-black">Keterangan</th>
                    <th className="px-6 py-4 text-right text-black">Jumlah</th>
                    <th className="px-6 py-4 text-left text-black">Dicatat oleh</th>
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
                        <Landmark className="mx-auto mb-3 h-10 w-10 text-[#1a0408]/20" />
                        <p className="text-[#1a0408]/55">
                          {searchQuery
                            ? "Tidak ada catatan modal awal yang sesuai pencarian"
                            : "Belum ada catatan modal awal"}
                        </p>
                      </td>
                    </tr>
                  ) : (
                    filteredRecords.map((record) => (
                      <tr key={record.id} className="border-t border-gray-200 hover:bg-gray-50">
                        <td className="px-6 py-4 font-medium text-[#27b446]">
                          {fmtWib(record.tanggal, "dd MMM yyyy")}
                        </td>
                        <td className="max-w-md px-6 py-4 text-[#1a0408]">
                          {record.keterangan ? (
                            <p className="truncate">{record.keterangan}</p>
                          ) : (
                            <span className="text-[#1a0408]/45">—</span>
                          )}
                        </td>
                        <td className="px-6 py-4 text-right font-medium text-[#166534]">
                          {formatCurrency(record.jumlah)}
                        </td>
                        <td className="px-6 py-4 text-[#1a0408]">
                          <p>{record.dicatatOleh}</p>
                          <p className="text-sm text-[#1a0408]/50">@{record.dicatatOlehUsername}</p>
                        </td>
                        <td className="px-6 py-4 text-center">
                          <button
                            type="button"
                            title="Hapus catatan"
                            onClick={() => setDeletingRecord(record)}
                            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[#e40b18] text-[#e40b18] transition-colors hover:bg-red-50"
                          >
                            <Trash2 className="h-4 w-4" />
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
        <CreateModalAwalModal
          onClose={() => setShowCreateModal(false)}
          onSaved={async () => {
            setShowCreateModal(false);
            await loadData();
          }}
        />
      )}
      {deletingRecord && (
        <DeleteConfirmModal
          title="Hapus Catatan Modal Awal?"
          message="Catatan modal ini akan dihapus permanen dan memengaruhi laporan aset."
          target={deletingRecord}
          onClose={() => setDeletingRecord(null)}
          onConfirm={async () => {
            setDeletingRecord(null);
            await loadData();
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
          <p className="mt-2 text-2xl font-semibold text-[#27b446]">{value}</p>
          <p className="mt-1 text-sm text-[#1a0408]/50">{description}</p>
        </div>
        <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#27b446]/10 text-[#27b446]">
          {icon}
        </div>
      </div>
    </div>
  );
}

function CreateModalAwalModal({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [date, setDate] = useState(format(new Date(), "yyyy-MM-dd"));
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const parsedAmount = Number(amount);

  const handleSubmit = async () => {
    setError("");
    if (!date || Number.isNaN(new Date(date).getTime())) return setError(PESAN_TANGGAL_INVALID);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) return setError(PESAN_JUMLAH_INVALID);
    if (notes.trim().length > KETERANGAN_MAX) return setError(PESAN_KETERANGAN_PANJANG);

    setSaving(true);
    try {
      await createModalAwal({ tanggal: date, jumlah: parsedAmount, keterangan: notes.trim() || null });
      await onSaved();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Gagal menyimpan modal awal");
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
          <h2 className="text-black">Tambah Modal Awal</h2>
          <p className="mt-1 text-sm text-[#1a0408]/60">Catat setoran modal toko</p>
        </div>
        <button type="button" onClick={onClose} disabled={saving} className="rounded-lg p-2 hover:bg-gray-100" aria-label="Tutup form modal awal">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="space-y-5 px-6 py-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-2 block font-medium text-black">Tanggal <span style={{ color: "#e40b18" }}>*</span></label>
            <DatePicker
              value={date}
              onChange={setDate}
              className="w-full rounded-lg border border-gray-300 px-4 py-3 text-[#1a0408] outline-none focus:border-[#27b446] focus:ring-2 focus:ring-[#27b446]/20"
            />
          </div>
          <div>
            <label className="mb-2 block font-medium text-black">Jumlah <span style={{ color: "#e40b18" }}>*</span></label>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 font-medium text-[#1a0408]/55">Rp</span>
              <input
                type="number"
                min={0.01}
                step={0.01}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                placeholder="0"
                className="w-full rounded-lg border border-gray-300 py-3 pl-12 pr-4 text-lg font-semibold text-[#1a0408] outline-none focus:border-[#27b446] focus:ring-2 focus:ring-[#27b446]/20"
              />
            </div>
          </div>
        </div>
        <div>
          <label className="mb-2 block font-medium text-black">
            Keterangan <span className="font-normal text-[#1a0408]/45">(Opsional)</span>
          </label>
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            maxLength={KETERANGAN_MAX}
            rows={3}
            placeholder="Contoh: Setoran modal awal pembukaan toko"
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
          {saving ? "Menyimpan..." : "Simpan Modal"}
        </button>
      </div>
    </Modal>
  );
}

// Konfirmasi hapus catatan modal awal.
interface DeleteConfirmModalProps {
  title: string;
  message: string;
  target: ModalAwalDTO;
  onClose: () => void;
  onConfirm: () => Promise<void>;
}

function DeleteConfirmModal({ title, message, target, onClose, onConfirm }: DeleteConfirmModalProps) {
  const [error, setError] = useState("");
  const [deleting, setDeleting] = useState(false);

  const handleConfirm = async () => {
    setDeleting(true);
    setError("");
    try {
      await deleteModalAwal(target.id);
      await onConfirm();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Gagal menghapus catatan modal awal.");
    } finally {
      setDeleting(false);
    }
  };

  return (
    <Modal onClose={deleting ? () => undefined : onClose} className="mx-4 w-full max-w-md rounded-2xl bg-white shadow-2xl">
      <div className="border-b border-gray-200 px-6 py-4">
        <h2 className="text-black">{title}</h2>
      </div>
      <div className="px-6 py-6">
        {error && (
          <div className="mb-3 flex items-start gap-2 rounded-lg bg-red-50 p-3 text-sm text-[#991b1b]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <p>{error}</p>
          </div>
        )}
        <p className="text-[#1a0408]">{message}</p>
      </div>
      <div className="flex flex-wrap gap-3 border-t border-gray-200 px-6 py-4">
        <button
          type="button"
          onClick={onClose}
          disabled={deleting}
          className="flex-1 rounded-lg border border-[#e40b18] py-3 font-medium text-[#e40b18] transition-colors hover:bg-red-50 disabled:opacity-60"
        >
          Batal
        </button>
        <button
          type="button"
          onClick={() => void handleConfirm()}
          disabled={deleting}
          className="flex-1 rounded-lg bg-[#e40b18] py-3 font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-60"
        >
          {deleting ? "Menghapus..." : "Hapus"}
        </button>
      </div>
    </Modal>
  );
}

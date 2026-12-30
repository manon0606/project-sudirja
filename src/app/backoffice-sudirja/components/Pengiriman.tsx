"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowRightLeft,
  Calendar,
  CheckCircle2,
  ChevronDown,
  CircleDollarSign,
  CreditCard,
  MapPin,
  Package,
  Phone,
  Search,
  Truck,
  User,
  X,
} from "lucide-react";
import AdminSidebar from "./AdminSidebar";
import Modal from "./Modal";
import DatePicker from "./DatePicker";
import { ApiClientError } from "@/lib/api-client";
import { listPengiriman, updatePengiriman } from "@/lib/pengiriman-api";
import { listKurir } from "@/lib/pesanan-api";
import { fmtWib } from "@/lib/date-utils";
import type {
  PengirimanDTO,
  PengirimanStatus,
  UpdatePengirimanInput,
} from "@/lib/pengiriman-types";
import type { KurirDTO } from "@/lib/pesanan-types";

type StatusFilter = "Aktif" | PengirimanStatus;

function getStatusStyle(status: PengirimanStatus) {
  if (status === "Terkirim") return { backgroundColor: "#dcfce7", color: "#166534" };
  if (status === "Dalam Perjalanan") return { backgroundColor: "#dbeafe", color: "#1e40af" };
  return { backgroundColor: "#fef3c7", color: "#92400e" };
}

function formatCurrency(value: number) {
  return `Rp ${value.toLocaleString("id-ID")}`;
}

// ---------------------------------------------------------------------------
// Halaman utama Pengiriman
// ---------------------------------------------------------------------------

export default function Pengiriman() {
  const [deliveries, setDeliveries] = useState<PengirimanDTO[]>([]);
  const [kurirList, setKurirList] = useState<KurirDTO[]>([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("Aktif");
  const [dateFilter, setDateFilter] = useState("");
  const [selectedDelivery, setSelectedDelivery] = useState<PengirimanDTO | null>(null);
  const [reassigningDelivery, setReassigningDelivery] = useState<PengirimanDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await listPengiriman();
      setDeliveries(result.items);
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : "Gagal memuat data pengiriman.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  // Kurir aktif utk modal Alihkan Kurir.
  useEffect(() => {
    listKurir().then(setKurirList).catch(() => setKurirList([]));
  }, []);

  const filteredDeliveries = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    return deliveries.filter((delivery) => {
      const matchesQuery = !query || [
        delivery.noPengiriman,
        delivery.noPesanan,
        delivery.penerimaNama,
        delivery.kurir?.fullName ?? "",
        delivery.area ?? "",
      ].some((value) => value.toLowerCase().includes(query));
      const matchesStatus = statusFilter === "Aktif"
        ? delivery.status !== "Terkirim"
        : delivery.status === statusFilter;
      const matchesDate = !dateFilter || fmtWib(delivery.jadwalKirim, "yyyy-MM-dd") === dateFilter;
      return matchesQuery && matchesStatus && matchesDate;
    });
  }, [dateFilter, deliveries, searchQuery, statusFilter]);

  const activeCount = deliveries.filter((delivery) => delivery.status !== "Terkirim").length;
  const onTheWayCount = deliveries.filter((delivery) => delivery.status === "Dalam Perjalanan").length;
  const completedCount = deliveries.filter((delivery) => delivery.status === "Terkirim").length;
  const codToCollect = deliveries
    .filter((delivery) => delivery.statusPembayaran === "Tagih di Tempat" && delivery.status !== "Terkirim")
    .reduce((total, delivery) => total + delivery.orderTotal + delivery.ongkir, 0);

  const clearFilters = () => {
    setSearchQuery("");
    setStatusFilter("Aktif");
    setDateFilter("");
  };

  /** Jalankan aksi pengiriman → null bila sukses, pesan error bila gagal. */
  const jalankanAksi = async (
    delivery: PengirimanDTO,
    input: UpdatePengirimanInput,
  ): Promise<string | null> => {
    setBusy(true);
    try {
      const updated = await updatePengiriman(delivery.id, input);
      setDeliveries((current) => current.map((item) => (item.id === updated.id ? updated : item)));
      setSelectedDelivery((current) => (current && current.id === updated.id ? updated : current));
      setReassigningDelivery((current) => (current && current.id === updated.id ? updated : current));
      return null;
    } catch (e) {
      return e instanceof ApiClientError ? e.message : "Gagal memproses pengiriman.";
    } finally {
      setBusy(false);
    }
  };

  const handleStartDelivery = async (delivery: PengirimanDTO) => {
    const err = await jalankanAksi(delivery, { aksi: "kirim" });
    setActionError(err ?? "");
  };

  const handleComplete = async (delivery: PengirimanDTO) => {
    const err = await jalankanAksi(delivery, { aksi: "selesai" });
    setActionError(err ?? "");
  };

  const handleReassign = async (delivery: PengirimanDTO, courierId: string, reason: string): Promise<string | null> => {
    const err = await jalankanAksi(delivery, { aksi: "alih-kurir", kurirId: Number(courierId), alasan: reason });
    if (!err) setReassigningDelivery(null);
    return err;
  };

  const closeDetail = () => {
    setSelectedDelivery(null);
    setActionError("");
  };

  const hasActiveFilters = searchQuery || statusFilter !== "Aktif" || dateFilter;

  return (
    <div className="flex h-screen flex-col md:flex-row" style={{ backgroundColor: "#fcfaff" }}>
      <AdminSidebar activePage="pengiriman" />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <div className="border-b border-gray-200 bg-white px-4 py-6 md:px-8">
          <div>
            <h1 style={{ color: "#000000" }}>Pengiriman</h1>
            <p className="mt-1" style={{ color: "#1a0408", opacity: 0.6 }}>
              Pantau penugasan kurir, status perjalanan, dan penyelesaian pesanan
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 px-4 pt-6 sm:grid-cols-2 md:px-8 lg:grid-cols-4">
          <SummaryCard icon={Package} label="Harus Dikirim" value={activeCount.toString()} helper="Pesanan aktif" color="#27b446" />
          <SummaryCard icon={Truck} label="Dalam Perjalanan" value={onTheWayCount.toString()} helper="Sedang diantar kurir" color="#2563eb" />
          <SummaryCard icon={CheckCircle2} label="Pengiriman Terkirim" value={completedCount.toString()} helper="Sudah diterima pelanggan" color="#16a34a" />
          <SummaryCard icon={CircleDollarSign} label="COD Perlu Ditagih" value={formatCurrency(codToCollect)} helper="Termasuk biaya kirim" color="#e40b18" />
        </div>

        <div className="px-4 py-5 md:px-8">
          <div className="bg-white rounded-xl border border-gray-200 p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5" style={{ color: "#1a0408", opacity: 0.4 }} />
                <input
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Cari ID pengiriman, pesanan, penerima, kurir, atau area..."
                  className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                  style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as React.CSSProperties}
                />
              </div>
              <div className="relative">
                <select
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
                  className="appearance-none min-w-48 pl-4 pr-10 py-2.5 rounded-lg border border-gray-300 bg-white focus:outline-none focus:ring-2"
                  style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as React.CSSProperties}
                >
                  <option value="Aktif">Semua Pengiriman Aktif</option>
                  <option value="Siap Dikirim">Siap Dikirim</option>
                  <option value="Dalam Perjalanan">Dalam Perjalanan</option>
                  <option value="Terkirim">Terkirim</option>
                </select>
                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none" style={{ color: "#1a0408", opacity: 0.6 }} />
              </div>
              <div className="w-full sm:w-56">
                <DatePicker
                  value={dateFilter}
                  onChange={setDateFilter}
                  placeholder="Tanggal pengiriman"
                  className="w-full px-4 py-2.5 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                  style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as React.CSSProperties}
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
            <p className="mt-3 text-sm" style={{ color: "#1a0408", opacity: 0.6 }}>
              Menampilkan {filteredDeliveries.length} dari {deliveries.length} pengiriman
            </p>
          </div>
        </div>

        <div className="flex-1 overflow-auto px-4 pb-8 md:px-8">
          {error && (
            <div className="mb-4 px-4 py-3 rounded-lg text-sm" style={{ backgroundColor: "#fee2e2", color: "#991b1b" }}>
              {error}
            </div>
          )}
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] lg:min-w-0">
              <thead style={{ backgroundColor: "#f9fafb", borderBottom: "2px solid #e5e7eb" }}>
                <tr>
                  <th className="px-5 py-4 text-left" style={{ color: "#000000" }}>ID Pengiriman</th>
                  <th className="px-5 py-4 text-left" style={{ color: "#000000" }}>Jadwal</th>
                  <th className="px-5 py-4 text-left" style={{ color: "#000000" }}>Penerima</th>
                  <th className="px-5 py-4 text-left" style={{ color: "#000000" }}>Kurir</th>
                  <th className="px-5 py-4 text-left" style={{ color: "#000000" }}>Area</th>
                  <th className="px-5 py-4 text-left" style={{ color: "#000000" }}>Pembayaran</th>
                  <th className="px-5 py-4 text-right" style={{ color: "#000000" }}>Total Pesanan</th>
                  <th className="px-5 py-4 text-center" style={{ color: "#000000" }}>Status</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={8} className="px-6 py-16 text-center">
                      <p style={{ color: "#1a0408", opacity: 0.55 }}>Memuat data pengiriman…</p>
                    </td>
                  </tr>
                ) : filteredDeliveries.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-6 py-16 text-center">
                      <Truck className="w-10 h-10 mx-auto mb-3" style={{ color: "#1a0408", opacity: 0.25 }} />
                      <p style={{ color: "#1a0408", opacity: 0.55 }}>Tidak ada pengiriman yang sesuai dengan filter.</p>
                    </td>
                  </tr>
                ) : (
                  filteredDeliveries.map((delivery) => (
                    <tr
                      key={delivery.id}
                      onClick={() => {
                        setActionError("");
                        setSelectedDelivery(delivery);
                      }}
                      className="border-b border-gray-200 cursor-pointer transition-colors hover:bg-gray-50"
                    >
                      <td className="px-5 py-4">
                        <p style={{ color: "#27b446" }}>{delivery.noPengiriman}</p>
                        <p className="text-xs mt-1" style={{ color: "#1a0408", opacity: 0.55 }}>{delivery.noPesanan}</p>
                      </td>
                      <td className="px-5 py-4 whitespace-nowrap">
                        <p style={{ color: "#1a0408" }}>{fmtWib(delivery.jadwalKirim, "dd MMM yyyy")}</p>
                        <p className="text-xs mt-1" style={{ color: "#1a0408", opacity: 0.55 }}>
                          {fmtWib(delivery.jadwalKirim, "HH.mm")} WIB
                        </p>
                      </td>
                      <td className="px-5 py-4">
                        <p style={{ color: "#1a0408" }}>{delivery.penerimaNama}</p>
                        <p className="text-xs mt-1" style={{ color: "#1a0408", opacity: 0.55 }}>{delivery.penerimaTelepon ?? "-"}</p>
                      </td>
                      <td className="px-5 py-4">
                        <p style={{ color: "#1a0408" }}>{delivery.kurir?.fullName ?? "Belum ditugaskan"}</p>
                        <p className="text-xs mt-1" style={{ color: "#1a0408", opacity: 0.55 }}>{delivery.kurir ? `#${delivery.kurir.id}` : "-"}</p>
                      </td>
                      <td className="px-5 py-4">
                        <div className="flex items-start gap-2">
                          <MapPin className="w-4 h-4 mt-0.5 flex-shrink-0" style={{ color: "#27b446" }} />
                          <span style={{ color: "#1a0408" }}>{delivery.area ?? "-"}</span>
                        </div>
                      </td>
                      <td className="px-5 py-4">
                        <p style={{ color: "#1a0408" }}>{delivery.metodeBayar}</p>
                        <p className="text-xs mt-1" style={{ color: delivery.statusPembayaran === "Lunas" ? "#27b446" : "#e40b18" }}>
                          {delivery.statusPembayaran}
                        </p>
                      </td>
                      <td className="px-5 py-4 text-right whitespace-nowrap" style={{ color: "#000000" }}>
                        {formatCurrency(delivery.orderTotal)}
                      </td>
                      <td className="px-5 py-4 text-center">
                        <span className="inline-flex px-3 py-1 rounded-full text-sm whitespace-nowrap" style={getStatusStyle(delivery.status)}>
                          {delivery.status}
                        </span>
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

      {selectedDelivery && !reassigningDelivery && (
        <DeliveryDetailModal
          delivery={selectedDelivery}
          busy={busy}
          error={actionError}
          onClose={closeDetail}
          onReassign={() => {
            setActionError("");
            setReassigningDelivery(selectedDelivery);
          }}
          onStart={() => handleStartDelivery(selectedDelivery)}
          onComplete={() => handleComplete(selectedDelivery)}
        />
      )}

      {reassigningDelivery && (
        <ReassignCourierModal
          delivery={reassigningDelivery}
          couriers={kurirList}
          busy={busy}
          onClose={() => setReassigningDelivery(null)}
          onSubmit={(courierId, reason) => handleReassign(reassigningDelivery, courierId, reason)}
        />
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Summary card
// ---------------------------------------------------------------------------

interface SummaryCardProps {
  icon: typeof Package;
  label: string;
  value: string;
  helper: string;
  color: string;
}

function SummaryCard({ icon: Icon, label, value, helper, color }: SummaryCardProps) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5 flex items-center gap-4">
      <div className="w-12 h-12 rounded-xl flex items-center justify-center" style={{ backgroundColor: `${color}14`, color }}>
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

// ---------------------------------------------------------------------------
// Detail pengiriman modal
// ---------------------------------------------------------------------------

interface DeliveryDetailModalProps {
  delivery: PengirimanDTO;
  busy: boolean;
  error: string;
  onClose: () => void;
  onReassign: () => void;
  onStart: () => void;
  onComplete: () => void;
}

function DeliveryDetailModal({ delivery, busy, error, onClose, onReassign, onStart, onComplete }: DeliveryDetailModalProps) {
  const totalItems = delivery.items.reduce((total, item) => total + item.qty, 0);

  return (
    <Modal onClose={onClose} className="bg-white rounded-2xl w-full max-w-5xl mx-4 max-h-[92vh] overflow-hidden shadow-2xl">
      <div className="px-7 py-5 border-b border-gray-200 flex items-center justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h2 style={{ color: "#000000" }}>Detail Pengiriman</h2>
            <span className="px-3 py-1 rounded-full text-sm" style={getStatusStyle(delivery.status)}>
              {delivery.status}
            </span>
          </div>
          <p className="mt-1" style={{ color: "#27b446" }}>{delivery.noPengiriman} · {delivery.noPesanan}</p>
        </div>
        <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100" style={{ color: "#1a0408" }} aria-label="Tutup detail pengiriman">
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="overflow-y-auto max-h-[calc(92vh-170px)] px-7 py-6 space-y-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <InfoCard icon={Calendar} label="Jadwal Pengiriman" value={fmtWib(delivery.jadwalKirim, "dd MMMM yyyy, HH.mm") + " WIB"} helper={`Estimasi tiba ${delivery.estimasiTiba ?? "-"}`} />
          <InfoCard icon={User} label="Kurir" value={delivery.kurir?.fullName ?? "Belum ditugaskan"} helper={delivery.kurir ? `#${delivery.kurir.id} · ${delivery.kurir.phone ?? "-"}` : "-"} />
          <InfoCard icon={Package} label="Muatan" value={`${totalItems} item · ${delivery.items.length} produk`} helper="Sudah melalui pemeriksaan paket" />
        </div>

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-5">
          <div className="sm:col-span-3 space-y-6">
            <section>
              <h3 className="mb-3" style={{ color: "#000000" }}>Penerima & Tujuan</h3>
              <div className="rounded-xl border border-gray-200 p-5">
                <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
                  <div>
                    <p className="text-sm mb-1" style={{ color: "#1a0408", opacity: 0.55 }}>Nama Penerima</p>
                    <p style={{ color: "#000000" }}>{delivery.penerimaNama}</p>
                  </div>
                  <div>
                    <p className="text-sm mb-1" style={{ color: "#1a0408", opacity: 0.55 }}>Nomor Telepon</p>
                    <div className="flex items-center gap-2" style={{ color: "#000000" }}>
                      <Phone className="w-4 h-4" style={{ color: "#27b446" }} />
                      {delivery.penerimaTelepon ?? "-"}
                    </div>
                  </div>
                  <div className="sm:col-span-2">
                    <p className="text-sm mb-1" style={{ color: "#1a0408", opacity: 0.55 }}>Alamat Lengkap</p>
                    <div className="flex items-start gap-2" style={{ color: "#000000" }}>
                      <MapPin className="w-4 h-4 mt-1 flex-shrink-0" style={{ color: "#27b446" }} />
                      <span>{delivery.alamat ?? "-"}</span>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            <section>
              <h3 className="mb-3" style={{ color: "#000000" }}>Produk yang Dikirim</h3>
              <div className="rounded-xl border border-gray-200 overflow-hidden">
                <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] lg:min-w-0">
                  <thead style={{ backgroundColor: "#f9fafb" }}>
                    <tr>
                      <th className="px-4 py-3 text-left" style={{ color: "#000000" }}>Produk</th>
                      <th className="px-4 py-3 text-center" style={{ color: "#000000" }}>Jumlah</th>
                      <th className="px-4 py-3 text-right" style={{ color: "#000000" }}>Subtotal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {delivery.items.map((item, index) => (
                      <tr key={`${item.sku}-${item.satuanNama ?? ""}-${index}`} className="border-t border-gray-200">
                        <td className="px-4 py-3">
                          <p style={{ color: "#1a0408" }}>{item.namaProduk}</p>
                          <p className="text-xs mt-1" style={{ color: "#1a0408", opacity: 0.5 }}>{item.sku}</p>
                        </td>
                        <td className="px-4 py-3 text-center" style={{ color: "#1a0408" }}>{item.qty} {item.satuanNama ?? ""}</td>
                        <td className="px-4 py-3 text-right" style={{ color: "#000000" }}>{formatCurrency(item.subtotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                </div>
              </div>
            </section>

            <section>
              <h3 className="mb-3" style={{ color: "#000000" }}>Instruksi Pengiriman</h3>
              <div className="rounded-xl border-l-4 p-4" style={{ borderColor: "#27b446", backgroundColor: "rgba(39,180,70,0.05)", color: "#1a0408" }}>
                {delivery.catatan ?? "-"}
              </div>
            </section>
          </div>

          <div className="sm:col-span-2 space-y-6">
            <section>
              <h3 className="mb-3" style={{ color: "#000000" }}>Pembayaran</h3>
              <div className="rounded-xl border border-gray-200 p-5 space-y-4">
                <DetailRow icon={CreditCard} label="Metode" value={delivery.metodeBayar} />
                <DetailRow
                  icon={CheckCircle2}
                  label="Status Pembayaran"
                  value={delivery.statusPembayaran}
                  valueColor={delivery.statusPembayaran === "Lunas" ? "#27b446" : "#e40b18"}
                />
                <div className="border-t border-gray-200 pt-4 space-y-3">
                  <AmountRow label="Total Pesanan" value={delivery.orderTotal} />
                  <AmountRow label="Biaya Pengiriman" value={delivery.ongkir} />
                  <div className="border-t border-gray-200 pt-3 flex justify-between items-center">
                    <span style={{ color: "#000000" }}>Total Tagihan</span>
                    <span className="text-xl" style={{ color: "#27b446" }}>
                      {formatCurrency(delivery.orderTotal + delivery.ongkir)}
                    </span>
                  </div>
                </div>
              </div>
            </section>

            <section>
              <h3 className="mb-3" style={{ color: "#000000" }}>Aktivitas Pengiriman</h3>
              <div className="rounded-xl border border-gray-200 p-5">
                <div className="space-y-0">
                  {[...delivery.events].reverse().map((event, index, events) => (
                    <div key={event.id} className="flex gap-3">
                      <div className="flex flex-col items-center">
                        <div className="w-3 h-3 rounded-full mt-1.5" style={{ backgroundColor: index === 0 ? "#27b446" : "#d1d5db" }} />
                        {index < events.length - 1 && <div className="w-px flex-1 min-h-12 bg-gray-200" />}
                      </div>
                      <div className={index < events.length - 1 ? "pb-5" : ""}>
                        <p style={{ color: "#000000" }}>{event.judul}</p>
                        <p className="text-xs mt-0.5" style={{ color: "#1a0408", opacity: 0.5 }}>
                          {fmtWib(event.occurredAt, "dd MMM yyyy, HH.mm")} WIB
                        </p>
                        <p className="text-sm mt-1" style={{ color: "#1a0408", opacity: 0.7 }}>{event.deskripsi}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </section>
          </div>
        </div>
      </div>

      {error && (
        <div className="mx-7 mb-4 px-4 py-3 rounded-lg text-sm" style={{ backgroundColor: "#fee2e2", color: "#991b1b" }}>
          {error}
        </div>
      )}

      <div className="px-7 py-5 border-t border-gray-200 flex flex-wrap items-center gap-3">
        <button
          onClick={onClose}
          className="px-6 py-3 rounded-lg border"
          style={{ borderColor: "#e40b18", color: "#e40b18" }}
        >
          Tutup
        </button>
        <div className="flex-1" />
        {delivery.status !== "Terkirim" && (
          <button
            onClick={onReassign}
            disabled={busy}
            className="flex items-center gap-2 px-6 py-3 rounded-lg border-2 disabled:opacity-50"
            style={{ borderColor: "#27b446", color: "#27b446" }}
          >
            <ArrowRightLeft className="w-5 h-5" />
            Alihkan ke Kurir Lain
          </button>
        )}
        {delivery.status === "Siap Dikirim" && (
          <button
            onClick={onStart}
            disabled={busy}
            className="flex items-center gap-2 px-6 py-3 rounded-lg text-white hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: "#27b446" }}
          >
            <Truck className="w-5 h-5" />
            Kirim
          </button>
        )}
        {delivery.status === "Dalam Perjalanan" && (
          <button
            onClick={onComplete}
            disabled={busy}
            className="flex items-center gap-2 px-6 py-3 rounded-lg text-white hover:opacity-90 disabled:opacity-50"
            style={{ backgroundColor: "#27b446" }}
          >
            <CheckCircle2 className="w-5 h-5" />
            Selesaikan Pengiriman
          </button>
        )}
      </div>
    </Modal>
  );
}

interface InfoCardProps {
  icon: typeof Calendar;
  label: string;
  value: string;
  helper: string;
}

function InfoCard({ icon: Icon, label, value, helper }: InfoCardProps) {
  return (
    <div className="rounded-xl border border-gray-200 p-4 flex gap-3">
      <div className="w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0" style={{ backgroundColor: "rgba(39,180,70,0.1)", color: "#27b446" }}>
        <Icon className="w-5 h-5" />
      </div>
      <div>
        <p className="text-xs" style={{ color: "#1a0408", opacity: 0.5 }}>{label}</p>
        <p className="mt-1" style={{ color: "#000000" }}>{value}</p>
        <p className="text-xs mt-1" style={{ color: "#1a0408", opacity: 0.55 }}>{helper}</p>
      </div>
    </div>
  );
}

interface DetailRowProps {
  icon: typeof CreditCard;
  label: string;
  value: string;
  valueColor?: string;
}

function DetailRow({ icon: Icon, label, value, valueColor = "#000000" }: DetailRowProps) {
  return (
    <div className="flex items-start gap-3">
      <Icon className="w-5 h-5 mt-0.5" style={{ color: "#27b446" }} />
      <div>
        <p className="text-xs" style={{ color: "#1a0408", opacity: 0.5 }}>{label}</p>
        <p className="mt-0.5" style={{ color: valueColor }}>{value}</p>
      </div>
    </div>
  );
}

function AmountRow({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex justify-between gap-4 text-sm">
      <span style={{ color: "#1a0408", opacity: 0.65 }}>{label}</span>
      <span style={{ color: "#000000" }}>{formatCurrency(value)}</span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Alihkan kurir modal
// ---------------------------------------------------------------------------

interface ReassignCourierModalProps {
  delivery: PengirimanDTO;
  couriers: KurirDTO[];
  busy: boolean;
  onClose: () => void;
  /** Kembalikan pesan error (null bila sukses — modal ditutup pemanggil). */
  onSubmit: (courierId: string, reason: string) => Promise<string | null>;
}

function ReassignCourierModal({ delivery, couriers, busy, onClose, onSubmit }: ReassignCourierModalProps) {
  const availableCouriers = couriers.filter((courier) => courier.id !== delivery.kurir?.id);
  const [courierId, setCourierId] = useState("");
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");

  const handleSubmit = async () => {
    if (!courierId) {
      setError("Pilih kurir pengganti terlebih dahulu.");
      return;
    }
    if (reason.trim().length < 10) {
      setError("Alasan pengalihan wajib diisi minimal 10 karakter.");
      return;
    }
    const err = await onSubmit(courierId, reason.trim());
    if (err) setError(err);
  };

  return (
    <Modal onClose={onClose} className="bg-white rounded-2xl w-full max-w-lg mx-4 shadow-2xl">
      <div className="px-6 py-5 border-b border-gray-200 flex items-center justify-between">
        <div>
          <h2 style={{ color: "#000000" }}>Alihkan Kurir</h2>
          <p className="text-sm mt-1" style={{ color: "#27b446" }}>{delivery.noPengiriman}</p>
        </div>
        <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100" style={{ color: "#1a0408" }} aria-label="Tutup pengalihan kurir">
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="px-6 py-5 space-y-5">
        <div className="rounded-xl p-4 flex items-start gap-3" style={{ backgroundColor: "#f9fafb" }}>
          <Truck className="w-5 h-5 mt-0.5" style={{ color: "#27b446" }} />
          <div>
            <p className="text-sm" style={{ color: "#1a0408", opacity: 0.55 }}>Kurir saat ini</p>
            <p className="mt-1" style={{ color: "#000000" }}>{delivery.kurir?.fullName ?? "Belum ditugaskan"}</p>
            <p className="text-sm" style={{ color: "#1a0408", opacity: 0.6 }}>{delivery.kurir?.phone ?? "-"}</p>
          </div>
        </div>

        <div>
          <label className="block mb-2" style={{ color: "#000000" }}>
            Kurir Pengganti <span style={{ color: "#e40b18" }}>*</span>
          </label>
          <div className="relative">
            <select
              value={courierId}
              onChange={(event) => {
                setCourierId(event.target.value);
                setError("");
              }}
              className="w-full appearance-none pl-4 pr-10 py-3 rounded-lg border border-gray-300 bg-white focus:outline-none focus:ring-2"
              style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as React.CSSProperties}
            >
              <option value="">Pilih kurir aktif</option>
              {availableCouriers.map((courier) => (
                <option key={courier.id} value={courier.id}>{courier.fullName} · {courier.phone ?? "-"}</option>
              ))}
            </select>
            <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none" style={{ color: "#1a0408", opacity: 0.6 }} />
          </div>
        </div>

        <div>
          <label className="block mb-2" style={{ color: "#000000" }}>
            Alasan Pengalihan <span style={{ color: "#e40b18" }}>*</span>
          </label>
          <textarea
            value={reason}
            onChange={(event) => {
              setReason(event.target.value);
              setError("");
            }}
            rows={4}
            maxLength={300}
            placeholder="Contoh: Kurir mengalami kendala kendaraan dan pengiriman harus tetap selesai hari ini."
            className="w-full px-4 py-3 rounded-lg border border-gray-300 resize-none focus:outline-none focus:ring-2"
            style={{ color: "#1a0408", "--tw-ring-color": "#27b446" } as React.CSSProperties}
          />
          <div className="flex justify-between mt-1">
            <p className="text-xs" style={{ color: "#1a0408", opacity: 0.55 }}>Alasan akan tersimpan pada aktivitas pengiriman.</p>
            <p className="text-xs" style={{ color: "#1a0408", opacity: 0.55 }}>{reason.length}/300</p>
          </div>
        </div>

        {error && (
          <div className="rounded-lg px-4 py-3 text-sm" style={{ backgroundColor: "#fee2e2", color: "#991b1b" }}>
            {error}
          </div>
        )}
      </div>

      <div className="px-6 py-5 border-t border-gray-200 flex flex-wrap gap-3">
        <button
          onClick={onClose}
          className="flex-1 py-3 rounded-lg border"
          style={{ borderColor: "#e40b18", color: "#e40b18" }}
        >
          Batal
        </button>
        <button
          onClick={handleSubmit}
          disabled={busy}
          className="flex-1 py-3 rounded-lg text-white flex items-center justify-center gap-2 hover:opacity-90 disabled:opacity-50"
          style={{ backgroundColor: "#27b446" }}
        >
          <ArrowRightLeft className="w-5 h-5" />
          Alihkan Kurir
        </button>
      </div>
    </Modal>
  );
}

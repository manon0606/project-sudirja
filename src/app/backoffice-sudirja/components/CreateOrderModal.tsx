"use client";
import { useRef, useState } from "react";
import { useOutsideClickClose } from "./useOutsideClickClose";
import Modal from "./Modal";
import { ApiClientError } from "@/lib/api-client";
import { createPesanan } from "@/lib/pesanan-api";
import { useDataPesananManual } from "./useDataPesananManual";
import type { PelangganDTO } from "@/lib/pelanggan-types";
import type { PesananDTO, PesananProdukOption } from "@/lib/pesanan-types";
import { Search, X, ChevronDown, Plus, Minus, Trash2 } from "lucide-react";
import ReceiptModal from "./ReceiptModal";

// ─── Create Order Modal ───────────────────────────────────────────────────────

const inputStyle = { color: '#1a0408', '--tw-ring-color': '#27b446' };

interface CreateOrderModalProps {
  onClose: () => void;
  /** Dipanggil setelah pesanan berhasil dibuat (utk me-refresh grid). */
  onCreated?: () => void;
}

export default function CreateOrderModal({ onClose, onCreated }: CreateOrderModalProps) {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedItems, setSelectedItems] = useState<Array<{
    produkId: number | null;
    produkSatuanId: number | null;
    satuanNama: string | null;
    satuanOptions: Array<{ produkSatuanId: number; satuanNama: string; harga: number }>;
    name: string;
    price: number;
    quantity: number;
  }>>([]);
  const [voucherCode, setVoucherCode] = useState("");
  const [paymentMethod, setPaymentMethod] = useState("Tunai");
  const [showPaymentDropdown, setShowPaymentDropdown] = useState(false);
  const [kreditPeriod, setKreditPeriod] = useState("");
  const [receipt, setReceipt] = useState<PesananDTO | null>(null);
  const [showSearchResults, setShowSearchResults] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  // Tipe pesanan: offline (POS, default) / commerce (toko online).
  const [orderType, setOrderType] = useState<"offline" | "commerce">("offline");
  // Pelanggan terpilih (dari master pelanggan) — wajib utk commerce.
  const [selectedPelanggan, setSelectedPelanggan] = useState<PelangganDTO | null>(null);
  const [pelangganQuery, setPelangganQuery] = useState("");
  const [showPelangganResults, setShowPelangganResults] = useState(false);

  // Dropdown/popover di form ini: tertutup saat klik di luar.
  const paymentDropdownRef = useRef<HTMLDivElement>(null);
  useOutsideClickClose(paymentDropdownRef, () => setShowPaymentDropdown(false));
  const searchResultsRef = useRef<HTMLDivElement>(null);
  useOutsideClickClose(searchResultsRef, () => setShowSearchResults(false));
  const pelangganResultsRef = useRef<HTMLDivElement>(null);
  useOutsideClickClose(pelangganResultsRef, () => setShowPelangganResults(false));

  const subtotal = selectedItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const { gagalProduk, gagalPelanggan, searchResults, pelangganResults, pelangganSearching, voucherInfo, validatingVoucher } =
    useDataPesananManual(searchQuery, orderType === "commerce" ? pelangganQuery : "", voucherCode, subtotal);

  const discountAmount = voucherInfo?.valid ? (voucherInfo.diskonAmount ?? 0) : 0;
  const total = subtotal - discountAmount;

  // Identitas baris = produk + satuan. Produk sama dgn satuan berbeda
  // (mis. Indomie rebus — Dus lalu Pcs) tetap jadi 2 baris terpisah.
  const itemKey = (produkId: number | null, produkSatuanId: number | null) =>
    `${produkId ?? "x"}||${produkSatuanId ?? "x"}`;

  const handleAddProduct = (product: PesananProdukOption) => {
    setSelectedItems(items => {
      const barisProdukIni = items.filter(item => item.produkId === product.produkId);
      const satuanTerpakai = barisProdukIni.map(item => item.produkSatuanId);
      // Satuan default = opsi pertama yang belum dipakai baris lain utk produk ini.
      // Contoh: Indomie sudah ada dgn satuan Dus → klik lagi membuat baris baru dgn Pcs.
      const defSat = product.satuan.find(o => !satuanTerpakai.includes(o.produkSatuanId))
        ?? product.satuan[0]
        ?? null;
      const defSatuanId = defSat ? defSat.produkSatuanId : null;
      const existing = items.find(
        item => item.produkId === product.produkId && item.produkSatuanId === defSatuanId
      );
      if (existing) {
        // Produk + satuan identik → merge (qty naik), bukan baris ganda.
        const key = itemKey(existing.produkId, existing.produkSatuanId);
        return items.map(item =>
          itemKey(item.produkId, item.produkSatuanId) === key
            ? { ...item, quantity: item.quantity + 1 }
            : item
        );
      }
      // Produk sama + satuan berbeda → baris baru (qty & harga sendiri).
      return [...items, {
        produkId: product.produkId,
        produkSatuanId: defSatuanId,
        satuanNama: defSat ? defSat.satuanNama : null,
        satuanOptions: product.satuan,
        name: product.nama,
        price: defSat ? defSat.harga : product.harga,
        quantity: 1
      }];
    });
    setSearchQuery("");
    setShowSearchResults(false);
  };

  const handleChangeSatuan = (index: number, psId: number) => {
    setSelectedItems(items => {
      const target = items[index];
      if (!target) return items;
      // Satuan itu sudah dipakai baris lain utk produk yang sama → duplikat murni, tolak.
      const dipakaiBarisLain = items.some((item, i) =>
        i !== index && item.produkId === target.produkId && item.produkSatuanId === psId
      );
      if (dipakaiBarisLain) return items;
      const opt = target.satuanOptions.find(o => o.produkSatuanId === psId);
      return items.map((item, i) =>
        i === index
          ? {
              ...item,
              produkSatuanId: psId,
              satuanNama: opt ? opt.satuanNama : item.satuanNama,
              price: opt ? opt.harga : item.price,
            }
          : item
      );
    });
  };

  const handleIncreaseQuantity = (index: number) => {
    setSelectedItems(items =>
      items.map((item, i) => (i === index ? { ...item, quantity: item.quantity + 1 } : item))
    );
  };

  const handleDecreaseQuantity = (index: number) => {
    setSelectedItems(items =>
      items.map((item, i) =>
        i === index && item.quantity > 1 ? { ...item, quantity: item.quantity - 1 } : item
      )
    );
  };

  const handleRemoveItem = (index: number) => {
    setSelectedItems(items => items.filter((_, i) => i !== index));
  };

  const handleSubmit = async () => {
    if (selectedItems.length === 0) {
      alert("Harap tambahkan minimal 1 produk");
      return;
    }
    setSubmitting(true);
    setSubmitError("");
    try {
      if (orderType === "commerce" && !selectedPelanggan) {
        setSubmitError("Pilih pelanggan terlebih dahulu untuk pesanan commerce.");
        setSubmitting(false);
        return;
      }
      const saved = await createPesanan({
        items: selectedItems.map(i => ({
          produkId: i.produkId,
          produkSatuanId: i.produkSatuanId,
          namaProduk: i.name,
          qty: i.quantity,
          harga: i.price,
        })),
        metodeBayar: paymentMethod === "Kredit" && kreditPeriod
          ? `Kredit — ${kreditPeriod}`
          : paymentMethod,
        periodeKredit: paymentMethod === "Kredit" ? kreditPeriod || null : null,
        voucher: voucherCode || null,
        asal: orderType,
        pelangganId: orderType === "commerce" ? selectedPelanggan!.id : undefined,
      });
      setReceipt(saved);
    } catch (err) {
      setSubmitError(err instanceof ApiClientError ? err.message : "Gagal membuat pesanan.");
      setSubmitting(false);
    }
  };

  if (receipt) {
    return <ReceiptModal order={receipt} onClose={() => { onClose(); onCreated?.(); }} />;
  }

  const paymentMethods = ["Tunai", "QRIS", "Bank Transfer", "Kredit"];
  const kreditPeriods = ["Bayar Bulan Depan", "Cicil 3 Bulan", "Cicil 6 Bulan", "Cicil 12 Bulan"];

  return (
    <Modal onClose={onClose} className="bg-white rounded-2xl w-full max-w-3xl mx-4 max-h-[90vh] overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <h2 style={{ color: '#000000' }}>Buat Pesanan Manual</h2>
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
          <div className="space-y-6">
            {submitError && (
              <div className="px-4 py-3 rounded-lg" style={{ backgroundColor: '#fee2e2' }}>
                <p className="text-sm" style={{ color: '#991b1b' }}>⚠ {submitError}</p>
              </div>
            )}
            {/* Tipe Pesanan */}
            <div>
              <label className="block mb-2" style={{ color: '#000000' }}>
                Tipe Pesanan
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => { setOrderType("offline"); setSelectedPelanggan(null); setPelangganQuery(""); }}
                  className="p-4 rounded-lg border-2 transition-colors text-left"
                  style={{
                    borderColor: orderType === "offline" ? '#27b446' : '#e5e7eb',
                    backgroundColor: orderType === "offline" ? 'rgba(39, 180, 70, 0.04)' : 'white'
                  }}
                >
                  <p className="font-medium flex items-center gap-2" style={{ color: '#000000' }}>
                    🏪 Offline / POS
                  </p>
                  <p className="text-sm mt-1" style={{ color: '#1a0408', opacity: 0.6 }}>
                    Pesanan langsung di kasir/toko
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setOrderType("commerce")}
                  className="p-4 rounded-lg border-2 transition-colors text-left"
                  style={{
                    borderColor: orderType === "commerce" ? '#27b446' : '#e5e7eb',
                    backgroundColor: orderType === "commerce" ? 'rgba(39, 180, 70, 0.04)' : 'white'
                  }}
                >
                  <p className="font-medium flex items-center gap-2" style={{ color: '#000000' }}>
                    🛒 Commerce / Online
                  </p>
                  <p className="text-sm mt-1" style={{ color: '#1a0408', opacity: 0.6 }}>
                    Pesanan dari toko online (wajib pelanggan)
                  </p>
                </button>
              </div>
            </div>

            {/* Pilih Pelanggan (commerce) */}
            {orderType === "commerce" && (
              <div>
                <label className="block mb-2" style={{ color: '#000000' }}>
                  Pelanggan <span style={{ color: '#e40b18' }}>*</span>
                </label>
                {selectedPelanggan ? (
                  <div className="p-3 rounded-lg border-2 flex items-center gap-3"
                    style={{ borderColor: '#27b446', backgroundColor: 'rgba(39, 180, 70, 0.04)' }}>
                    <div className="flex-1">
                      <p style={{ color: '#000000' }}>
                        {selectedPelanggan.nama}
                        <span className="ml-2 px-2 py-0.5 rounded-full text-xs font-mono" style={{ backgroundColor: '#f3f4f6', color: '#27b446' }}>
                          {selectedPelanggan.kode}
                        </span>
                      </p>
                      <p className="text-sm" style={{ color: '#1a0408', opacity: 0.6 }}>
                        {[selectedPelanggan.telepon, selectedPelanggan.email].filter(Boolean).join(" · ") || "—"}
                        {selectedPelanggan.kecamatan ? ` · ${selectedPelanggan.kecamatan}` : ""}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => { setSelectedPelanggan(null); setPelangganQuery(""); }}
                      className="p-2 rounded-lg border transition-colors"
                      style={{ borderColor: '#e40b18', color: '#e40b18' }}
                      title="Ganti pelanggan"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <div ref={pelangganResultsRef} className="relative">
                    <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5" style={{ color: '#1a0408', opacity: 0.4 }} />
                    <input
                      type="text"
                      placeholder="Cari nama, telepon, atau kode pelanggan..."
                      value={pelangganQuery}
                      onChange={(e) => { setPelangganQuery(e.target.value); setShowPelangganResults(true); }}
                      onFocus={() => setShowPelangganResults(true)}
                      className="w-full pl-10 pr-4 py-3 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                      style={inputStyle}
                    />
                    {pelangganSearching && (
                      <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm" style={{ color: '#1a0408', opacity: 0.5 }}>
                        Mencari...
                      </span>
                    )}
                    {showPelangganResults && pelangganResults.length > 0 && (
                      <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg z-20 max-h-64 overflow-y-auto">
                        {pelangganResults.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => { setSelectedPelanggan(p); setPelangganQuery(""); setShowPelangganResults(false); }}
                            className="w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors border-b border-gray-100 last:border-b-0"
                          >
                            <div className="flex justify-between items-center">
                              <div>
                                <p style={{ color: '#1a0408' }}>{p.nama}</p>
                                <p className="text-sm" style={{ color: '#1a0408', opacity: 0.6 }}>
                                  {[p.telepon, p.email].filter(Boolean).join(" · ") || "—"}
                                </p>
                              </div>
                              <span className="px-2 py-0.5 rounded-full text-xs font-mono" style={{ backgroundColor: p.isMember ? 'rgba(39,180,70,0.1)' : '#f3f4f6', color: p.isMember ? '#27b446' : '#1a0408' }}>
                                {p.isMember ? "Member" : p.kode}
                              </span>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                    {showPelangganResults && pelangganQuery && !pelangganSearching && pelangganResults.length === 0 && (
                      <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg z-20 p-4 text-center">
                        <p className="text-sm" style={{ color: '#1a0408', opacity: 0.6 }}>
                          {gagalPelanggan ? "Pencarian pelanggan gagal. Coba lagi." :
                            <>Pelanggan tidak ditemukan. Buat pelanggan di menu <strong>Pelanggan</strong>.</>}
                        </p>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Product Search */}
            <div>
              <label className="block mb-2" style={{ color: '#000000' }}>
                Cari Produk
              </label>
              <div ref={searchResultsRef} className="relative">
                <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-5 h-5" style={{ color: '#1a0408', opacity: 0.4 }} />
                <input
                  type="text"
                  placeholder="Ketik nama produk..."
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setShowSearchResults(true);
                  }}
                  onFocus={() => setShowSearchResults(true)}
                  className="w-full pl-10 pr-4 py-3 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                  style={inputStyle}
                />

                {gagalProduk && <p role="alert" className="mt-1 text-sm text-red-700">Pencarian produk gagal. Coba lagi.</p>}
                {/* Search Results Dropdown */}
                {showSearchResults && searchResults.length > 0 && (
                  <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg z-10 max-h-60 overflow-y-auto">
                    {searchResults.map(product => (
                      <button
                        key={product.produkId}
                        onClick={() => handleAddProduct(product)}
                        className="w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors border-b border-gray-100 last:border-b-0"
                      >
                        <div className="flex justify-between items-center">
                          <div>
                            <p style={{ color: '#1a0408' }}>{product.nama}</p>
                            <p className="text-sm" style={{ color: '#1a0408', opacity: 0.6 }}>
                              Stok: {product.stok}
                            </p>
                          </div>
                          <p style={{ color: '#27b446' }}>
                            Rp {product.harga.toLocaleString('id-ID')}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Selected Items */}
            {selectedItems.length > 0 && (
              <div>
                <label className="block mb-2" style={{ color: '#000000' }}>
                  Produk Dipilih ({selectedItems.length})
                </label>
                <div className="border border-gray-200 rounded-lg overflow-hidden">
                  <div className="divide-y divide-gray-200">
                    {selectedItems.map((item, index) => (
                      <div key={itemKey(item.produkId, item.produkSatuanId)} className="py-4 px-4 flex items-center gap-4">
                        <div className="flex-1 space-y-2">
                          <p style={{ color: '#1a0408' }}>{item.name}</p>
                          {item.satuanOptions.length > 1 ? (
                            <div className="relative inline-block">
                              <select
                                value={String(item.produkSatuanId ?? "")}
                                onChange={(e) => handleChangeSatuan(index, Number(e.target.value))}
                                className="appearance-none pl-2 pr-7 py-0.5 rounded border border-gray-300 text-xs focus:outline-none focus:ring-2 cursor-pointer"
                                style={inputStyle}
                              >
                                {item.satuanOptions.map(o => {
                                  // Satuan yang sudah dipakai baris lain utk produk ini
                                  // = duplikat murni → tandai terpakai (tidak bisa dipilih).
                                  const terpakai = selectedItems.some((other, i) =>
                                    i !== index && other.produkId === item.produkId && other.produkSatuanId === o.produkSatuanId
                                  );
                                  return (
                                    <option key={o.produkSatuanId} value={o.produkSatuanId} disabled={terpakai}
                                      style={{ color: terpakai ? '#9ca3af' : '#1a0408' }}>
                                      {o.satuanNama}{terpakai ? " (terpakai)" : ""}
                                    </option>
                                  );
                                })}
                              </select>
                              <ChevronDown className="absolute right-1.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 pointer-events-none" style={{ color: '#1a0408', opacity: 0.5 }} />
                            </div>
                          ) : item.satuanNama ? (
                            <div>
                              <span className="inline-flex px-2 py-0.5 rounded text-xs" style={{ backgroundColor: '#f3f4f6', color: '#1a0408' }}>
                                {item.satuanNama}
                              </span>
                            </div>
                          ) : null}
                          <p className="text-sm" style={{ color: '#1a0408', opacity: 0.6 }}>
                            Rp {item.price.toLocaleString('id-ID')} × {item.quantity}
                          </p>
                        </div>

                        {/* Quantity Controls */}
                        <div className="flex items-center gap-2">
                          <button
                            onClick={() => handleDecreaseQuantity(index)}
                            className="w-8 h-8 rounded-lg border flex items-center justify-center transition-colors hover:bg-gray-50"
                            style={{ borderColor: '#e5e7eb', color: '#1a0408' }}
                            disabled={item.quantity <= 1}
                          >
                            <Minus className="w-4 h-4" />
                          </button>
                          <span className="w-12 text-center" style={{ color: '#1a0408' }}>
                            {item.quantity}
                          </span>
                          <button
                            onClick={() => handleIncreaseQuantity(index)}
                            className="w-8 h-8 rounded-lg border flex items-center justify-center transition-colors hover:bg-gray-50"
                            style={{ borderColor: '#27b446', color: '#27b446' }}
                          >
                            <Plus className="w-4 h-4" />
                          </button>
                        </div>

                        {/* Subtotal */}
                        <div className="w-32 text-right">
                          <p style={{ color: '#000000' }}>
                            Rp {(item.price * item.quantity).toLocaleString('id-ID')}
                          </p>
                        </div>

                        {/* Remove Button */}
                        <button
                          onClick={() => handleRemoveItem(index)}
                          className="w-8 h-8 rounded-lg border flex items-center justify-center transition-colors hover:bg-red-50"
                          style={{ borderColor: '#e40b18', color: '#e40b18' }}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* Voucher Code */}
            <div>
              <label className="block mb-2" style={{ color: '#000000' }}>
                Kode Voucher (Opsional)
              </label>
              <input
                type="text"
                placeholder="Masukkan kode voucher promo"
                value={voucherCode}
                onChange={(e) => setVoucherCode(e.target.value.toUpperCase())}
                className="w-full px-4 py-3 rounded-lg border border-gray-300 focus:outline-none focus:ring-2"
                style={inputStyle}
              />
              {voucherCode && validatingVoucher && (
                <p className="text-sm mt-1" style={{ color: '#1a0408', opacity: 0.6 }}>
                  Memvalidasi kode voucher...
                </p>
              )}
              {voucherCode && !validatingVoucher && voucherInfo?.valid && (
                <p className="text-sm mt-1" style={{ color: '#27b446' }}>
                  ✓ {voucherInfo.message}
                  {voucherInfo.tipe === "Diskon %" && ` (${voucherInfo.nilaiDiskon}%${voucherInfo.maksimalDiskon != null ? `, maks Rp ${voucherInfo.maksimalDiskon.toLocaleString('id-ID')}` : ''})`}
                </p>
              )}
              {voucherCode && !validatingVoucher && voucherInfo && !voucherInfo.valid && (
                <p className="text-sm mt-1" style={{ color: '#e40b18' }}>
                  ✗ {voucherInfo.message}
                </p>
              )}
            </div>

            {/* Payment Method */}
            <div>
              <label className="block mb-2" style={{ color: '#000000' }}>
                Metode Pembayaran
              </label>
              <div ref={paymentDropdownRef} className="relative">
                <button
                  onClick={() => setShowPaymentDropdown(!showPaymentDropdown)}
                  className="w-full px-4 py-3 rounded-lg border border-gray-300 flex items-center justify-between focus:outline-none focus:ring-2"
                  style={inputStyle}
                >
                  {paymentMethod}
                  <ChevronDown className="w-5 h-5" style={{ color: '#1a0408', opacity: 0.6 }} />
                </button>

                {showPaymentDropdown && (
                  <div className="absolute top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded-lg shadow-lg z-10">
                    {paymentMethods.map(method => (
                      <button
                        key={method}
                        onClick={() => {
                          setPaymentMethod(method);
                          setShowPaymentDropdown(false);
                          if (method !== "Kredit") setKreditPeriod("");
                        }}
                        className={`w-full px-4 py-3 text-left hover:bg-gray-50 transition-colors ${
                          method === paymentMethod ? 'bg-gray-50' : ''
                        }`}
                        style={{ color: '#1a0408' }}
                      >
                        {method}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Kredit Period Selector */}
            {paymentMethod === "Kredit" && (
              <div>
                <label className="block mb-2" style={{ color: '#000000' }}>
                  Periode Kredit
                </label>
                <div className="flex flex-col gap-2">
                  {kreditPeriods.map((period) => (
                    <button
                      key={period}
                      type="button"
                      onClick={() => setKreditPeriod(period)}
                      className="w-full px-4 py-3 rounded-lg border-2 text-left transition-all"
                      style={{
                        borderColor: kreditPeriod === period ? '#27b446' : '#e2e8f0',
                        backgroundColor: kreditPeriod === period ? 'rgba(39,180,70,0.07)' : 'white',
                        color: '#000000',
                      }}
                    >
                      {period}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Total Summary */}
            {selectedItems.length > 0 && (
              <div className="p-4 rounded-lg border-2" style={{ borderColor: '#27b446', backgroundColor: 'rgba(39, 180, 70, 0.05)' }}>
                <div className="space-y-2">
                  <div className="flex justify-between items-center">
                    <span style={{ color: '#1a0408' }}>Subtotal</span>
                    <span style={{ color: '#1a0408' }}>
                      Rp {subtotal.toLocaleString('id-ID')}
                    </span>
                  </div>

                  {discountAmount > 0 && (
                    <div className="flex justify-between items-center">
                      <span style={{ color: '#1a0408' }}>
                        {voucherInfo?.tipe === "Diskon %" ? `Diskon (${voucherInfo.nilaiDiskon}%)` : `Diskon (${voucherCode})`}
                      </span>
                      <span style={{ color: '#e40b18' }}>
                        - Rp {discountAmount.toLocaleString('id-ID')}
                      </span>
                    </div>
                  )}

                  <div className="pt-2 border-t border-gray-200 flex justify-between items-center">
                    <span style={{ color: '#000000' }}>Total</span>
                    <span className="text-xl" style={{ color: '#27b446' }}>
                      Rp {total.toLocaleString('id-ID')}
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 flex flex-wrap gap-3">
          <button
            onClick={onClose}
            className="flex-1 py-3 rounded-lg border transition-colors hover:bg-red-50"
            style={{
              borderColor: '#e40b18',
              color: '#e40b18'
            }}
          >
            Batal
          </button>
          <button
            onClick={() => void handleSubmit()}
            className="flex-1 py-3 rounded-lg text-white transition-opacity hover:opacity-90 disabled:opacity-60"
            style={{ backgroundColor: '#27b446' }}
            disabled={selectedItems.length === 0 || submitting}
          >
            {submitting ? "Menyimpan..." : "Buat Pesanan"}
          </button>
        </div>
    </Modal>
  );
}

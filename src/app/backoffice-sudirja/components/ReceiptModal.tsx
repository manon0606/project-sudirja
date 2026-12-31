"use client";
import { Printer, CheckCircle } from "lucide-react";
import { createPortal } from "react-dom";
import Modal from "./Modal";
import { fmtWib } from "@/lib/date-utils";
import type { PesananDTO } from "@/lib/pesanan-types";

interface ReceiptModalProps {
  order: PesananDTO;
  onClose: () => void;
}

export default function ReceiptModal({ order, onClose }: ReceiptModalProps) {
  const { items, subtotal, diskonAmount: discountAmount, total, kasirNama: cashierName,
    uangDiterima: cashPaid, kembalian: change } = order;

  return createPortal(
    <div className="receipt-root">
      <Modal onClose={onClose} className="bg-white rounded-2xl shadow-2xl w-full mx-4 overflow-hidden flex flex-col max-w-[480px] max-h-[90vh]">
        {/* Header strip */}
        <div className="px-6 pt-6 pb-5 text-center" style={{ backgroundColor: "#27b446" }}>
          <div className="flex items-center justify-center gap-2 mb-1">
            <CheckCircle className="w-6 h-6 text-white" />
            <span className="text-white" style={{ fontSize: "18px", fontWeight: 600 }}>
              Transaksi Berhasil
            </span>
          </div>
          <p className="text-white" style={{ opacity: 0.85, fontSize: "13px" }}>
            Toko Sudirja
          </p>
        </div>

        {/* Nota body — scrollable */}
        <div className="overflow-y-auto flex-1 px-6 py-5">
          {/* Transaction meta */}
          <div
            className="flex justify-between items-start mb-4 pb-4"
            style={{ borderBottom: "1px dashed #d1d5db" }}
          >
            <div>
              <p className="text-xs mb-0.5" style={{ color: "#1a0408", opacity: 0.5 }}>
                No. Transaksi
              </p>
              <p style={{ color: "#000000", fontSize: "13px", fontWeight: 600 }}>
                {order.noPesanan}
              </p>
            </div>
            <div className="text-right">
              <p className="text-xs" style={{ color: "#1a0408", opacity: 0.5 }}>
                {fmtWib(order.createdAt, "EEEE, d MMMM yyyy")}
              </p>
              <p className="text-xs" style={{ color: "#1a0408", opacity: 0.5 }}>
                {fmtWib(order.createdAt, "HH:mm:ss")} WIB
              </p>
              {cashierName && (
                <p className="text-xs mt-0.5" style={{ color: "#1a0408", opacity: 0.5 }}>
                  Kasir: {cashierName}
                </p>
              )}
            </div>
          </div>

          {/* Items list */}
          <div className="mb-4" style={{ borderBottom: "1px dashed #d1d5db", paddingBottom: "16px" }}>
            <p className="text-xs mb-3" style={{ color: "#1a0408", opacity: 0.5, textTransform: "uppercase", letterSpacing: "0.05em" }}>
              Daftar Belanja
            </p>
            <div className="space-y-3">
              {items.map((item) => (
                <div key={item.id} className="flex items-start justify-between gap-4">
                  <div className="flex-1 min-w-0">
                    <p
                      className="truncate"
                      style={{ color: "#1a0408", fontSize: "14px" }}
                    >
                      {item.namaProduk}
                    </p>
                    <p className="text-xs mt-0.5" style={{ color: "#1a0408", opacity: 0.5 }}>
                      {item.qty} × Rp {item.harga.toLocaleString("id-ID")}
                    </p>
                  </div>
                  <p
                    className="flex-shrink-0"
                    style={{ color: "#000000", fontSize: "14px", fontWeight: 500 }}
                  >
                    Rp {item.subtotal.toLocaleString("id-ID")}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Totals */}
          <div className="space-y-2 mb-4" style={{ borderBottom: "1px dashed #d1d5db", paddingBottom: "16px" }}>
            <div className="flex justify-between items-center">
              <span className="text-sm" style={{ color: "#1a0408", opacity: 0.7 }}>
                Subtotal ({items.length} produk)
              </span>
              <span className="text-sm" style={{ color: "#1a0408" }}>
                Rp {subtotal.toLocaleString("id-ID")}
              </span>
            </div>

            {discountAmount > 0 && (
              <div className="flex justify-between items-center">
                <span className="text-sm" style={{ color: "#1a0408", opacity: 0.7 }}>
                  {order.voucher ? `Voucher (${order.voucher})` : "Diskon"}
                </span>
                <span className="text-sm" style={{ color: "#e40b18" }}>
                  − Rp {discountAmount.toLocaleString("id-ID")}
                </span>
              </div>
            )}

            <div className="flex justify-between items-center pt-2" style={{ borderTop: "1px solid #e5e7eb" }}>
              <span style={{ color: "#000000", fontWeight: 600 }}>Total</span>
              <span style={{ color: "#27b446", fontSize: "20px", fontWeight: 700 }}>
                Rp {total.toLocaleString("id-ID")}
              </span>
            </div>
          </div>

          {/* Payment info */}
          <div className="space-y-2 mb-1">
            <div className="flex justify-between items-center">
              <span className="text-sm" style={{ color: "#1a0408", opacity: 0.7 }}>
                Metode Pembayaran
              </span>
              <span className="text-sm" style={{ color: "#000000", fontWeight: 500 }}>
                {order.metodeBayar}
              </span>
            </div>

            {cashPaid != null && cashPaid > 0 && (
              <div className="flex justify-between items-center">
                <span className="text-sm" style={{ color: "#1a0408", opacity: 0.7 }}>
                  Uang Diterima
                </span>
                <span className="text-sm" style={{ color: "#1a0408" }}>
                  Rp {cashPaid.toLocaleString("id-ID")}
                </span>
              </div>
            )}

            {change != null && change > 0 && (
              <div
                className="flex justify-between items-center px-4 py-3 rounded-lg mt-2"
                style={{ backgroundColor: "rgba(39,180,70,0.08)", border: "1px solid rgba(39,180,70,0.2)" }}
              >
                <span style={{ color: "#1a0408", fontWeight: 500 }}>Kembalian</span>
                <span style={{ color: "#27b446", fontSize: "18px", fontWeight: 700 }}>
                  Rp {change.toLocaleString("id-ID")}
                </span>
              </div>
            )}
          </div>
        </div>

        {/* Footer actions */}
        <div className="px-6 py-4 flex gap-3 print:hidden" style={{ borderTop: "1px solid #e5e7eb" }}>
          <button
            onClick={() => window.print()}
            className="flex-1 py-3 rounded-lg text-white flex items-center justify-center gap-2 transition-opacity hover:opacity-90"
            style={{ backgroundColor: "#27b446" }}
          >
            <Printer className="w-4 h-4" />
            Cetak Nota
          </button>
          <button
            onClick={onClose}
            className="flex-1 py-3 rounded-lg border transition-colors hover:bg-red-50"
            style={{ borderColor: "#e40b18", color: "#e40b18" }}
          >
            Selesai
          </button>
        </div>
      </Modal>
    </div>,
    document.body,
  );
}

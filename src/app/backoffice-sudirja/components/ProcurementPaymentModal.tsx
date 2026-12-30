"use client";

import { useState, type CSSProperties } from "react";
import { Banknote, Landmark, X, AlertTriangle } from "lucide-react";
import Modal from "./Modal";

export interface ProcurementPaymentResult {
  method: "Tunai" | "Kredit";
  cashPaid?: number;
  kreditPeriod?: string;
}

interface ProcurementPaymentModalProps {
  total: number;
  payeeLabel: string;
  onClose: () => void;
  onConfirm: (result: ProcurementPaymentResult) => void;
}

const kreditPeriods = [
  { label: "Bayar Bulan Depan", description: "Lunas dalam 1 bulan" },
  { label: "Cicil 3 Bulan", description: "Dibayar dalam 3 kali cicilan" },
  { label: "Cicil 6 Bulan", description: "Dibayar dalam 6 kali cicilan" },
  { label: "Cicil 12 Bulan", description: "Dibayar dalam 12 kali cicilan" },
];

export default function ProcurementPaymentModal({
  total,
  payeeLabel,
  onClose,
  onConfirm,
}: ProcurementPaymentModalProps) {
  const [method, setMethod] = useState<"Tunai" | "Kredit" | null>(null);
  const [cashPaid, setCashPaid] = useState("");
  const [kreditPeriod, setKreditPeriod] = useState("");
  const [error, setError] = useState("");

  const paidAmount = Number(cashPaid) || 0;
  const changeAmount = Math.max(0, paidAmount - total);

  const handleConfirmCash = () => {
    if (!cashPaid.trim() || paidAmount <= 0) {
      setError("Uang dibayarkan wajib diisi dan harus lebih dari Rp 0");
      return;
    }

    if (paidAmount < total) {
      setError("Uang dibayarkan belum mencukupi total pembayaran");
      return;
    }

    onConfirm({ method: "Tunai", cashPaid: paidAmount });
  };

  const handleConfirmCredit = () => {
    if (!kreditPeriod) {
      setError("Pilih periode kredit terlebih dahulu");
      return;
    }

    onConfirm({ method: "Kredit", kreditPeriod });
  };

  const handleBack = () => {
    setMethod(null);
    setCashPaid("");
    setKreditPeriod("");
    setError("");
  };

  return (
    <Modal onClose={onClose} className="bg-white rounded-2xl w-full max-w-2xl mx-4 max-h-[90vh] overflow-y-auto shadow-2xl">
      <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
        <div>
          <h2 style={{ color: "#000000" }}>
            {method ? `Pembayaran ${method}` : "Pilih Metode Pembayaran"}
          </h2>
          <p className="text-sm mt-1" style={{ color: "#1a0408", opacity: 0.6 }}>
            Pembayaran kepada {payeeLabel}
          </p>
        </div>
        <button
          onClick={onClose}
          className="p-2 rounded-lg hover:bg-gray-100 transition-colors"
          style={{ color: "#1a0408" }}
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="px-6 py-5">
        {!method ? (
          <div className="space-y-3">
            <button
              type="button"
              onClick={() => setMethod("Tunai")}
              className="w-full flex items-center gap-4 px-5 py-4 rounded-lg border-2 text-left transition-colors hover:bg-gray-50"
              style={{ borderColor: "#27b446" }}
            >
              <div className="w-11 h-11 rounded-lg flex items-center justify-center" style={{ backgroundColor: "rgba(39,180,70,0.1)" }}>
                <Banknote className="w-6 h-6" style={{ color: "#27b446" }} />
              </div>
              <div>
                <p style={{ color: "#000000" }}>Tunai</p>
                <p className="text-sm mt-0.5" style={{ color: "#1a0408", opacity: 0.6 }}>
                  Bayar langsung dan catat nominal uang yang diberikan
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setMethod("Kredit")}
              className="w-full flex items-center gap-4 px-5 py-4 rounded-lg border-2 text-left transition-colors hover:bg-gray-50"
              style={{ borderColor: "#27b446" }}
            >
              <div className="w-11 h-11 rounded-lg flex items-center justify-center" style={{ backgroundColor: "rgba(39,180,70,0.1)" }}>
                <Landmark className="w-6 h-6" style={{ color: "#27b446" }} />
              </div>
              <div>
                <p style={{ color: "#000000" }}>Kredit</p>
                <p className="text-sm mt-0.5" style={{ color: "#1a0408", opacity: 0.6 }}>
                  Catat pembayaran dengan periode jatuh tempo atau cicilan
                </p>
              </div>
            </button>
          </div>
        ) : (
          <>
            <div className="p-4 rounded-lg mb-5" style={{ backgroundColor: "#fcfaff" }}>
              <p className="text-sm mb-2" style={{ color: "#1a0408", opacity: 0.7 }}>
                Total Pembayaran
              </p>
              <p className="text-3xl" style={{ color: "#000000" }}>
                Rp {total.toLocaleString("id-ID")}
              </p>
            </div>

            {method === "Tunai" ? (
              <div>
                <label className="block mb-2" style={{ color: "#000000" }}>
                  Uang Dibayarkan
                </label>
                <div className="relative">
                  <span className="absolute left-4 top-1/2 -translate-y-1/2" style={{ color: "#1a0408", opacity: 0.6 }}>
                    Rp
                  </span>
                  <input
                    type="number"
                    min={1}
                    placeholder="0"
                    value={cashPaid}
                    onChange={(event) => {
                      setCashPaid(event.target.value);
                      setError("");
                    }}
                    className="w-full pl-12 pr-4 py-3 rounded-lg border focus:outline-none focus:ring-2"
                    style={{
                      borderColor: error ? "#e40b18" : "#d1d5db",
                      color: "#1a0408",
                      "--tw-ring-color": error ? "#e40b18" : "#27b446",
                    } as CSSProperties}
                    autoFocus
                  />
                </div>

                {paidAmount >= total && (
                  <div className="mt-4 p-4 rounded-lg border-2" style={{ backgroundColor: "#27b446", borderColor: "#27b446" }}>
                    <p className="text-sm mb-1" style={{ color: "white", opacity: 0.85 }}>Kembalian</p>
                    <p className="text-2xl" style={{ color: "white" }}>
                      Rp {changeAmount.toLocaleString("id-ID")}
                    </p>
                  </div>
                )}
              </div>
            ) : (
              <div>
                <p className="mb-3" style={{ color: "#000000" }}>Pilih Periode Kredit</p>
                <div className="space-y-3">
                  {kreditPeriods.map((period) => (
                    <button
                      key={period.label}
                      type="button"
                      onClick={() => {
                        setKreditPeriod(period.label);
                        setError("");
                      }}
                      className="w-full flex items-center justify-between gap-4 px-5 py-4 rounded-lg border-2 text-left transition-colors"
                      style={{
                        borderColor: kreditPeriod === period.label ? "#27b446" : "#e2e8f0",
                        backgroundColor: kreditPeriod === period.label ? "rgba(39,180,70,0.07)" : "white",
                      }}
                    >
                      <span style={{ color: "#000000" }}>{period.label}</span>
                      <span className="text-sm" style={{ color: "#1a0408", opacity: 0.55 }}>
                        {period.description}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {error && (
              <div className="flex items-start gap-2 mt-4 p-3 rounded-lg" style={{ backgroundColor: "#fee2e2", color: "#991b1b" }}>
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                <p className="text-sm">{error}</p>
              </div>
            )}
          </>
        )}
      </div>

      <div className="px-6 py-4 border-t border-gray-200 flex gap-3">
        <button
          onClick={method ? handleBack : onClose}
          className="flex-1 py-3 rounded-lg border-2 transition-colors"
          style={{ borderColor: "#e40b18", color: "#e40b18" }}
        >
          {method ? "Kembali" : "Batal"}
        </button>
        {method && (
          <button
            onClick={method === "Tunai" ? handleConfirmCash : handleConfirmCredit}
            className="flex-1 py-3 rounded-lg text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: "#27b446" }}
          >
            {method === "Tunai" ? "Konfirmasi Pembayaran" : "Konfirmasi Kredit"}
          </button>
        )}
      </div>
    </Modal>
  );
}

"use client";
import { parseCsv } from "@/lib/csv";
import { useRef, useState } from "react";
import Modal from "./Modal";
import { ApiClientError } from "@/lib/api-client";
import { bulkUpdateStok } from "@/lib/stok-api";
import { X, Upload, FileSpreadsheet } from "lucide-react";

// ---------------------------------------------------------------------------
// Bulk Upload Stock Modal
// ---------------------------------------------------------------------------

interface BulkUploadStockModalProps {
  onClose: () => void;
  onDone: () => void;
}

export default function BulkUploadStockModal({ onClose, onDone }: BulkUploadStockModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState<{ success: number; failures: { row: number; sku: string; message: string }[] } | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setError("");
    setResult(null);

    if (!file) return;

    if (!file.name.match(/\.(csv)$/i)) {
      setError("Format file harus CSV");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setError("Ukuran file maksimal 5MB");
      return;
    }

    setUploadedFile(file);
  };

  const handleDownloadTemplate = () => {
    const headers = ["SKU", "Satuan", "Stok Baru", "Catatan"];
    const example = ["ind001", "Dus", "150", "Restok dari supplier"];

    const csvContent = [headers.join(","), example.join(",")].join("\n");

    const blob = new Blob(["\uFEFF" + csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);
    link.setAttribute("href", url);
    link.setAttribute("download", "template-bulk-upload-stok.csv");
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleUpload = async () => {
    if (!uploadedFile) {
      setError("Pilih file terlebih dahulu");
      return;
    }

    setProcessing(true);
    setError("");
    setResult(null);

    try {
      const text = await uploadedFile.text();
      const rows = parseCsv(text);
      if (rows.length < 2) {
        setError("File kosong atau tidak memiliki baris data.");
        return;
      }

      const header = rows[0].map((h) => h.trim().toLowerCase());
      const idxSku = header.indexOf("sku");
      const idxSatuan = header.indexOf("satuan");
      const idxQty = header.indexOf("stok baru");
      const idxCatatan = header.indexOf("catatan");
      if (idxSku < 0 || idxQty < 0) {
        setError("Kolom wajib 'SKU' dan 'Stok Baru' tidak ditemukan di baris header.");
        return;
      }

      const payloadRows: Array<{ sku: string; qty: number; satuan?: string; catatan?: string }> = [];
      const failures: { row: number; sku: string; message: string }[] = [];
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const sku = (idxSku >= 0 ? (r[idxSku] ?? "").trim() : "");
        const qty = Number(idxQty >= 0 ? (r[idxQty] ?? "").trim() : "");
        if (!sku) {
          failures.push({ row: i + 1, sku: "", message: "SKU wajib diisi." });
          continue;
        }
        if (!Number.isInteger(qty) || qty < 0) {
          failures.push({ row: i + 1, sku, message: "Stok baru wajib angka bulat >= 0." });
          continue;
        }
        payloadRows.push({
          sku,
          qty,
          satuan: idxSatuan >= 0 ? (r[idxSatuan] ?? "").trim() || undefined : undefined,
          catatan: idxCatatan >= 0 ? (r[idxCatatan] ?? "").trim() || undefined : undefined,
        });
      }

      const res = await bulkUpdateStok({ rows: payloadRows });
      setResult({ success: res.success, failures: [...failures, ...res.failures] });
      if (res.failures.length === 0 && failures.length === 0) {
        onDone();
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Gagal memproses file.");
    } finally {
      setProcessing(false);
    }
  };

  return (
    <Modal onClose={onClose} className="bg-white rounded-2xl w-full max-w-2xl mx-4 shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <div>
            <h2 style={{ color: '#000000' }}>Bulk Upload Stok</h2>
            <p className="text-sm mt-1" style={{ color: '#1a0408', opacity: 0.6 }}>
              Upload file CSV untuk update stok secara massal
            </p>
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
        <div className="px-6 py-6">
          {/* Download Template */}
          <div className="mb-6 p-4 rounded-lg border-2 border-dashed" style={{ borderColor: '#27b446', backgroundColor: 'rgba(39, 180, 70, 0.05)' }}>
            <div className="flex items-start gap-3">
              <FileSpreadsheet className="w-6 h-6 flex-shrink-0 mt-1" style={{ color: '#27b446' }} />
              <div className="flex-1">
                <p className="mb-1" style={{ color: '#000000' }}>Unduh Template</p>
                <p className="text-sm mb-3" style={{ color: '#1a0408', opacity: 0.6 }}>
                  Gunakan template ini sebagai panduan format file upload
                </p>
                <button
                  onClick={handleDownloadTemplate}
                  className="px-4 py-2 rounded-lg border transition-all hover:opacity-90 text-sm"
                  style={{
                    borderColor: '#27b446',
                    color: '#27b446'
                  }}
                >
                  Unduh Template CSV
                </button>
              </div>
            </div>
          </div>

          {/* File Upload */}
          <div className="mb-4">
            <label className="block mb-2 text-sm" style={{ color: '#1a0408' }}>
              Upload File <span style={{ color: '#e40b18' }}>*</span>
            </label>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="w-full px-4 py-8 rounded-lg border-2 border-dashed transition-colors flex flex-col items-center justify-center gap-3"
              style={{
                borderColor: uploadedFile ? '#27b446' : '#e5e7eb',
                backgroundColor: uploadedFile ? 'rgba(39, 180, 70, 0.05)' : 'transparent',
                color: uploadedFile ? '#27b446' : '#1a0408'
              }}
            >
              <Upload className="w-8 h-8" />
              <div className="text-center">
                {uploadedFile ? (
                  <>
                    <p className="mb-1" style={{ color: '#27b446' }}>✓ {uploadedFile.name}</p>
                    <p className="text-sm" style={{ color: '#1a0408', opacity: 0.6 }}>
                      Klik untuk mengganti file
                    </p>
                  </>
                ) : (
                  <>
                    <p className="mb-1">Klik untuk upload file</p>
                    <p className="text-sm" style={{ color: '#1a0408', opacity: 0.6 }}>
                      Format: CSV (Max 5MB)
                    </p>
                  </>
                )}
              </div>
            </button>
            {error && (
              <p className="text-sm mt-2" style={{ color: '#e40b18' }}>{error}</p>
            )}
          </div>

          {/* Result */}
          {result && (
            <div className="mb-4 p-4 rounded-lg" style={{ backgroundColor: 'rgba(39,180,70,0.08)', border: '1px solid rgba(39,180,70,0.25)' }}>
              <p style={{ color: '#166534', fontWeight: 600 }}>
                Berhasil: {result.success} baris
              </p>
              {result.failures.length > 0 && (
                <div className="mt-2 max-h-40 overflow-y-auto">
                  {result.failures.map((f, i) => (
                    <p key={i} className="text-sm mt-1" style={{ color: '#991b1b' }}>
                      Baris {f.row}{f.sku ? ` (${f.sku})` : ""}: {f.message}
                    </p>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Info */}
          <div className="p-4 rounded-lg" style={{ backgroundColor: '#f9fafb' }}>
            <p className="text-sm mb-2" style={{ color: '#000000' }}>Format File:</p>
            <ul className="text-sm space-y-1" style={{ color: '#1a0408', opacity: 0.8 }}>
              <li>• Kolom 1: SKU (wajib)</li>
              <li>• Kolom 2: Satuan (opsional — nama/kode satuan; kosong = satuan pertama)</li>
              <li>• Kolom 3: Stok Baru (wajib, angka)</li>
              <li>• Kolom 4: Catatan (opsional)</li>
            </ul>
            <p className="text-sm mt-2" style={{ color: '#1a0408', opacity: 0.6 }}>
              Hanya update stok untuk produk yang sudah ada. SKU yang belum ada akan ditolak — buat produknya dulu lewat menu Produk.
            </p>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-gray-200 flex flex-wrap gap-3">
          <button
            onClick={onClose}
            className="flex-1 py-3 rounded-lg border transition-colors"
            style={{
              borderColor: '#e40b18',
              color: '#e40b18'
            }}
          >
            Batal
          </button>
          <button
            onClick={handleUpload}
            disabled={!uploadedFile || processing}
            className="flex-1 py-3 rounded-lg text-white transition-opacity hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
            style={{ backgroundColor: '#27b446' }}
          >
            {processing ? "Memproses..." : "Upload & Proses"}
          </button>
        </div>
    </Modal>
  );
}

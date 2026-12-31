"use client";
import { parseCsv } from "@/lib/csv";
import { useRef, useState } from "react";
import Modal from "./Modal";
import { ApiClientError } from "@/lib/api-client";
import { bulkUpsertProduk } from "@/lib/product-api";
import { statusToIsActive, STATUS_HEADER_ALIASES } from "./BulkUploadReference";
import type { CreateProdukInput, KategoriDTO, MerkDTO, SatuanDTO } from "@/lib/product-types";
import { X, Upload } from "lucide-react";

// ---------------------------------------------------------------------------
// Bulk Upload Modal — parsing CSV nyata lalu membuat produk via API.
// ---------------------------------------------------------------------------

interface BulkUploadModalProps {
  onClose: () => void;
  onDone: () => void;
  satuanList: SatuanDTO[];
  merkList: MerkDTO[];
  kategoriList: KategoriDTO[];
}

export default function ProdukBulkUploadModal({ onClose, onDone, satuanList, merkList, kategoriList }: BulkUploadModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState<{ success: number; failures: { row: number; sku: string; message: string }[] } | null>(null);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setError("");
    setResult(null);

    if (!file) return;

    if (!file.name.endsWith('.csv') && !file.name.endsWith('.xlsx')) {
      setError("Format file tidak valid. Gunakan CSV (XLSX belum didukung).");
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setError("Ukuran file maksimal 10MB");
      return;
    }

    setSelectedFile(file);
  };

  const handleUpload = async () => {
    if (!selectedFile) {
      setError("Pilih file terlebih dahulu");
      return;
    }
    if (!fileInputRef.current) return;

    setProcessing(true);
    setError("");
    setResult(null);

    try {
      const text = await selectedFile.text();
      const rows = parseCsv(text);
      if (rows.length < 2) {
        setError("File kosong atau tidak memiliki baris data.");
        return;
      }

      const header = rows[0].map((h) => h.trim().toLowerCase());
      const idx = {
        sku: header.indexOf("sku"),
        nama: header.indexOf("nama produk"),
        merk: header.indexOf("merk"),
        kategori: header.indexOf("kategori"),
        satuan: header.indexOf("satuan"),
        kodeItem: header.indexOf("kode item"),
        harga: header.indexOf("harga"),
        status: STATUS_HEADER_ALIASES.map((n) => header.indexOf(n)).find((i) => i >= 0) ?? -1,
        deskripsi: header.indexOf("deskripsi"),
        gambar: header.indexOf("url gambar"),
      };
      if (idx.sku < 0 || idx.nama < 0) {
        setError("Kolom wajib 'SKU' dan 'Nama Produk' tidak ditemukan di baris header.");
        return;
      }

      const failures: { row: number; sku: string; message: string }[] = [];
      let success = 0;
      // Kelompokkan baris per SKU agar produk multi-satuan (beberapa baris CSV
      // dengan SKU sama) dikirim sebagai SATU payload — konsisten dengan create
      // manual yang menerima array satuan.
      const grouped = new Map<
        string,
        CreateProdukInput
      >();

      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const get = (col: number) => (col >= 0 ? (r[col] ?? "").trim() : "");

        const sku = get(idx.sku);
        const nama = get(idx.nama);
        if (!sku || !nama) {
          failures.push({ row: i + 1, sku, message: "SKU dan Nama Produk wajib diisi." });
          continue;
        }

        const merkNama = get(idx.merk);
        const kategoriNama = get(idx.kategori);
        const satuanNama = get(idx.satuan);
        const kodeItem = get(idx.kodeItem);
        const harga = Number(get(idx.harga));

        const merk = merkList.find((m) => m.nama.toLowerCase() === merkNama.toLowerCase());
        const kategori = kategoriList.find((k) => k.nama.toLowerCase() === kategoriNama.toLowerCase());
        const satuan = satuanList.find((s) => s.nama.toLowerCase() === satuanNama.toLowerCase());

        if (!merk || !kategori || !satuan) {
          failures.push({ row: i + 1, sku, message: "Merk, Kategori, atau Satuan tidak ditemukan di master data." });
          continue;
        }
        if (!kodeItem || !Number.isFinite(harga) || harga <= 0) {
          failures.push({ row: i + 1, sku, message: "Kode item dan harga (angka > 0) wajib diisi." });
          continue;
        }

        // Kolom OPSIONAL status → status produk; 'tidak aktif' tetap dikenali
        // utk kompatibilitas. Kosong/tak dikenal → field tidak dikirim
        // (default server = aktif).
        const statusRaw = get(idx.status);
        const isActiveVal = statusToIsActive(statusRaw);
        const status =
          isActiveVal === false || statusRaw.trim().toLowerCase() === "tidak aktif"
            ? "inactive" as const
            : isActiveVal === true
              ? "active" as const
              : undefined;

        const existing = grouped.get(sku);
        const satuanRow = { satuanKode: satuan.kode, kodeItem, harga };
        if (existing) {
          // Baris berikutnya utk SKU yang sama → tambahkan satuan ke produk tsb.
          if (existing.satuan.some((s) => s.satuanKode === satuan.kode)) {
            failures.push({ row: i + 1, sku, message: `Satuan "${satuanNama}" untuk SKU ini sudah diisi di baris sebelumnya.` });
            continue;
          }
          existing.satuan.push(satuanRow);
        } else {
          grouped.set(sku, {
            sku,
            nama,
            deskripsi: get(idx.deskripsi) || "",
            gambarUrl: get(idx.gambar) || "",
            kategoriKode: kategori.kode,
            merkKode: merk.kode,
            ...(status !== undefined ? { status } : {}),
            satuan: [satuanRow],
          });
        }
      }

      const payload = [...grouped.values()];
      if (payload.length === 0) {
        setResult({ success: 0, failures });
        return;
      }

      try {
        // Upsert: SKU sudah ada → update, belum ada → create (server-side).
        const res = await bulkUpsertProduk(payload);
        success = res.success;
        failures.push(...res.failures);
      } catch (err) {
        failures.push({
          row: 1,
          sku: "",
          message: err instanceof ApiClientError ? err.message : "Gagal memproses bulk upload.",
        });
      }

      setResult({ success, failures });
      if (failures.length === 0) {
        onDone();
      }
    } catch {
      setError("Gagal membaca file. Pastikan file CSV valid.");
    } finally {
      setProcessing(false);
    }
  };

  const handleDownloadSample = () => {
    // Contoh memakai master data yang umum: Merk "Indomie Update", Kategori
    // "Makanan & Minuman", Satuan "Lusin Besar"/"Dus" (sesuaikan bila berubah).
    // Baris dengan SKU sama digabung menjadi satu produk multi-satuan.
    const csvContent = [
      "SKU,Nama Produk,Merk,Kategori,Satuan,Kode Item,Harga,Status,Deskripsi,URL Gambar",
      "BRG-001,Contoh Produk,Indomie Update,Makanan & Minuman,Lusin Besar,BRG-001-003,100000,active,Contoh deskripsi,",
      "BRG-001,Contoh Produk,Indomie Update,Makanan & Minuman,Dus,BRG-001-004,55000,active,Contoh deskripsi,",
      "ind001,Indomie Goreng Spesial,Indomie Update,Makanan & Minuman,Dus,ind001-004,55500,Nonaktif,Update via bulk,",
    ].join("\n");
    const blob = new Blob(["\uFEFF" + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample-produk.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.URL.revokeObjectURL(url);
  };

  return (
    <Modal onClose={onClose} className="bg-white rounded-2xl w-full max-w-2xl mx-4 shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <div>
            <h2 style={{ color: '#000000' }}>Upload Produk Bulk</h2>
            <p className="text-sm mt-1" style={{ color: '#1a0408', opacity: 0.6 }}>
              Upload file CSV (maksimal 10MB)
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
          {/* Upload Area */}
          <div
            className="border-2 border-dashed rounded-xl p-8 text-center cursor-pointer transition-colors hover:border-opacity-100"
            style={{ borderColor: 'rgba(39,180,70,0.5)' }}
            onClick={() => fileInputRef.current?.click()}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv"
              onChange={handleFileChange}
              className="hidden"
            />
            <Upload className="w-16 h-16 mx-auto mb-4" style={{ color: '#27b446', opacity: 0.6 }} />
            {selectedFile ? (
              <div>
                <p style={{ color: '#27b446' }}>
                  ✓ {selectedFile.name}
                </p>
                <p className="text-sm mt-1" style={{ color: '#1a0408', opacity: 0.6 }}>
                  {(selectedFile.size / 1024).toFixed(2)} KB
                </p>
              </div>
            ) : (
              <div>
                <p style={{ color: '#000000' }}>
                  Klik untuk memilih file atau drag & drop
                </p>
                <p className="text-sm mt-1" style={{ color: '#1a0408', opacity: 0.6 }}>
                  CSV, maksimal 10MB
                </p>
              </div>
            )}
          </div>

          {error && (
            <div className="mt-4 px-4 py-3 rounded-lg" style={{ backgroundColor: '#fee2e2' }}>
              <p style={{ color: '#e40b18' }}>⚠ {error}</p>
            </div>
          )}

          {result && (
            <div className="mt-4 p-4 rounded-lg" style={{ backgroundColor: 'rgba(39,180,70,0.08)', border: '1px solid rgba(39,180,70,0.25)' }}>
              <p style={{ color: '#166534', fontWeight: 600 }}>
                Berhasil: {result.success} produk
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

          {/* Info Template */}
          <div className="mt-6 p-4 rounded-lg border border-gray-200" style={{ backgroundColor: '#f9fafb' }}>
            <div className="flex items-center justify-between mb-2">
              <p style={{ color: '#000000' }}>Format File:</p>
              <button
                onClick={handleDownloadSample}
                className="text-sm px-3 py-1 rounded transition-colors"
                style={{
                  color: '#27b446',
                  textDecoration: 'underline'
                }}
              >
                Unduh Sample File
              </button>
            </div>
            <p className="text-sm mb-2" style={{ color: '#1a0408', opacity: 0.7 }}>
              File harus memiliki kolom berikut (sesuai urutan):
            </p>
            <div className="text-sm font-mono p-3 rounded border border-gray-300 bg-white" style={{ color: '#1a0408' }}>
              SKU, Nama Produk, Merk, Kategori, Satuan, Kode Item, Harga, Status, Deskripsi, URL Gambar
            </div>
            <p className="text-sm mt-2" style={{ color: '#1a0408', opacity: 0.6 }}>
              Format sama dengan tambah produk manual. Merk, Kategori, dan Satuan harus sudah ada di master data (Kelola Merk / Kategori / Satuan).
            </p>
            <p className="text-sm mt-1" style={{ color: '#1a0408', opacity: 0.6 }}>
              Kolom opsional: Status (Aktif/Nonaktif, default Aktif).
            </p>
            <p className="text-sm mt-1" style={{ color: '#1a0408', opacity: 0.6 }}>
              Upsert: bila SKU sudah ada, data produk diperbarui; bila belum ada, produk baru dibuat. Stok per satuan otomatis dibuat.
            </p>
            <p className="text-sm mt-1" style={{ color: '#1a0408', opacity: 0.6 }}>
              Produk multi-satuan: tulis beberapa baris dengan SKU yang sama (satu baris per satuan).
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
            disabled={!selectedFile || processing}
            className="flex-1 py-3 rounded-lg text-white transition-opacity hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed"
            style={{ backgroundColor: '#27b446' }}
          >
            {processing ? "Memproses..." : "Upload File"}
          </button>
        </div>
    </Modal>
  );
}

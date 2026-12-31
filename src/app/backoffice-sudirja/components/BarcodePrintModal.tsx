"use client";
import NextImage from "next/image";
import { useEffect, useState } from "react";
import Modal from "./Modal";
import { ApiClientError } from "@/lib/api-client";
import { formatRupiah, renderBarcode } from "@/lib/product-api";
import type { ProdukDTO } from "@/lib/product-types";
import { X, Printer } from "lucide-react";

// ---------------------------------------------------------------------------
// Barcode Print Modal — label mengikuti contoh (nama produk di atas, barcode
// di tengah, kode item + satuan, harga besar di bawah).
// ---------------------------------------------------------------------------

function BarcodeLabelCard({
  nama,
  satuanNama,
  kodeItem,
  harga,
  barcodeUrl,
}: {
  nama: string;
  satuanNama: string;
  kodeItem: string;
  harga: number;
  barcodeUrl: string;
}) {
  return (
    <div
      className="barcode-label"
      style={{
        width: 220,
        border: '1px solid #000',
        borderRadius: 6,
        padding: '10px 10px 8px',
        textAlign: 'center',
        backgroundColor: '#fff',
        pageBreakInside: 'avoid'
      }}
    >
      <p style={{ fontSize: 11, fontWeight: 600, color: '#000', lineHeight: 1.25, margin: '0 0 6px' }}>{nama}</p>
      <NextImage unoptimized loading="eager" width={240} height={42} src={barcodeUrl} alt={`Barcode ${kodeItem}`} style={{ width: '100%', height: 42, objectFit: 'contain', display: 'block' }} />
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'center', gap: 6, marginTop: 4 }}>
        <span style={{ fontSize: 13, fontWeight: 700, color: '#000', fontFamily: 'monospace' }}>{kodeItem}</span>
        <span style={{ fontSize: 9, fontWeight: 500, color: '#000' }}>{satuanNama}</span>
      </div>
      <p style={{ fontSize: 17, fontWeight: 800, color: '#000', margin: '2px 0 0' }}>{formatRupiah(harga)}</p>
    </div>
  );
}

export default function BarcodePrintModal({ product, onClose }: { product: ProdukDTO; onClose: () => void }) {
  const [barcodes, setBarcodes] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        // Independent barcode renders — run in parallel.
        const entries = await Promise.all(
          (product.satuan ?? []).map(async (s) => {
            const res = await renderBarcode(s.kodeItem, "CODE128", false);
            return [s.kodeItem, res.dataUrl] as const;
          }),
        );
        if (!cancelled) setBarcodes(Object.fromEntries(entries));
      } catch (err) {
        if (!cancelled) setError(err instanceof ApiClientError ? err.message : "Gagal membuat barcode.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [product]);

  const satuanNama = (kode: string) => product.satuan.find((s) => s.satuanKode === kode)?.satuanNama ?? kode;

  return (
    <Modal onClose={onClose} className="bg-white rounded-2xl w-full max-w-3xl mx-4 max-h-[90vh] overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <div>
            <h2 style={{ color: '#000000' }}>Cetak Barcode</h2>
            <p style={{ color: '#27b446' }}>{product.sku} — {product.nama}</p>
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
        <div className="overflow-y-auto max-h-[calc(90vh-160px)] px-6 py-4">
          {loading ? (
            <div className="py-12 text-center">
              <p style={{ color: '#1a0408', opacity: 0.6 }}>Membuat barcode...</p>
            </div>
          ) : error ? (
            <div className="p-4 rounded-lg" style={{ backgroundColor: '#fee2e2', color: '#991b1b' }}>
              <p className="text-sm">⚠ {error}</p>
            </div>
          ) : (product.satuan ?? []).length === 0 ? (
            <div className="py-12 text-center">
              <p style={{ color: '#1a0408', opacity: 0.6 }}>Produk ini belum memiliki satuan/kode item.</p>
            </div>
          ) : (
            <>
              <p className="text-sm mb-4" style={{ color: '#1a0408', opacity: 0.6 }}>
                Preview label — hanya area label yang akan tercetak.
              </p>
              <div className="barcode-print-area grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
                {(product.satuan ?? []).map((s) => (
                  <BarcodeLabelCard
                    key={s.satuanKode}
                    nama={product.nama}
                    satuanNama={satuanNama(s.satuanKode)}
                    kodeItem={s.kodeItem}
                    harga={Number(s.harga)}
                    barcodeUrl={barcodes[s.kodeItem] ?? ""}
                  />
                ))}
              </div>
            </>
          )}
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
            Tutup
          </button>
          <button
            onClick={() => window.print()}
            disabled={loading || !!error || (product.satuan ?? []).length === 0}
            className="flex-1 py-3 rounded-lg text-white transition-opacity hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
            style={{ backgroundColor: '#27b446' }}
          >
            <Printer className="w-4 h-4" />
            Cetak
          </button>
        </div>
    </Modal>
  );
}

"use client";
import { labaItemDto, round2 } from "@/lib/perhitungan-pembelian";
import { Fragment } from "react";
import { formatRp } from "@/lib/format-rupiah";
import Modal from "./Modal";
import type { PembelianDTO } from "@/lib/pembelian-types";
import { X, Building2, Calendar, TrendingUp, TrendingDown, Layers } from "lucide-react";
import { fmtWib } from "@/lib/date-utils";

// ---------------------------------------------------------------------------
// Detail Modal
// ---------------------------------------------------------------------------

export default function PembelianDetailModal({ data, onClose, onDelete }: { data: PembelianDTO; onClose: () => void; onDelete: (id: number) => void }) {
  return (
    <Modal onClose={onClose} className="bg-white rounded-2xl w-full max-w-4xl mx-4 max-h-[90vh] overflow-hidden shadow-2xl flex flex-col">
        <div className="px-6 py-4 border-b border-gray-200 flex items-center justify-between">
          <div>
            <h2 style={{ color: '#000000' }}>Detail Pembelian</h2>
            <p style={{ color: '#27b446', fontFamily: 'monospace' }}>{data.noPembelian}</p>
          </div>
          <button onClick={onClose} className="p-2 rounded-lg hover:bg-gray-100 transition-colors" style={{ color: '#1a0408' }}>
            <X className="w-5 h-5" />
          </button>
        </div>
        <div className="overflow-y-auto px-6 py-4 flex-1">
          <div className="grid grid-cols-1 gap-4 mb-5 sm:grid-cols-2">
            <div className="p-4 rounded-lg border-2" style={{ borderColor: '#27b446', backgroundColor: 'rgba(39, 180, 70, 0.05)' }}>
              <p className="text-sm mb-1 flex items-center gap-2" style={{ color: '#1a0408', opacity: 0.6 }}>
                <Building2 className="w-4 h-4" /> Supplier
              </p>
              <p className="font-medium" style={{ color: '#000000' }}>{data.supplier.nama}</p>
              <p className="text-xs font-mono" style={{ color: '#27b446' }}>{data.supplier.kode}</p>
            </div>
            <div className="p-4 rounded-lg" style={{ backgroundColor: '#f9fafb' }}>
              <p className="text-sm mb-1 flex items-center gap-2" style={{ color: '#1a0408', opacity: 0.6 }}>
                <Calendar className="w-4 h-4" /> Tanggal
              </p>
              <p style={{ color: '#1a0408' }}>{fmtWib(data.tanggal, "dd MMM yyyy")}</p>
            </div>
          </div>

          {/* Daftar Produk (judul kartu ala desain V3.1) */}
          <h3 className="mb-3" style={{ color: '#000000' }}>Daftar Produk</h3>
          <div className="rounded-lg border border-gray-200 overflow-hidden mb-5">
            <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] lg:min-w-0">
              <thead style={{ backgroundColor: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
                <tr>
                  <th className="px-4 py-2 text-left text-xs" style={{ color: '#000000' }}>SKU</th>
                  <th className="px-4 py-2 text-left text-xs" style={{ color: '#000000' }}>Nama Produk</th>
                  <th className="px-4 py-2 text-center text-xs" style={{ color: '#000000' }}>Satuan</th>
                  <th className="px-4 py-2 text-center text-xs" style={{ color: '#000000' }}>Qty</th>
                  <th className="px-4 py-2 text-right text-xs" style={{ color: '#000000' }}>Harga Beli</th>
                  <th className="px-4 py-2 text-right text-xs" style={{ color: '#000000' }}>Harga Jual</th>
                  <th className="px-4 py-2 text-center text-xs" style={{ color: '#000000' }}>Diskon</th>
                  <th className="px-4 py-2 text-right text-xs" style={{ color: '#000000' }}>Total</th>
                  <th className="px-4 py-2 text-right text-xs" style={{ color: '#000000' }}>Laba</th>
                </tr>
              </thead>
              <tbody>
                {data.items.map((it) => {
                  // Data lama mungkin belum punya pecahan → aman tanpa pecahan.
                  const pecahan = Array.isArray(it.pecahan) ? it.pecahan : [];
                  return (
                    <Fragment key={it.id}>
                      <tr className="border-b border-gray-100 last:border-0">
                        <td className="px-4 py-2">
                          <p className="text-xs font-mono" style={{ color: '#27b446' }}>{it.sku}</p>
                        </td>
                        <td className="px-4 py-2">
                          <p style={{ color: '#1a0408' }}>{it.namaProduk}</p>
                          {it.isRepack && (
                            <span className="inline-block mt-1 px-2 py-0.5 rounded text-xs text-white" style={{ backgroundColor: '#27b446' }}>
                              Repack ({it.jumlahRepack}x)
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-2 text-center" style={{ color: '#1a0408' }}>{it.satuanNama ?? "-"}</td>
                        <td className="px-4 py-2 text-center" style={{ color: '#1a0408' }}>{it.qty}</td>
                        <td className="px-4 py-2 text-right" style={{ color: '#1a0408' }}>{formatRp(it.hargaBeli)}</td>
                        <td className="px-4 py-2 text-right" style={{ color: '#1a0408' }}>{formatRp(it.hargaJual)}</td>
                        <td className="px-4 py-2 text-center" style={{ color: '#1a0408' }}>{it.diskon > 0 ? `${it.diskon}%` : "-"}</td>
                        <td className="px-4 py-2 text-right">
                          <p style={{ color: '#000000' }}>{formatRp(it.subtotal)}</p>
                          {it.biayaRepack > 0 && (
                            <p className="text-xs" style={{ color: '#1a0408', opacity: 0.6 }}>Repack: +{formatRp(it.biayaRepack)}</p>
                          )}
                        </td>
                        <td className="px-4 py-2 text-right">
                          {(() => {
                            const labaItem = round2(labaItemDto(it));
                            return (
                              <>
                                <p style={{ color: labaItem < 0 ? '#e40b18' : '#27b446' }}>{formatRp(labaItem)}</p>
                                <p className="text-xs" style={{ color: '#1a0408', opacity: 0.6 }}>
                                  ({it.hargaBeli > 0 ? `${round2(((it.hargaJual - it.hargaBeli * (1 - it.diskon / 100)) / it.hargaBeli) * 100)}%` : "—"})
                                </p>
                              </>
                            );
                          })()}
                        </td>
                      </tr>
                      {pecahan.map((p) => {
                        // Data lama mungkin belum punya hargaJualSatuan → guard.
                        const hargaJualSatuan = typeof p.hargaJualSatuan === "number" ? p.hargaJualSatuan : null;
                        const labaBaris = round2(((hargaJualSatuan ?? 0) - p.hargaBeliAlokasi) * p.qty);
                        return (
                        <tr key={`${it.id}-pecahan-${p.id}`} style={{ backgroundColor: '#fcfaff' }}>
                          <td className="px-4 py-1.5" />
                          <td className="px-4 py-1.5 pl-8">
                            <span className="inline-flex items-center gap-1 text-xs" style={{ color: '#27b446' }}>
                              <Layers className="w-3 h-3" /> Pecahan
                            </span>
                          </td>
                          <td className="px-4 py-1.5 text-center text-xs" style={{ color: '#1a0408', opacity: 0.85 }}>{p.satuanNama ?? "-"}</td>
                          <td className="px-4 py-1.5 text-center text-xs" style={{ color: '#1a0408', opacity: 0.85 }}>
                            {p.qty}
                            <span className="block text-[10px]" style={{ opacity: 0.7 }}>
                              {p.isiBase === null ? "isi —" : `isi ${p.isiBase} g`}
                            </span>
                          </td>
                          <td className="px-4 py-1.5 text-right text-xs" style={{ color: '#1a0408', opacity: 0.85 }}>{formatRp(p.hargaBeliAlokasi)}</td>
                          <td className="px-4 py-1.5 text-right text-xs" style={{ color: hargaJualSatuan === null ? '#1a0408' : undefined, opacity: hargaJualSatuan === null ? 0.5 : 0.85 }}>
                            {hargaJualSatuan === null ? "—" : formatRp(hargaJualSatuan)}
                          </td>
                          <td className="px-4 py-1.5 text-center text-xs" style={{ color: '#1a0408', opacity: 0.5 }}>—</td>
                          <td className="px-4 py-1.5 text-right text-xs" style={{ color: '#000000' }}>{formatRp(p.subtotalAlokasi)}</td>
                          <td className="px-4 py-1.5 text-right text-xs" style={{ color: labaBaris < 0 ? '#e40b18' : '#27b446' }}>
                            {hargaJualSatuan === null ? "—" : formatRp(labaBaris)}
                          </td>
                        </tr>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
            </div>
          </div>

          <div className="p-4 rounded-lg border-2" style={{ borderColor: '#27b446', backgroundColor: 'rgba(39, 180, 70, 0.05)' }}>
            <h3 className="mb-3" style={{ color: '#000000' }}>Ringkasan</h3>
            <div className="flex justify-between text-sm mb-1">
              <span style={{ color: '#1a0408', opacity: 0.7 }}>Subtotal Pembelian</span>
              <span style={{ color: '#1a0408' }}>{formatRp(round2(data.totalPembelian - data.totalBiayaRepack))}</span>
            </div>
            {data.totalBiayaRepack > 0 && (
              <div className="flex justify-between text-sm mb-1">
                <span style={{ color: '#1a0408', opacity: 0.7 }}>Total Biaya Repack</span>
                <span style={{ color: '#1a0408' }}>{formatRp(data.totalBiayaRepack)}</span>
              </div>
            )}
            {data.totalPpn > 0 && (
              <div className="flex justify-between text-sm mb-1">
                <span style={{ color: '#1a0408', opacity: 0.7 }}>PPn ({data.ppn}%)</span>
                <span style={{ color: '#1a0408' }}>{formatRp(data.totalPpn)}</span>
              </div>
            )}
            <div className="pt-2 border-t-2 border-gray-300 flex justify-between items-center">
              <span className="text-lg" style={{ color: '#000000' }}>Grand Total</span>
              <span className="text-xl" style={{ color: '#27b446' }}>{formatRp(data.grandTotal)}</span>
            </div>
            {/* Metode bayar + jadwal hutang (fitur Hutang) */}
            <div className="pt-2 border-t border-gray-200 space-y-1">
              <div className="flex justify-between text-sm">
                <span style={{ color: '#1a0408', opacity: 0.7 }}>Metode Bayar</span>
                <span style={{ color: data.metodeBayar === 'Kredit' ? '#e40b18' : '#1a0408', fontWeight: 500 }}>{data.metodeBayar}</span>
              </div>
              {data.metodeBayar === 'Kredit' && (
                <>
                  <div className="flex justify-between text-sm">
                    <span style={{ color: '#1a0408', opacity: 0.7 }}>Periode Kredit</span>
                    <span style={{ color: '#1a0408' }}>{data.periodeKredit ?? '-'}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span style={{ color: '#1a0408', opacity: 0.7 }}>Jatuh Tempo</span>
                    <span style={{ color: '#1a0408' }}>{data.jatuhTempo ? fmtWib(data.jatuhTempo, 'dd MMM yyyy') : '-'}</span>
                  </div>
                  <div className="flex justify-between text-sm">
                    <span style={{ color: '#1a0408', opacity: 0.7 }}>Sisa Hutang</span>
                    <span style={{ color: data.sisaHutang > 0 ? '#e40b18' : '#27b446', fontWeight: 600 }}>{formatRp(data.sisaHutang)}</span>
                  </div>
                </>
              )}
            </div>
            <div className="pt-2 border-t border-gray-200 flex justify-between items-center">
              <div>
                <p style={{ color: '#000000' }}>Total Laba (Estimasi)</p>
                <p className="text-sm" style={{ color: '#1a0408', opacity: 0.6 }}>Jika semua produk terjual</p>
              </div>
              <p className="text-2xl flex items-center gap-1" style={{ color: data.estimasiLaba < 0 ? '#e40b18' : '#27b446' }}>
                {data.estimasiLaba < 0 ? <TrendingDown className="w-5 h-5" /> : <TrendingUp className="w-5 h-5" />} {formatRp(data.estimasiLaba)}
              </p>
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-gray-200 flex flex-wrap items-center justify-between gap-3">
          <button onClick={() => onDelete(data.id)}
            className="px-4 py-2 rounded-lg text-white transition-opacity hover:opacity-90"
            style={{ backgroundColor: '#e40b18' }}>
            Hapus (kembalikan stok)
          </button>
          <button onClick={onClose} className="px-5 py-2 rounded-lg border transition-colors hover:bg-red-50"
            style={{ borderColor: '#e40b18', color: '#e40b18' }}>Tutup</button>
        </div>
    </Modal>
  );
}

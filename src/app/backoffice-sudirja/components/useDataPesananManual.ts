import { useEffect, useMemo, useState } from "react";
import { searchPesananProduk } from "@/lib/pesanan-api";
import { listPelanggan } from "@/lib/pelanggan-api";
import { validatePromoVoucher } from "@/lib/promo-api";

// Hasil hanya berlaku untuk permintaan aktif. Menghapus pencarian langsung
// menyembunyikan hasil lama, termasuk bila pengguna mengetik ulang kata yang sama.
function useHasil<T>(ambil: (() => Promise<T>) | null, delay: number) {
  const [hasil, setHasil] = useState<{ ambil: () => Promise<T>; data: T | null }>();
  useEffect(() => {
    if (!ambil) return;
    let aktif = true;
    const timer = setTimeout(async () => {
      const data = await ambil().catch(() => null);
      if (aktif) setHasil({ ambil, data });
    }, delay);
    return () => {
      aktif = false;
      clearTimeout(timer);
    };
  }, [ambil, delay]);
  const terkini = hasil?.ambil === ambil;
  return { data: terkini ? hasil?.data : undefined, loading: !!ambil && !terkini };
}

export function useDataPesananManual(produk: string, pelanggan: string, kode: string, subtotal: number) {
  const cariProduk = useMemo(() => produk.trim()
    ? () => searchPesananProduk(produk.trim(), 5) : null, [produk]);
  const cariPelanggan = useMemo(() => pelanggan.trim()
    ? () => listPelanggan({ search: pelanggan.trim(), pageSize: 8 }) : null, [pelanggan]);
  const cekVoucher = useMemo(() => kode.trim()
    ? () => validatePromoVoucher(kode.trim(), subtotal) : null, [kode, subtotal]);

  const barang = useHasil(cariProduk, 300);
  const pembeli = useHasil(cariPelanggan, 300);
  const voucher = useHasil(cekVoucher, 350);
  const info = voucher.data;
  return {
    gagalProduk: barang.data === null,
    gagalPelanggan: pembeli.data === null,
    searchResults: barang.data ?? [],
    pelangganResults: pembeli.data?.items ?? [],
    pelangganSearching: pembeli.loading,
    validatingVoucher: voucher.loading,
    voucherInfo: info === undefined ? null : {
      valid: info?.valid ?? false,
      message: info?.message ?? "Gagal memvalidasi voucher.",
      diskonAmount: info?.promo?.diskonAmount,
      tipe: info?.promo?.tipe,
      nilaiDiskon: info?.promo?.nilaiDiskon,
      maksimalDiskon: info?.promo?.maksimalDiskon,
    },
  };
}

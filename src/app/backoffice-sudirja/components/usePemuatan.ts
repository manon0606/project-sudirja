"use client";

import { useCallback, useEffect, useRef } from "react";

/** Muat saat filter berubah. Refresh manual selalu memakai filter yang masih aktif.
 * Sinyal membatalkan penerapan respons lama, bukan transaksi di server. */
export function usePemuatan(ambil: (signal: AbortSignal) => Promise<void>) {
  const aktif = useRef<(() => Promise<void>) | null>(null);

  useEffect(() => {
    let terakhir: AbortController | undefined;
    const muat = () => {
      terakhir?.abort();
      terakhir = new AbortController();
      return ambil(terakhir.signal);
    };
    aktif.current = muat;
    void muat();
    return () => {
      terakhir?.abort();
      aktif.current = null;
    };
  }, [ambil]);

  return useCallback(async () => {
    await aktif.current?.();
  }, []);
}

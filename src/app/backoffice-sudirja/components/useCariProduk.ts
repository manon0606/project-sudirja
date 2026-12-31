"use client";

import { useEffect, useMemo, useState } from "react";
import { listProduk } from "@/lib/product-api";
import type { ProdukDTO } from "@/lib/product-types";

export function useCariProduk(input: string) {
  const search = input.trim();
  const query = useMemo(() => ({ search, pageSize: 6 }), [search]);
  const [hasil, setHasil] = useState<{ query: typeof query; items: ProdukDTO[] | null }>();

  useEffect(() => {
    if (!query.search) return;
    let aktif = true;
    const timer = setTimeout(async () => {
      try {
        const { items } = await listProduk(query);
        if (aktif) setHasil({ query, items });
      } catch {
        if (aktif) setHasil({ query, items: null });
      }
    }, 300);
    return () => {
      aktif = false;
      clearTimeout(timer);
    };
  }, [query]);

  const items = hasil?.query === query ? hasil.items : undefined;
  return { results: items ?? [], searching: !!search && items === undefined, gagal: items === null };
}

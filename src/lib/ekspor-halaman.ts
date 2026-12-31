interface Halaman<T> {
  items: T[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

/** Unduh hanya setelah seluruh halaman konsisten, termasuk bila daftar berubah di tengah ekspor. */
export async function ambilSemuaHalaman<T extends { id: number }>(
  ambil: (halaman: { page: number; pageSize: number }) => Promise<Halaman<T>>,
): Promise<T[]> {
  const hasil: T[] = [];
  const ids = new Set<number>();
  let total: number | undefined;
  for (let page = 1; ; page++) {
    const { items, pagination: meta } = await ambil({ page, pageSize: 100 });
    total ??= meta.total;
    if (meta.page !== page || meta.total !== total || meta.pageSize <= 0 ||
        meta.totalPages !== Math.max(1, Math.ceil(total / meta.pageSize)) ||
        items.length !== Math.min(meta.pageSize, total - hasil.length)) {
      throw new Error("Data ekspor tidak lengkap. Muat ulang lalu coba lagi.");
    }
    for (const item of items) {
      if (ids.has(item.id)) throw new Error("Data berubah selama ekspor. Silakan ulangi.");
      ids.add(item.id);
      hasil.push(item);
    }
    if (hasil.length === total) return hasil;
  }
}

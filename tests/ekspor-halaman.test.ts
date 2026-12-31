import { test } from "node:test";
import assert from "node:assert/strict";
import { ambilSemuaHalaman } from "@/lib/ekspor-halaman";

function halaman(page: number, total: number) {
  const awal = (page - 1) * 100;
  return {
    items: Array.from({ length: Math.min(total - awal, 100) }, (_, i) => ({ id: awal + i + 1 })),
    pagination: { page, pageSize: 100, total, totalPages: Math.max(1, Math.ceil(total / 100)) },
  };
}

for (const jumlah of [0, 100, 251, 1001]) {
  test(`ekspor ${jumlah} dokumen sesuai urutan hingga halaman terakhir`, async () => {
    const hasil = await ambilSemuaHalaman(async ({ page, pageSize }) => {
      assert.equal(pageSize, 100);
      return halaman(page, jumlah);
    });
    assert.deepEqual(hasil.map(row => row.id), Array.from({ length: jumlah }, (_, i) => i + 1));
  });
}

test("ekspor dibatalkan bila data berubah, terpotong, atau halaman gagal", async () => {
  await assert.rejects(ambilSemuaHalaman(async ({ page }) => halaman(page, 102 - page)));
  await assert.rejects(ambilSemuaHalaman(async ({ page }) => {
    const data = halaman(page, 101);
    if (page === 2) data.items[0].id = 1;
    return data;
  }));
  await assert.rejects(ambilSemuaHalaman(async () => ({ ...halaman(1, 101), items: [] })));
  await assert.rejects(ambilSemuaHalaman(async ({ page }) => {
    if (page === 2) throw new Error("Koneksi gagal");
    return halaman(page, 101);
  }), /Koneksi gagal/);
});

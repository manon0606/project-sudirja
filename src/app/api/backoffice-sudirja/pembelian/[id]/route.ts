import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import { deletePembelian, getPembelianById } from "@/lib/pembelian-service";

type Ctx = { params: Promise<{ id: string }> };

/** Ambil id numerik dari params; non-angka/≤0 → 422 "ID pembelian tidak valid." */
async function idPembelian(ctx: Ctx): Promise<{ id: number } | { error: ReturnType<typeof fail> }> {
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return { error: fail(422, "VALIDATION_ERROR", "ID pembelian tidak valid.") };
  }
  return { id };
}

export async function GET(_r: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["pembelian","hutang"]);
  if (tolak) return tolak;
  const hasil = await idPembelian(ctx);
  if ("error" in hasil) return hasil.error;
  const item = await getPembelianById(hasil.id);
  return item ? ok(item) : fail(404, "NOT_FOUND", "Pembelian tidak ditemukan.");
}

export async function DELETE(_r: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["pembelian","hutang"]);
  if (tolak) return tolak;
  const hasil = await idPembelian(ctx);
  if ("error" in hasil) return hasil.error;
  try {
    const deleted = await deletePembelian(hasil.id);
    return deleted ? ok({ message: "Pembelian berhasil dihapus (stok dikembalikan)." }) : fail(404, "NOT_FOUND", "Pembelian tidak ditemukan.");
  } catch (e) {
    console.error("[pembelian/delete]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

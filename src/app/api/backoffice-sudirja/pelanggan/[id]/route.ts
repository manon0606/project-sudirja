import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import { deletePelanggan, getPelanggan, updatePelanggan, validatePelangganUpdate } from "@/lib/pelanggan-service";

type Ctx = { params: Promise<{ id: string }> };

/** Ambil id numerik dari params; non-angka/≤0 → 422 "ID pelanggan tidak valid." */
async function idPelanggan(ctx: Ctx): Promise<{ id: number } | { error: ReturnType<typeof fail> }> {
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return { error: fail(422, "VALIDATION_ERROR", "ID pelanggan tidak valid.") };
  }
  return { id };
}

export async function GET(_r: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["pelanggan","pesanan"]);
  if (tolak) return tolak;
  const hasil = await idPelanggan(ctx);
  if ("error" in hasil) return hasil.error;
  const item = await getPelanggan(hasil.id);
  return item ? ok(item) : fail(404, "NOT_FOUND", "Pelanggan tidak ditemukan.");
}

export async function PATCH(request: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["pelanggan","pesanan"]);
  if (tolak) return tolak;
  const hasil = await idPelanggan(ctx);
  if ("error" in hasil) return hasil.error;
  const id = hasil.id;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }
  const parsed = validatePelangganUpdate(body);
  if (!parsed.ok || !parsed.data) {
    return fail(422, "VALIDATION_ERROR", "Data pelanggan tidak valid.", parsed.details);
  }
  try {
    const item = await updatePelanggan(id, parsed.data);
    return item ? ok(item) : fail(404, "NOT_FOUND", "Pelanggan tidak ditemukan.");
  } catch (e) {
    console.error("[pelanggan/update]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

export async function DELETE(_r: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["pelanggan","pesanan"]);
  if (tolak) return tolak;
  const hasil = await idPelanggan(ctx);
  if ("error" in hasil) return hasil.error;
  const deleted = await deletePelanggan(hasil.id);
  return deleted ? ok({ message: "Pelanggan berhasil dihapus." }) : fail(404, "NOT_FOUND", "Pelanggan tidak ditemukan.");
}

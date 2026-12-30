import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import { deleteSupplier, getSupplier, updateSupplier, validateSupplierUpdate } from "@/lib/supplier-service";

type Ctx = { params: Promise<{ id: string }> };

/** Ambil id numerik dari params; non-angka/≤0 → 422 "ID supplier tidak valid." */
async function idSupplier(ctx: Ctx): Promise<{ id: number } | { error: ReturnType<typeof fail> }> {
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return { error: fail(422, "VALIDATION_ERROR", "ID supplier tidak valid.") };
  }
  return { id };
}

export async function GET(_r: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["supplier","pembelian","konsinyasi"]);
  if (tolak) return tolak;
  const hasil = await idSupplier(ctx);
  if ("error" in hasil) return hasil.error;
  const id = hasil.id;
  const item = await getSupplier(id);
  return item ? ok(item) : fail(404, "NOT_FOUND", "Supplier tidak ditemukan.");
}

export async function PATCH(request: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["supplier","pembelian","konsinyasi"]);
  if (tolak) return tolak;
  const hasil = await idSupplier(ctx);
  if ("error" in hasil) return hasil.error;
  const id = hasil.id;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }
  const parsed = validateSupplierUpdate(body);
  if (!parsed.ok || !parsed.data) {
    return fail(422, "VALIDATION_ERROR", "Data supplier tidak valid.", parsed.details);
  }
  try {
    const item = await updateSupplier(id, parsed.data);
    return item ? ok(item) : fail(404, "NOT_FOUND", "Supplier tidak ditemukan.");
  } catch (e) {
    console.error("[supplier/update]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

export async function DELETE(_r: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["supplier","pembelian","konsinyasi"]);
  if (tolak) return tolak;
  const hasil = await idSupplier(ctx);
  if ("error" in hasil) return hasil.error;
  const deleted = await deleteSupplier(hasil.id);
  return deleted ? ok({ message: "Supplier berhasil dihapus." }) : fail(404, "NOT_FOUND", "Supplier tidak ditemukan.");
}

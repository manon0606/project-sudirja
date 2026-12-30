import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import { bulkCreateSupplier } from "@/lib/supplier-service";

export async function POST(request: NextRequest) {
  const tolak = await tolakTanpaIzin(["supplier","pembelian","konsinyasi"]);
  if (tolak) return tolak;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }
  const rows = (body as { rows?: unknown })?.rows;
  if (!Array.isArray(rows) || !rows.length) return fail(422, "VALIDATION_ERROR", "Tidak ada baris untuk diproses.");
  if (rows.length > 1000) return fail(422, "VALIDATION_ERROR", "Maksimal 1000 baris per unggahan.");
  try {
    return ok(await bulkCreateSupplier(rows as never[]));
  } catch (e) {
    console.error("[supplier/bulk]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

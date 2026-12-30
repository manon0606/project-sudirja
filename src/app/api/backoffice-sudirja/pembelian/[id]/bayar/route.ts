import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import {
  BayarPembelianError,
  bayarPembelian,
  validateBayarPembelian,
} from "@/lib/pembelian-service";

type Ctx = { params: Promise<{ id: string }> };

/**
 * POST /api/backoffice-sudirja/pembelian/[id]/bayar
 * Catat pembayaran/angsuran hutang pembelian Kredit (tabel `pembelian_bayar`).
 * Body: { jumlah, catatan? } — pencatat diambil dari sesi admin.
 */
export async function POST(request: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["hutang","pembelian"]);
  if (tolak) return tolak;
  const admin = await requireAdmin();
  if (!admin) return fail(401, "UNAUTHORIZED", "Sesi tidak valid atau sudah berakhir.");

  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return fail(422, "VALIDATION_ERROR", "ID pembelian tidak valid.");

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }

  // Validasi boundary: bentuk payload. Metode bayar & sisa hutang divalidasi
  // ulang di service (butuh data pembelian) — bukan kepercayaan pada client.
  const dicatatOleh = admin.admin.full_name || admin.admin.username;
  const parsed = validateBayarPembelian(body, { dicatatOleh });
  if (!parsed.ok || !parsed.data) {
    return fail(422, "VALIDATION_ERROR", "Data pembayaran tidak valid.", parsed.details);
  }

  try {
    return ok(await bayarPembelian(id, { ...parsed.data, dicatatOleh }));
  } catch (e) {
    if (e instanceof BayarPembelianError) {
      if (e.code === "NOT_FOUND") return fail(404, "NOT_FOUND", e.message);
      return fail(422, "VALIDATION_ERROR", e.message, e.details);
    }
    console.error("[pembelian/bayar]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

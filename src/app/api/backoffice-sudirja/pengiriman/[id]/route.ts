import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import {
  PengirimanActionError,
  updatePengiriman,
  validateUpdatePengirimanInput,
} from "@/lib/pengiriman-service";

type Ctx = { params: Promise<{ id: string }> };

/**
 * PATCH /pengiriman/[id] — jalankan aksi pengiriman.
 * Body: { aksi: "kirim" | "selesai" | "alih-kurir", kurirId?, alasan? }.
 * Envelope { ok, data | error }; 400 body rusak, 401 tanpa sesi, 404 tidak
 * ditemukan, 422 validasi/transisi tidak sah.
 */
export async function PATCH(request: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["pengiriman"]);
  if (tolak) return tolak;
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return fail(422, "VALIDATION_ERROR", "ID pengiriman tidak valid.", { id: "ID pengiriman tidak valid." });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }

  const parsed = validateUpdatePengirimanInput(body);
  if (!parsed.ok || !parsed.data) {
    return fail(422, "VALIDATION_ERROR", parsed.message ?? "Data aksi pengiriman tidak valid.", parsed.details);
  }

  try {
    const item = await updatePengiriman(id, parsed.data);
    return item ? ok(item) : fail(404, "NOT_FOUND", "Pengiriman tidak ditemukan.");
  } catch (error) {
    if (error instanceof PengirimanActionError) {
      return fail(422, "VALIDATION_ERROR", error.message);
    }
    console.error("[pengiriman/update]", error);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server. Coba lagi nanti.");
  }
}

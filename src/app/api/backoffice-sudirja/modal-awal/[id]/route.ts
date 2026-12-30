import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import { deleteModalAwal } from "@/lib/modal-awal-service";

type Ctx = { params: Promise<{ id: string }> };

/** DELETE /modal-awal/[id] — hapus satu catatan modal awal (koreksi salah input). */
export async function DELETE(_r: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["modal-awal"]);
  if (tolak) return tolak;
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return fail(422, "VALIDATION_ERROR", "ID modal awal tidak valid.");
  try {
    const deleted = await deleteModalAwal(id);
    return deleted
      ? ok({ message: "Catatan modal awal berhasil dihapus." })
      : fail(404, "NOT_FOUND", "Catatan modal awal tidak ditemukan.");
  } catch (e) {
    console.error("[modal-awal/delete]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import { deletePromo, getPromo, updatePromo, validate } from "@/lib/promo-service";

/** Ambil id numerik dari params; non-angka/≤0 → 422 "ID promo tidak valid." */
async function idPromo(params: Promise<{ id: string }>): Promise<{ id: number } | { error: ReturnType<typeof fail> }> {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return { error: fail(422, "VALIDATION_ERROR", "ID promo tidak valid.") };
  }
  return { id };
}

export async function GET(_r: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const tolak = await tolakTanpaIzin(["promo"]);
  if (tolak) return tolak;
  const hasil = await idPromo(params);
  if ("error" in hasil) return hasil.error;
  const item = await getPromo(hasil.id);
  return item ? ok(item) : fail(404, "NOT_FOUND", "Promo tidak ditemukan.");
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const tolak = await tolakTanpaIzin(["promo"]);
  if (tolak) return tolak;
  const hasil = await idPromo(params);
  if ("error" in hasil) return hasil.error;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }
  const parsed = validate(body, true);
  if (!parsed.ok) return fail(422, "VALIDATION_ERROR", "Data promo tidak valid.", parsed.details);
  try {
    const item = await updatePromo(hasil.id, parsed.data);
    return item ? ok(item) : fail(404, "NOT_FOUND", "Promo tidak ditemukan.");
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "TANGGAL_TERBALIK") {
      return fail(422, "VALIDATION_ERROR", "Data promo tidak valid.", {
        tanggalBerakhir: "Tanggal berakhir tidak boleh sebelum tanggal mulai.",
      });
    }
    if ((e as { code?: string })?.code === "ER_DUP_ENTRY") {
      return fail(409, "DUPLICATE_CODE", "Kode promo sudah digunakan.");
    }
    console.error("[promo/update]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

export async function DELETE(_r: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const tolak = await tolakTanpaIzin(["promo"]);
  if (tolak) return tolak;
  const hasil = await idPromo(params);
  if ("error" in hasil) return hasil.error;
  const deleted = await deletePromo(hasil.id);
  return deleted ? ok({ message: "Promo berhasil dihapus." }) : fail(404, "NOT_FOUND", "Promo tidak ditemukan.");
}

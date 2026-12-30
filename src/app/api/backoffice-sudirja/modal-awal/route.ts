import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import { createModalAwal, listModalAwal, validateModalAwal } from "@/lib/modal-awal-service";

export async function GET() {
  const tolak = await tolakTanpaIzin(["modal-awal"]);
  if (tolak) return tolak;
  const admin = await requireAdmin();
  if (!admin) return fail(401, "UNAUTHORIZED", "Sesi tidak valid atau sudah berakhir.");
  try {
    return ok(await listModalAwal());
  } catch (e) {
    console.error("[modal-awal/list]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

export async function POST(request: NextRequest) {
  const tolak = await tolakTanpaIzin(["modal-awal"]);
  if (tolak) return tolak;
  const admin = await requireAdmin();
  if (!admin) return fail(401, "UNAUTHORIZED", "Sesi tidak valid atau sudah berakhir.");
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }
  const parsed = validateModalAwal(body);
  if (!parsed.ok || !parsed.data) {
    return fail(422, "VALIDATION_ERROR", parsed.message ?? "Data modal awal tidak valid.", parsed.details);
  }
  try {
    // Identitas pencatat dari sesi admin — tidak percaya body.
    const created = await createModalAwal(parsed.data, {
      nama: admin.admin.full_name,
      username: admin.admin.username,
    });
    return ok(created, { status: 201 });
  } catch (e) {
    console.error("[modal-awal/create]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

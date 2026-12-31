import type { NextRequest } from "next/server";
import { fail, ok, tolakTanpaIzin, adminDenganIzin } from "@/lib/api-helpers";
import { createModalAwal, listModalAwal, validateModalAwal } from "@/lib/modal-awal-service";

export async function GET() {
  const tolak = await tolakTanpaIzin(["modal-awal"]);
  if (tolak) return tolak;
  try {
    return ok(await listModalAwal());
  } catch (e) {
    console.error("[modal-awal/list]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

export async function POST(request: NextRequest) {
  const akses = await adminDenganIzin(["modal-awal"]);
  if ("error" in akses) return akses.error;
  const { admin } = akses;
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

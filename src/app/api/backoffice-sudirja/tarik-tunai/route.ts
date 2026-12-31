import type { NextRequest } from "next/server";
import { fail, ok, tolakTanpaIzin, adminDenganIzin } from "@/lib/api-helpers";
import { createTarikTunai, listTarikTunai, validateTarikTunai } from "@/lib/tarik-tunai-service";

export async function GET() {
  const tolak = await tolakTanpaIzin(["tarik-tunai"]);
  if (tolak) return tolak;
  try {
    return ok(await listTarikTunai());
  } catch (e) {
    console.error("[tarik-tunai/list]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

export async function POST(request: NextRequest) {
  const akses = await adminDenganIzin(["tarik-tunai"]);
  if ("error" in akses) return akses.error;
  const { admin } = akses;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }
  const parsed = validateTarikTunai(body);
  if (!parsed.ok || !parsed.data) {
    return fail(422, "VALIDATION_ERROR", parsed.message ?? "Data tarik tunai tidak valid.", parsed.details);
  }
  try {
    // Identitas pencatat dari sesi admin — tidak percaya body.
    const created = await createTarikTunai(parsed.data, {
      dicatatOleh: admin.admin.full_name,
      dicatatOlehUsername: admin.admin.username,
    });
    return ok(created, { status: 201 });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "TANGGAL_INVALID") return fail(422, "VALIDATION_ERROR", "Tanggal dan waktu penarikan tidak valid.");
    console.error("[tarik-tunai/create]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

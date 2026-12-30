import type { NextRequest } from "next/server";
import { fail, ok, requireAdmin, tolakTanpaIzin } from "@/lib/api-helpers";
import { deleteRole, getRoleByName, updateRole, validateRoleUpdate } from "@/lib/user-service";

type Ctx = { params: Promise<{ name: string }> };

/** Ambil nama role dari params; kosong/terlalu panjang → 422. */
async function namaRole(ctx: Ctx): Promise<{ name: string } | { error: ReturnType<typeof fail> }> {
  const name = (await ctx.params).name.trim();
  if (!name || name.length > 50) {
    return { error: fail(422, "VALIDATION_ERROR", "Nama role tidak valid.") };
  }
  return { name };
}

export async function GET(_r: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["user"]);
  if (tolak) return tolak;
  const hasil = await namaRole(ctx);
  if ("error" in hasil) return hasil.error;
  const role = await getRoleByName(hasil.name);
  return role ? ok(role) : fail(404, "NOT_FOUND", "Role tidak ditemukan.");
}

/** PATCH /roles/[name] — ubah label & permissions role. */
export async function PATCH(request: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["user"]);
  if (tolak) return tolak;
  const hasil = await namaRole(ctx);
  if ("error" in hasil) return hasil.error;
  const name = hasil.name;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }
  const parsed = validateRoleUpdate(body);
  if (!parsed.ok || !parsed.data) {
    return fail(422, "VALIDATION_ERROR", "Data role tidak valid.", parsed.details);
  }
  try {
    const role = await updateRole(name, parsed.data);
    return role ? ok(role) : fail(404, "NOT_FOUND", "Role tidak ditemukan.");
  } catch (e) {
    console.error("[roles/update]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

/** DELETE /roles/[name] — hapus role (non-system). */
export async function DELETE(_r: NextRequest, ctx: Ctx) {
  const tolak = await tolakTanpaIzin(["user"]);
  if (tolak) return tolak;
  const hasil = await namaRole(ctx);
  if ("error" in hasil) return hasil.error;
  const name = hasil.name;
  try {
    const deleted = await deleteRole(name);
    return deleted ? ok({ message: "Role berhasil dihapus." }) : fail(404, "NOT_FOUND", "Role tidak ditemukan.");
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "SYSTEM_ROLE") return fail(422, "VALIDATION_ERROR", "Role sistem tidak dapat dihapus.");
    if (msg === "ROLE_IN_USE") return fail(422, "VALIDATION_ERROR", "Role masih dipakai user, tidak dapat dihapus.");
    console.error("[roles/delete]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

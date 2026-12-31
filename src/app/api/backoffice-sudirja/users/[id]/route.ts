import type { NextRequest } from "next/server";
import { fail, ok, adminDenganIzin, tolakTanpaIzin } from "@/lib/api-helpers";
import { deleteUser, getUser, mapUserMutationError, updateUser, validateUpdate } from "@/lib/user-service";

/** Ambil id numerik dari params; non-angka/≤0 → 422 "ID user tidak valid." */
async function idUser(params: Promise<{ id: string }>): Promise<{ id: number } | { error: ReturnType<typeof fail> }> {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) {
    return { error: fail(422, "VALIDATION_ERROR", "ID user tidak valid.") };
  }
  return { id };
}

export async function GET(_r: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const tolak = await tolakTanpaIzin(["user"]);
  if (tolak) return tolak;
  const hasil = await idUser(params);
  if ("error" in hasil) return hasil.error;
  const item = await getUser(hasil.id);
  return item ? ok(item) : fail(404, "NOT_FOUND", "User tidak ditemukan.");
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await adminDenganIzin("user");
  if ("error" in access) return access.error;
  const { admin } = access;
  const hasil = await idUser(params);
  if ("error" in hasil) return hasil.error;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }
  const parsed = validateUpdate(body);
  if (!parsed.ok || !parsed.data) {
    return fail(422, "VALIDATION_ERROR", "Data user tidak valid.", parsed.details);
  }
  try {
    const item = await updateUser(hasil.id, parsed.data, admin.isSuperadmin);
    return item ? ok(item) : fail(404, "NOT_FOUND", "User tidak ditemukan.");
  } catch (e) {
    const terpetakan = mapUserMutationError(e);
    if (terpetakan) return fail(terpetakan.status, terpetakan.code, terpetakan.message);
    console.error("[users/update]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

export async function DELETE(_r: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const access = await adminDenganIzin("user");
  if ("error" in access) return access.error;
  const { admin } = access;
  const hasil = await idUser(params);
  if ("error" in hasil) return hasil.error;
  let deleted;
  try {
    deleted = await deleteUser(hasil.id, admin.isSuperadmin);
  } catch (error) {
    const mapped = mapUserMutationError(error);
    if (mapped) return fail(mapped.status, mapped.code, mapped.message);
    console.error("[users/delete]", error);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
  return deleted ? ok({ message: "User berhasil dihapus." }) : fail(404, "NOT_FOUND", "User tidak ditemukan.");
}

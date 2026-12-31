import type { NextRequest } from "next/server";
import { fail, ok, adminDenganIzin, tolakTanpaIzin } from "@/lib/api-helpers";
import { createUser, listUsers, mapUserMutationError, parseUserListParams, validateCreate } from "@/lib/user-service";
import type { CreateUserInput } from "@/lib/user-types";

export async function GET(request: NextRequest) {
  const tolak = await tolakTanpaIzin(["user"]);
  if (tolak) return tolak;
  try {
    return ok(await listUsers(parseUserListParams(request.nextUrl.searchParams)));
  } catch (e) {
    console.error("[users/list]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

export async function POST(request: NextRequest) {
  const access = await adminDenganIzin("user");
  if ("error" in access) return access.error;
  const { admin } = access;
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return fail(400, "VALIDATION_ERROR", "Body request bukan JSON yang valid.");
  }
  const parsed = validateCreate(body);
  if (!parsed.ok || !parsed.data) {
    return fail(422, "VALIDATION_ERROR", "Data user tidak valid.", parsed.details);
  }
  try {
    return ok(await createUser(parsed.data as CreateUserInput, admin.isSuperadmin), { status: 201 });
  } catch (e) {
    const terpetakan = mapUserMutationError(e);
    if (terpetakan) return fail(terpetakan.status, terpetakan.code, terpetakan.message);
    console.error("[users/create]", e);
    return fail(500, "INTERNAL_ERROR", "Terjadi kesalahan server.");
  }
}

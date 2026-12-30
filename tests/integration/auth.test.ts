import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, assert, uid } from "./harness.mjs";

/**
 * Integration test: Auth (register / login / logout / me).
 * Memetakan ke kasus TC-AUTH-* di docs/TEST_CASES.md.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

before(async () => {
  // Siapkan admin uji utama (aman bila sudah ada — 409/422 dibiarkan).
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
});

test("TC-AUTH-01 register admin baru dengan data valid (201)", async () => {
  const username = uid("auth");
  const r = await registerAdmin({ username, password: "Rahasia123", fullName: "Pendaftar Baru" });
  const data = expectOk(r, 201, "register");
  assert.equal(data.admin?.username, username, "register mengembalikan data.admin.username");
  assert.equal(data.admin?.isSuperadmin, true, "admin baru berstatus superadmin");
});

test("TC-AUTH-02 register tanpa email valid ditolak (422)", async () => {
  const r = await api("POST", "/auth/register", { username: uid("authx"), password: "Rahasia123", fullName: "Tanpa Email" });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "register tanpa email");
  assert.ok(err.details?.email, "ada detail kesalahan email");
});

test("TC-AUTH-03 register username duplikat ditolak (409/422)", async () => {
  const username = uid("authdup");
  await registerAdmin({ username, password: "Rahasia123" });
  const lagi = await registerAdmin({ username, password: "Rahasia123" });
  assert.ok([409, 422].includes(lagi.status), `duplikat harus 409/422, dapat ${lagi.status}`);
});

test("TC-AUTH-04 login valid mengembalikan profil + cookie sesi", async () => {
  const admin = await login(ADMIN_USER, ADMIN_PASS);
  assert.ok(admin.username, "profil admin berisi username");
  assert.ok(Array.isArray(admin.permissions), "permissions berupa array");
});

test("TC-AUTH-05 login password salah ditolak (401/422)", async () => {
  resetSession();
  const r = await api("POST", "/auth/login", { username: ADMIN_USER, password: "password-salah" });
  assert.ok([401, 422].includes(r.status), `password salah harus 401/422, dapat ${r.status}`);
  assert.equal(r.json?.ok, false);
});

test("TC-AUTH-06 login username tidak dikenal ditolak (401/422)", async () => {
  resetSession();
  const r = await api("POST", "/auth/login", { username: uid("tidakada"), password: "apaSaja123" });
  assert.ok([401, 422].includes(r.status), `username tak dikenal harus 401/422, dapat ${r.status}`);
});

test("TC-AUTH-07 GET /auth/me dengan sesi valid (200) dan tanpa sesi (401)", async () => {
  await login(ADMIN_USER, ADMIN_PASS);
  const me = await api("GET", "/auth/me");
  const data = expectOk(me, 200, "me");
  assert.equal(data.admin?.username, ADMIN_USER, "me mengembalikan data.admin.username");

  resetSession();
  const tanpaSesi = await api("GET", "/auth/me");
  expectFail(tanpaSesi, 401, "UNAUTHORIZED", "me tanpa sesi");
});

test("TC-AUTH-08 logout menghapus sesi (200 lalu me 401)", async () => {
  await login(ADMIN_USER, ADMIN_PASS);
  const keluar = await api("POST", "/auth/logout");
  assert.ok([200, 204].includes(keluar.status), `logout harus 200/204, dapat ${keluar.status}`);
  const me = await api("GET", "/auth/me");
  expectFail(me, 401, "UNAUTHORIZED", "me setelah logout");
});

test("TC-AUTH-09 endpoint terlindung tanpa sesi ditolak (401)", async () => {
  resetSession();
  for (const path of ["/pesanan", "/products/produk", "/modal-awal", "/pengeluaran"]) {
    const r = await api("GET", path);
    expectFail(r, 401, "UNAUTHORIZED", `${path} tanpa sesi`);
  }
});

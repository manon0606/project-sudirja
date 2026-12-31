import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, assert, uid, getSessionCookie, getBaseUrl } from "./harness.mjs";

/**
 * Integration test: ACL per fitur di lapisan API.
 * Sebelumnya `permissions` hanya dipakai sidebar di klien; kini route menegakkan
 * izin yang sama (401 tanpa sesi, 403 tanpa izin fitur, superadmin selalu lolos).
 * Memetakan ke kasus TC-ROLE-10/11 di docs/TEST_CASES.md.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

/** Buat role khusus + user non-superadmin dengan izin tertentu, lalu login. */
async function masukSebagai(izin: string[]) {
  // Pembuatan role & user butuh superadmin — login ulang dulu agar sesi test
  // sebelumnya (user non-superadmin) tidak ikut terbawa.
  await login(ADMIN_USER, ADMIN_PASS);
  const namaRole = `role${uid("acl").replace(/[^a-z0-9_]/gi, "").toLowerCase()}`.slice(0, 20);
  const role = await api("POST", "/roles", { name: namaRole, label: `Role ${namaRole}`, permissions: izin });
  assert.ok([200, 201].includes(role.status), `buat role gagal: ${JSON.stringify(role.json)}`);
  const username = `user${uid("acl").replace(/[^a-z0-9_]/gi, "").toLowerCase()}`.slice(0, 24);
  const dibuat = await api("POST", "/users", {
    username, password: "Acl12345!", fullName: "Pengguna ACL", role: namaRole, isActive: true,
  });
  assert.equal(dibuat.status, 201, `buat user gagal: ${JSON.stringify(dibuat.json)}`);
  const admin = await login(username, "Acl12345!");
  assert.equal(admin.isSuperadmin, false, "user uji bukan superadmin");
  return admin;
}

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-ACL-01 superadmin boleh mengakses semua fitur (200)", async () => {
  await login(ADMIN_USER, ADMIN_PASS);
  for (const path of ["/pesanan", "/products/produk", "/stok", "/promo", "/pembelian", "/modal-awal", "/pengeluaran", "/tarik-tunai", "/pelanggan", "/supplier", "/ongkir", "/dashboard"]) {
    const r = await api("GET", path);
    assert.equal(r.status, 200, `${path} untuk superadmin harus 200, dapat ${r.status} :: ${JSON.stringify(r.json?.error ?? "")}`);
  }
});

test("TC-ACL-02 user tanpa izin fitur ditolak 403 pada fitur tsb", async () => {
  await masukSebagai(["pesanan"]);
  expectFail(await api("GET", "/pembelian"), 403, "UNAUTHORIZED", "pembelian tanpa izin");
  expectFail(await api("GET", "/stok"), 403, "UNAUTHORIZED", "stok tanpa izin");
  expectFail(await api("GET", "/modal-awal"), 403, "UNAUTHORIZED", "modal-awal tanpa izin");
  expectFail(await api("GET", "/pengeluaran"), 403, "UNAUTHORIZED", "pengeluaran tanpa izin");
  expectFail(await api("GET", "/users"), 403, "UNAUTHORIZED", "users tanpa izin");
});

test("TC-ACL-03 user dengan izin 'pesanan' boleh akses fitur pesanan (200)", async () => {
  await masukSebagai(["pesanan"]);
  const r = await api("GET", "/pesanan");
  assert.equal(r.status, 200, `GET /pesanan harus 200, dapat ${r.status} :: ${JSON.stringify(r.json?.error ?? "")}`);
});

test("TC-ACL-04 izin 'hutang' membuka daftar pembelian kredit (any-of lintas fitur)", async () => {
  await masukSebagai(["hutang"]);
  const r = await api("GET", "/pembelian?metodeBayar=Kredit");
  assert.equal(r.status, 200, `hutang boleh baca /pembelian?metodeBayar=Kredit, dapat ${r.status} :: ${JSON.stringify(r.json?.error ?? "")}`);
  // tapi fitur produk tetap tertutup untuk role tanpa izin produk
  expectFail(await api("GET", "/products/produk"), 403, "UNAUTHORIZED", "produk tanpa izin");
});

test("TC-ACL-05 izin kosong = tidak ada fitur yang terbuka (403 di semua)", async () => {
  await masukSebagai([]);
  for (const path of ["/pesanan", "/pembelian", "/stok", "/products/produk"]) {
    const r = await api("GET", path);
    assert.equal(r.status, 403, `${path} dengan izin kosong harus 403, dapat ${r.status}`);
  }
});

test("TC-ACL-06 tanpa sesi tetap 401 (bukan 403)", async () => {
  const { resetSession } = await import("./harness.mjs");
  resetSession();
  expectFail(await api("GET", "/pesanan"), 401, "UNAUTHORIZED", "tanpa sesi");
  await login(ADMIN_USER, ADMIN_PASS);
});

test("TC-ACL-07 izin berbeda tidak saling bocor (stok ≠ promo)", async () => {
  await masukSebagai(["stok"]);
  assert.equal((await api("GET", "/stok")).status, 200, "stok boleh");
  expectFail(await api("GET", "/promo"), 403, "UNAUTHORIZED", "promo tanpa izin stok");
});

test("TC-ACL-08 superadmin membuat & mengelola role berizin (201 + permissions tersimpan)", async () => {
  await login(ADMIN_USER, ADMIN_PASS);
  const namaRole = `role${uid("acl2").replace(/[^a-z0-9_]/gi, "").toLowerCase()}`.slice(0, 20);
  const role = await api("POST", "/roles", { name: namaRole, label: "Role Uji ACL", permissions: ["pesanan", "stok"] });
  const data = expectOk(role, 201, "buat role berizin");
  assert.deepEqual([...data.permissions].sort(), ["pesanan", "stok"]);
});

test("sesi admin tanpa izin tetap 403 meski token perangkat sah", async () => {
  await login(ADMIN_USER, ADMIN_PASS);
  const initial = expectOk(await api("GET", "/settings")).isOnline;
  const deviceId = uid("aclpos");
  const { token } = expectOk(await api("POST", "/pos/device/register", { deviceId, nama: "Uji ACL" }), 201);
  try {
    expectOk(await api("PATCH", "/settings", { isOnline: true }));
    await masukSebagai(["stok"]);
    const path = getBaseUrl() + "/api/backoffice-sudirja/pesanan";
    const headers = { "X-API-Key": token };
    assert.equal((await fetch(path, { headers })).status, 200);
    const admin = { ...headers, cookie: getSessionCookie() };
    assert.equal((await fetch(path, { headers: admin })).status, 403);
    assert.equal((await fetch(path, { headers: admin, method: "POST", body: "{}" })).status, 403);
    assert.equal((await fetch(path, { headers })).status, 200);
  } finally {
    await login(ADMIN_USER, ADMIN_PASS);
    await api("POST", "/pos/device/revoke", { deviceId });
    expectOk(await api("PATCH", "/settings", { isOnline: initial }));
  }
});

import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { api, assert, expectFail, expectOk, getBaseUrl, getSessionCookie, login, resetSession, uid } from "./harness.mjs";

const base = getBaseUrl() + "/api/backoffice-sudirja";
const loginAdmin = () => login(process.env.ADMIN_USER ?? "itest", process.env.ADMIN_PASS ?? "Itest12345");

test("Registrasi tertutup dan pengelolaan perangkat hanya untuk superadmin", async () => {
  resetSession();
  expectFail(await api("POST", "/auth/register", {}), 401);
  await loginAdmin();
  const username = uid("kasir");
  const password = "T9" + randomUUID();
  expectOk(await api("POST", "/users", { username, password, fullName: "Kasir Uji", role: "kasir" }), 201);
  await login(username, password);
  expectFail(await api("POST", "/auth/register", {}), 403);
  expectFail(await api("GET", "/pos/device"), 403);
  expectFail(await api("POST", "/pos/device/register", {}), 403);
  expectFail(await api("POST", "/pos/device/revoke", {}), 403);
});

test("Logout mencabut sesi server dan aman diulang", async () => {
  await loginAdmin();
  const cookie = getSessionCookie();
  assert.ok(cookie);
  expectOk(await api("POST", "/auth/logout"));
  const res = await fetch(base + "/auth/me", { headers: { cookie } });
  assert.equal(res.status, 401);
  expectOk(await api("POST", "/auth/logout"));
});

test("Token perangkat mengikuti mode online dan pencabutan, termasuk POST pesanan", async () => {
  await loginAdmin();
  const initial = expectOk(await api("GET", "/settings")).isOnline;
  const deviceId = uid("pos");
  const { token } = expectOk(await api("POST", "/pos/device/register", { deviceId, nama: "POS Uji" }), 201);
  const headers = { "X-API-Key": token, "Content-Type": "application/json" };
  const meta = () => fetch(base + "/sync/meta", { headers });
  const order = () => fetch(base + "/pesanan", { method: "POST", headers, body: "{}" });
  try {
    expectOk(await api("PATCH", "/settings", { isOnline: false }));
    assert.equal((await meta()).status, 401);
    assert.equal((await order()).status, 401);
    expectOk(await api("PATCH", "/settings", { isOnline: true }));
    assert.equal((await meta()).status, 200);
    assert.equal((await order()).status, 422, "Token diterima, pesanan kosong ditolak validasi");
    expectOk(await api("POST", "/pos/device/revoke", { deviceId }));
    assert.equal((await meta()).status, 401);
  } finally {
    await api("POST", "/pos/device/revoke", { deviceId });
    expectOk(await api("PATCH", "/settings", { isOnline: initial }));
  }
});

test("Sesi tanpa izin pesanan tidak bisa membaca atau mengubah shift", async () => {
  await loginAdmin();
  const username = uid("gudang");
  const password = "T9" + randomUUID();
  expectOk(await api("POST", "/users", { username, password, fullName: "Gudang Uji", role: "gudang" }), 201);
  await login(username, password);
  for (const path of ["/shift", "/shift/kode"]) expectFail(await api("GET", path), 403);
  for (const path of ["/shift/buka", "/shift/kas", "/shift/tutup"]) expectFail(await api("POST", path, {}), 403);
});

/**
 * Harness integration test backoffice sudirja-next — API level, tanpa dependency.
 *
 * KEAMANAN: test integration MENULIS data. Jalankan HANYA terhadap server dengan
 * DB terisolasi (mis. clone + `web_sudirja_itest`). Karena itu `BASE_URL` WAJIB
 * diisi eksplisit — tanpa env itu suite menolak jalan (tidak ada default diam-diam
 * yang bisa menyentuh dev server/DB user).
 *
 *   BASE_URL=http://localhost:3101 ADMIN_USER=itest ADMIN_PASS=... pnpm test:integration
 */
import assert from "node:assert/strict";

const BASE_URL = process.env.BASE_URL ?? "";
if (!BASE_URL) {
  throw new Error(
    "BASE_URL wajib diisi untuk integration test (mis. http://localhost:3101 terhadap DB terisolasi). " +
      "Lihat tests/integration/README.md.",
  );
}
const API = `${BASE_URL.replace(/\/$/, "")}/api/backoffice-sudirja`;

let cookie = "";

export function getBaseUrl() {
  return BASE_URL;
}

/** Panggil API backoffice dengan cookie sesi; balikan { status, json }. */
export async function api(method, path, body) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  for (const c of res.headers.getSetCookie?.() ?? []) {
    if (c.startsWith("sudirja_admin_session=")) cookie = c.split(";")[0];
  }
  let json = null;
  try { json = await res.json(); } catch { /* non-JSON */ }
  return { status: res.status, json };
}

export function resetSession() {
  cookie = "";
}

/** Cookie sesi aktif (untuk fetch manual di test). */
export function getSessionCookie() {
  return cookie;
}

/** Login sebagai admin uji; melempar bila gagal. */
export async function login(username, password) {
  resetSession();
  const r = await api("POST", "/auth/login", { username, password });
  assert.equal(r.status, 200, `login ${username} harus 200, dapat ${r.status} ${JSON.stringify(r.json?.error ?? "")}`);
  return r.json?.data?.admin;
}

/**
 * Register admin baru (email valid wajib — lihat kontrak auth).
 * @param {{ username: string, password: string, fullName?: string, email?: string }} input
 */
export async function registerAdmin({ username, password, fullName = "Admin ITesT", email }) {
  return api("POST", "/auth/register", {
    username,
    password,
    fullName,
    email: email ?? `${username}@itest.local`,
  });
}

/**
 * Assert respons sukses envelope { ok: true, data }.
 * @param {{ status: number, json: any }} r
 * @param {number} [status]
 * @param {string} [msg]
 */
export function expectOk(r, status = 200, msg = "") {
  assert.equal(r.status, status, `${msg} harus ${status}, dapat ${r.status} :: ${JSON.stringify(r.json?.error ?? r.json)}`);
  assert.equal(r.json?.ok, true, `${msg} envelope ok=true`);
  return r.json?.data;
}

/**
 * Assert respons gagal envelope { ok: false, error: { code } }.
 * `code` opsional — bila diisi, `error.code` ikut diperiksa.
 * @param {{ status: number, json: any }} r
 * @param {number} status
 * @param {string | null} [code]
 * @param {string} [msg]
 */
export function expectFail(r, status, code = null, msg = "") {
  assert.equal(r.status, status, `${msg} harus ${status}, dapat ${r.status} :: ${JSON.stringify(r.json)}`);
  assert.equal(r.json?.ok, false, `${msg} envelope ok=false`);
  if (code) assert.equal(r.json?.error?.code, code, `${msg} error.code harus ${code}, dapat ${r.json?.error?.code} :: ${JSON.stringify(r.json?.error)}`);
  return r.json?.error;
}

/** Assert array punya panjang tertentu (untuk list). */
export function expectArray(v, msg = "") {
  assert.ok(Array.isArray(v), `${msg} harus array, dapat ${typeof v}`);
  return v;
}

/**
 * Nilai unik untuk data uji agar tidak bentrok antar run. Memakai underscore
 * (bukan strip) agar sah sebagai username ("hanya huruf, angka, titik, underscore").
 */
export function uid(prefix) {
  return `${prefix}_${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
}

export { assert };

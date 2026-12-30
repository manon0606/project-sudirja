import { test, before, after } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, resetSession, assert, uid } from "./harness.mjs";

/**
 * Integration test: Settings API key POS (GET/PATCH /settings) — khusus superadmin.
 * Kontrak: src/lib/settings-service.ts + src/app/api/backoffice-sudirja/settings/route.ts.
 *
 * Catatan ruang lingkup: kasus positif `PATCH { regenerate: true }` oleh superadmin
 * TIDAK dijalankan di sini karena regenerate mengganti API key global (hash) yang
 * dipakai bersama suite integration lain yang berjalan paralel — mengubahnya bisa
 * merusak asersi agen lain. Yang diuji: guard superadmin untuk regenerate (403),
 * plus toggle isOnline yang dikembalikan ke nilai semula.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";
const PESAN_AKSES = "Hanya superadmin yang dapat mengakses settings API key.";
const PESAN_UBAH = "Hanya superadmin yang dapat mengubah settings API key.";

let admin: { username: string };
/** Nilai awal isOnline — dipulihkan di akhir (dan di after() sebagai jaring pengaman). */
let isOnlineAwal: boolean | null = null;

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  admin = await login(ADMIN_USER, ADMIN_PASS);
  const awal = expectOk(await api("GET", "/settings"), 200, "settings awal");
  isOnlineAwal = Boolean(awal.isOnline);
});

after(async () => {
  // Kembalikan isOnline ke nilai semula apa pun hasil test.
  if (isOnlineAwal !== null) {
    await login(ADMIN_USER, ADMIN_PASS);
    await api("PATCH", "/settings", { isOnline: isOnlineAwal });
  }
});

/** Buat admin ber-role kasir (non-superadmin) lalu login sebagai dia. */
async function loginSebagaiKasir(): Promise<void> {
  const username = uid("kasir");
  const buat = await api("POST", "/users", {
    username,
    password: "Kasir12345",
    fullName: "Kasir ITesT",
    role: "kasir",
    isActive: true,
  });
  expectOk(buat, 201, "buat admin non-superadmin");
  const profil = await login(username, "Kasir12345");
  assert.equal(profil.isSuperadmin, false, "admin role kasir bukan superadmin");
}

async function kembaliSebagaiSuperadmin(): Promise<void> {
  await login(ADMIN_USER, ADMIN_PASS);
}

test("TC-SETTINGS-01 GET oleh superadmin (200) dengan bentuk data benar", async () => {
  const data = expectOk(await api("GET", "/settings"), 200, "GET settings");
  assert.equal(typeof data.isOnline, "boolean", "isOnline boolean");
  assert.ok(data.apiKeyHint === null || typeof data.apiKeyHint === "string", "apiKeyHint string|null");
  assert.equal(typeof data.hasApiKey, "boolean", "hasApiKey boolean");
  assert.ok(!Number.isNaN(Date.parse(data.updatedAt)), "updatedAt ISO valid");
  if (data.hasApiKey) {
    assert.ok(typeof data.apiKeyHint === "string" && data.apiKeyHint.includes("…"), "hint terpotong saat key ada");
  }
});

test("TC-SETTINGS-02 GET tanpa sesi ditolak (401 UNAUTHORIZED)", async () => {
  resetSession();
  expectFail(await api("GET", "/settings"), 401, "UNAUTHORIZED", "GET settings tanpa sesi");
  await kembaliSebagaiSuperadmin();
});

test("TC-SETTINGS-03 PATCH toggle isOnline (200) lalu dikembalikan ke nilai semula", async () => {
  const awal = expectOk(await api("GET", "/settings"), 200, "settings sebelum toggle");
  const nilaiAwal = Boolean(awal.isOnline);
  const nilaiBaru = !nilaiAwal;

  const toggle = expectOk(await api("PATCH", "/settings", { isOnline: nilaiBaru }), 200, "toggle isOnline");
  assert.equal(toggle.isOnline, nilaiBaru, "isOnline berubah sesuai permintaan");

  // Kembalikan ke nilai semula dan pastikan benar-benar kembali.
  const pulih = expectOk(await api("PATCH", "/settings", { isOnline: nilaiAwal }), 200, "pulihkan isOnline");
  assert.equal(pulih.isOnline, nilaiAwal, "isOnline kembali ke nilai semula");
});

test("TC-SETTINGS-04 PATCH isOnline dengan nilai yang sama → 200 (idempoten)", async () => {
  const sekarang = expectOk(await api("GET", "/settings"), 200, "settings sekarang");
  const sama = expectOk(await api("PATCH", "/settings", { isOnline: Boolean(sekarang.isOnline) }), 200, "PATCH nilai sama");
  assert.equal(sama.isOnline, sekarang.isOnline, "nilai tetap");
});

test("TC-SETTINGS-05 toggle isOnline tidak mengubah hasApiKey maupun apiKeyHint", async () => {
  const sebelum = expectOk(await api("GET", "/settings"), 200, "sebelum toggle");
  const sesudah = expectOk(await api("PATCH", "/settings", { isOnline: !Boolean(sebelum.isOnline) }), 200, "toggle");
  assert.equal(sesudah.hasApiKey, sebelum.hasApiKey, "hasApiKey tidak berubah oleh toggle");
  assert.equal(sesudah.apiKeyHint, sebelum.apiKeyHint, "apiKeyHint tidak berubah oleh toggle");
  // kembalikan
  expectOk(await api("PATCH", "/settings", { isOnline: Boolean(sebelum.isOnline) }), 200, "pulihkan");
});

test("TC-SETTINGS-06 PATCH isOnline non-boolean ditolak (422, pesan literal)", async () => {
  for (const isOnline of ["ya", 1, null]) {
    const r = await api("PATCH", "/settings", { isOnline });
    const err = expectFail(r, 422, "VALIDATION_ERROR", `isOnline ${JSON.stringify(isOnline)}`);
    assert.equal(err.message, "isOnline harus boolean.");
  }
});

test("TC-SETTINGS-07 PATCH tanpa field perubahan ditolak (422, pesan literal)", async () => {
  const r = await api("PATCH", "/settings", {});
  const err = expectFail(r, 422, "VALIDATION_ERROR", "body kosong");
  assert.equal(err.message, "Tidak ada perubahan yang dikirim.");
});

test("TC-SETTINGS-08 PATCH { regenerate: false } dianggap bukan perubahan (422)", async () => {
  // regenerate hanya berlaku bila persis `true`; selain itu jatuh ke "tidak ada perubahan".
  const r = await api("PATCH", "/settings", { regenerate: false });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "regenerate:false");
  assert.equal(err.message, "Tidak ada perubahan yang dikirim.");
});

test("TC-SETTINGS-09 PATCH body bukan JSON ditolak (400 VALIDATION_ERROR)", async () => {
  const { getBaseUrl, getSessionCookie } = await import("./harness.mjs");
  const res = await fetch(`${getBaseUrl().replace(/\/$/, "")}/api/backoffice-sudirja/settings`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", cookie: getSessionCookie() },
    body: "{bukan json",
  });
  assert.equal(res.status, 400, "body bukan JSON harus 400");
  const json = await res.json();
  assert.equal(json.error?.code, "VALIDATION_ERROR");
  assert.equal(json.error?.message, "Body request bukan JSON yang valid.");
});

test("TC-SETTINGS-10 PATCH tanpa sesi ditolak (401 UNAUTHORIZED)", async () => {
  resetSession();
  expectFail(await api("PATCH", "/settings", { isOnline: true }), 401, "UNAUTHORIZED", "PATCH tanpa sesi");
  expectFail(await api("PATCH", "/settings", { regenerate: true }), 401, "UNAUTHORIZED", "regenerate tanpa sesi");
  await kembaliSebagaiSuperadmin();
});

test("TC-SETTINGS-11 non-superadmin GET settings ditolak (403, pesan literal)", async () => {
  await loginSebagaiKasir();
  const r = await api("GET", "/settings");
  const err = expectFail(r, 403, "UNAUTHORIZED", "GET settings oleh kasir");
  assert.equal(err.message, PESAN_AKSES);
  await kembaliSebagaiSuperadmin();
});

test("TC-SETTINGS-12 non-superadmin PATCH regenerate ditolak (403, pesan literal) & key tidak berubah", async () => {
  const sebelum = expectOk(await api("GET", "/settings"), 200, "settings sebelum");
  await loginSebagaiKasir();
  const r = await api("PATCH", "/settings", { regenerate: true });
  const err = expectFail(r, 403, "UNAUTHORIZED", "regenerate oleh kasir");
  assert.equal(err.message, PESAN_UBAH);
  await kembaliSebagaiSuperadmin();
  const sesudah = expectOk(await api("GET", "/settings"), 200, "settings sesudah");
  assert.equal(sesudah.hasApiKey, sebelum.hasApiKey, "hasApiKey tidak berubah");
  assert.equal(sesudah.apiKeyHint, sebelum.apiKeyHint, "apiKeyHint tidak berubah");
});

test("TC-SETTINGS-13 non-superadmin PATCH isOnline juga ditolak (403, aturan 'HANYA superadmin')", async () => {
  const sebelum = expectOk(await api("GET", "/settings"), 200, "settings sebelum");
  await loginSebagaiKasir();
  const r = await api("PATCH", "/settings", { isOnline: !Boolean(sebelum.isOnline) });
  const err = expectFail(r, 403, "UNAUTHORIZED", "toggle oleh kasir");
  assert.equal(err.message, PESAN_UBAH);
  await kembaliSebagaiSuperadmin();
  const sesudah = expectOk(await api("GET", "/settings"), 200, "settings sesudah");
  assert.equal(sesudah.isOnline, sebelum.isOnline, "isOnline tidak berubah oleh non-superadmin");
});

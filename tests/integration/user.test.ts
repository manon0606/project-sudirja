import { test, before } from "node:test";
import { api, login, registerAdmin, expectOk, expectFail, assert, uid, resetSession } from "./harness.mjs";

/**
 * Integration test: User (CRUD + bulk), Role & Akses (ACL), Komisi (settings + rekap).
 * Memetakan ke kasus TC-USER-*, TC-ROLE-*, TC-KOMISI-* di docs/TEST_CASES.md.
 *
 * CATATAN LINGKUNGAN: suite paralel berjalan terhadap server/DB yang sama — semua
 * data uji memakai `uid(...)` agar tidak bentrok, dan setiap perpindahan identitas
 * (login sebagai user lain) selalu dikembalikan ke admin uji di akhir test.
 *
 * KONTRAK ERROR (TC-USER-08/10, TC-ROLE-06/07/11): username duplikat → 409
 * `USERNAME_TAKEN`, email duplikat → 409 `EMAIL_TAKEN`, role tak terdaftar → 422
 * `ROLE_NOT_FOUND`, kode role huruf besar → 422, kode role duplikat → 409
 * `ROLE_NAME_TAKEN`, id non-angka → 422 "ID user tidak valid.".
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";
const PASSWORD = "Rahasia123";

/** Baris respons API — hanya field yang dipakai assert (harness mengembalikan JSON tanpa tipe). */
type BarisUser = { id?: number; username?: string; role?: string; isActive?: boolean };
type BarisKomisi = { role?: string; userId?: number };

before(async () => {


  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);
});

/** Kembalikan sesi ke admin uji setelah test yang berganti identitas. */
async function balikKeAdmin() {
  await login(ADMIN_USER, ADMIN_PASS);
}

// ---------------------------------------------------------------------------
// TC-USER
// ---------------------------------------------------------------------------

test("TC-USER-01 daftar user dengan search, filter role, sort, pagination", async () => {
  const token = uid("ucari");
  const a = await api("POST", "/users", { username: `${token}_a`, password: PASSWORD, fullName: "Cari User A", role: "kasir" });
  const b = await api("POST", "/users", { username: `${token}_b`, password: PASSWORD, fullName: "Cari User B", role: "kurir" });
  expectOk(a, 201, "create user A");
  expectOk(b, 201, "create user B");

  const cari = await api("GET", `/users?search=${encodeURIComponent(token)}&pageSize=50`);
  const data = expectOk(cari, 200, "list user dengan search");
  assert.ok(Array.isArray(data.items), "items berupa array");
  assert.ok(data.items.some((u: BarisUser) => u.username === `${token}_a`), "search memuat user A");
  assert.ok(data.items.some((u: BarisUser) => u.username === `${token}_b`), "search memuat user B");
  assert.ok(data.pagination && typeof data.pagination.total === "number", "pagination.total terisi");
  assert.equal(typeof data.pagination.page, "number", "pagination.page terisi");
  assert.equal(typeof data.pagination.totalPages, "number", "pagination.totalPages terisi");
  const dto = data.items[0];
  for (const key of ["id", "adminId", "username", "fullName", "role", "roleLabel", "phone", "email", "isActive", "createdAt"]) {
    assert.ok(key in dto, `UserDTO memuat field ${key}`);
  }

  const perRole = await api("GET", `/users?role=kurir&pageSize=50`);
  const roleData = expectOk(perRole, 200, "list user dengan filter role");
  assert.ok(roleData.items.some((u: BarisUser) => u.username === `${token}_b`), "filter role=kurir memuat user B");
  assert.ok(roleData.items.every((u: BarisUser) => u.role === "kurir"), "semua hasil ber-role kurir");

  const urut = await api("GET", `/users?search=${encodeURIComponent(token)}&sortBy=username&sortOrder=asc&pageSize=50`);
  const urutData = expectOk(urut, 200, "list user dengan sort username asc");
  const nama = urutData.items.map((u: BarisUser) => u.username);
  assert.deepEqual(nama, [...nama].sort(), "username terurut menaik");
});

test("TC-USER-02 buat user baru (akun login + profil) dalam satu transaksi", async () => {
  const username = uid("kasirbaru");
  const r = await api("POST", "/users", {
    username,
    password: PASSWORD,
    fullName: "Kasir Satu",
    role: "kasir",
    phone: "08123456789",
    email: `${username}@itest.local`,
    isActive: true,
  });
  const data = expectOk(r, 201, "create user");
  assert.ok(data.id > 0, "id terisi");
  assert.ok(data.adminId != null, "adminId terisi (akun login dibuat bersama)");
  assert.equal(data.username, username);
  assert.equal(data.fullName, "Kasir Satu");
  assert.equal(data.role, "kasir");
  assert.equal(data.roleLabel, "Kasir", "roleLabel dari tabel roles");
  assert.equal(data.phone, "08123456789");
  assert.equal(data.isActive, true);
  assert.ok(!Number.isNaN(Date.parse(data.createdAt)), "createdAt ISO valid");

  // User baru bisa langsung login.
  const adminCookie = (await import("./harness.mjs")).getSessionCookie();
  resetSession();
  const lg = await api("POST", "/auth/login", { username, password: PASSWORD });
  const loginData = expectOk(lg, 200, "login user baru");
  assert.equal(loginData.admin.username, username);
  assert.equal(loginData.admin.role, "kasir");
  assert.equal(loginData.admin.isSuperadmin, false, "user role kasir bukan superadmin");
  // kembalikan sesi admin
  resetSession();
  await balikKeAdmin();
  void adminCookie;
});

test("TC-USER-03 detail, update parsial, dan hapus user", async () => {
  const username = uid("ubahuser");
  const dibuat = expectOk(await api("POST", "/users", {
    username, password: PASSWORD, fullName: "Kasir Satu", role: "kasir", email: `${username}@itest.local`,
  }), 201, "create user");
  const id = dibuat.id;

  const detail = expectOk(await api("GET", `/users/${id}`), 200, "GET detail user");
  assert.equal(detail.username, username);
  assert.equal(detail.role, "kasir");

  const diubah = expectOk(await api("PATCH", `/users/${id}`, { fullName: "Kasir Satu Baru", phone: null, role: "kurir" }), 200, "PATCH user");
  assert.equal(diubah.fullName, "Kasir Satu Baru");
  assert.equal(diubah.phone, null, "phone di-null-kan");
  assert.equal(diubah.role, "kurir");
  assert.equal(diubah.roleLabel, "Kurir", "roleLabel mengikuti role baru");
  assert.equal(diubah.email, `${username}@itest.local`, "field lain tidak berubah");
  assert.equal(diubah.isActive, true);

  const hapus = expectOk(await api("DELETE", `/users/${id}`), 200, "DELETE user");
  assert.equal(hapus.message, "User berhasil dihapus.");
  expectFail(await api("GET", `/users/${id}`), 404, "NOT_FOUND", "GET user setelah dihapus");
});

test("TC-USER-04 update password & status nonaktif berlaku untuk login", async () => {
  const username = uid("gantipw");
  const pwBaru = "RahasiaBaru1";
  const dibuat = expectOk(await api("POST", "/users", {
    username, password: PASSWORD, fullName: "Ganti Password", role: "kasir",
  }), 201, "create user");
  const id = dibuat.id;

  expectOk(await api("PATCH", `/users/${id}`, { password: pwBaru }), 200, "PATCH password baru");
  resetSession();
  const lama = await api("POST", "/auth/login", { username, password: PASSWORD });
  expectFail(lama, 401, "INVALID_CREDENTIALS", "login dengan password lama");
  assert.equal(lama.json?.error?.message, "Username atau password salah.");
  const baru = expectOk(await api("POST", "/auth/login", { username, password: pwBaru }), 200, "login dengan password baru");
  assert.equal(baru.admin.username, username);

  await balikKeAdmin();
  expectOk(await api("PATCH", `/users/${id}`, { isActive: false }), 200, "PATCH nonaktif");
  resetSession();
  const nonaktif = await api("POST", "/auth/login", { username, password: pwBaru });
  const err = expectFail(nonaktif, 403, "ACCOUNT_DISABLED", "login user nonaktif");
  assert.equal(err.message, "Akun ini dinonaktifkan. Hubungi superadmin.");
  await balikKeAdmin();
});

test("TC-USER-05 bulk create user", async () => {
  const token = uid("bulkuser");
  const r = await api("POST", "/users/bulk", {
    rows: [
      { username: `${token}_1`, password: PASSWORD, fullName: "Bulk Satu", role: "kasir" },
      { username: `${token}_2`, password: PASSWORD, fullName: "Bulk Dua", role: "kurir", isActive: false },
    ],
  });
  const data = expectOk(r, 200, "bulk create user");
  assert.equal(data.success, 2, "dua baris sukses");
  assert.deepEqual(data.failures, [], "tidak ada kegagalan");

  const cari = expectOk(await api("GET", `/users?search=${encodeURIComponent(token)}&pageSize=50`), 200, "list hasil bulk");
  const dua = cari.items.find((u: BarisUser) => u.username === `${token}_2`);
  assert.ok(dua, "user bulk kedua tersimpan");
  assert.equal(dua.isActive, false, "isActive:false pada bulk dihormati");
  assert.equal(dua.role, "kurir");
});

test("TC-USER-06 tanpa sesi ditolak (401)", async () => {
  const { id } = expectOk(await api("POST", "/users", {
    username: uid("tanpasesi"), password: PASSWORD, fullName: "Tanpa Sesi", role: "kasir",
  }), 201, "create user utk uji sesi");
  resetSession();
  const cek = async (method: string, path: string, body?: unknown) => expectFail(await api(method, path, body), 401, "UNAUTHORIZED", `${method} ${path} tanpa sesi`);
  await cek("GET", "/users");
  await cek("POST", "/users", { username: uid("x"), password: PASSWORD, fullName: "X Y", role: "kasir" });
  await cek("GET", `/users/${id}`);
  await cek("PATCH", `/users/${id}`, { fullName: "X Y Z" });
  await cek("DELETE", `/users/${id}`);
  await cek("POST", "/users/bulk", { rows: [{ username: uid("y"), password: PASSWORD, fullName: "Y Z", role: "kasir" }] });
  assert.equal((await api("GET", "/users")).json?.error?.message, "Sesi tidak valid atau sudah berakhir.");
  await balikKeAdmin();
});

test("TC-USER-07 validasi field user ditolak dengan pesan literal", async () => {
  const r = await api("POST", "/users", {
    username: "ab",
    password: "pendek",
    fullName: "X",
    role: "ROLE TIDAK VALID!",
    phone: "abc",
    email: "bukan-email",
  });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "validasi field user");
  assert.equal(err.message, "Data user tidak valid.");
  assert.equal(err.details?.username, "Username 3-50 karakter, hanya huruf, angka, titik, underscore.");
  assert.equal(err.details?.password, "Password minimal 8 karakter dan mengandung huruf serta angka.");
  assert.equal(err.details?.fullName, "Nama lengkap wajib diisi (2-100 karakter).");
  assert.equal(err.details?.role, "Role tidak valid.");
  assert.equal(err.details?.phone, "Nomor HP tidak valid.");
  assert.equal(err.details?.email, "Format email tidak valid.");
});

test("TC-USER-08 username duplikat ditolak (409 USERNAME_TAKEN, pesan literal)", async () => {
  const username = uid("dupuser");
  expectOk(await api("POST", "/users", { username, password: PASSWORD, fullName: "Duplikat Satu", role: "kasir" }), 201, "create user pertama");
  const kedua = await api("POST", "/users", { username, password: PASSWORD, fullName: "Duplikat Dua", role: "kasir" });
  const err = expectFail(kedua, 409, "USERNAME_TAKEN", "username duplikat");
  assert.equal(err.message, "Username sudah digunakan.");
});

test("TC-USER-11 email duplikat ditolak (409 EMAIL_TAKEN, pesan literal)", async () => {
  const email = `${uid("dupmail").toLowerCase()}@contoh.id`;
  expectOk(await api("POST", "/users", { username: uid("email1"), password: PASSWORD, fullName: "Email Satu", role: "kasir", email }), 201, "create user dengan email");
  const kedua = await api("POST", "/users", { username: uid("email2"), password: PASSWORD, fullName: "Email Dua", role: "kasir", email });
  const err = expectFail(kedua, 409, "EMAIL_TAKEN", "email duplikat");
  assert.equal(err.message, "Email sudah terdaftar.");
});

test("TC-USER-09 ID tidak valid / user tidak ditemukan", async () => {
  for (const id of ["abc", "0", "-3", "1.5"]) {
    const errGet = expectFail(await api("GET", `/users/${id}`), 422, "VALIDATION_ERROR", `GET id=${id}`);
    assert.equal(errGet.message, "ID user tidak valid.");
    const errPatch = expectFail(await api("PATCH", `/users/${id}`, { fullName: "X Y" }), 422, "VALIDATION_ERROR", `PATCH id=${id}`);
    assert.equal(errPatch.message, "ID user tidak valid.");
    const errHapus = expectFail(await api("DELETE", `/users/${id}`), 422, "VALIDATION_ERROR", `DELETE id=${id}`);
    assert.equal(errHapus.message, "ID user tidak valid.");
  }

  const takAda = 999999;
  expectFail(await api("GET", `/users/${takAda}`), 404, "NOT_FOUND", "GET user tak ada");
  expectFail(await api("PATCH", `/users/${takAda}`, { fullName: "Tidak Ada" }), 404, "NOT_FOUND", "PATCH user tak ada");
  const hapus = await api("DELETE", `/users/${takAda}`);
  const errHapus = expectFail(hapus, 404, "NOT_FOUND", "DELETE user tak ada");
  assert.equal(errHapus.message, "User tidak ditemukan.");
});

test("TC-USER-10 role tidak terdaftar ditolak (422 ROLE_NOT_FOUND) dan edge bulk", async () => {
  const r = await api("POST", "/users", {
    username: uid("roleaneh"), password: PASSWORD, fullName: "Role Aneh", role: "roleyangtidakada",
  });
  const err = expectFail(r, 422, "ROLE_NOT_FOUND", "create user dengan role tak terdaftar");
  assert.equal(err.message, "Role tidak ditemukan.");

  // PATCH /users/[id] dengan role tak terdaftar juga 422 ROLE_NOT_FOUND.
  const dibuat = expectOk(await api("POST", "/users", {
    username: uid("rolepatch"), password: PASSWORD, fullName: "Role Patch", role: "kasir",
  }), 201, "create user untuk uji PATCH role");
  const patchRole = await api("PATCH", `/users/${dibuat.id}`, { role: "roleyangtidakada" });
  const errPatch = expectFail(patchRole, 422, "ROLE_NOT_FOUND", "PATCH role tak terdaftar");
  assert.equal(errPatch.message, "Role tidak ditemukan.");

  const kosong = await api("POST", "/users/bulk", { rows: [] });
  const errKosong = expectFail(kosong, 422, "VALIDATION_ERROR", "bulk rows kosong");
  assert.equal(errKosong.message, "Tidak ada baris untuk diproses.");

  const kebanyakan = await api("POST", "/users/bulk", {
    rows: Array.from({ length: 1001 }, (_, i) => ({ username: `${uid("b")}_${i}`, password: PASSWORD, fullName: "Baris Bulk", role: "kasir" })),
  });
  const errBanyak = expectFail(kebanyakan, 422, "VALIDATION_ERROR", "bulk 1001 baris");
  assert.equal(errBanyak.message, "Maksimal 1000 baris per unggahan.");

  const roleTakAda = await api("POST", "/users/bulk", {
    rows: [{ username: uid("bulkrole"), password: PASSWORD, fullName: "Bulk Role Aneh", role: "roleyangtidakada" }],
  });
  const hasil = expectOk(roleTakAda, 200, "bulk dengan role tak terdaftar");
  assert.equal(hasil.success, 0);
  assert.equal(hasil.failures[0]?.message, "Role tidak ditemukan.");
});

// ---------------------------------------------------------------------------
// TC-ROLE
// ---------------------------------------------------------------------------

test("TC-ROLE-01 daftar role terurut sistem dulu", async () => {
  const data = expectOk(await api("GET", "/roles"), 200, "list roles");
  assert.ok(Array.isArray(data), "data berupa array");
  assert.ok(data.length >= 6, "minimal 6 role sistem tersedia");
  const dto = data[0];
  for (const key of ["id", "name", "label", "permissions", "isSystem"]) {
    assert.ok(key in dto, `RoleDTO memuat field ${key}`);
  }
  assert.ok(Array.isArray(dto.permissions), "permissions berupa array");
  const sistem = data.filter((r) => r.isSystem).map((r) => r.name);
  for (const nama of ["superadmin", "kasir", "kurir"]) assert.ok(sistem.includes(nama), `role sistem ${nama} tersedia`);
  const indeksNonSistem = data.findIndex((r) => !r.isSystem);
  const indeksSistemTerakhir = data.map((r) => r.isSystem).lastIndexOf(true);
  if (indeksNonSistem !== -1) {
    assert.ok(indeksSistemTerakhir < indeksNonSistem, "role sistem tampil lebih dulu daripada non-sistem");
  }
});

test("TC-ROLE-02 buat role baru dengan permissions", async () => {
  const name = uid("gudang2").toLowerCase();
  const r = await api("POST", "/roles", { name, label: "Staf Gudang 2", permissions: ["stok", "produk"] });
  const data = expectOk(r, 201, "create role");
  assert.equal(data.name, name, "kode role tersimpan huruf kecil");
  assert.equal(data.label, "Staf Gudang 2");
  assert.equal(data.isSystem, false, "role baru bukan role sistem");
  assert.deepEqual(data.permissions, ["stok", "produk"]);
});

test("TC-ROLE-03 ubah label & permissions role", async () => {
  const name = uid("ubahrole").toLowerCase();
  expectOk(await api("POST", "/roles", { name, label: "Label Awal", permissions: ["stok"] }), 201, "create role");
  const diubah = expectOk(await api("PATCH", `/roles/${name}`, { label: "Staf Gudang", permissions: ["stok", "produk"] }), 200, "PATCH role");
  assert.equal(diubah.label, "Staf Gudang");
  assert.deepEqual(diubah.permissions, ["stok", "produk"]);
  assert.equal(diubah.isSystem, false, "isSystem tidak berubah");
  const detail = expectOk(await api("GET", `/roles/${name}`), 200, "GET role setelah patch");
  assert.equal(detail.label, "Staf Gudang");
  assert.deepEqual(detail.permissions, ["stok", "produk"]);
});

test("TC-ROLE-04 detail role & hapus role non-system yang tidak dipakai", async () => {
  const name = uid("hapusrole").toLowerCase();
  expectOk(await api("POST", "/roles", { name, label: "Role Hapus", permissions: ["pesanan"] }), 201, "create role");
  const detail = expectOk(await api("GET", `/roles/${name}`), 200, "GET detail role");
  assert.equal(detail.name, name);
  const hapus = expectOk(await api("DELETE", `/roles/${name}`), 200, "DELETE role");
  assert.equal(hapus.message, "Role berhasil dihapus.");
  expectFail(await api("GET", `/roles/${name}`), 404, "NOT_FOUND", "GET role setelah dihapus");
});

test("TC-ROLE-05 tanpa sesi ditolak (401)", async () => {
  const name = uid("rolesesi").toLowerCase();
  expectOk(await api("POST", "/roles", { name, label: "Role Sesi", permissions: [] }), 201, "create role utk uji sesi");
  resetSession();
  const cek = async (method: string, path: string, body?: unknown) => expectFail(await api(method, path, body), 401, "UNAUTHORIZED", `${method} ${path} tanpa sesi`);
  await cek("GET", "/roles");
  await cek("POST", "/roles", { name: uid("zz").toLowerCase(), label: "Z", permissions: [] });
  await cek("GET", `/roles/${name}`);
  await cek("PATCH", `/roles/${name}`, { label: "X" });
  await cek("DELETE", `/roles/${name}`);
  await balikKeAdmin();
});

test("TC-ROLE-06 validasi pembuatan role ditolak", async () => {
  const salahKode = async (name: string) => {
    const r = await api("POST", "/roles", { name, label: "X", permissions: [] });
    const err = expectFail(r, 422, "VALIDATION_ERROR", `name=${name}`);
    assert.equal(err.message, "Data role tidak valid.");
    return err;
  };
  // Kontrak: regex diuji pada nilai mentah — huruf besar "AB" kini benar-benar 422
  // (dulu dinormalisasi ke "ab" lalu DITERIMA, menyimpang dari kontrak).
  assert.equal((await salahKode("AB")).details?.name, "Kode role huruf kecil, angka, _ atau - (2-50).");
  assert.equal((await salahKode("RoleBaru")).details?.name, "Kode role huruf kecil, angka, _ atau - (2-50).");
  assert.equal((await salahKode("a")).details?.name, "Kode role huruf kecil, angka, _ atau - (2-50).");
  assert.equal((await salahKode("Role X")).details?.name, "Kode role huruf kecil, angka, _ atau - (2-50).");
  assert.equal((await salahKode("1role")).details?.name, "Kode role huruf kecil, angka, _ atau - (2-50).");
  assert.equal((await salahKode("kasir")).details?.name, "Kode role sudah dipakai sistem.");
  const labelKosong = await api("POST", "/roles", { name: `baru${Date.now().toString(36)}`, label: "", permissions: [] });
  const errLabel = expectFail(labelKosong, 422, "VALIDATION_ERROR", "label kosong");
  assert.equal(errLabel.message, "Data role tidak valid.");
  assert.equal(errLabel.details?.label, "Label role wajib diisi.");
});

test("TC-ROLE-11 kode role huruf besar ditolak (422, pesan literal)", async () => {
  const mentah = `Norm_${uid("r")}`;
  const r = await api("POST", "/roles", { name: mentah, label: "Role Huruf Besar", permissions: [] });
  const err = expectFail(r, 422, "VALIDATION_ERROR", "create role dengan huruf besar");
  assert.equal(err.message, "Data role tidak valid.");
  assert.equal(err.details?.name, "Kode role huruf kecil, angka, _ atau - (2-50).");
});

test("TC-ROLE-07 kode role duplikat ditolak (409 ROLE_NAME_TAKEN, pesan literal)", async () => {
  const name = uid("dupsrole").toLowerCase();
  expectOk(await api("POST", "/roles", { name, label: "Role Duplikat", permissions: [] }), 201, "create role pertama");
  const kedua = await api("POST", "/roles", { name, label: "Role Duplikat 2", permissions: [] });
  const err = expectFail(kedua, 409, "ROLE_NAME_TAKEN", "kode role duplikat");
  assert.equal(err.message, "Kode role sudah digunakan.");
});

test("TC-ROLE-08 role tidak ditemukan & permissions bukan array string", async () => {
  const takAda = uid("tidakada").toLowerCase();
  const err404 = expectFail(await api("GET", `/roles/${takAda}`), 404, "NOT_FOUND", "GET role tak ada");
  assert.equal(err404.message, "Role tidak ditemukan.");
  expectFail(await api("PATCH", `/roles/${takAda}`, { label: "X" }), 404, "NOT_FOUND", "PATCH role tak ada");
  expectFail(await api("DELETE", `/roles/${takAda}`), 404, "NOT_FOUND", "DELETE role tak ada");

  const permissionsSalah = await api("PATCH", "/roles/kasir", { permissions: "stok" });
  const err = expectFail(permissionsSalah, 422, "VALIDATION_ERROR", "permissions bukan array");
  assert.equal(err.message, "Data role tidak valid.");
  assert.equal(err.details?.permissions, "Permissions harus array string.");
});

test("TC-ROLE-09 aturan hapus role: role sistem & role masih dipakai ditolak", async () => {
  const sistem = await api("DELETE", "/roles/superadmin");
  const errSistem = expectFail(sistem, 422, "VALIDATION_ERROR", "hapus role sistem");
  assert.equal(errSistem.message, "Role sistem tidak dapat dihapus.");

  const name = uid("roleterpakai").toLowerCase();
  expectOk(await api("POST", "/roles", { name, label: "Role Terpakai", permissions: ["pesanan"] }), 201, "create role");
  expectOk(await api("POST", "/users", {
    username: uid("pemakairole"), password: PASSWORD, fullName: "Pemakai Role", role: name,
  }), 201, "create user dengan role tsb");
  const dipakai = await api("DELETE", `/roles/${name}`);
  const errDipakai = expectFail(dipakai, 422, "VALIDATION_ERROR", "hapus role yang dipakai user");
  assert.equal(errDipakai.message, "Role masih dipakai user, tidak dapat dihapus.");
});

test("TC-ROLE-10 ACL ditegakkan di API: non-superadmin tanpa izin → 403; settings khusus superadmin", async () => {
  const username = uid("kasiracl");
  await balikKeAdmin();
  expectOk(await api("POST", "/users", { username, password: PASSWORD, fullName: "Kasir ACL", role: "kasir" }), 201, "create user role kasir");

  try {
    resetSession();
    const profil = expectOk(await api("POST", "/auth/login", { username, password: PASSWORD }), 200, "login sebagai kasir");
    assert.equal(profil.admin.role, "kasir");
    assert.equal(profil.admin.isSuperadmin, false, "user role kasir bukan superadmin");

    // ACL kini ditegakkan di API: role kasir (izin "pesanan,commerce") ditolak 403
    // pada fitur di luar izinnya, dengan pesan yang sama seperti guard lain.
    const listUser = await api("GET", "/users?pageSize=1");
    const errAcl = expectFail(listUser, 403, "UNAUTHORIZED", "GET /users tanpa izin 'user'");
    assert.equal(errAcl.message, "Anda tidak memiliki akses ke fitur ini.");

    const listPembelian = await api("GET", "/pembelian?pageSize=1");
    expectFail(listPembelian, 403, "UNAUTHORIZED", "GET /pembelian tanpa izin 'pembelian'");

    // Izin yang dimilikinya tetap dilayani.
    const listPesanan = await api("GET", "/pesanan?pageSize=1");
    assert.equal(listPesanan.status, 200, `GET /pesanan dengan izin 'pesanan' harus 200, dapat ${listPesanan.status}`);

    // Settings khusus superadmin → 403 dengan pesan khusus.
    const settings = await api("GET", "/settings");
    const err = expectFail(settings, 403, "UNAUTHORIZED", "GET /settings non-superadmin");
    assert.equal(err.message, "Hanya superadmin yang dapat mengakses settings API key.");
  } finally {
    // Selalu pulihkan sesi admin — kegagalan assertion tidak boleh menyeret test lain.
    await balikKeAdmin();
  }
});

// ---------------------------------------------------------------------------
// TC-KOMISI
// ---------------------------------------------------------------------------

test("TC-KOMISI-01 daftar setting komisi per role", async () => {
  const r = await api("GET", "/komisi/settings");
  const data = expectOk(r, 200, "list komisi settings");
  assert.ok(Array.isArray(data), "data berupa array");
  for (const s of data) {
    for (const key of ["role", "roleLabel", "persenKomisi", "aktif"]) {
      assert.ok(key in s, `KomisiSettingDTO memuat field ${key}`);
    }
    assert.equal(typeof s.persenKomisi, "number", "persenKomisi angka");
    assert.equal(typeof s.aktif, "boolean", "aktif boolean");
  }
});

test("TC-KOMISI-02 update setting komisi (upsert) dan aktif default true", async () => {
  const r = await api("PATCH", "/komisi/settings", { role: "kasir", persenKomisi: 2.5, aktif: true });
  const data = expectOk(r, 200, "update komisi settings");
  assert.equal(data.role, "kasir");
  assert.equal(data.roleLabel, "Kasir");
  assert.equal(data.persenKomisi, 2.5);
  assert.equal(data.aktif, true);

  const list = expectOk(await api("GET", "/komisi/settings"), 200, "list setelah update");
  const kasir = list.find((s: BarisKomisi) => s.role === "kasir");
  assert.ok(kasir, "role kasir muncul di daftar setting komisi");
  assert.equal(kasir.persenKomisi, 2.5);
  assert.equal(kasir.aktif, true);

  const tanpaAktif = expectOk(await api("PATCH", "/komisi/settings", { role: "gudang", persenKomisi: 1 }), 200, "update tanpa field aktif");
  assert.equal(tanpaAktif.aktif, true, "aktif default true bila tidak dikirim");
  assert.equal(tanpaAktif.persenKomisi, 1);
});

test("TC-KOMISI-03 rekap komisi per user (items + pagination, filter role & search)", async () => {
  const token = uid("komrekap");
  const dibuat = expectOk(await api("POST", "/users", {
    username: `${token}_k`, password: PASSWORD, fullName: "Rekap Komisi", role: "kasir",
  }), 201, "create user utk rekap");

  const rekap = expectOk(await api("GET", `/komisi?search=${encodeURIComponent(token)}&pageSize=50`), 200, "rekap komisi");
  assert.ok(Array.isArray(rekap.items), "items berupa array");
  assert.ok(rekap.pagination && typeof rekap.pagination.total === "number", "pagination.total terisi");
  const baris = rekap.items.find((i: BarisKomisi) => i.userId === dibuat.id);
  assert.ok(baris, "user tanpa komisi tetap tampil di rekap");
  assert.equal(baris.userName, "Rekap Komisi");
  assert.equal(baris.role, "kasir");
  assert.equal(baris.roleLabel, "Kasir");
  for (const key of ["totalTransaksi", "totalNominal", "totalDibayar", "totalBelumDibayar"]) {
    assert.equal(typeof baris[key], "number", `${key} berupa angka`);
  }
  assert.equal(baris.totalNominal, 0, "user tanpa komisi bernilai 0");

  const perRole = expectOk(await api("GET", "/komisi?role=kasir&pageSize=50"), 200, "rekap dengan filter role");
  assert.ok(perRole.items.every((i: BarisKomisi) => i.role === "kasir"), "semua hasil ber-role kasir");
});

test("TC-KOMISI-04 detail transaksi komisi per user", async () => {
  const username = uid("komdetail");
  const dibuat = expectOk(await api("POST", "/users", {
    username, password: PASSWORD, fullName: "Detail Komisi", role: "kasir",
  }), 201, "create user utk detail komisi");
  const data = expectOk(await api("GET", `/komisi?userId=${dibuat.id}&pageSize=10`), 200, "detail transaksi komisi");
  assert.ok(Array.isArray(data.items), "items berupa array");
  assert.ok(data.pagination && typeof data.pagination.total === "number", "pagination.total terisi");
  assert.equal(data.pagination.total, 0, "user tanpa transaksi komisi → total 0");
  assert.deepEqual(data.items, [], "user tanpa transaksi komisi → items kosong");
});

test("TC-KOMISI-06 tanpa sesi ditolak (401)", async () => {
  resetSession();
  const errKomisi = expectFail(await api("GET", "/komisi"), 401, "UNAUTHORIZED", "GET /komisi tanpa sesi");
  assert.equal(errKomisi.message, "Sesi tidak valid atau sudah berakhir.");
  expectFail(await api("GET", "/komisi/settings"), 401, "UNAUTHORIZED", "GET /komisi/settings tanpa sesi");
  expectFail(await api("PATCH", "/komisi/settings", { role: "kasir", persenKomisi: 1 }), 401, "UNAUTHORIZED", "PATCH /komisi/settings tanpa sesi");
  await balikKeAdmin();
});

test("TC-KOMISI-07 role tidak valid pada update setting komisi", async () => {
  const tanpaRole = await api("PATCH", "/komisi/settings", { persenKomisi: 5 });
  const err1 = expectFail(tanpaRole, 422, "VALIDATION_ERROR", "tanpa role");
  assert.equal(err1.message, "Role tidak valid.");
  const roleTakAda = await api("PATCH", "/komisi/settings", { role: "roletidakada", persenKomisi: 5 });
  const err2 = expectFail(roleTakAda, 422, "VALIDATION_ERROR", "role tidak ada");
  assert.equal(err2.message, "Role tidak valid.");
});

test("TC-KOMISI-08 persen komisi di luar 0-100 ditolak", async () => {
  for (const persen of [101, -1, "abc"]) {
    const r = await api("PATCH", "/komisi/settings", { role: "kasir", persenKomisi: persen });
    const err = expectFail(r, 422, "VALIDATION_ERROR", `persenKomisi=${persen}`);
    assert.equal(err.message, "Persen komisi harus 0-100.");
    assert.equal(err.details?.persenKomisi, "Persen komisi harus 0-100.");
  }
  const batas = expectOk(await api("PATCH", "/komisi/settings", { role: "kasir", persenKomisi: 100 }), 200, "persen tepat 100 (batas atas)");
  assert.equal(batas.persenKomisi, 100);
  const nol = expectOk(await api("PATCH", "/komisi/settings", { role: "kasir", persenKomisi: 0, aktif: false }), 200, "persen tepat 0 (batas bawah)");
  assert.equal(nol.persenKomisi, 0);
  assert.equal(nol.aktif, false);
});

test("TC-KOMISI-09 role baru belum punya baris komisi sampai PATCH dipanggil", async () => {
  const name = uid("stafbaru").toLowerCase();
  expectOk(await api("POST", "/roles", { name, label: "Staf Baru", permissions: [] }), 201, "create role baru");
  const sebelum = expectOk(await api("GET", "/komisi/settings"), 200, "list setting sebelum PATCH");
  assert.ok(!sebelum.some((s: BarisKomisi) => s.role === name), "role baru belum punya baris komisi_settings (tidak ada trigger)");
  const sesudah = expectOk(await api("PATCH", "/komisi/settings", { role: name, persenKomisi: 2 }), 200, "PATCH komisi role baru");
  assert.equal(sesudah.role, name);
  const daftar = expectOk(await api("GET", "/komisi/settings"), 200, "list setting setelah PATCH");
  assert.ok(daftar.some((s: BarisKomisi) => s.role === name), "role baru muncul setelah PATCH komisi/settings");
});

test("TC-KOMISI-10 userId non-numerik diabaikan → fallback ke rekap (batas)", async () => {
  const r = await api("GET", "/komisi?userId=abc&pageSize=3");
  const data = expectOk(r, 200, "userId non-numerik");
  assert.ok(data.pagination && Array.isArray(data.items), "jatuh ke bentuk rekap (items + pagination)");
  assert.ok(data.items.length <= 3, "pageSize dihormati");
});

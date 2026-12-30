import { test, before } from "node:test";
import { api, login, registerAdmin, expectFail, assert } from "./harness.mjs";

/**
 * Integration test: validasi parameter id/kode pada seluruh route [id]/[kode].
 * Menutup sapuan "id non-angka/≤0 → 422 dengan envelope JSON" — sebelumnya
 * sebagian route (DELETE supplier/users/pembelian/konsinyasi/pelanggan) meneruskan
 * NaN ke query dan berakhir 500 tanpa envelope.
 *
 * File ini sengaja terpisah dari suite per-fitur agar tidak mengubah file test
 * milik agen lain.
 */

const ADMIN_USER = process.env.ADMIN_USER ?? "itest";
const ADMIN_PASS = process.env.ADMIN_PASS ?? "Itest12345";

before(async () => {
  await registerAdmin({ username: ADMIN_USER, password: ADMIN_PASS, fullName: "Admin ITesT" });
  await login(ADMIN_USER, ADMIN_PASS);
});

/** Daftar route id numerik: [path tanpa id, pesan literal yang diharapkan]. */
const ROUTE_ID: Array<{ basis: string; pesan: string; metode: string[] }> = [
  { basis: "/users", pesan: "ID user tidak valid.", metode: ["GET", "PATCH", "DELETE"] },
  { basis: "/supplier", pesan: "ID supplier tidak valid.", metode: ["GET", "PATCH", "DELETE"] },
  { basis: "/pembelian", pesan: "ID pembelian tidak valid.", metode: ["GET", "DELETE"] },
  { basis: "/konsinyasi", pesan: "ID konsinyasi tidak valid.", metode: ["GET", "PATCH", "DELETE"] },
  { basis: "/konsinyasi/1/retur", pesan: "ID konsinyasi tidak valid.", metode: ["POST"] },
  { basis: "/pelanggan", pesan: "ID pelanggan tidak valid.", metode: ["GET", "PATCH", "DELETE"] },
  { basis: "/promo", pesan: "ID promo tidak valid.", metode: ["GET", "PATCH", "DELETE"] },
];

/** Ambil id dari basis "/x/y/1/retur" → "/x/y/<id>/retur". */
const urlId = (basis: string, id: string) => basis.replace("/1/", `/${id}/`).replace(/\/$/, "") + (basis.includes("/1/") ? "" : `/${id}`);

test("TC-VALIDASI-ID-01 id non-angka/0/negatif ditolak 422 dengan envelope JSON", async () => {
  for (const { basis, pesan, metode } of ROUTE_ID) {
    for (const id of ["abc", "0", "-3"]) {
      for (const m of metode) {
        const body = m === "PATCH" ? { nama: "X Y" } : m === "POST" ? { items: [{ id: 1, qtyReturn: 1 }] } : undefined;
        const r = await api(m as "GET", urlId(basis, id), body);
        const err = expectFail(r, 422, "VALIDATION_ERROR", `${m} ${urlId(basis, id)}`);
        assert.equal(err.message, pesan, `${m} ${urlId(basis, id)} → pesan literal`);
      }
    }
  }
});

test("TC-VALIDASI-ID-02 id tak ada (angka besar) tetap 404, bukan 500", async () => {
  const kasus: Array<{ basis: string; metode: string }> = [
    { basis: "/users", metode: "GET" },
    { basis: "/supplier", metode: "DELETE" },
    { basis: "/pembelian", metode: "DELETE" },
    { basis: "/konsinyasi", metode: "DELETE" },
    { basis: "/pelanggan", metode: "DELETE" },
    { basis: "/promo", metode: "DELETE" },
  ];
  for (const { basis, metode } of kasus) {
    const r = await api(metode as "GET", `${basis}/99999999`);
    expectFail(r, 404, "NOT_FOUND", `${metode} ${basis}/99999999`);
  }
});

test("TC-VALIDASI-ID-03 pengiriman id non-angka ditolak (422, pesan literal)", async () => {
  for (const id of ["abc", "0", "-1"]) {
    const err = expectFail(await api("PATCH", `/pengiriman/${id}`, { aksi: "kirim" }), 422, "VALIDATION_ERROR", `PATCH /pengiriman/${id}`);
    assert.equal(err.message, "ID pengiriman tidak valid.");
  }
});

test("TC-VALIDASI-ID-04 parameter kode kosong/spasi ditolak (422, pesan literal)", async () => {
  // ongkir/[kode] melayani GET/PATCH/DELETE; products/*/[kode] hanya PATCH/DELETE
  // (GET pada route itu memang 405 — method tidak disediakan).
  const kasus: Array<{ path: string; pesan: string; metode: string[] }> = [
    { path: "/ongkir/%20", pesan: "Kode ongkir tidak valid.", metode: ["GET", "PATCH", "DELETE"] },
    { path: "/products/satuan/%20", pesan: "Kode satuan tidak valid.", metode: ["PATCH", "DELETE"] },
    { path: "/products/merk/%20", pesan: "Kode merk tidak valid.", metode: ["PATCH", "DELETE"] },
    { path: "/products/kategori/%20", pesan: "Kode kategori tidak valid.", metode: ["PATCH", "DELETE"] },
  ];
  for (const { path, pesan, metode } of kasus) {
    for (const m of metode) {
      const body = m === "PATCH" ? { nama: "X Y" } : undefined;
      const err = expectFail(await api(m as "GET", path, body), 422, "VALIDATION_ERROR", `${m} ${path}`);
      assert.equal(err.message, pesan);
    }
  }
});

test("TC-VALIDASI-ID-05 nama role kosong/spasi ditolak (422, pesan literal)", async () => {
  const errGet = expectFail(await api("GET", "/roles/%20"), 422, "VALIDATION_ERROR", "GET /roles/%20");
  assert.equal(errGet.message, "Nama role tidak valid.");
  const errPatch = expectFail(await api("PATCH", "/roles/%20", { label: "X" }), 422, "VALIDATION_ERROR", "PATCH /roles/%20");
  assert.equal(errPatch.message, "Nama role tidak valid.");
  const errDel = expectFail(await api("DELETE", "/roles/%20"), 422, "VALIDATION_ERROR", "DELETE /roles/%20");
  assert.equal(errDel.message, "Nama role tidak valid.");
});

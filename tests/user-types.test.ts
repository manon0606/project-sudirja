import { test } from "node:test";
import assert from "node:assert/strict";

import { FEATURE_CODES } from "@/lib/user-types";

test("kode fitur baru (hutang, pengiriman, tarik-tunai, pengeluaran) terdaftar untuk ACL", () => {
  for (const code of ["hutang", "pengiriman", "tarik-tunai", "pengeluaran"]) {
    assert.ok(FEATURE_CODES.includes(code as never), `kode fitur "${code}" harus ada di FEATURE_CODES`);
  }
});

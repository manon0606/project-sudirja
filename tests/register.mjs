/**
 * Loader ESM untuk test `node --test` (tanpa dependency tambahan).
 *
 * Dua hal yang dibutuhkan agar modul src/ bisa diimpor dari test:
 *  1. Alias path `@/…` → `src/…` (tsconfig paths) — dipecahkan di sini.
 *  2. Paket `server-only` yang melempar saat diimpor di luar React Server
 *     Component — dijinakkan dengan menjalankan node dengan
 *     `--conditions=react-server` (lihat script `test` di package.json).
 */
import { registerHooks } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const SRC = new URL("../src/", import.meta.url);

/** Resolve `@/lib/db` → file `src/lib/db.ts` (coba polos, `.ts`, `/index.ts`). */
function resolveAlias(specifier) {
  const base = new URL(specifier.slice(2), SRC);
  for (const candidate of [base, new URL(`${base.href}.ts`), new URL(`${base.href}/index.ts`)]) {
    if (existsSync(fileURLToPath(candidate))) return candidate.href;
  }
  return base.href;
}

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) return nextResolve(resolveAlias(specifier), context);
    return nextResolve(specifier, context);
  },
});

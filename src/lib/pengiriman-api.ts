import { apiFetch } from "@/lib/api-client";
import type {
  PengirimanDTO,
  PengirimanListParams,
  PengirimanListResponse,
  UpdatePengirimanInput,
} from "@/lib/pengiriman-types";

function qs(p: PengirimanListParams): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) {
    if (v !== undefined && v !== "") q.set(k, String(v));
  }
  return q.toString();
}

/** GET /api/backoffice-sudirja/pengiriman — daftar pengiriman (lazy-backfill). */
export function listPengiriman(params: PengirimanListParams = {}): Promise<PengirimanListResponse> {
  const q = qs(params);
  return apiFetch(`/api/backoffice-sudirja/pengiriman${q ? `?${q}` : ""}`);
}

/** PATCH /api/backoffice-sudirja/pengiriman/[id] — aksi kirim/selesai/alih-kurir. */
export function updatePengiriman(id: number, input: UpdatePengirimanInput): Promise<PengirimanDTO> {
  return apiFetch(`/api/backoffice-sudirja/pengiriman/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

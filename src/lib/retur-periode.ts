/** Subkueri untuk pesanan beralias p. Parameter SQL adalah batas akhir eksklusif dalam UTC. */
export function returSampai(kolom: "subtotal" | "qty") {
  return `(SELECT COALESCE(SUM(ri.${kolom}), 0)
           FROM retur_pesanan rp JOIN retur_item ri ON ri.retur_id = rp.id
           WHERE rp.pesanan_id = p.id AND rp.created_at < ?)`;
}

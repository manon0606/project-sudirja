import { createHash } from "node:crypto";
import { redirect } from "next/navigation";
import { getCurrentAdmin } from "@/lib/auth";
import Laporan from "../components/Laporan";

export default async function LaporanPage() {
  const current = await getCurrentAdmin();
  if (!current) redirect("/backoffice-sudirja/login");
  if (!current.isSuperadmin && !current.permissions.includes("laporan")) {
    redirect("/backoffice-sudirja/dashboard");
  }
  // Penanda cache per sesi. Jangan kirim token atau ID sesi database ke browser.
  const scope = createHash("sha256").update("laporan:").update(current.token).digest("hex");
  return <Laporan key={scope} scope={scope} />;
}

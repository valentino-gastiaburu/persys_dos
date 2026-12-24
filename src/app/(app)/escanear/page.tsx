import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import EscanerAlmacen from "@/components/EscanerAlmacen";

export default async function EscanearPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  if (!["almacen", "controller", "admin"].includes(user.rol)) {
    return <p className="py-10 text-center text-sm text-slate-400">No tienes acceso a esta pantalla.</p>;
  }
  return <EscanerAlmacen />;
}

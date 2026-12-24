import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import InicioDashboard from "@/components/InicioDashboard";

export default async function HomePage() {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  // El rol almacén no usa el dashboard: su pantalla principal es Escanear.
  if (user.rol === "almacen") redirect("/escanear");
  return <InicioDashboard />;
}

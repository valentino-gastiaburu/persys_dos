import { requireUser } from "@/lib/auth";
import { permisosDe } from "@/lib/permisos";

// GET /api/auth/me — usuario de la sesión actual (con sus permisos efectivos)
export async function GET() {
  const { user, error } = await requireUser();
  if (error) return error;
  return Response.json({ user: { ...user, permisos: await permisosDe(user) } });
}

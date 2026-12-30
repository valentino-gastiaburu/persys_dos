import { getSupabase } from "./supabase";
import type { SessionUser } from "./auth";

// Catálogo de permisos. Cada rol trae unos predeterminados (`roles`); un admin o
// controller puede asignar permisos EXTRA a usuarios individuales (tabla permisos_usuario).
// Para agregar un permiso nuevo: añadirlo aquí y usar `tienePermiso()` donde corresponda.
export const PERMISOS = {
  "productos.cambiar_imei": {
    label: "Cambiar el IMEI de productos",
    descripcion: "Editar el código (IMEI) de un producto existente.",
    roles: ["admin", "controller"],
  },
  "productos.eliminar": {
    label: "Eliminar productos / aprobar eliminaciones",
    descripcion: "Eliminar productos directamente y aprobar o rechazar las solicitudes de eliminación.",
    roles: ["admin", "controller"],
  },
} as const;

export type PermisoId = keyof typeof PERMISOS;
export const PERMISO_IDS = Object.keys(PERMISOS) as PermisoId[];

export function permisosPorRol(rol: string): PermisoId[] {
  return PERMISO_IDS.filter((p) => (PERMISOS[p].roles as readonly string[]).includes(rol));
}

// Permisos extra concedidos individualmente a un usuario.
export async function permisosExtra(usuarioId: string): Promise<PermisoId[]> {
  const { data } = await getSupabase().from("permisos_usuario").select("permiso").eq("usuario_id", usuarioId);
  return (data ?? []).map((r: any) => r.permiso as PermisoId).filter((p) => p in PERMISOS);
}

// Permisos efectivos = predeterminados del rol + extras del usuario.
export async function permisosDe(user: Pick<SessionUser, "id" | "rol">): Promise<PermisoId[]> {
  const extra = await permisosExtra(user.id);
  return [...new Set([...permisosPorRol(user.rol), ...extra])];
}

export async function tienePermiso(user: Pick<SessionUser, "id" | "rol">, permiso: PermisoId): Promise<boolean> {
  if ((PERMISOS[permiso].roles as readonly string[]).includes(user.rol)) return true;
  const { data } = await getSupabase()
    .from("permisos_usuario")
    .select("permiso")
    .eq("usuario_id", user.id)
    .eq("permiso", permiso)
    .maybeSingle();
  return !!data;
}

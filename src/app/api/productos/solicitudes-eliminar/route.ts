import { requireRoles } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";

// GET: solicitudes de eliminación pendientes (todos los roles pueden verlas; solo
// admin/controller las resuelven).
export async function GET() {
  const { error } = await requireRoles(["vendedora", "agendadora", "almacen", "controller", "admin"]);
  if (error) return error;
  const { data, error: e } = await getSupabase()
    .from("solicitudes_eliminar_producto")
    .select(
      "id, producto_id, motivo, creado_el, productos(imei, nombre, foto_url), solicitante:usuarios!solicitudes_eliminar_producto_solicitado_por_fkey(nombre, apellido)"
    )
    .eq("estado", "pendiente")
    .order("creado_el", { ascending: false });
  if (e) return Response.json({ error: e.message }, { status: 500 });
  return Response.json({ solicitudes: data ?? [] });
}

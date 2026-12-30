import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";
import { registrarAuditoria } from "@/lib/auditoria";
import { eliminarProducto } from "@/lib/productos";
import { tienePermiso } from "@/lib/permisos";

// POST { accion: "aprobar" | "rechazar", nota? } — solo admin/controller.
// Aprobar elimina el producto en el acto. Requiere el permiso "productos.eliminar".
export async function POST(request: NextRequest, { params }: { params: Promise<{ sid: string }> }) {
  const { user, error } = await requireRoles(["vendedora", "agendadora", "almacen", "controller", "admin"]);
  if (error) return error;
  if (!(await tienePermiso(user, "productos.eliminar"))) {
    return Response.json({ error: "No tienes permiso para resolver solicitudes de eliminación" }, { status: 403 });
  }
  const { sid } = await params;
  const body = await request.json().catch(() => ({}));
  const accion = body.accion;
  if (accion !== "aprobar" && accion !== "rechazar") {
    return Response.json({ error: "Acción inválida" }, { status: 400 });
  }

  const supabase = getSupabase();
  const { data: sol } = await supabase
    .from("solicitudes_eliminar_producto")
    .select("id, producto_id, estado, productos(imei)")
    .eq("id", sid)
    .maybeSingle();
  if (!sol) return Response.json({ error: "Solicitud no encontrada" }, { status: 404 });
  if (sol.estado !== "pendiente") return Response.json({ error: "Esta solicitud ya fue resuelta" }, { status: 409 });

  if (accion === "aprobar") {
    const r = await eliminarProducto(user, sol.producto_id);
    if (!r.ok) return Response.json({ error: r.error }, { status: r.status });
  }
  await supabase
    .from("solicitudes_eliminar_producto")
    .update({
      estado: accion === "aprobar" ? "aprobada" : "rechazada",
      resuelto_por: user.id,
      resuelto_el: new Date().toISOString(),
      nota_resolucion: body.nota ? String(body.nota).trim() : null,
    })
    .eq("id", sid);
  await registrarAuditoria({
    user,
    entidad: "producto",
    entidad_id: sol.producto_id,
    entidad_ref: (sol.productos as any)?.imei ?? null,
    accion: accion === "aprobar" ? "aprobar_eliminacion" : "rechazar_eliminacion",
    nota: accion === "aprobar" ? "Aprobó la solicitud de eliminación" : "Rechazó la solicitud de eliminación",
  });
  return Response.json({ ok: true });
}

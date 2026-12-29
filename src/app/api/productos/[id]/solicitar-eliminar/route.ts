import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";
import { registrarAuditoria } from "@/lib/auditoria";
import { tienePedidos } from "@/lib/productos";

// POST { motivo }: pide eliminar un producto; un admin/controller debe aprobarlo.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { user, error } = await requireRoles(["vendedora", "agendadora", "almacen", "controller", "admin"]);
  if (error) return error;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const motivo = String(body.motivo ?? "").trim();
  if (!motivo) return Response.json({ error: "Escribe el motivo de la eliminación" }, { status: 400 });

  const supabase = getSupabase();
  const { data: p } = await supabase.from("productos").select("id, imei, nombre, estado").eq("id", id).maybeSingle();
  if (!p) return Response.json({ error: "Producto no encontrado" }, { status: 404 });
  if (p.estado === "eliminado") return Response.json({ error: "El producto ya fue eliminado" }, { status: 400 });
  if (await tienePedidos(id)) {
    return Response.json({ error: "No se puede eliminar un producto que ya tiene pedidos realizados" }, { status: 400 });
  }
  const { data: ya } = await supabase
    .from("solicitudes_eliminar_producto")
    .select("id")
    .eq("producto_id", id)
    .eq("estado", "pendiente")
    .maybeSingle();
  if (ya) return Response.json({ error: "Ya hay una solicitud pendiente para este producto" }, { status: 409 });

  const { error: e } = await supabase
    .from("solicitudes_eliminar_producto")
    .insert({ producto_id: id, solicitado_por: user.id, motivo });
  if (e) return Response.json({ error: e.message }, { status: 500 });
  await registrarAuditoria({
    user,
    entidad: "producto",
    entidad_id: id,
    entidad_ref: p.imei,
    accion: "solicitar_eliminacion",
    nota: `Pidió eliminar el IMEI ${p.imei} (${p.nombre}). Motivo: ${motivo}`,
  });
  return Response.json({ ok: true }, { status: 201 });
}

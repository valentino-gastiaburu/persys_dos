import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";
import { registrarAuditoria } from "@/lib/auditoria";
import { recalcularEstadoViaje } from "@/lib/pedidos";

// POST /api/viajes/[id]/gamarra-modo { detalle_id, modo: "directo" | "alistar" }
// La encargada de almacén decide, por línea de producto Gamarra, si el producto
// "se envía directo desde Gamarra" (sin escaneo) o si se "alista" desde almacén.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { user, error } = await requireRoles(["almacen", "controller", "admin"]);
  if (error) return error;
  const { id } = await params;
  const body = await request.json();
  const detalleId = String(body.detalle_id ?? "");
  const modo = body.modo;
  if (!detalleId || (modo !== "directo" && modo !== "alistar")) {
    return Response.json({ error: "Datos inválidos" }, { status: 400 });
  }

  const supabase = getSupabase();
  const { data: viaje } = await supabase.from("viajes").select("estado").eq("id", id).single();
  if (!viaje) return Response.json({ error: "Viaje no encontrado" }, { status: 404 });
  if (viaje.estado !== "programado" && viaje.estado !== "alistado") {
    return Response.json({ error: "Solo se puede decidir mientras el viaje no se haya enviado" }, { status: 400 });
  }

  const { data: det } = await supabase
    .from("detalles_pedido")
    .select("id, viaje_id, productos(es_dropship)")
    .eq("id", detalleId)
    .single();
  if (!det || det.viaje_id !== id) return Response.json({ error: "Línea no encontrada en este viaje" }, { status: 404 });
  if ((det.productos as any)?.es_dropship !== true) {
    return Response.json({ error: "Esta línea no es de un producto Gamarra" }, { status: 400 });
  }

  if (modo === "directo") {
    const { count } = await supabase
      .from("viaje_producto_unicos")
      .select("id", { count: "exact", head: true })
      .eq("detalle_pedido_id", detalleId)
      .neq("estado", "devuelto");
    if ((count ?? 0) > 0) {
      return Response.json(
        { error: "Ya hay unidades alistadas para esta línea: devuélvelas al stock antes de enviarla directo desde Gamarra" },
        { status: 400 }
      );
    }
  }

  const { error: e } = await supabase.from("detalles_pedido").update({ gamarra_modo: modo }).eq("id", detalleId);
  if (e) return Response.json({ error: e.message }, { status: 500 });
  // Si ya no queda nada por alistar en el viaje, pasa solo a alistado.
  await recalcularEstadoViaje(id, user.id);

  await registrarAuditoria({
    user,
    entidad: "detalle_pedido",
    entidad_id: detalleId,
    sub_entidad: "viaje",
    sub_entidad_id: id,
    accion: "gamarra_modo",
    campo: "gamarra_modo",
    valor_nuevo: modo,
    nota: modo === "directo" ? "Se envía directo desde Gamarra" : "Se alista desde almacén",
  });
  return Response.json({ ok: true, modo });
}

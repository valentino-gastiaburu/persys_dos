import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";
import { registrarAuditoria } from "@/lib/auditoria";
import { emparejarRecojo } from "@/lib/recojos";
import { finalizarRecojo, situacionRecojo } from "@/lib/pedidos";

// POST /api/viajes/[id]/retorno
// Escaneo de productos en viaje de recojo: valida contra la lista pre-populada
// de VPU con estado "pendiente", marca el producto como "devuelto" y restaura
// stock inmediatamente.
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { user, error } = await requireRoles(["almacen", "controller", "admin"]);
  if (error) return error;

  const { id } = await params;
  const body = await request.json();
  const codigoQr = String(body.codigo_qr ?? body.qr ?? "").trim();
  if (!codigoQr) return Response.json({ error: "Escanea un código QR" }, { status: 400 });

  const supabase = getSupabase();

  // Verificar que el viaje existe y es de recojo
  const { data: viaje } = await supabase
    .from("viajes")
    .select("id, pedido_id, estado, tipo, codigo")
    .eq("id", id)
    .single();
  if (!viaje) return Response.json({ error: "Viaje no encontrado" }, { status: 404 });
  if (viaje.tipo !== "recojo") {
    return Response.json({ error: "Este endpoint es solo para viajes de recojo" }, { status: 400 });
  }
  if (viaje.estado === "terminado" || viaje.estado === "cancelado") {
    return Response.json({ error: "El viaje ya fue terminado o cancelado" }, { status: 400 });
  }
  const pedidoRef = (
    await supabase.from("pedidos").select("codigo").eq("id", viaje.pedido_id).single()
  ).data?.codigo ?? viaje.pedido_id;

  // Buscar el producto único por QR
  const { data: unico } = await supabase
    .from("productos_unicos")
    .select("id, producto_id, talla_id, talla_original, estado")
    .eq("codigo_qr", codigoQr)
    .maybeSingle();
  if (!unico) {
    return Response.json({ error: "No existe un producto con ese QR" }, { status: 404 });
  }

  if (unico.estado === "entregado" || unico.estado === "en_viaje") await emparejarRecojo(unico.id, id);

  // Buscar el VPU pendiente en este viaje que coincida con el producto escaneado
  const { data: vpu } = await supabase
    .from("viaje_producto_unicos")
    .select("id, detalle_pedido_id")
    .eq("viaje_id", id)
    .eq("producto_unico_id", unico.id)
    .eq("estado", "pendiente")
    .maybeSingle();

  if (!vpu) {
    const { data: ya } = await supabase
      .from("viaje_producto_unicos")
      .select("id")
      .eq("viaje_id", id)
      .eq("producto_unico_id", unico.id)
      .eq("estado", "devuelto")
      .maybeSingle();
    if (ya) return Response.json({ error: "Esa prenda ya fue recibida" }, { status: 409 });
    return Response.json({ error: "Ese producto no está en la lista de retorno de este viaje" }, { status: 400 });
  }

  // Marcar VPU como devuelto
  const { data: marcada } = await supabase
    .from("viaje_producto_unicos")
    .update({ estado: "devuelto", fecha_enviado: new Date().toISOString() })
    .eq("id", vpu.id)
    .eq("estado", "pendiente")
    .select("id");
  if (!marcada || marcada.length === 0) {
    return Response.json({ error: "Esa prenda ya fue recibida" }, { status: 409 });
  }

  // Restaurar stock: producto vuelve al almacén
  await supabase
    .from("productos_unicos")
    .update({ estado: "en_almacen", fecha_salida: null })
    .eq("id", unico.id);

  // Kardex: entrada de stock
  await supabase.from("movimientos_stock").insert({
    tipo: "entrada",
    producto_id: unico.producto_id,
    talla_id: unico.talla_id,
    cantidad: 1,
    referencia_tipo: "viaje",
    referencia_id: id,
    persona_id: user.id,
    nota: `Devolución registrada viaje ${viaje.codigo}`,
  });

  // Historial del producto único
  await supabase.from("historial_producto_unicos").insert({
    producto_unico_id: unico.id,
    evento: "devuelto",
    pedido_id: viaje.pedido_id,
    viaje_id: id,
    detalle_pedido_id: vpu.detalle_pedido_id,
    persona_id: user.id,
    nota: `Devuelto al almacén via recojo (viaje ${viaje.id})`,
  });

  // El recojo termina solo cuando no falta nada; si incluye Gamarra sin QR, almacén confirma
  // esas a mano ("Confirmar que llegó").
  const sit = await situacionRecojo(id);
  const pendientesRestantes = sit.pendientes;
  const completado = sit.pendientes === 0 && sit.sinUnidad === 0;
  if (completado) await finalizarRecojo(viaje, user.id);

  await registrarAuditoria({
    user,
    entidad: "viaje",
    entidad_id: id,
    entidad_ref: viaje.codigo,
    sub_entidad: "producto_unico",
    sub_entidad_id: unico.id,
    sub_entidad_ref: codigoQr,
    accion: "devolver",
    campo: "estado",
    valor_anterior: "entregado",
    valor_nuevo: "en_almacen",
    nota: `Registró devolución de ${codigoQr} en el recojo ${viaje.codigo} (pedido ${pedidoRef})${completado ? " — recojo completado" : ""}`,
  });

  return Response.json({
    ok: true,
    producto_devuelto: {
      id: unico.id,
      producto_id: unico.producto_id,
      codigo_qr: codigoQr,
    },
    pendientes_restantes: pendientesRestantes,
    completado,
  }, { status: 200 });
}

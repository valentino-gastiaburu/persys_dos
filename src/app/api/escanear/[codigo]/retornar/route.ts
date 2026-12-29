import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";
import { registrarAuditoria } from "@/lib/auditoria";
import { registrarHistorialPedido } from "@/lib/pedidos";

const HEX8 = /^[0-9a-f]{8}$/;

// POST /api/escanear/[codigo]/retornar
// Desde la pantalla de escaneo: una unidad que figura como ENVIADA (en_viaje) y
// que físicamente está en almacén vuelve al stock, y el pedido al que pertenecía
// pasa a "devuelto".
export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ codigo: string }> }
) {
  const { user, error } = await requireRoles(["almacen", "controller", "admin"]);
  if (error) return error;

  const { codigo: raw } = await params;
  const codigo = decodeURIComponent(raw).trim().toLowerCase();
  if (!HEX8.test(codigo)) {
    return Response.json({ error: "Ese QR no es de un producto de Persys" }, { status: 400 });
  }

  const supabase = getSupabase();

  const { data: u } = await supabase
    .from("productos_unicos")
    .select("id, producto_id, talla_id, estado")
    .eq("codigo_qr", codigo)
    .maybeSingle();
  if (!u) return Response.json({ error: "No existe un producto con ese QR" }, { status: 404 });
  if (u.estado !== "en_viaje") {
    return Response.json(
      { error: "Solo se pueden regresar al stock unidades que figuran como enviadas" },
      { status: 400 }
    );
  }

  // Asignación vigente (VPU no devuelto) → viaje y pedido
  const { data: vpus } = await supabase
    .from("viaje_producto_unicos")
    .select("id, viaje_id, detalle_pedido_id, estado, fecha_alistado")
    .eq("producto_unico_id", u.id)
    .neq("estado", "devuelto")
    .order("fecha_alistado", { ascending: false });
  const vpu = (vpus ?? [])[0] ?? null;

  let viaje: { id: string; codigo: string; pedido_id: string; fecha: string | null } | null = null;
  if (vpu) {
    const { data: v } = await supabase
      .from("viajes")
      .select("id, codigo, pedido_id, fecha")
      .eq("id", vpu.viaje_id)
      .maybeSingle();
    viaje = v;
  }

  // 1. La unidad vuelve a almacén
  const { error: uErr } = await supabase
    .from("productos_unicos")
    .update({ estado: "en_almacen", fecha_salida: null })
    .eq("id", u.id);
  if (uErr) return Response.json({ error: "No se pudo regresar la unidad al stock" }, { status: 500 });

  if (vpu) {
    await supabase.from("viaje_producto_unicos").update({ estado: "devuelto" }).eq("id", vpu.id);
  }

  // 2. Kardex (el envío registró una salida) e historial de la unidad
  await supabase.from("movimientos_stock").insert({
    tipo: "entrada",
    producto_id: u.producto_id,
    talla_id: u.talla_id,
    cantidad: 1,
    referencia_tipo: viaje ? "viaje" : "ajuste",
    referencia_id: viaje?.id ?? null,
    persona_id: user.id,
    nota: `Regresada al stock desde el escáner (${codigo})${viaje ? ` — viaje ${viaje.codigo}` : ""}`,
  });
  await supabase.from("historial_producto_unicos").insert({
    producto_unico_id: u.id,
    evento: "devuelto",
    pedido_id: viaje?.pedido_id ?? null,
    viaje_id: viaje?.id ?? null,
    detalle_pedido_id: vpu?.detalle_pedido_id ?? null,
    persona_id: user.id,
    nota: "Regresada al almacén desde el escáner (figuraba como enviada)",
  });

  // 3. El pedido pasa a "devuelto" (si no estaba cancelado o ya devuelto)
  let pedidoCodigo: string | null = null;
  let pedidoDevuelto = false;
  let vendedora: string | null = null;
  let cliente: string | null = null;
  if (viaje) {
    const { data: pedido } = await supabase
      .from("pedidos")
      .select(
        "id, codigo, estado, vendedora:usuarios!pedidos_vendedora_1_id_fkey(nombre, apellido), clientes(nombre, apellido)"
      )
      .eq("id", viaje.pedido_id)
      .maybeSingle();
    if (pedido) {
      pedidoCodigo = pedido.codigo;
      const nom = (x: unknown) => {
        const o = (Array.isArray(x) ? x[0] : x) as { nombre?: string | null; apellido?: string | null } | null;
        return o ? [o.nombre, o.apellido].filter(Boolean).join(" ") || null : null;
      };
      vendedora = nom(pedido.vendedora);
      cliente = nom(pedido.clientes);
      if (pedido.estado !== "cancelado" && pedido.estado !== "devuelto") {
        await supabase.from("pedidos").update({ estado: "devuelto" }).eq("id", pedido.id);
        await registrarHistorialPedido({
          pedido_id: pedido.id,
          estado_anterior: pedido.estado,
          estado_nuevo: "devuelto",
          persona_id: user.id,
          motivo: `Unidad ${codigo} regresada al stock desde el escáner`,
        });
        pedidoDevuelto = true;
      }
    }
  }

  await registrarAuditoria({
    user,
    entidad: "producto_unico",
    entidad_id: u.id,
    entidad_ref: codigo,
    accion: "devolver",
    campo: "estado",
    valor_anterior: "en_viaje",
    valor_nuevo: "en_almacen",
    nota: `Regresó ${codigo} al stock desde el escáner${pedidoCodigo ? ` (pedido ${pedidoCodigo}${pedidoDevuelto ? " → devuelto" : ""})` : ""}`,
  });

  return Response.json({
    ok: true,
    pedido: pedidoCodigo,
    pedido_devuelto: pedidoDevuelto,
    vendedora,
    cliente,
    fecha: viaje?.fecha ?? null,
  });
}

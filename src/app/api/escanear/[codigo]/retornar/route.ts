import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";
import { registrarAuditoria } from "@/lib/auditoria";
import {
  registrarHistorialPedido,
  recalcularEstadoViaje,
  finalizarRecojo,
  situacionRecojo,
} from "@/lib/pedidos";
import { emparejarRecojo } from "@/lib/recojos";

const HEX8 = /^[0-9a-f]{8}$/;

type ViajeRef = {
  id: string;
  codigo: string;
  pedido_id: string;
  fecha: string | null;
  tipo: string;
};

// POST /api/escanear/[codigo]/retornar
// Desde Escanear / Conteo: una unidad que físicamente está en almacén pero que el
// sistema da por apartada (almacen_espera), enviada (en_viaje) o entregada vuelve
// al stock.
//  - almacen_espera: se libera del viaje (sin kardex: nunca salió). El viaje se
//    recalcula (puede volver a "programado").
//  - en_viaje / entregado: entrada de kardex. Si el pedido ya refleja la devolución
//    (viaje de recojo, o línea ya modificada) es lo esperado: sin aviso. Si no, el
//    pedido pasa a "devuelto" y se avisa a la vendedora para que lo modifique.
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
  if (!["almacen_espera", "en_viaje", "entregado"].includes(u.estado)) {
    return Response.json(
      { error: "Solo se pueden regresar al stock unidades apartadas, enviadas o entregadas" },
      { status: 400 }
    );
  }
  const salioDeAlmacen = u.estado === "en_viaje" || u.estado === "entregado";

  if (salioDeAlmacen) await emparejarRecojo(u.id);

  // Asignaciones vigentes (VPU no devuelto). Si hay una de recojo, esa manda.
  const { data: vpusRaw } = await supabase
    .from("viaje_producto_unicos")
    .select(
      "id, viaje_id, detalle_pedido_id, estado, fecha_alistado, viajes!viaje_producto_unicos_viaje_id_fkey(id, codigo, pedido_id, fecha, tipo)"
    )
    .eq("producto_unico_id", u.id)
    .neq("estado", "devuelto")
    .order("fecha_alistado", { ascending: false });
  const vpus = (vpusRaw ?? []).map((v) => ({
    id: v.id as string,
    viaje_id: v.viaje_id as string,
    detalle_pedido_id: v.detalle_pedido_id as string | null,
    viaje: (Array.isArray(v.viajes) ? v.viajes[0] : v.viajes) as unknown as ViajeRef | null,
  }));
  const vpu = vpus.find((v) => v.viaje?.tipo === "recojo") ?? vpus[0] ?? null;
  const viaje = vpu?.viaje ?? null;

  // ¿El pedido ya refleja esta devolución? (viaje de recojo, o línea ya modificada:
  // oculta/devuelta, desvinculada del viaje o con menos cantidad que unidades asignadas)
  let yaModificado = viaje?.tipo === "recojo";
  if (!yaModificado && vpu?.detalle_pedido_id) {
    const { data: det } = await supabase
      .from("detalles_pedido")
      .select("estado, cantidad, viaje_id")
      .eq("id", vpu.detalle_pedido_id)
      .maybeSingle();
    if (det) {
      const { count: activas } = await supabase
        .from("viaje_producto_unicos")
        .select("id", { count: "exact", head: true })
        .eq("detalle_pedido_id", vpu.detalle_pedido_id)
        .eq("viaje_id", vpu.viaje_id)
        .neq("estado", "devuelto");
      yaModificado =
        det.estado !== "activo" ||
        det.viaje_id !== vpu.viaje_id ||
        (activas ?? 0) > Number(det.cantidad);
    }
  }

  // 1. La unidad vuelve a almacén
  const { data: movida, error: uErr } = await supabase
    .from("productos_unicos")
    .update({ estado: "en_almacen", fecha_salida: null })
    .eq("id", u.id)
    .eq("estado", u.estado)
    .select("id");
  if (!uErr && !movida?.length) {
    return Response.json({ error: "Esa prenda ya fue regresada" }, { status: 409 });
  }
  if (uErr) return Response.json({ error: "No se pudo regresar la unidad al stock" }, { status: 500 });

  if (vpu) {
    await supabase.from("viaje_producto_unicos").update({ estado: "devuelto" }).eq("id", vpu.id);
  }

  // 2. Kardex (solo si había salido) e historial de la unidad
  if (salioDeAlmacen) {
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
  }
  await supabase.from("historial_producto_unicos").insert({
    producto_unico_id: u.id,
    evento: "devuelto",
    pedido_id: viaje?.pedido_id ?? null,
    viaje_id: viaje?.id ?? null,
    detalle_pedido_id: vpu?.detalle_pedido_id ?? null,
    persona_id: user.id,
    nota: `Regresada al almacén desde el escáner (figuraba como ${u.estado})`,
  });

  // 3. Efecto sobre el viaje y el pedido
  let pedidoCodigo: string | null = null;
  let pedidoDevuelto = false;
  let vendedora: string | null = null;
  let cliente: string | null = null;
  let aviso = false;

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

      if (u.estado === "almacen_espera") {
        // Liberada antes de salir: el viaje se recalcula (alistado → programado si falta).
        if (viaje.tipo === "entrega") await recalcularEstadoViaje(viaje.id, user.id);
      } else if (viaje.tipo === "recojo") {
        // Devolución esperada: si era la última pendiente, el recojo termina.
        const sit = await situacionRecojo(viaje.id);
        if (sit.pendientes === 0 && sit.sinUnidad === 0) await finalizarRecojo(viaje, user.id);
      } else if (!yaModificado && pedido.estado !== "cancelado" && pedido.estado !== "devuelto") {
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
      aviso = salioDeAlmacen && viaje.tipo === "entrega" && !yaModificado;
    }
  }

  await registrarAuditoria({
    user,
    entidad: "producto_unico",
    entidad_id: u.id,
    entidad_ref: codigo,
    accion: "devolver",
    campo: "estado",
    valor_anterior: u.estado,
    valor_nuevo: "en_almacen",
    nota: `Regresó ${codigo} al stock desde el escáner${pedidoCodigo ? ` (pedido ${pedidoCodigo}${pedidoDevuelto ? " → devuelto" : ""})` : ""}`,
  });

  return Response.json({
    ok: true,
    pedido: pedidoCodigo,
    pedido_devuelto: pedidoDevuelto,
    aviso,
    vendedora,
    cliente,
    fecha: viaje?.fecha ?? null,
  });
}

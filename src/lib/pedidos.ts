import { getSupabase } from "./supabase";
import { randomCode } from "./utils";

// Genera un código de pedido de 8 caracteres único.
export async function generarCodigoPedido(): Promise<string> {
  const supabase = getSupabase();
  for (let i = 0; i < 20; i++) {
    const codigo = randomCode(8);
    const { data } = await supabase.from("pedidos").select("id").eq("codigo", codigo).maybeSingle();
    if (!data) return codigo;
  }
  throw new Error("No se pudo generar un código de pedido único");
}

export async function generarCodigoViaje(): Promise<string> {
  const supabase = getSupabase();
  for (let i = 0; i < 20; i++) {
    const codigo = "V" + randomCode(7);
    const { data } = await supabase.from("viajes").select("id").eq("codigo", codigo).maybeSingle();
    if (!data) return codigo;
  }
  throw new Error("No se pudo generar un código de viaje único");
}

// Calcula monto_total = suma subtotales de detalles activos + costo_envio
export function calcularTotal(detalles: { subtotal: number }[], costoEnvio: number): number {
  const subtotales = detalles.reduce((acc, d) => acc + Number(d.subtotal || 0), 0);
  return subtotales + Number(costoEnvio || 0);
}

// Genera el resumen de productos: "IMEI (Cantidad/Talla/DamaOCaballero), ..."
export async function generarResumen(
  detalles: { producto_id: string; cantidad: number; talla: string | null; genero: string; es_extra_motorizado: boolean }[]
): Promise<string> {
  const supabase = getSupabase();
  const productoIds = [...new Set(detalles.map((d) => d.producto_id))];
  const { data: productos } = await supabase
    .from("productos")
    .select("id, imei")
    .in("id", productoIds);
  const imeiPorId: Record<string, string> = {};
  for (const p of productos ?? []) imeiPorId[p.id] = p.imei;

  return detalles
    .map((d) => {
      const imei = imeiPorId[d.producto_id] ?? "?";
      const extra = d.es_extra_motorizado ? " [extra]" : "";
      return `${imei} (${d.cantidad}/${d.talla ?? "Sin talla"}/${d.genero})${extra}`;
    })
    .join(", ");
}

// Insert en historial_pedidos con registro del cambio de estado.
export async function registrarHistorialPedido(params: {
  pedido_id: string;
  estado_anterior: string | null;
  estado_nuevo: string;
  persona_id: string;
  motivo?: string;
}) {
  const supabase = getSupabase();
  await supabase.from("historial_pedidos").insert({
    pedido_id: params.pedido_id,
    estado_anterior: params.estado_anterior,
    estado_nuevo: params.estado_nuevo,
    persona_id: params.persona_id,
    motivo: params.motivo ?? null,
  });
}

// Recalcula el estado del pedido a partir de sus viajes.
// Regla: recojo pendiente -> esperando_devolucion/cambio; si no, el pedido sigue
// al viaje de entrega MENOS avanzado (rank mínimo): programado->confirmado,
// alistado->alistado, enviado->enviado, todos terminados->entregado.
// Así un pedido entregado que recibe un nuevo viaje de entrega vuelve a
// confirmado hasta que TODOS sus viajes avancen.
const VIAJE_RANK: Record<string, number> = {
  programado: 0,
  alistado: 1,
  enviado: 2,
  terminado: 3,
};

export async function syncEstadoPedidoPorViajes(pedidoId: string): Promise<string> {
  const supabase = getSupabase();

  // "devuelto" lo marca el escáner de almacén (unidad regresada al stock) y es
  // un estado manual: el recálculo por viajes no lo pisa.
  const { data: pedidoActual } = await supabase
    .from("pedidos")
    .select("estado")
    .eq("id", pedidoId)
    .maybeSingle();
  if (pedidoActual?.estado === "devuelto") return "devuelto";

  const { data: viajes } = await supabase
    .from("viajes")
    .select("id, tipo, motivo_recojo, estado")
    .eq("pedido_id", pedidoId);

  if (!viajes || viajes.length === 0) return "confirmado";

  // Si hay algún recojo pendiente (no terminado/cancelado), el pedido queda
  // en espera de devolución o cambio. Se prioriza "cambio" si existe al menos
  // un recojo de cambio pendiente; caso contrario, esperando_devolucion.
  const recojosPendientes = viajes.filter(
    (v) => v.tipo === "recojo" && v.estado !== "terminado" && v.estado !== "cancelado"
  );
  if (recojosPendientes.length > 0) {
    const hayCambio = recojosPendientes.some((v) => v.motivo_recojo === "cambio");
    return hayCambio ? "esperando_cambio" : "esperando_devolucion";
  }

  const entregas = viajes.filter((v) => v.tipo === "entrega" && v.estado !== "cancelado");
  if (entregas.length === 0) return "confirmado";
  if (entregas.every((v) => v.estado === "terminado")) return "entregado";

  const min = Math.min(...entregas.map((v) => VIAJE_RANK[v.estado] ?? 0));
  if (min >= 2) return "enviado";
  if (min >= 1) return "alistado";
  return "confirmado";
}

// Verifica si algún viaje del pedido tiene VPUs excedentes (vpu_count > cantidad).
// Se usa para bloquear cambios de estado del pedido hasta normalizar.
export async function tienePendientesRetiro(pedidoId: string): Promise<number> {
  const supabase = getSupabase();
  const { data: viajes } = await supabase
    .from("viajes")
    .select("id")
    .eq("pedido_id", pedidoId)
    .in("estado", ["programado", "alistado"]);
  if (!viajes || viajes.length === 0) return 0;

  const viajeIds = viajes.map((v) => v.id);
  const { data: vpuRows } = await supabase
    .from("viaje_producto_unicos")
    .select("detalle_pedido_id")
    .in("viaje_id", viajeIds);

  const detalleIds = [...new Set((vpuRows ?? []).map((v) => v.detalle_pedido_id).filter(Boolean))] as string[];
  if (detalleIds.length === 0) return 0;

  const { data: detalles } = await supabase
    .from("detalles_pedido")
    .select("id, viaje_id, cantidad")
    .in("id", detalleIds)
    .not("estado", "eq", "oculto");

  // Contar VPUs por detalle
  const vpPorDetalle: Record<string, number> = {};
  for (const vpu of vpuRows ?? []) {
    const key = vpu.detalle_pedido_id;
    if (key) vpPorDetalle[key] = (vpPorDetalle[key] ?? 0) + 1;
  }

  let totalExceso = 0;
  for (const det of detalles ?? []) {
    if (!det.viaje_id) continue;
    const totalVpu = vpPorDetalle[det.id] ?? 0;
    const exceso = totalVpu - Number(det.cantidad);
    if (exceso > 0) totalExceso += exceso;
  }
  return totalExceso;
}

// Total del pedido = Σ totales de viajes de ENTREGA. Las devoluciones ya tienen
// su valor restado del viaje de entrega origen (la línea original se reduce o
// pasa a `oculto` al crear el recojo), así que los totales de los regresos son
// informativos y NO se descuentan: restarlos de nuevo duplicaba la resta
// (ej. pedido con 2 prendas de 99 y una devuelta daba 99 en vez de 198).
// El costo de envío de un regreso es informativo y no se descuenta.
export async function calcularTotalPedido(pedidoId: string): Promise<number> {
  const supabase = getSupabase();
  const { data: viajes } = await supabase
    .from("viajes")
    .select("total")
    .eq("pedido_id", pedidoId)
    .eq("tipo", "entrega")
    .neq("estado", "cancelado");
  return (viajes ?? []).reduce((acc, v) => acc + Number(v.total ?? 0), 0);
}

// Total de un viaje = suma de subtotales de sus líneas (no ocultas). En las
// entregas se suma además el costo de envío del viaje.
export async function recalcularTotalViaje(
  viajeId: string,
  tipo: string,
  costoEnvio: number
): Promise<number> {
  const supabase = getSupabase();
  const { data: detalles } = await supabase
    .from("detalles_pedido")
    .select("subtotal")
    .eq("viaje_id", viajeId)
    .not("estado", "eq", "oculto");
  const suma = (detalles ?? []).reduce((acc, d) => acc + Number(d.subtotal || 0), 0);
  const total = suma + (tipo === "entrega" ? Number(costoEnvio || 0) : 0);
  await supabase.from("viajes").update({ total }).eq("id", viajeId);
  return total;
}

// Recalcula el monto_total de un pedido. Si tiene al menos un viaje ACTIVO, el
// total vive en los viajes (Σ entregas − Σ regresos); si no hay viajes activos
// (borrador/solicitado sin viaje, o todos los viajes cancelados), usa la fórmula
// antigua: Σ subtotales activos + costo_envio.
export async function recalcularMontoPedido(pedidoId: string): Promise<number> {
  const supabase = getSupabase();
  const { data: viajes } = await supabase
    .from("viajes")
    .select("id, estado")
    .eq("pedido_id", pedidoId);
  const tieneViajeActivo = (viajes ?? []).some((v) => v.estado !== "cancelado");
  if (tieneViajeActivo) return calcularTotalPedido(pedidoId);
  const { data: detalles } = await supabase
    .from("detalles_pedido")
    .select("subtotal")
    .eq("pedido_id", pedidoId)
    .eq("estado", "activo");
  const { data: pedido } = await supabase
    .from("pedidos")
    .select("costo_envio")
    .eq("id", pedidoId)
    .single();
  return calcularTotal(
    (detalles ?? []).map((d: any) => ({ subtotal: Number(d.subtotal) })),
    Number(pedido?.costo_envio ?? 0)
  );
}

// Tras agregar/editar/quitar líneas de un pedido, recalcula el total de cada
// viaje de entrega y el monto_total del pedido.
export async function sincronizarTotalesPedido(pedidoId: string): Promise<number> {
  const supabase = getSupabase();
  const { data: viajes } = await supabase
    .from("viajes")
    .select("id, costo_envio")
    .eq("pedido_id", pedidoId)
    .eq("tipo", "entrega")
    .neq("estado", "cancelado");
  for (const v of viajes ?? []) {
    await recalcularTotalViaje(v.id, "entrega", Number(v.costo_envio ?? 0));
  }
  return recalcularMontoPedido(pedidoId);
}

export async function getDetallesActivos(pedidoId: string) {
  const supabase = getSupabase();
  const { data } = await supabase
    .from("detalles_pedido")
    .select("*, productos(imei, nombre, foto_url), tallas!detalles_pedido_talla_vendida_fkey(nombre), tallas_stock: tallas!detalles_pedido_talla_stock_fkey(nombre)")
    .eq("pedido_id", pedidoId)
    .eq("estado", "activo")
    .order("creado_el");
  return (data ?? []).map((d: any) => ({
    ...d,
    talla: d.tallas?.nombre ?? null,
    talla_stock_nombre: d.tallas_stock?.nombre ?? null,
    talla_vendida_nombre: d.tallas?.nombre ?? null,
    imei: d.productos?.imei,
    producto_nombre: d.productos?.nombre,
    foto_url: d.productos?.foto_url ?? null,
  }));
}

// Confirma un pedido: estado -> confirmado, crea el viaje de entrega, resumen,
// total y primer pago. Devuelve { pedido, viaje } o { error }.
export async function confirmarPedido(
  id: string,
  userId: string
): Promise<{ pedido?: any; viaje?: any; error?: string }> {
  const supabase = getSupabase();

  const { data: pedido } = await supabase.from("pedidos").select("*").eq("id", id).single();
  if (!pedido) return { error: "Pedido no encontrado" };
  if (!["borrador", "solicitado"].includes(pedido.estado)) {
    return { error: "El pedido ya fue confirmado" };
  }

  if (!pedido.cliente_id || !pedido.fecha_entrega) {
    return { error: "Falta cliente o fecha de entrega" };
  }

  const { data: detallesData } = await supabase
    .from("detalles_pedido")
    .select("producto_id, cantidad, talla_vendida, genero, es_extra_motorizado, subtotal, tallas!detalles_pedido_talla_vendida_fkey(nombre)")
    .eq("pedido_id", id)
    .eq("estado", "activo");

  const detalles = (detallesData ?? []).map((d: any) => ({
    ...d,
    talla: d.tallas?.nombre ?? null,
  }));

  if (detalles.length === 0) {
    return { error: "El pedido no tiene productos" };
  }

  const resumen = await generarResumen(detalles);
  const montoTotal = calcularTotal(
    detalles.map((d) => ({ subtotal: Number(d.subtotal ?? 0) })),
    Number(pedido.costo_envio ?? 0)
  );

  // Reusar viaje existente si ya hay uno no enviado (protección contra doble click / re-confirmación)
  const { data: viajeExistente } = await supabase
    .from("viajes")
    .select("id, codigo")
    .eq("pedido_id", id)
    .in("estado", ["programado", "alistado"])
    .limit(1)
    .single();

  let viaje: any;

  if (viajeExistente) {
    viaje = viajeExistente;
  } else {
    const viajeCodigo = await generarCodigoViaje();
    const { data: nuevoViaje, error: viajeErr } = await supabase
      .from("viajes")
      .insert({
        codigo: viajeCodigo,
        pedido_id: id,
        tipo: "entrega",
        estado: "programado",
        fecha: pedido.fecha_entrega,
        direccion: pedido.direccion_entrega,
        costo_envio: Number(pedido.costo_envio ?? 0),
        observaciones: pedido.observaciones || null,
        total: montoTotal,
        creado_por: userId,
      })
      .select()
      .single();

    if (viajeErr || !nuevoViaje) {
      return { error: "No se pudo crear el viaje" };
    }
    viaje = nuevoViaje;
  }

  await supabase
    .from("detalles_pedido")
    .update({ viaje_id: viaje.id, confirmado_el: new Date().toISOString() })
    .eq("pedido_id", id)
    .eq("estado", "activo");

  const { data: confirmado, error: pedidoErr } = await supabase
    .from("pedidos")
    .update({
      estado: "confirmado",
      confirmado_el: new Date().toISOString(),
      resumen_productos: resumen,
      monto_total: montoTotal,
    })
    .eq("id", id)
    .select()
    .single();

  if (pedidoErr || !confirmado) {
    return { error: "No se pudo confirmar el pedido" };
  }

  await registrarHistorialPedido({
    pedido_id: id,
    estado_anterior: pedido.estado,
    estado_nuevo: "confirmado",
    persona_id: userId,
    motivo: "Pedido confirmado por la vendedora",
  });

  // Cobros (deudas): siempre se origina un cobro PENDIENTE con fecha pactada
  // = fecha de entrega del pedido. Si hay monto_primer_pago ("¿Pagó? Sí" o
  // "Primer pago" de partes>1), ese cobro se marca PAGADO de una.
  const fechaPactada = pedido.fecha_entrega ? pedido.fecha_entrega.slice(0, 10) : null;
  const primerPago = Number(confirmado.monto_primer_pago);
  if (primerPago > 0) {
    await supabase.from("pagos").insert({
      pedido_id: id,
      estado: "pagado",
      fecha_pactada: fechaPactada,
      fecha_pagada: new Date().toISOString().slice(0, 10),
      monto: primerPago,
      metodo_pago: confirmado.metodo_pago || "efectivo",
      persona_id: userId,
      tipo: "primer_pago",
      comprobante: confirmado.comprobante || null,
    });
  } else {
    await supabase.from("pagos").insert({
      pedido_id: id,
      estado: "pendiente",
      fecha_pactada: fechaPactada,
      persona_id: userId,
    });
  }

  return { pedido: confirmado, viaje };
}

// Recalcula el estado de un viaje de entrega a partir de sus detalles vs unidades
// alistadas (viaje_producto_unicos). Si todas las líneas están cubiertas → alistado.
// Si hay más unidades alistadas de las necesarias → crea inconsistencia.
export async function recalcularEstadoViaje(viajeId: string): Promise<void> {
  const supabase = getSupabase();

  const { data: viaje } = await supabase
    .from("viajes")
    .select("id, pedido_id, estado")
    .eq("id", viajeId)
    .single();
  if (!viaje || viaje.estado === "enviado" || viaje.estado === "terminado" || viaje.estado === "cancelado") return;

  // Detalles activos del viaje (excluye ocultos/devueltos)
  const { data: detalles } = await supabase
    .from("detalles_pedido")
    .select("id, cantidad, producto_id")
    .eq("viaje_id", viajeId)
    .not("estado", "eq", "oculto")
    .not("estado", "eq", "devuelto");

  // Unidades alistadas en el viaje
  const { data: alistados } = await supabase
    .from("viaje_producto_unicos")
    .select("id, detalle_pedido_id")
    .eq("viaje_id", viajeId);

  // Contar alistados por detalle
  const cntPorDetalle: Record<string, number> = {};
  for (const a of alistados ?? []) {
    cntPorDetalle[a.detalle_pedido_id] = (cntPorDetalle[a.detalle_pedido_id] ?? 0) + 1;
  }

  const totalRequerido = (detalles ?? []).reduce((s, d) => s + Number(d.cantidad), 0);
  const totalAlistado = (alistados ?? []).length;

  // ¿Hay exceso? (más unidades alistadas de las que piden los detalles activos)
  if (totalAlistado > totalRequerido && totalRequerido > 0) {
    const exceso = totalAlistado - totalRequerido;
    const { data: existente } = await supabase
      .from("inconsistencias")
      .select("id")
      .eq("entidad_id", viajeId)
      .eq("tipo", "viaje_exceso_alistado")
      .eq("resuelto", false)
      .maybeSingle();

    if (!existente) {
      await supabase.from("inconsistencias").insert({
        tipo: "viaje_exceso_alistado",
        entidad_id: viajeId,
        descripcion: `El viaje tiene ${totalAlistado} unidades alistadas pero el pedido solo pide ${totalRequerido}. Retira ${exceso} unidad(es) sobrante(s).`,
        metadata: {
          pedido_id: viaje.pedido_id,
          total_alistado: totalAlistado,
          total_requerido: totalRequerido,
          exceso,
        },
      });
    }
  } else if (totalAlistado <= totalRequerido && totalAlistado > 0) {
    await supabase
      .from("inconsistencias")
      .update({ resuelto: true })
      .eq("entidad_id", viajeId)
      .eq("tipo", "viaje_exceso_alistado")
      .eq("resuelto", false);
  }

  // ¿Todas las líneas cubiertas? → viaje pasa a alistado
  let todasCubiertas = true;
  for (const d of detalles ?? []) {
    const cubiertas = cntPorDetalle[d.id] ?? 0;
    if (cubiertas < Number(d.cantidad)) {
      todasCubiertas = false;
      break;
    }
  }

  if ((detalles?.length ?? 0) > 0) {
    if (todasCubiertas && viaje.estado === "programado") {
      await supabase.from("viajes").update({ estado: "alistado" }).eq("id", viajeId);
    } else if (!todasCubiertas && viaje.estado === "alistado") {
      await supabase.from("viajes").update({ estado: "programado" }).eq("id", viajeId);
    }
  }

  // Sincronizar estado del pedido
  const nuevoEstado = await syncEstadoPedidoPorViajes(viaje.pedido_id);
  await supabase.from("pedidos").update({ estado: nuevoEstado }).eq("id", viaje.pedido_id);
}

// Marca el viaje de recojo como terminado (devolución completa) y sincroniza
// el estado del pedido según las entregas restantes.
export async function finalizarRecojo(viaje: { id: string; pedido_id: string | null }) {
  const supabase = getSupabase();
  await supabase
    .from("viajes")
    .update({ estado: "terminado", fecha_devolucion: new Date().toISOString() })
    .eq("id", viaje.id);
  if (viaje.pedido_id) {
    await supabase
      .from("detalles_pedido")
      .update({ estado: "devuelto" })
      .eq("viaje_id", viaje.id)
      .eq("estado", "pendiente_devolucion");
    // Paridad con el PATCH: persiste el estado del pedido. El resultado de
    // syncEstadoPedidoPorViajes antes se descartaba, así que el pedido quedaba
    // congelado en "esperando_devolucion" aunque el recojo ya estuviera terminado.
    // (El monto no cambia aquí: la devolución ya se restó del viaje de entrega
    //  origen al crear el recojo.)
    const nuevoEstadoPedido = await syncEstadoPedidoPorViajes(viaje.pedido_id);
    await supabase
      .from("pedidos")
      .update({ estado: nuevoEstadoPedido })
      .eq("id", viaje.pedido_id);
  }
}


// Ids de pedidos ocultos (los antiguos que ya no se muestran). Sus viajes y cobros
// tampoco deben aparecer en listados.
export async function idsPedidosOcultos(): Promise<Set<string>> {
  const { data } = await getSupabase().from("pedidos").select("id").eq("oculto", true);
  return new Set((data ?? []).map((p: { id: string }) => p.id));
}

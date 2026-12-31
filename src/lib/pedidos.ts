import { getSupabase } from "./supabase";
import { randomCode } from "./utils";
import { stockAlmacenPorLinea, validarStockLineas } from "./productos";
import { obtenerFechaHoyLima } from "./retraso";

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

export async function syncEstadoPedidoPorViajes(pedidoId: string, salirDeDevuelto = false): Promise<string> {
  const supabase = getSupabase();

  // "devuelto" lo marca el escáner de almacén (unidad regresada al stock) y es
  // un estado manual: el recálculo por viajes no lo pisa.
  const { data: pedidoActual } = await supabase
    .from("pedidos")
    .select("estado")
    .eq("id", pedidoId)
    .maybeSingle();
  if (pedidoActual?.estado === "devuelto" && !salirDeDevuelto) return "devuelto";
  if (pedidoActual?.estado === "cancelado") return "cancelado";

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

// Unidades alistadas DE MÁS en los viajes de entrega sin enviar del pedido (más unidades
// que la cantidad de su línea). Mientras existan, el viaje no puede salir.
export async function tienePendientesRetiro(pedidoId: string): Promise<number> {
  const { data: viajes } = await getSupabase()
    .from("viajes")
    .select("id")
    .eq("pedido_id", pedidoId)
    .eq("tipo", "entrega")
    .in("estado", ["programado", "alistado"]);
  let total = 0;
  for (const v of viajes ?? []) total += (await situacionViaje(v.id)).exceso;
  return total;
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
    .select("*, productos(imei, nombre, es_dropship, foto_url), tallas!detalles_pedido_talla_vendida_fkey(nombre), tallas_stock: tallas!detalles_pedido_talla_stock_fkey(nombre)")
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
    es_gamarra: d.productos?.es_dropship === true,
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

  const { data: detalles } = await supabase
    .from("detalles_pedido")
    .select("producto_id, talla_stock, talla_vendida, cantidad, subtotal, gamarra_modo")
    .eq("pedido_id", id)
    .eq("estado", "activo")
    .gt("cantidad", 0);
  if (!detalles || detalles.length === 0) {
    return { error: "El pedido no tiene productos. Agrega al menos uno o cancela el pedido." };
  }
  const montoTotal = calcularTotal(
    detalles.map((d) => ({ subtotal: Number(d.subtotal ?? 0) })),
    Number(pedido.costo_envio ?? 0)
  );

  // Un borrador no reserva stock: mientras tanto otra persona pudo vender esas prendas.
  if (pedido.estado === "borrador") {
    const { conflictos } = await validarStockLineas(detalles as any[]);
    if (conflictos.length > 0) {
      const c = conflictos[0];
      return {
        error: `Ya no hay stock de ${c.producto_nombre ?? "un producto"} talla ${c.talla_nombre ?? "—"}: necesitas ${c.cantidad} y quedan ${Math.max(0, c.disponible)}. Cambia los productos antes de confirmar.`,
      };
    }
  }

  const { data: pagosPrevios } = await supabase.from("pagos").select("id, estado, monto").eq("pedido_id", id);
  const yaPagado = (pagosPrevios ?? [])
    .filter((p) => p.estado === "pagado")
    .reduce((a, p) => a + Number(p.monto ?? 0), 0);
  // El primer pago solo se registra si todavía no hay ningún cobro: si la vendedora ya lo
  // anotó en "solicitado", o el pedido se confirma por segunda vez, sería cobrarlo doble.
  const primerPago = yaPagado > 0 ? 0 : Number(pedido.monto_primer_pago ?? 0);
  if (primerPago > montoTotal + 0.001) {
    return {
      error: `El primer pago (S/ ${primerPago.toFixed(2)}) es mayor que el total del pedido (S/ ${montoTotal.toFixed(2)}). Corrige los productos o el pago.`,
    };
  }

  // Se "toma" el pedido con el cambio de estado: si dos personas confirman a la vez (o hay
  // doble clic) solo una pasa de aquí, así no se crean dos viajes ni dos cobros.
  const { data: tomado } = await supabase
    .from("pedidos")
    .update({ estado: "confirmado", confirmado_el: new Date().toISOString() })
    .eq("id", id)
    .eq("estado", pedido.estado)
    .select("id");
  if (!tomado || tomado.length === 0) return { error: "El pedido ya fue confirmado" };

  const datosViaje = {
    fecha: pedido.fecha_entrega,
    direccion: pedido.direccion_entrega,
    costo_envio: Number(pedido.costo_envio ?? 0),
    observaciones: pedido.observaciones || null,
    total: montoTotal,
  };
  const { data: viaje, error: viajeErr } = await supabase
    .from("viajes")
    .insert({
      codigo: await generarCodigoViaje(),
      pedido_id: id,
      tipo: "entrega",
      estado: "programado",
      creado_por: userId,
      ...datosViaje,
    })
    .select()
    .single();
  if (viajeErr || !viaje) {
    await supabase.from("pedidos").update({ estado: pedido.estado, confirmado_el: null }).eq("id", id);
    return { error: "No se pudo crear el viaje" };
  }

  await supabase
    .from("detalles_pedido")
    .update({ viaje_id: viaje.id, confirmado_el: new Date().toISOString() })
    .eq("pedido_id", id)
    .eq("estado", "activo");

  await registrarHistorialPedido({
    pedido_id: id,
    estado_anterior: pedido.estado,
    estado_nuevo: "confirmado",
    persona_id: userId,
    motivo: "Pedido confirmado por la vendedora",
  });

  if (primerPago > 0) {
    await supabase.from("pagos").insert({
      pedido_id: id,
      estado: "pagado",
      fecha_pactada: String(pedido.fecha_entrega).slice(0, 10),
      fecha_pagada: await obtenerFechaHoyLima(),
      monto: primerPago,
      metodo_pago: pedido.metodo_pago || "efectivo",
      persona_id: userId,
      tipo: "primer_pago",
      comprobante: pedido.comprobante || null,
    });
  }

  // Si todo el viaje es Gamarra que sale directo desde Gamarra (nada que alistar), queda
  // alistado de una vez. También deja resumen, total y estado al día.
  await recalcularEstadoViaje(viaje.id, userId);
  // Lo que falte pagar queda como cobro pendiente (uno solo).
  await asegurarCobroPendiente(id, userId, pedido.fecha_siguiente_pago ?? pedido.fecha_entrega);

  const { data: confirmado } = await supabase.from("pedidos").select("*").eq("id", id).single();
  return { pedido: confirmado, viaje };
}

// ── Pagos ────────────────────────────────────────────────────────────
export async function totalPagado(pedidoId: string): Promise<number> {
  const { data } = await getSupabase()
    .from("pagos")
    .select("monto")
    .eq("pedido_id", pedidoId)
    .eq("estado", "pagado");
  return (data ?? []).reduce((a, p) => a + Number(p.monto ?? 0), 0);
}

// Deuda y saldo a favor de la clienta. En un pedido cancelado no se debe nada y todo lo
// cobrado es saldo a favor (hay que devolverlo o pasarlo a otro pedido).
export function cuentaPedido(estado: string, montoTotal: number, pagado: number) {
  const total = estado === "cancelado" ? 0 : Number(montoTotal || 0);
  const dif = Math.round((total - pagado) * 100) / 100;
  return { deuda: Math.max(0, dif), saldo_a_favor: Math.max(0, -dif) };
}

export const soles = (n: number) => `S/ ${n.toFixed(2)}`;

// Qué pasa con el dinero si el total del pedido cambia. Vacío = nada que avisar.
export async function avisosDinero(pedidoId: string, nuevoTotal: number): Promise<string[]> {
  const { data: p } = await getSupabase().from("pedidos").select("monto_total").eq("id", pedidoId).single();
  const pagado = await totalPagado(pedidoId);
  if (pagado <= 0) return [];
  const antes = Number(p?.monto_total ?? 0);
  if (Math.abs(antes - nuevoTotal) < 0.005) return [];
  if (nuevoTotal < pagado - 0.001) {
    return [
      `La clienta ya pagó ${soles(pagado)} y el pedido pasará a costar ${soles(nuevoTotal)}: quedarán ${soles(pagado - nuevoTotal)} a favor de la clienta (hay que devolverlos o usarlos en otro producto).`,
    ];
  }
  if (antes - pagado <= 0.001 && nuevoTotal - pagado > 0.001) {
    return [
      `El pedido estaba pagado por completo. Ahora la clienta deberá ${soles(nuevoTotal - pagado)} y se creará un cobro pendiente.`,
    ];
  }
  return [];
}

// Crea UN cobro pendiente si el pedido tiene deuda y ninguno programado.
export async function asegurarCobroPendiente(pedidoId: string, userId: string, fecha?: string | null) {
  const supabase = getSupabase();
  const { data: p } = await supabase
    .from("pedidos")
    .select("estado, monto_total, fecha_entrega")
    .eq("id", pedidoId)
    .single();
  if (!p || ["borrador", "solicitado", "cancelado", "devuelto"].includes(p.estado)) return;
  if (Number(p.monto_total) - (await totalPagado(pedidoId)) <= 0.001) return;
  const { data: pend } = await supabase
    .from("pagos")
    .select("id")
    .eq("pedido_id", pedidoId)
    .eq("estado", "pendiente")
    .limit(1);
  if ((pend?.length ?? 0) > 0) return;
  await supabase.from("pagos").insert({
    pedido_id: pedidoId,
    estado: "pendiente",
    fecha_pactada: String(fecha ?? p.fecha_entrega ?? (await obtenerFechaHoyLima())).slice(0, 10),
    persona_id: userId,
  });
}

// ── Punto único de sincronización ────────────────────────────────────
// Deja el pedido al día con sus líneas y viajes: totales de cada viaje, monto_total,
// resumen, estado y cobros pendientes que ya no corresponden. TODA acción que toque líneas
// o viajes debe terminar aquí.
export async function refrescarPedido(
  pedidoId: string,
  userId?: string,
  motivo = "Actualización de viajes",
  salirDeDevuelto = false
): Promise<{ estado: string; monto_total: number }> {
  const supabase = getSupabase();
  const { data: pedido } = await supabase.from("pedidos").select("estado, monto_total").eq("id", pedidoId).single();
  if (!pedido) return { estado: "", monto_total: 0 };

  let estado = pedido.estado as string;
  let monto = Number(pedido.monto_total);
  if (estado !== "cancelado") {
    monto = await sincronizarTotalesPedido(pedidoId);
    const detalles = (await getDetallesActivos(pedidoId)).filter((d: any) => Number(d.cantidad) > 0);
    const resumen = await generarResumen(
      detalles.map((d: any) => ({
        producto_id: d.producto_id,
        cantidad: d.cantidad,
        talla: d.talla_vendida_nombre ?? null,
        genero: d.genero,
        es_extra_motorizado: d.es_extra_motorizado,
      }))
    );
    if (!["borrador", "solicitado"].includes(estado)) {
      estado = await syncEstadoPedidoPorViajes(pedidoId, salirDeDevuelto);
    }
    await supabase
      .from("pedidos")
      .update({ estado, monto_total: monto, resumen_productos: resumen })
      .eq("id", pedidoId);
    if (estado !== pedido.estado && userId) {
      await registrarHistorialPedido({
        pedido_id: pedidoId,
        estado_anterior: pedido.estado,
        estado_nuevo: estado,
        persona_id: userId,
        motivo,
      });
    }
  }
  // Sin deuda no puede quedar un cobro pendiente.
  if (estado === "cancelado" || monto - (await totalPagado(pedidoId)) <= 0.001) {
    await supabase.from("pagos").delete().eq("pedido_id", pedidoId).eq("estado", "pendiente");
  }
  return { estado, monto_total: monto };
}

// ── Situación de un viaje de entrega ─────────────────────────────────
// Compara lo que pide cada línea con las unidades realmente alistadas (las devueltas no
// cuentan). falta: por alistar; exceso: alistadas de más; sinDecidir: líneas Gamarra con
// stock en la sede en las que nadie eligió Gamarra o sede; soloDirecto: todo sale de Gamarra,
// no pasa por almacén (lo envía ventas desde el pedido).
export async function situacionViaje(viajeId: string) {
  const supabase = getSupabase();
  const [{ data: viaje }, { data: lineas }, { data: vpus }] = await Promise.all([
    supabase.from("viajes").select("estado").eq("id", viajeId).single(),
    supabase
      .from("detalles_pedido")
      .select("id, cantidad, producto_id, talla_stock, talla_vendida, gamarra_modo, productos(es_dropship)")
      .eq("viaje_id", viajeId)
      .not("estado", "in", "(oculto,devuelto)"),
    supabase
      .from("viaje_producto_unicos")
      .select("detalle_pedido_id")
      .eq("viaje_id", viajeId)
      .in("estado", ["alistado", "enviado"]),
  ]);
  const alistadas: Record<string, number> = {};
  for (const v of vpus ?? []) alistadas[v.detalle_pedido_id] = (alistadas[v.detalle_pedido_id] ?? 0) + 1;
  const stockSede = await stockAlmacenPorLinea(
    (lineas ?? []).filter((d: any) => d.productos?.es_dropship === true) as any[]
  );
  let falta = 0, exceso = 0, sinDecidir = 0, requeridas = 0, directas = 0;
  const ids = new Set<string>();
  for (const d of (lineas ?? []) as any[]) {
    ids.add(d.id);
    const n = alistadas[d.id] ?? 0;
    const cant = Number(d.cantidad);
    requeridas += cant;
    if (d.productos?.es_dropship === true) {
      const modo =
        d.gamarra_modo ??
        (n > 0 ? "alistar" : (stockSede[d.id] ?? 0) > 0 && viaje?.estado === "programado" ? null : "directo");
      if (modo === null) sinDecidir++;
      if (modo === "directo") directas += cant;
      if (modo !== "alistar") {
        exceso += n;
        continue;
      }
    }
    falta += Math.max(0, cant - n);
    exceso += Math.max(0, n - cant);
  }
  // Unidades de líneas que ya no están en el viaje: también sobran.
  for (const [id, n] of Object.entries(alistadas)) if (!ids.has(id)) exceso += n;
  const soloDirecto = requeridas > 0 && directas === requeridas && exceso === 0;
  return { falta, exceso, sinDecidir, requeridas, alistadas, soloDirecto, completo: requeridas > 0 && falta === 0 && sinDecidir === 0 };
}

// Recalcula el estado de un viaje de entrega (programado ⇄ alistado) según lo alistado,
// el aviso de unidades de más, y sincroniza el pedido.
export async function recalcularEstadoViaje(viajeId: string, userId?: string): Promise<void> {
  const supabase = getSupabase();
  const { data: viaje } = await supabase
    .from("viajes")
    .select("id, pedido_id, estado, tipo")
    .eq("id", viajeId)
    .single();
  if (!viaje) return;
  if (viaje.tipo !== "entrega" || !["programado", "alistado"].includes(viaje.estado)) {
    await refrescarPedido(viaje.pedido_id, userId);
    return;
  }

  let s = await situacionViaje(viajeId);

  // Líneas llevadas a 0 cuyas unidades ya se retiraron: salen del viaje.
  const { data: enCero } = await supabase
    .from("detalles_pedido")
    .select("id")
    .eq("viaje_id", viajeId)
    .eq("estado", "activo")
    .eq("cantidad", 0);
  const vacias = (enCero ?? []).map((d) => d.id).filter((id) => !s.alistadas[id]);
  if (vacias.length > 0) {
    await supabase.from("detalles_pedido").update({ estado: "oculto", viaje_id: null }).in("id", vacias);
    s = await situacionViaje(viajeId);
  }

  await supabase
    .from("inconsistencias")
    .update({ resuelto: true })
    .eq("entidad_id", viajeId)
    .eq("tipo", "viaje_exceso_alistado")
    .eq("resuelto", false);
  if (s.exceso > 0) {
    await supabase.from("inconsistencias").insert({
      tipo: "viaje_exceso_alistado",
      entidad_id: viajeId,
      descripcion: `Hay ${s.exceso} unidad(es) alistada(s) de más en este viaje. Almacén debe retirarlas y regresarlas al stock antes de enviarlo.`,
      metadata: { pedido_id: viaje.pedido_id, exceso: s.exceso, total_requerido: s.requeridas },
    });
  }

  const nuevo = s.completo ? "alistado" : "programado";
  if (nuevo !== viaje.estado) {
    await supabase
      .from("viajes")
      .update({ estado: nuevo })
      .eq("id", viajeId)
      .in("estado", ["programado", "alistado"]);
  }
  await refrescarPedido(viaje.pedido_id, userId);
}

// ── Recojos ──────────────────────────────────────────────────────────
// ¿Qué falta recibir en un recojo? pendientes: unidades con QR; sinUnidad: prendas que no
// tienen unidad registrada (Gamarra que salió directo), se confirman a mano.
export async function situacionRecojo(viajeId: string) {
  const supabase = getSupabase();
  const [{ data: lineas }, { data: vpus }] = await Promise.all([
    supabase.from("detalles_pedido").select("id, cantidad").eq("viaje_id", viajeId).eq("estado", "pendiente_devolucion"),
    supabase.from("viaje_producto_unicos").select("detalle_pedido_id, estado").eq("viaje_id", viajeId),
  ]);
  const pendientes = (vpus ?? []).filter((v) => v.estado === "pendiente").length;
  const recibidas = (vpus ?? []).filter((v) => v.estado === "devuelto").length;
  let sinUnidad = 0;
  for (const l of lineas ?? []) {
    const n = (vpus ?? []).filter((v) => v.detalle_pedido_id === l.id).length;
    sinUnidad += Math.max(0, Number(l.cantidad) - n);
  }
  return { pendientes, recibidas, sinUnidad };
}

// Marca el viaje de recojo como terminado (devolución completa) y sincroniza el pedido.
// El monto no cambia aquí: la devolución ya se restó de la entrega al crear el recojo.
export async function finalizarRecojo(viaje: { id: string; pedido_id: string | null }, userId?: string) {
  const supabase = getSupabase();
  await supabase
    .from("viajes")
    .update({ estado: "terminado", fecha_devolucion: new Date().toISOString() })
    .eq("id", viaje.id);
  await supabase
    .from("detalles_pedido")
    .update({ estado: "devuelto" })
    .eq("viaje_id", viaje.id)
    .eq("estado", "pendiente_devolucion");
  if (viaje.pedido_id) await refrescarPedido(viaje.pedido_id, userId, "Devolución recibida");
}

// Ids de pedidos ocultos (los antiguos que ya no se muestran). Sus viajes y cobros
// tampoco deben aparecer en listados.
export async function idsPedidosOcultos(): Promise<Set<string>> {
  const { data } = await getSupabase().from("pedidos").select("id").eq("oculto", true);
  return new Set((data ?? []).map((p: { id: string }) => p.id));
}

// Viajes que se modificaron DESPUÉS de que almacén alistó algo. El recordatorio dura hasta que
// almacén vuelve a mover unidades de ese viaje. Se deduce de la bitácora: no se guarda nada.
export type CambioTrasAlistar = { fecha: string; persona: string | null; que: string; antes: string | null; despues: string | null };
export async function cambiosTrasAlistar(viajeIds: string[]): Promise<Record<string, CambioTrasAlistar>> {
  const res: Record<string, CambioTrasAlistar> = {};
  if (viajeIds.length === 0) return res;
  const supabase = getSupabase();
  const { data: vpus } = await supabase
    .from("viaje_producto_unicos")
    .select("viaje_id, fecha_alistado")
    .in("viaje_id", viajeIds)
    .eq("estado", "alistado");
  const tocado: Record<string, number> = {};
  for (const v of vpus ?? []) tocado[v.viaje_id] = Math.max(tocado[v.viaje_id] ?? 0, Date.parse(v.fecha_alistado ?? "") || 0);
  const ids = Object.keys(tocado);
  if (ids.length === 0) return res;
  const { data: movs } = await supabase
    .from("auditoria")
    .select("entidad_id, fecha, accion, campo, valor_anterior, valor_nuevo, usuarios(nombre)")
    .eq("entidad", "viaje")
    .in("entidad_id", ids)
    .in("accion", ["editar", "desalistar", "devolver_stock"])
    .order("fecha", { ascending: false });
  const texto = (v: unknown) => {
    if (typeof v !== "string") return null;
    try {
      const j = JSON.parse(v);
      return typeof j === "string" ? j : v;
    } catch {
      return v;
    }
  };
  for (const m of (movs ?? []) as any[]) {
    if (m.accion !== "editar") tocado[m.entidad_id] = Math.max(tocado[m.entidad_id], Date.parse(m.fecha));
  }
  for (const m of (movs ?? []) as any[]) {
    if (m.accion !== "editar" || res[m.entidad_id] || Date.parse(m.fecha) <= tocado[m.entidad_id]) continue;
    const campos = String(m.campo ?? "").split("+");
    if (!campos.includes("productos") && !campos.includes("fecha")) continue;
    // La fecha solo cuenta si cambió de verdad (las ediciones antiguas no guardaban el valor).
    if (!campos.includes("productos") && !m.valor_nuevo) continue;
    res[m.entidad_id] = {
      fecha: m.fecha,
      persona: m.usuarios?.nombre ?? null,
      que: campos.includes("productos") ? "productos" : "fecha",
      antes: texto(m.valor_anterior),
      despues: texto(m.valor_nuevo),
    };
  }
  return res;
}

import type { SessionUser } from "./auth";
import { registrarAuditoria } from "./auditoria";
import { faltaConfirmar, pedirConfirmacion } from "./lineas";
import { refrescarPedido, registrarHistorialPedido, soles, totalPagado } from "./pedidos";
import { getSupabase } from "./supabase";

// Regresa al stock las unidades alistadas que NO han salido de almacén de estos viajes. No
// hay kardex: nunca hubo salida. Las que ya están en la calle no se tocan.
async function liberarAlistadas(viajeIds: string[], pedidoId: string, user: SessionUser): Promise<number> {
  if (viajeIds.length === 0) return 0;
  const supabase = getSupabase();
  const { data: vpus } = await supabase
    .from("viaje_producto_unicos")
    .update({ estado: "devuelto" })
    .in("viaje_id", viajeIds)
    .eq("estado", "alistado")
    .select("producto_unico_id, viaje_id");
  const ids = (vpus ?? []).map((v) => v.producto_unico_id);
  if (ids.length === 0) return 0;
  await supabase
    .from("productos_unicos")
    .update({ estado: "en_almacen", fecha_salida: null })
    .in("id", ids)
    .eq("estado", "almacen_espera");
  await supabase.from("historial_producto_unicos").insert(
    (vpus ?? []).map((v) => ({
      producto_unico_id: v.producto_unico_id,
      evento: "devuelto",
      pedido_id: pedidoId,
      viaje_id: v.viaje_id,
      persona_id: user.id,
      nota: "Liberada: se canceló el viaje antes de salir",
    }))
  );
  return ids.length;
}

async function contexto(pedidoId: string) {
  const supabase = getSupabase();
  const [{ data: pedido }, { data: viajesData }] = await Promise.all([
    supabase.from("pedidos").select("id, codigo, estado").eq("id", pedidoId).maybeSingle(),
    supabase.from("viajes").select("id, codigo, tipo, estado").eq("pedido_id", pedidoId).neq("estado", "cancelado"),
  ]);
  const viajes = viajesData ?? [];
  const { data: vpus } = viajes.length
    ? await supabase
        .from("viaje_producto_unicos")
        .select("viaje_id, estado, productos_unicos(estado)")
        .in("viaje_id", viajes.map((v) => v.id))
    : { data: [] as any[] };
  const unidades = (vpus ?? []).map((v: any) => ({ viaje_id: v.viaje_id, vpu: v.estado, unidad: v.productos_unicos?.estado }));
  return { pedido, viajes, unidades, pagado: await totalPagado(pedidoId) };
}

// Cancela el pedido completo: viajes, unidades y cobros. Un solo camino para la lista, el
// detalle y "cancelar el único viaje".
export async function cancelarPedido(pedidoId: string, user: SessionUser, body: any): Promise<Response> {
  const supabase = getSupabase();
  const { pedido, viajes, unidades, pagado } = await contexto(pedidoId);
  const falla = (error: string, status = 400) => Response.json({ error }, { status });
  if (!pedido) return falla("Pedido no encontrado", 404);
  if (pedido.estado === "cancelado") return Response.json({ mensaje: "Pedido ya cancelado" });

  const jefe = ["admin", "controller"].includes(user.rol);
  const enCalle = viajes.filter((v) => v.tipo === "entrega" && v.estado === "enviado");
  const terminados = viajes.filter((v) => v.tipo === "entrega" && v.estado === "terminado");
  const recojos = viajes.filter((v) => v.tipo === "recojo" && v.estado !== "terminado");

  if (pedido.estado === "devuelto") {
    if (unidades.some((u) => u.vpu === "enviado" && u.unidad === "entregado")) {
      return falla(
        "Todavía hay prendas de este pedido en manos de la clienta. Registra un viaje de regreso por ellas; cuando vuelvan podrás cerrarlo."
      );
    }
  } else if (terminados.length > 0 || recojos.length > 0) {
    return falla(
      `Este pedido ya tiene productos entregados, no se puede cancelar. Si la clienta los devuelve, registra un "Viaje de regreso"${
        viajes.some((v) => ["programado", "alistado"].includes(v.estado) && v.tipo === "entrega")
          ? "; si solo quieres anular el viaje pendiente, cancela ese viaje."
          : "."
      }`
    );
  }
  if (!jefe && (enCalle.length > 0 || pedido.estado === "devuelto")) {
    return falla("El pedido ya salió de almacén: solo un administrador o controller puede cancelarlo.", 403);
  }

  const alistadas = unidades.filter((u) => u.vpu === "alistado").length;
  const fuera = unidades.filter((u) => u.vpu === "enviado" && u.unidad === "en_viaje").length;
  const avisos: string[] = [];
  if (viajes.some((v) => v.estado !== "terminado")) {
    avisos.push(`También se cancela el viaje ${viajes.filter((v) => v.estado !== "terminado").map((v) => v.codigo).join(", ")}.`);
  }
  if (alistadas > 0) avisos.push(`Hay ${alistadas} unidad(es) ya alistada(s): vuelven al stock. Avisa a almacén para que las guarde en su sitio.`);
  if (fuera > 0) avisos.push(`${fuera} unidad(es) están en camino con el motorizado: quedarán en "Pendientes a regresar al stock" hasta que almacén las reciba.`);
  if (pagado > 0) avisos.push(`La clienta ya pagó ${soles(pagado)}: quedarán a su favor. Hay que devolverle el dinero o usarlo en otro pedido.`);
  if (faltaConfirmar(body, avisos)) return pedirConfirmacion(avisos);

  const { data: tomado } = await supabase
    .from("pedidos")
    .update({ estado: "cancelado" })
    .eq("id", pedidoId)
    .eq("estado", pedido.estado)
    .select("id");
  if (!tomado || tomado.length === 0) return falla("El pedido cambió mientras lo cancelabas. Recarga e intenta de nuevo.", 409);
  const ids = viajes.filter((v) => v.estado !== "terminado").map((v) => v.id);
  if (ids.length > 0) await supabase.from("viajes").update({ estado: "cancelado" }).in("id", ids);
  const liberadas = await liberarAlistadas(ids, pedidoId, user);
  await supabase.from("inconsistencias").update({ resuelto: true }).in("entidad_id", ids).eq("resuelto", false);
  await refrescarPedido(pedidoId);

  await registrarHistorialPedido({
    pedido_id: pedidoId,
    estado_anterior: pedido.estado,
    estado_nuevo: "cancelado",
    persona_id: user.id,
    motivo: "Pedido cancelado",
  });
  await registrarAuditoria({
    user,
    entidad: "pedido",
    entidad_id: pedidoId,
    entidad_ref: pedido.codigo,
    accion: "cancelar",
    campo: "estado",
    valor_anterior: pedido.estado,
    valor_nuevo: "cancelado",
    nota: `Canceló el pedido ${pedido.codigo}: ${liberadas} unidad(es) al stock${fuera ? `, ${fuera} por regresar` : ""}${pagado > 0 ? `, ${soles(pagado)} a favor de la clienta` : ""}`,
  });
  return Response.json({ mensaje: "Pedido cancelado", pedidoCancelado: true });
}

// Confirmado/alistado → Solicitado: anula el viaje y libera lo alistado, para poder editar.
export async function volverASolicitado(pedidoId: string, user: SessionUser, body: any): Promise<Response> {
  const supabase = getSupabase();
  const { pedido, viajes, unidades, pagado } = await contexto(pedidoId);
  const falla = (error: string, status = 400) => Response.json({ error }, { status });
  if (!pedido) return falla("Pedido no encontrado", 404);
  if (!["confirmado", "alistado"].includes(pedido.estado)) {
    return falla(`No se puede pasar de "${pedido.estado}" a "solicitado"`);
  }
  if (viajes.some((v) => v.tipo === "recojo" || ["enviado", "terminado"].includes(v.estado))) {
    return falla(
      "No se puede regresar a Solicitado: ya hay productos de este pedido que salieron de almacén. Edita o cancela solo el viaje pendiente, o registra un viaje de regreso."
    );
  }
  const alistadas = unidades.filter((u) => u.vpu === "alistado").length;
  const avisos = [`Se anula el viaje ${viajes.map((v) => v.codigo).join(", ")}; al confirmar de nuevo se crea otro.`];
  if (alistadas > 0) avisos.push(`Hay ${alistadas} unidad(es) ya alistada(s): vuelven al stock y habrá que alistarlas otra vez. Avisa a almacén.`);
  if (pagado > 0) avisos.push(`Lo que la clienta ya pagó (${soles(pagado)}) se conserva.`);
  if (faltaConfirmar(body, avisos)) return pedirConfirmacion(avisos);

  const { data: tomado } = await supabase
    .from("pedidos")
    .update({ estado: "solicitado", confirmado_el: null })
    .eq("id", pedidoId)
    .eq("estado", pedido.estado)
    .select("id");
  if (!tomado || tomado.length === 0) return falla("El pedido cambió mientras tanto. Recarga e intenta de nuevo.", 409);
  const ids = viajes.map((v) => v.id);
  if (ids.length > 0) {
    await supabase.from("viajes").update({ estado: "cancelado" }).in("id", ids);
    await liberarAlistadas(ids, pedidoId, user);
    // Una línea en 0 solo esperaba el retiro de sus unidades: ya no va.
    await supabase.from("detalles_pedido").update({ estado: "oculto" }).in("viaje_id", ids).eq("cantidad", 0);
    await supabase.from("detalles_pedido").update({ viaje_id: null }).in("viaje_id", ids);
    await supabase.from("inconsistencias").update({ resuelto: true }).in("entidad_id", ids).eq("resuelto", false);
  }
  const { data: actualizado } = await supabase.from("pedidos").select().eq("id", pedidoId).single();
  await refrescarPedido(pedidoId);
  await registrarHistorialPedido({
    pedido_id: pedidoId,
    estado_anterior: pedido.estado,
    estado_nuevo: "solicitado",
    persona_id: user.id,
    motivo: "Regresado a solicitado",
  });
  await registrarAuditoria({
    user,
    entidad: "pedido",
    entidad_id: pedidoId,
    entidad_ref: pedido.codigo,
    accion: "cambiar_estado",
    campo: "estado",
    valor_anterior: pedido.estado,
    valor_nuevo: "solicitado",
    nota: `Regresó el pedido a solicitado (${alistadas} unidad(es) al stock)`,
  });
  return Response.json({ pedido: actualizado });
}

// Cancela UN viaje de entrega sin enviar. Si es la única entrega, eso es cancelar el pedido.
export async function cancelarViajeEntrega(
  viaje: { id: string; codigo: string; pedido_id: string; estado: string; total: number | string | null },
  user: SessionUser,
  body: any
): Promise<Response> {
  const supabase = getSupabase();
  const { pedido, viajes, unidades, pagado } = await contexto(viaje.pedido_id);
  if (!pedido) return Response.json({ error: "Pedido no encontrado" }, { status: 404 });
  const otras = viajes.filter((v) => v.tipo === "entrega" && v.id !== viaje.id);
  if (otras.length === 0) {
    if (body?.confirmado !== true) {
      const r = await cancelarPedido(viaje.pedido_id, user, { simular: true });
      const j = await r.json();
      if (!j.requiere_confirmacion) return Response.json(j, { status: r.status });
      return pedirConfirmacion([
        `Es el único viaje: se cancelará el pedido completo ${pedido.codigo}. Si solo quieres cambiar algo, usa "Editar" o "Regresar a Solicitado".`,
        ...j.avisos,
      ]);
    }
    return cancelarPedido(viaje.pedido_id, user, body);
  }

  const alistadas = unidades.filter((u) => u.viaje_id === viaje.id && u.vpu === "alistado").length;
  const { data: ped } = await supabase.from("pedidos").select("monto_total").eq("id", viaje.pedido_id).single();
  const queda = Number(ped?.monto_total ?? 0) - Number(viaje.total ?? 0);
  const avisos = [`Los productos de este viaje salen del pedido: el total baja a ${soles(queda)}.`];
  if (alistadas > 0) avisos.push(`Hay ${alistadas} unidad(es) alistada(s): quedarán en "Pendientes a regresar al stock" hasta que almacén las guarde.`);
  if (pagado > queda + 0.001) avisos.push(`La clienta ya pagó ${soles(pagado)}: quedarán ${soles(pagado - queda)} a su favor.`);
  if (faltaConfirmar(body, avisos)) return pedirConfirmacion(avisos);

  const { data: tomado } = await supabase
    .from("viajes")
    .update({ estado: "cancelado" })
    .eq("id", viaje.id)
    .in("estado", ["programado", "alistado"])
    .select("id");
  if (!tomado || tomado.length === 0) return Response.json({ error: "El viaje cambió mientras tanto. Recarga e intenta de nuevo." }, { status: 409 });
  // Las líneas salen del pedido pero siguen en el viaje cancelado: es la foto de lo que iba.
  await supabase.from("detalles_pedido").update({ estado: "oculto" }).eq("viaje_id", viaje.id).eq("estado", "activo");
  await supabase.from("inconsistencias").update({ resuelto: true }).eq("entidad_id", viaje.id).eq("resuelto", false);
  await refrescarPedido(viaje.pedido_id, user.id, "Cancelación de viaje de entrega");
  await registrarAuditoria({
    user,
    entidad: "viaje",
    entidad_id: viaje.id,
    entidad_ref: viaje.codigo,
    sub_entidad: "pedido",
    sub_entidad_id: viaje.pedido_id,
    sub_entidad_ref: pedido.codigo,
    accion: "cancelar",
    campo: "estado",
    valor_anterior: viaje.estado,
    valor_nuevo: "cancelado",
    nota: `Canceló el viaje ${viaje.codigo} (entrega) del pedido ${pedido.codigo}`,
  });
  return Response.json({ ok: true });
}

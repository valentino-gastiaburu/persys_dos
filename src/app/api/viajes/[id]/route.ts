import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";
import { registrarAuditoria } from "@/lib/auditoria";
import { cambiosTrasAlistar, finalizarRecojo, recalcularTotalViaje, refrescarPedido, situacionRecojo, situacionViaje } from "@/lib/pedidos";
import { cancelarViajeEntrega } from "@/lib/cancelar";
import { guardarLineas, faltaConfirmar, pedirConfirmacion } from "@/lib/lineas";
import { agregarLineasRecojo, deshacerLineasRecojo, validarRecojo } from "@/lib/recojos";
import { obtenerFechaHoyLima, esRetrasado, devolucionSinRegistrar } from "@/lib/retraso";
import { stockAlmacenPorLinea } from "@/lib/productos";

// GET /api/viajes/[id] — detalle del viaje: productos a alistar + alistados
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { user, error } = await requireRoles(["almacen", "controller", "admin", "vendedora", "agendadora"]);
  if (error) return error;
  void user;

  const { id } = await params;
  const supabase = getSupabase();

  const { data: viaje, error: err } = await supabase
    .from("viajes")
    .select(`
      *, pedidos(codigo, estado, cliente_id, fecha_entrega, direccion_entrega, ciudad,
        clientes(nombre, apellido, telefono, direccion))
    `)
    .eq("id", id)
    .single();
  if (err || !viaje) return Response.json({ error: "Viaje no encontrado" }, { status: 404 });

  // Productos a alistar: líneas del viaje (activos en entregas,
  // pendiente_devolucion en regresos). Nunca se muestran las ocultas.
  const { data: detalles } = await supabase
    .from("detalles_pedido")
    .select(`
      id, producto_id, talla_stock, talla_vendida, cantidad, precio_unitario, subtotal, es_extra_motorizado, entalle, estado, genero, gamarra_modo,
      productos(imei, nombre, es_dropship, foto_url), tallas!detalles_pedido_talla_vendida_fkey(nombre),
      tallas_stock: tallas!detalles_pedido_talla_stock_fkey(nombre)
    `)
    .eq("viaje_id", id)
    .order("creado_el");

  // Unidades ya alistadas en este viaje
  const { data: alistados } = await supabase
    .from("viaje_producto_unicos")
    .select(`
      id, detalle_pedido_id, estado, fecha_alistado, fecha_enviado,
      productos_unicos(
        id, codigo_qr, talla_id, talla_original,
        tallas!productos_unicos_talla_id_fkey(nombre),
        tallas_original: tallas!productos_unicos_talla_original_fkey(nombre),
        productos(imei)
      )
    `)
    .eq("viaje_id", id);

  const porDetalle: Record<string, any[]> = {};
  for (const a of alistados ?? []) {
    // En una entrega, la unidad que ya volvió al stock no cubre nada.
    if (viaje.tipo === "entrega" && a.estado === "devuelto") continue;
    const key = a.detalle_pedido_id ?? "sin-detalle";
    porDetalle[key] = porDetalle[key] ?? [];
    porDetalle[key].push(a);
  }

  // Productos Gamarra: la encargada de almacén decide por línea si "se envía directo desde
  // Gamarra" (sin escaneo) o si se "alista" desde el stock de almacén.
  const stockAlmacen = await stockAlmacenPorLinea(
    (detalles ?? [])
      .filter((d: any) => d.productos?.es_dropship === true)
      .map((d: any) => ({ id: d.id, producto_id: d.producto_id, talla_stock: d.talla_stock, talla_vendida: d.talla_vendida }))
  );

  // Lo oculto ya no es parte del viaje, salvo en uno cancelado (la foto de lo que iba) o
  // enviado (lo que salió y luego se devolvió).
  const visibles = (detalles ?? []).filter(
    (d: any) => d.estado !== "oculto" || !["programado", "alistado"].includes(viaje.estado)
  );
  const items = visibles.map((d: any) => {
    const lista = porDetalle[d.id] ?? [];
    const falta = Number(d.cantidad) - lista.length;
    const esGamarra = d.productos?.es_dropship === true;
    // Solo hay que decidir si en almacén HAY unidades de ese producto y talla. Sin stock
    // no hay nada que alistar: sale directo desde Gamarra sin preguntar. Los viajes ya
    // alistados/enviados no se bloquean (se tratan como directo, o alistar si tienen unidades).
    const hayStock = (stockAlmacen[d.id] ?? 0) > 0;
    const modo: "directo" | "alistar" | null = !esGamarra
      ? null
      : d.gamarra_modo ??
        (lista.length > 0 ? "alistar" : hayStock && viaje.estado === "programado" ? null : "directo");
    return {
      detalle_id: d.id,
      producto_id: d.producto_id,
      imei: d.productos?.imei,
      nombre: d.productos?.nombre,
      es_dropship: esGamarra && modo === "directo",
      es_gamarra: esGamarra,
      gamarra_modo: modo,
      pendiente_modo: esGamarra && modo === null,
      stock_almacen: esGamarra ? stockAlmacen[d.id] ?? 0 : 0,
      foto_url: d.productos?.foto_url ?? null,
      talla: d.tallas?.nombre ?? null,
      talla_id: d.talla_vendida,
      talla_stock: d.talla_stock ?? null,
      talla_stock_nombre: d.tallas_stock?.nombre ?? null,
      talla_vendida: d.talla_vendida ?? null,
      talla_vendida_nombre: d.tallas?.nombre ?? null,
      cantidad: Number(d.cantidad),
      precio_unitario: Number(d.precio_unitario ?? 0),
      subtotal: Number(d.subtotal ?? 0),
      es_extra_motorizado: d.es_extra_motorizado,
      entalle: d.entalle,
      estado: d.estado,
      genero: d.genero ?? "dama",
      alistados: lista.length,
      falta,
      completo: falta <= 0,
      devuelto: d.estado === "devuelto",
    };
  });

  // Viaje solo de Gamarra y sin nada en almacén (ni decisión previa ni unidades): no
  // pasa por almacén, la encargada no lo ve.
  const sinNadaEnAlmacen = (detalles ?? [])
    .filter((d: any) => d.estado !== "oculto")
    .every(
      (d: any) =>
        d.productos?.es_dropship === true &&
        !d.gamarra_modo &&
        (porDetalle[d.id]?.length ?? 0) === 0 &&
        (stockAlmacen[d.id] ?? 0) === 0
    );
  if (user.rol === "almacen" && (detalles ?? []).some((d: any) => d.estado !== "oculto") && sinNadaEnAlmacen) {
    return Response.json({ error: "Viaje no encontrado" }, { status: 404 });
  }

  const hoy = await obtenerFechaHoyLima();
  const retrasado = esRetrasado(viaje.estado, viaje.fecha, hoy);
  const sin_registrar = devolucionSinRegistrar(
    viaje,
    (detalles ?? []).filter((d: any) => d.estado === "pendiente_devolucion").reduce((a: number, d: any) => a + Number(d.cantidad), 0),
    (alistados ?? []).filter((a: any) => a.estado === "devuelto").length,
    hoy
  );
  const cambio = ["programado", "alistado"].includes(viaje.estado) ? (await cambiosTrasAlistar([id]))[id] ?? null : null;

  return Response.json({
    viaje: { ...viaje, retrasado, sin_registrar, cambio },
    cliente: viaje.pedidos?.clientes ?? null,
    pedido_codigo: viaje.pedidos?.codigo,
    pedido_estado: viaje.pedidos?.estado,
    items,
    alistados: alistados ?? [],
  });
}

// PATCH /api/viajes/[id]
// Soporta: { estado } para transiciones + cancelado, { fecha }, { direccion },
// { lineas } para reemplazar productos (solo programado).
export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { user, error } = await requireRoles(["almacen", "controller", "admin", "vendedora", "agendadora"]);
  if (error) return error;

  const { id } = await params;
  const body = await request.json();
  const supabase = getSupabase();

  const { data: viaje } = await supabase
    .from("viajes")
    .select("id, pedido_id, estado, tipo, costo_envio, codigo, fecha, total")
    .eq("id", id)
    .single();
  if (!viaje) return Response.json({ error: "Viaje no encontrado" }, { status: 404 });

  const { data: pedido } = await supabase
    .from("pedidos")
    .select("id, codigo, estado, costo_envio")
    .eq("id", viaje.pedido_id)
    .single();
  if (!pedido) return Response.json({ error: "Pedido no encontrado" }, { status: 404 });
  const pedidoCodigo = pedido?.codigo ?? viaje.pedido_id;

  const esActivo = viaje.estado === "programado" || viaje.estado === "alistado";

  // ── Cancelar viaje ──────────────────────────────────────────────
  if (body.estado === "cancelado") {
    if (!esActivo) {
      return Response.json({ error: "Este viaje ya salió de almacén o ya está cancelado, así que no se puede cancelar." }, { status: 400 });
    }

    if (viaje.tipo === "entrega") return cancelarViajeEntrega(viaje, user, body);

    // Recojo: las prendas vuelven a figurar como entregadas a la clienta.
    const sit = await situacionRecojo(id);
    if (sit.recibidas > 0) {
      return Response.json(
        {
          error: `Almacén ya recibió ${sit.recibidas} prenda(s) de este recojo, no se puede cancelar. Cuando llegue el resto quedará terminado; si no van a llegar, crea un viaje nuevo por lo que la clienta se quedó.`,
        },
        { status: 400 }
      );
    }
    const avisosR = ["Las prendas de este recojo vuelven a contar como entregadas y el total del pedido sube otra vez."];
    if (faltaConfirmar(body, avisosR)) return pedirConfirmacion(avisosR);
    await deshacerLineasRecojo(id, false);
    await supabase.from("viajes").update({ estado: "cancelado" }).eq("id", id);
    await refrescarPedido(viaje.pedido_id, user.id, "Cancelación de viaje de recojo");

    await registrarAuditoria({
      user,
      entidad: "viaje",
      entidad_id: id,
      entidad_ref: viaje.codigo,
      sub_entidad: "pedido",
      sub_entidad_id: viaje.pedido_id,
      sub_entidad_ref: pedidoCodigo,
      accion: "cancelar",
      campo: "estado",
      valor_anterior: viaje.estado,
      valor_nuevo: "cancelado",
      nota: `Canceló el viaje ${viaje.codigo} (${viaje.tipo}) del pedido ${pedidoCodigo}`,
    });

    return Response.json({ ok: true });
  }

  // ── Transiciones de estado forward (alistado / enviado / terminado) ──
  if (body.estado) {
    const nuevoEstado = body.estado;
    if (!["alistado", "enviado", "terminado"].includes(nuevoEstado)) {
      return Response.json({ error: "Estado de viaje inválido" }, { status: 400 });
    }

    // Un viaje cancelado no se reabre, y repetir el mismo estado duplicaría
    // kardex e historial (salida/entrega).
    if (viaje.estado === "cancelado") {
      return Response.json({ error: "El viaje está cancelado" }, { status: 400 });
    }
    if (nuevoEstado === viaje.estado) {
      return Response.json({ error: `El viaje ya está ${viaje.estado}` }, { status: 400 });
    }

    // Un recojo no se alista ni se envía: termina cuando almacén recibe las prendas.
    if (viaje.tipo === "recojo") {
      if (nuevoEstado !== "terminado") {
        return Response.json({ error: "Un viaje de regreso no se alista ni se envía: se cierra cuando almacén recibe las prendas" }, { status: 400 });
      }
      const sit = await situacionRecojo(id);
      if (sit.pendientes > 0) {
        return Response.json({ error: `Faltan recibir ${sit.pendientes} prenda(s): escanéalas para cerrar el recojo` }, { status: 400 });
      }
      await finalizarRecojo(viaje, user.id);
      await registrarAuditoria({
        user,
        entidad: "viaje",
        entidad_id: id,
        entidad_ref: viaje.codigo,
        sub_entidad: "pedido",
        sub_entidad_id: viaje.pedido_id,
        sub_entidad_ref: pedidoCodigo,
        accion: "cambiar_estado",
        campo: "estado",
        valor_anterior: viaje.estado,
        valor_nuevo: "terminado",
        nota: `Confirmó que llegaron las prendas del recojo ${viaje.codigo} (pedido ${pedidoCodigo})`,
      });
      return Response.json({ ok: true });
    }

    const orden = ["programado", "alistado", "enviado", "terminado"];
    if (orden.indexOf(nuevoEstado) < orden.indexOf(viaje.estado)) {
      return Response.json({ error: "No se puede retroceder el estado" }, { status: 400 });
    }
    const sit = nuevoEstado === "alistado" || nuevoEstado === "enviado" ? await situacionViaje(id) : null;
    // Lo que sale completo desde Gamarra no pasa por almacén: lo envía ventas desde el pedido.
    if (nuevoEstado === "enviado" && sit?.soloDirecto && user.rol === "almacen") {
      return Response.json(
        { error: "Este viaje sale directo desde Gamarra, no de almacén. La vendedora lo marca como enviado desde el pedido." },
        { status: 403 }
      );
    }
    // Sin saltos: programado → alistado → enviado → terminado (un viaje no se
    // puede enviar sin alistar, ni terminar sin haberse enviado). Si todo sale directo
    // desde Gamarra no hay nada que alistar y se puede enviar de una vez.
    const directoAEnviado = nuevoEstado === "enviado" && viaje.estado === "programado" && sit?.soloDirecto;
    if (orden.indexOf(nuevoEstado) - orden.indexOf(viaje.estado) > 1 && !directoAEnviado) {
      return Response.json(
        { error: `El viaje debe pasar primero por "${orden[orden.indexOf(viaje.estado) + 1]}"` },
        { status: 400 }
      );
    }

    if (nuevoEstado === "terminado" && pedido.estado === "devuelto") {
      return Response.json(
        { error: "Almacén ya recibió de vuelta prendas de este pedido, así que no se puede marcar como entregado. Primero registra un viaje de regreso con las prendas que volvieron." },
        { status: 400 }
      );
    }

    if (sit) {
      if (sit.sinDecidir > 0) {
        return Response.json(
          { error: "Indica para cada producto Gamarra si se envía directo desde Gamarra o se alista" },
          { status: 400 }
        );
      }
      if (sit.falta > 0 || sit.requeridas === 0) {
        return Response.json({ error: `Faltan ${sit.falta} unidad(es) por alistar` }, { status: 400 });
      }
      if (sit.exceso > 0) {
        return Response.json(
          { error: `Hay ${sit.exceso} unidad(es) alistada(s) de más: almacén debe retirarlas y regresarlas al stock antes de continuar` },
          { status: 400 }
        );
      }
    }

    // Primero se "toma" el viaje: con doble clic o dos personas a la vez solo una pasa, así
    // no se duplican la salida del kardex ni el historial.
    const { data: tomado } = await supabase
      .from("viajes")
      .update({ estado: nuevoEstado })
      .eq("id", id)
      .eq("estado", viaje.estado)
      .select();
    if (!tomado || tomado.length === 0) {
      return Response.json({ error: "El viaje ya cambió de estado. Recarga la página." }, { status: 409 });
    }

    // Las unidades ya devueltas (ej. regresadas al stock desde el escáner) no
    // participan en el envío ni en la entrega.
    const { data: unidades } = await supabase
      .from("viaje_producto_unicos")
      .select("producto_unico_id, detalle_pedido_id")
      .eq("viaje_id", id)
      .neq("estado", "devuelto");
    const unicoIds = (unidades ?? []).map((u) => u.producto_unico_id);

    if (nuevoEstado === "enviado") {
      if (unicoIds.length > 0) {
        await supabase
          .from("productos_unicos")
          .update({ estado: "en_viaje", fecha_salida: new Date().toISOString() })
          .in("id", unicoIds);
        await supabase
          .from("viaje_producto_unicos")
          .update({ estado: "enviado", fecha_enviado: new Date().toISOString() })
          .eq("viaje_id", id)
          .neq("estado", "devuelto");
        const { data: unicosInfo } = await supabase
          .from("productos_unicos")
          .select("producto_id, talla_id")
          .in("id", unicoIds);
        const agrupado: Record<string, { producto_id: string; talla_id: string; cantidad: number }> = {};
        for (const u of unicosInfo ?? []) {
          const key = `${u.producto_id}:${u.talla_id}`;
          agrupado[key] = agrupado[key] ?? { producto_id: u.producto_id, talla_id: u.talla_id, cantidad: 0 };
          agrupado[key].cantidad += 1;
        }
        const kardex = Object.values(agrupado).map((g) => ({
          producto_id: g.producto_id,
          talla_id: g.talla_id,
          tipo: "salida",
          cantidad: g.cantidad,
          referencia_tipo: "viaje",
          referencia_id: id,
          persona_id: user.id,
          nota: "Salida por envío de viaje",
        }));
        if (kardex.length > 0) await supabase.from("movimientos_stock").insert(kardex);
        await supabase.from("historial_producto_unicos").insert(
          unicoIds.map((uid) => ({
            producto_unico_id: uid,
            evento: "enviado",
            pedido_id: viaje.pedido_id,
            viaje_id: id,
            persona_id: user.id,
            nota: "Enviado con el motorizado",
          }))
        );
      }
    }

    if (nuevoEstado === "terminado") {
      if (unicoIds.length > 0) {
        await supabase.from("productos_unicos").update({ estado: "entregado" }).in("id", unicoIds);
        await supabase.from("historial_producto_unicos").insert(
          unicoIds.map((uid) => ({
            producto_unico_id: uid,
            evento: "entregado",
            pedido_id: viaje.pedido_id,
            viaje_id: id,
            persona_id: user.id,
            nota: "Entregado al cliente",
          }))
        );
      }
    }

    await refrescarPedido(viaje.pedido_id, user.id, `Estado del viaje cambiado a ${nuevoEstado}`);
    const { data: pedidoActualizado } = await supabase.from("pedidos").select().eq("id", viaje.pedido_id).single();

    await registrarAuditoria({
      user,
      entidad: "viaje",
      entidad_id: id,
      entidad_ref: viaje.codigo,
      sub_entidad: "pedido",
      sub_entidad_id: viaje.pedido_id,
      sub_entidad_ref: pedidoCodigo,
      accion: "cambiar_estado",
      campo: "estado",
      valor_anterior: viaje.estado,
      valor_nuevo: nuevoEstado,
      nota: `Marcó el viaje ${viaje.codigo} como ${nuevoEstado} (pedido ${pedidoCodigo})`,
    });

    return Response.json({ viaje: tomado[0], pedido: pedidoActualizado });
  }

  if (!esActivo) {
    return Response.json({ error: "Este viaje ya salió de almacén o está cancelado, así que ya no se puede editar." }, { status: 400 });
  }
  if (body.fecha !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(body.fecha))) {
    return Response.json({ error: "Indica la fecha del viaje" }, { status: 400 });
  }

  const fechaCambia = body.fecha !== undefined && String(body.fecha) !== String(viaje.fecha ?? "").slice(0, 10);
  const avisosFecha: string[] = [];
  if (fechaCambia && viaje.tipo === "entrega") {
    const { count } = await supabase
      .from("viaje_producto_unicos")
      .select("id", { count: "exact", head: true })
      .eq("viaje_id", id)
      .eq("estado", "alistado");
    if ((count ?? 0) > 0) {
      avisosFecha.push(
        `Almacén ya alistó ${count} prenda(s) de este viaje. Por favor, avísale que la fecha cambia al ${String(body.fecha).split("-").reverse().join("/")}.`
      );
    }
  }

  // ── Productos ── (antes que la fecha: si algo no se puede, no se guarda nada a medias)
  if (body.lineas !== undefined) {
    if (viaje.tipo !== "entrega") return Response.json({ error: "Este viaje es un regreso" }, { status: 400 });
    const fallo = await guardarLineas({ user, pedido, viaje, lineas: body.lineas, body, avisosExtra: avisosFecha });
    if (fallo) return fallo;
  } else if (faltaConfirmar(body, avisosFecha)) {
    return pedirConfirmacion(avisosFecha);
  }

  if (body.recojo_lineas !== undefined && viaje.tipo === "recojo") {
    if ((await situacionRecojo(id)).recibidas > 0) {
      return Response.json({ error: "Almacén ya recibió prendas de este recojo: no se puede modificar" }, { status: 400 });
    }
    const { data: actuales } = await supabase
      .from("detalles_pedido")
      .select("devolucion_de, cantidad")
      .eq("viaje_id", id)
      .eq("estado", "pendiente_devolucion");
    const ya: Record<string, number> = {};
    for (const a of actuales ?? []) if (a.devolucion_de) ya[a.devolucion_de] = (ya[a.devolucion_de] ?? 0) + Number(a.cantidad);
    const val = await validarRecojo(viaje.pedido_id, body.recojo_lineas, ya);
    if ("error" in val) return Response.json({ error: val.error }, { status: 400 });
    // Se deshace lo que había y se vuelve a armar con lo elegido.
    await deshacerLineasRecojo(id, true);
    const errLineas = await agregarLineasRecojo({ id, pedido_id: viaje.pedido_id }, val.lineas, user.id);
    if (errLineas) return Response.json({ error: errLineas }, { status: 500 });
    await recalcularTotalViaje(id, "recojo", 0);
    await refrescarPedido(viaje.pedido_id, user.id);
  }

  const patchData: Record<string, any> = {};
  if (body.fecha !== undefined) patchData.fecha = body.fecha;
  if (body.direccion !== undefined) patchData.direccion = body.direccion;
  if (body.observaciones !== undefined) patchData.observaciones = body.observaciones ?? null;
  if (Object.keys(patchData).length > 0) await supabase.from("viajes").update(patchData).eq("id", id);

  const camposEditados: string[] = [];
  if (fechaCambia) camposEditados.push("fecha");
  if (body.direccion !== undefined) camposEditados.push("direccion");
  if (body.observaciones !== undefined) camposEditados.push("observaciones");
  if (body.recojo_lineas !== undefined) camposEditados.push("recojo_lineas");
  if (camposEditados.length > 0) {
    await registrarAuditoria({
      user,
      entidad: "viaje",
      entidad_id: id,
      entidad_ref: viaje.codigo,
      sub_entidad: "pedido",
      sub_entidad_id: viaje.pedido_id,
      sub_entidad_ref: pedidoCodigo,
      accion: "editar",
      campo: camposEditados.join("+"),
      valor_anterior: fechaCambia ? viaje.fecha : null,
      valor_nuevo: fechaCambia ? body.fecha : null,
      nota: `Editó el viaje ${viaje.codigo}: ${camposEditados.join(", ")} (pedido ${pedidoCodigo})`,
    });
  }

  const { data: viajeFinal } = await supabase.from("viajes").select("*").eq("id", id).single();
  return Response.json({ viaje: viajeFinal });
}

import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";
import { registrarAuditoria } from "@/lib/auditoria";
import { cambiosTrasAlistar, generarCodigoViaje, recalcularEstadoViaje, recalcularTotalViaje, refrescarPedido, asegurarCobroPendiente, finalizarRecojo, situacionRecojo, idsPedidosOcultos } from "@/lib/pedidos";
import { validarLineas } from "@/lib/lineas";
import { agregarLineasRecojo, deshacerLineasRecojo, validarRecojo } from "@/lib/recojos";
import { validarStockLineas, stockAlmacenPorLinea } from "@/lib/productos";
import { obtenerFechaHoyLima, esRetrasado, devolucionSinRegistrar } from "@/lib/retraso";

// POST /api/viajes — crea un viaje extra sobre un pedido.
// Body para tipo "entrega" (agregar productos):
//   { pedido_id, tipo: "entrega", fecha, direccion?, costo_envio?, lineas: LineaStock[] }
// Body para tipo "recojo" (devolución/cambio):
//   { pedido_id, tipo: "recojo", motivo: "devolucion"|"cambio", fecha?, lineas: [{detalle_id, cantidad, precio_devolucion}] }
// Tras crear, recalcula el total del pedido y sincroniza su estado.
export async function POST(request: NextRequest) {
  const { user, error } = await requireRoles(["vendedora", "agendadora", "controller", "admin"]);
  if (error) return error;

  const body = await request.json();
  const supabase = getSupabase();
  const tipo: string = body.tipo;

  if (!["entrega", "recojo"].includes(tipo)) {
    return Response.json({ error: "Tipo de viaje inválido" }, { status: 400 });
  }

  const { data: pedido } = await supabase
    .from("pedidos")
    .select("*")
    .eq("id", body.pedido_id)
    .single();
  if (!pedido) return Response.json({ error: "Pedido no encontrado" }, { status: 404 });

  if (tipo === "entrega") {
    if (["borrador", "solicitado"].includes(pedido.estado)) {
      return Response.json({ error: "Primero confirma el pedido: al confirmarlo se crea su viaje de entrega." }, { status: 400 });
    }
    if (["cancelado", "devuelto", "cerrado"].includes(pedido.estado)) {
      return Response.json({ error: `El pedido está ${pedido.estado}: no se le pueden agregar entregas. Crea un pedido nuevo.` }, { status: 400 });
    }
    // Bloquear solo si ya hay un viaje de entrega sin enviar (programado/alistado).
    // En ese caso se agregan productos al viaje existente.
    const { data: viajesEntregaPendientes } = await supabase
      .from("viajes")
      .select("id")
      .eq("pedido_id", pedido.id)
      .eq("tipo", "entrega")
      .in("estado", ["programado", "alistado"]);

    if ((viajesEntregaPendientes?.length ?? 0) > 0) {
      return Response.json(
        { error: "Ya hay un viaje de entrega pendiente. Agrega los productos a ese viaje." },
        { status: 400 }
      );
    }

    if (!Array.isArray(body.lineas) || body.lineas.length === 0) {
      return Response.json({ error: "El viaje no tiene productos" }, { status: 400 });
    }
    const val = await validarLineas(body.lineas);
    if ("error" in val) return Response.json({ error: val.error }, { status: 400 });
    const lineas = val.lineas;
    const { conflictos } = await validarStockLineas(lineas);
    if (conflictos.length > 0) {
      return Response.json(
        { error: "Stock insuficiente para algunos productos", conflictos },
        { status: 409 }
      );
    }

    const costoEnvio =
      body.costo_envio !== undefined
        ? Number(body.costo_envio)
        : Number((pedido as any).costo_envio ?? 0);
    if (!(costoEnvio >= 0)) return Response.json({ error: "El costo de envío no es válido" }, { status: 400 });
    const direccion = body.direccion || pedido.direccion_entrega || null;
    const viajeCodigo = await generarCodigoViaje();
    const { data: viaje, error: viajeErr } = await supabase
      .from("viajes")
      .insert({
        codigo: viajeCodigo,
        pedido_id: pedido.id,
        tipo: "entrega",
        estado: "programado",
        fecha: body.fecha || new Date().toISOString().slice(0, 10),
        direccion,
        costo_envio: costoEnvio,
        observaciones: body.observaciones ? String(body.observaciones).trim() : null,
        total: 0,
        creado_por: user.id,
      })
      .select()
      .single();
    if (viajeErr || !viaje) {
      return Response.json({ error: "No se pudo crear el viaje" }, { status: 500 });
    }

    const detalles = lineas.map((l) => {
      const precioUnitario = Number(l.precio_unitario ?? 0);
      const tallaStock = l.talla_stock || null;
      const tallaVendida = l.talla_vendida || null;
      return {
        pedido_id: pedido.id,
        viaje_id: viaje.id,
        producto_id: l.producto_id,
        talla_stock: tallaStock,
        talla_vendida: tallaVendida,
        entalle: Boolean(tallaStock && tallaVendida && tallaStock !== tallaVendida),
        cantidad: Number(l.cantidad),
        precio_unitario: precioUnitario,
        subtotal: Number(l.cantidad) * precioUnitario,
        genero: l.genero || "dama",
        es_extra_motorizado: Boolean(l.es_extra_motorizado),
        gamarra_modo: l.gamarra_modo ?? null,
        anadido_por: user.id,
        confirmado_el: new Date().toISOString(),
      };
    });
    const { error: errDetalles } = await supabase.from("detalles_pedido").insert(detalles);
    if (errDetalles) {
      await supabase.from("viajes").delete().eq("id", viaje.id);
      return Response.json({ error: "No se pudieron registrar los productos" }, { status: 500 });
    }

    const total = await recalcularTotalViaje(viaje.id, "entrega", costoEnvio);
    await recalcularEstadoViaje(viaje.id, user.id);
    await asegurarCobroPendiente(pedido.id, user.id, viaje.fecha);

    await registrarAuditoria({
      user,
      entidad: "viaje",
      entidad_id: viaje.id,
      entidad_ref: viajeCodigo,
      sub_entidad: "pedido",
      sub_entidad_id: pedido.id,
      sub_entidad_ref: pedido.codigo,
      accion: "crear",
      valor_nuevo: { tipo: "entrega", fecha: viaje.fecha, costo_envio: costoEnvio, lineas },
      nota: `Creó viaje de entrega ${viajeCodigo} con ${detalles.length} línea(s) (pedido ${pedido.codigo})`,
    });

    return Response.json({ viaje: { ...viaje, total } }, { status: 201 });
  }

  // tipo === "recojo"
  if (!["enviado", "entregado", "esperando_devolucion", "esperando_cambio", "cerrado", "confirmado", "alistado", "devuelto"].includes(pedido.estado)) {
    return Response.json(
      { error: "Solo se pueden registrar devoluciones en pedidos ya entregados" },
      { status: 400 }
    );
  }
  const motivo: string = body.motivo;
  if (!["devolucion", "cambio"].includes(motivo)) {
    return Response.json({ error: "Indica un motivo de regreso (devolución o cambio)" }, { status: 400 });
  }
  const valR = await validarRecojo(pedido.id, body.lineas);
  if ("error" in valR) return Response.json({ error: valR.error }, { status: 400 });
  const lineas = valR.lineas;

  const viajeCodigo = await generarCodigoViaje();
  const { data: viaje, error: viajeErr } = await supabase
    .from("viajes")
    .insert({
      codigo: viajeCodigo,
      pedido_id: pedido.id,
      tipo: "recojo",
      motivo_recojo: motivo,
      estado: "programado",
      fecha: body.fecha || new Date().toISOString().slice(0, 10),
      costo_envio: 0,
      observaciones: body.observaciones ? String(body.observaciones).trim() : null,
      total: 0,
      creado_por: user.id,
    })
    .select()
    .single();
  if (viajeErr || !viaje) {
    return Response.json({ error: "No se pudo crear el viaje" }, { status: 500 });
  }

  const errLineas = await agregarLineasRecojo({ id: viaje.id, pedido_id: pedido.id }, lineas, user.id);
  if (errLineas) {
    await deshacerLineasRecojo(viaje.id, true);
    await supabase.from("viajes").delete().eq("id", viaje.id);
    return Response.json({ error: errLineas }, { status: 500 });
  }
  await recalcularTotalViaje(viaje.id, "recojo", 0);

  // Pedido "devuelto" (almacén ya recibió prendas con el escáner): este recojo lo regulariza.
  // Si todo lo que lista ya está en almacén, queda terminado de una vez.
  const sit = await situacionRecojo(viaje.id);
  if (sit.recibidas > 0 && sit.pendientes === 0 && sit.sinUnidad === 0) {
    await finalizarRecojo({ id: viaje.id, pedido_id: pedido.id }, user.id);
  }
  let regularizado = false;
  if (pedido.estado === "devuelto") {
    const { data: vs } = await supabase.from("viajes").select("id, tipo").eq("pedido_id", pedido.id).neq("estado", "cancelado");
    const { data: us } = await supabase
      .from("viaje_producto_unicos")
      .select("producto_unico_id, viaje_id, estado, fecha_enviado")
      .in("viaje_id", (vs ?? []).map((v) => v.id));
    const recojos = new Set((vs ?? []).filter((v) => v.tipo === "recojo").map((v) => v.id));
    const cubiertas = new Set((us ?? []).filter((u) => recojos.has(u.viaje_id)).map((u) => u.producto_unico_id));
    regularizado = !(us ?? []).some(
      (u) => !recojos.has(u.viaje_id) && u.estado === "devuelto" && u.fecha_enviado && !cubiertas.has(u.producto_unico_id)
    );
  }
  await refrescarPedido(pedido.id, user.id, "Viaje de regreso creado", regularizado);

  await registrarAuditoria({
    user,
    entidad: "viaje",
    entidad_id: viaje.id,
    entidad_ref: viajeCodigo,
    sub_entidad: "pedido",
    sub_entidad_id: pedido.id,
    sub_entidad_ref: pedido.codigo,
    accion: "crear",
    valor_nuevo: { tipo: "recojo", motivo_recojo: motivo, fecha: viaje.fecha, lineas },
    nota: `Creó viaje de recojo ${viajeCodigo} (${motivo}) con ${lineas.length} línea(s) (pedido ${pedido.codigo})`,
  });

  return Response.json({ viaje }, { status: 201 });
}

// GET /api/viajes?fecha=YYYY-MM-DD&estado= — lista viajes para el almacén
export async function GET(request: NextRequest) {
  const { user, error } = await requireRoles(["almacen", "controller", "admin", "vendedora", "agendadora"]);
  if (error) return error;
  void user;

  const sp = request.nextUrl.searchParams;
  const fecha = sp.get("fecha");
  const estado = sp.get("estado");
  const supabase = getSupabase();

  let query = supabase
    .from("viajes")
    .select(`
      *, 
      pedidos(codigo, estado, cliente_id, fecha_entrega, direccion_entrega, ciudad, 
        clientes(nombre, apellido, telefono, direccion))
    `)
    .order("actualizado_el", { ascending: false });

  if (fecha) query = query.eq("fecha", fecha);
  if (estado) query = query.eq("estado", estado);

  const { data: dataBruta, error: err } = await query.limit(200);
  if (err) return Response.json({ error: "Error de base de datos" }, { status: 500 });
  // Los viajes de pedidos ocultos (antiguos) no se listan.
  const ocultos = await idsPedidosOcultos();
  const dataTodos = (dataBruta ?? []).filter((v: any) => !ocultos.has(v.pedido_id));

  // La encargada de almacén no ve los viajes solo-Gamarra sin nada en almacén (sin stock de
  // esos productos/tallas, sin decisión previa ni unidades alistadas): no pasan por ella.
  let data = dataTodos;
  if (user.rol === "almacen" && (dataTodos ?? []).length > 0) {
    const viajeIds = (dataTodos ?? []).map((v: any) => v.id);
    const { data: lineas } = await supabase
      .from("detalles_pedido")
      .select("id, viaje_id, estado, producto_id, talla_stock, talla_vendida, gamarra_modo, productos(es_dropship)")
      .in("viaje_id", viajeIds);
    const { data: vpus } = await supabase
      .from("viaje_producto_unicos")
      .select("detalle_pedido_id")
      .in("viaje_id", viajeIds);
    const alist: Record<string, number> = {};
    for (const x of vpus ?? []) alist[x.detalle_pedido_id] = (alist[x.detalle_pedido_id] ?? 0) + 1;
    const stock = await stockAlmacenPorLinea(
      (lineas ?? [])
        .filter((l: any) => l.estado !== "oculto" && l.productos?.es_dropship === true)
        .map((l: any) => ({ id: l.id, producto_id: l.producto_id, talla_stock: l.talla_stock, talla_vendida: l.talla_vendida }))
    );
    const conAlgoDeAlmacen = new Set<string>();
    for (const l of lineas ?? []) {
      if (!l.viaje_id || l.estado === "oculto") continue;
      const esGamarra = (l.productos as any)?.es_dropship === true;
      if (!esGamarra || l.gamarra_modo || (alist[l.id] ?? 0) > 0 || (stock[l.id] ?? 0) > 0) {
        conAlgoDeAlmacen.add(l.viaje_id);
      }
    }
    const conLineas = new Set((lineas ?? []).filter((l: any) => l.estado !== "oculto").map((l: any) => l.viaje_id));
    data = (dataTodos ?? []).filter((v: any) => !conLineas.has(v.id) || conAlgoDeAlmacen.has(v.id));
  }

  // Contar unidades alistadas por viaje + unidades pendientes de retorno
  const ids = (data ?? []).map((v: any) => v.id);
  const viajeInfo: Record<string, { estado: string; tipo: string }> = {};
  for (const v of data ?? []) {
    viajeInfo[v.id] = { estado: v.estado, tipo: v.tipo };
  }
  let alistadosPorViaje: Record<string, number> = {};
  let pendientesRetornoPorViaje: Record<string, number> = {};
  if (ids.length > 0) {
    const { data: vpuRows } = await supabase
      .from("viaje_producto_unicos")
      .select("viaje_id, estado, detalle_pedido_id")
      .in("viaje_id", ids);
    alistadosPorViaje = {};
    pendientesRetornoPorViaje = {};

    // Agrupar VPUs no devueltos por viaje+detalle para detectar excedentes.
    // Los VPU devueltos NO cuentan: si un exceso ya se regresó al stock, el
    // aviso de "Pendiente a devolver" debe desaparecer.
    const vpuNoDevueltos = (vpuRows ?? []).filter((v) => v.estado !== "devuelto");
    const vpPorDetalle: Record<string, number> = {};
    for (const vpu of vpuNoDevueltos) {
      alistadosPorViaje[vpu.viaje_id] = (alistadosPorViaje[vpu.viaje_id] ?? 0) + 1;
    }
    for (const vpu of vpuNoDevueltos) {
      const key = `${vpu.viaje_id}|${vpu.detalle_pedido_id}`;
      vpPorDetalle[key] = (vpPorDetalle[key] ?? 0) + 1;
    }

    // 1) Cancelados / recojo activo (flujo original)
    for (const vpu of vpuNoDevueltos) {
      const info = viajeInfo[vpu.viaje_id];
      if (!info) continue;
      const esCancelado = info.estado === "cancelado";
      const esRecojoActivo = info.tipo === "recojo" && info.estado !== "terminado";
      if ((esCancelado || esRecojoActivo) && vpu.estado !== "pendiente") {
        pendientesRetornoPorViaje[vpu.viaje_id] = (pendientesRetornoPorViaje[vpu.viaje_id] ?? 0) + 1;
      }
    }

    // 2) VPUs excedentes en viajes de entrega activos (cantidad del detalle < VPUs no devueltos).
    //    Se excluyen recojo (ya cubierto en 1) y estados enviado/terminado/cancelado.
    if (ids.length > 0) {
      const detalleIds = [...new Set(vpuNoDevueltos.map((v) => v.detalle_pedido_id).filter(Boolean))];
      if (detalleIds.length > 0) {
        const { data: detalles } = await supabase
          .from("detalles_pedido")
          .select("id, viaje_id, cantidad")
          .in("id", detalleIds);
        for (const det of detalles ?? []) {
          if (!det.viaje_id) continue;
          const info = viajeInfo[det.viaje_id];
          if (!info || info.tipo === "recojo" || info.estado === "terminado" || info.estado === "cancelado" || info.estado === "enviado") continue;
          const key = `${det.viaje_id}|${det.id}`;
          const totalVpu = vpPorDetalle[key] ?? 0;
          const exceso = totalVpu - Number(det.cantidad);
          if (exceso > 0) {
            pendientesRetornoPorViaje[det.viaje_id] = (pendientesRetornoPorViaje[det.viaje_id] ?? 0) + exceso;
          }
        }
      }
    }
  }

  // Viajes de entrega activos cuyas líneas son todas Gamarra que salen directo desde Gamarra:
  // no hay nada que alistar (se ven distinto en la lista y no se escanean).
  const soloDirecto = new Set<string>();
  const idsActivos = (data ?? [])
    .filter((v: any) => v.tipo === "entrega" && (v.estado === "programado" || v.estado === "alistado"))
    .map((v: any) => v.id as string);
  if (idsActivos.length > 0) {
    const [{ data: lns }, { data: vps }] = await Promise.all([
      supabase
        .from("detalles_pedido")
        .select("id, viaje_id, producto_id, talla_stock, talla_vendida, gamarra_modo, estado, productos(es_dropship)")
        .in("viaje_id", idsActivos)
        .not("estado", "in", "(oculto,devuelto,pendiente_devolucion)"),
      supabase
        .from("viaje_producto_unicos")
        .select("detalle_pedido_id")
        .in("viaje_id", idsActivos)
        .neq("estado", "devuelto"),
    ]);
    const conVpu = new Set((vps ?? []).map((x: any) => x.detalle_pedido_id));
    const stockLn = await stockAlmacenPorLinea(
      (lns ?? [])
        .filter((l: any) => l.productos?.es_dropship === true)
        .map((l: any) => ({ id: l.id, producto_id: l.producto_id, talla_stock: l.talla_stock, talla_vendida: l.talla_vendida }))
    );
    const porViaje: Record<string, boolean> = {};
    for (const l of (lns ?? []) as any[]) {
      const esGam = l.productos?.es_dropship === true;
      const modo = !esGam
        ? null
        : l.gamarra_modo ?? (conVpu.has(l.id) ? "alistar" : (stockLn[l.id] ?? 0) > 0 ? null : "directo");
      const directa = esGam && modo === "directo";
      porViaje[l.viaje_id] = (porViaje[l.viaje_id] ?? true) && directa;
    }
    for (const [vid, ok] of Object.entries(porViaje)) if (ok) soloDirecto.add(vid);
  }

  // Regresos: cuántas prendas se esperan y cuántas ya registró almacén.
  const pedidas: Record<string, number> = {};
  const recibidas: Record<string, number> = {};
  const idsRegreso = (data ?? [])
    .filter((v: any) => v.tipo === "recojo" && ["programado", "alistado"].includes(v.estado))
    .map((v: any) => v.id as string);
  if (idsRegreso.length > 0) {
    const [{ data: ls }, { data: us }] = await Promise.all([
      supabase.from("detalles_pedido").select("viaje_id, cantidad").in("viaje_id", idsRegreso).eq("estado", "pendiente_devolucion"),
      supabase.from("viaje_producto_unicos").select("viaje_id").in("viaje_id", idsRegreso).eq("estado", "devuelto"),
    ]);
    for (const l of ls ?? []) pedidas[l.viaje_id] = (pedidas[l.viaje_id] ?? 0) + Number(l.cantidad);
    for (const u of us ?? []) recibidas[u.viaje_id] = (recibidas[u.viaje_id] ?? 0) + 1;
  }
  const [hoyLima, cambios] = await Promise.all([obtenerFechaHoyLima(), cambiosTrasAlistar(idsActivos)]);

  const viajes = (data ?? []).map((v: any) => ({
    ...v,
    retrasado: esRetrasado(v.estado, v.fecha, hoyLima),
    sin_registrar: devolucionSinRegistrar(v, pedidas[v.id] ?? 0, recibidas[v.id] ?? 0, hoyLima),
    modificado: Boolean(cambios[v.id]),
    solo_gamarra_directo: soloDirecto.has(v.id),
    cliente_nombre: v.pedidos?.clientes
      ? `${v.pedidos.clientes.nombre}${v.pedidos.clientes.apellido ? " " + v.pedidos.clientes.apellido : ""}`
      : null,
    cliente_telefono: v.pedidos?.clientes?.telefono ?? null,
    cliente_direccion: v.pedidos?.clientes?.direccion ?? null,
    pedido_codigo: v.pedidos?.codigo ?? null,
    pedido_estado: v.pedidos?.estado ?? null,
    unidades_alistadas: alistadosPorViaje[v.id] ?? 0,
    pendientes_retorno: pendientesRetornoPorViaje[v.id] ?? 0,
  }));

  return Response.json({ viajes });
}

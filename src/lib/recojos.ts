import { getSupabase } from "./supabase";

// Líneas de un viaje de regreso (recojo). Al incluir una prenda en un recojo se descuenta de
// su línea de entrega; al quitarla o cancelar el recojo se le devuelve.

export type LineaRecojo = { detalle_id: string; cantidad: number; precio_devolucion?: number };

// Valida lo que se quiere devolver. `yaEnRecojo`: cantidades que este mismo recojo ya tiene
// descontadas (al editarlo).
export async function validarRecojo(
  pedidoId: string,
  entrada: any,
  yaEnRecojo: Record<string, number> = {}
): Promise<{ error: string } | { lineas: LineaRecojo[] }> {
  if (!Array.isArray(entrada) || entrada.length === 0) {
    return { error: "El viaje de regreso no puede quedar sin productos. Si ya no va, cancela el viaje." };
  }
  const { data } = await getSupabase()
    .from("detalles_pedido")
    .select("id, pedido_id, estado, cantidad, devolucion_de, productos(nombre), viajes!detalles_pedido_viaje_id_fkey(tipo, estado)")
    .in("id", entrada.map((l) => l.detalle_id));
  const porId = new Map((data ?? []).map((d: any) => [d.id, d]));
  const vistos = new Set<string>();
  const lineas: LineaRecojo[] = [];
  for (const l of entrada) {
    const d: any = porId.get(l.detalle_id);
    if (!d || d.pedido_id !== pedidoId || d.devolucion_de) return { error: "Uno de los productos no es de este pedido" };
    if (vistos.has(d.id)) return { error: `${d.productos?.nombre} está repetido en la lista` };
    vistos.add(d.id);
    if (d.viajes?.tipo !== "entrega" || !["enviado", "terminado"].includes(d.viajes?.estado)) {
      return { error: `${d.productos?.nombre} todavía no ha salido de almacén: edita o cancela su viaje de entrega` };
    }
    const cant = Number(l.cantidad);
    if (!Number.isInteger(cant) || cant < 1) return { error: "Indica una cantidad entera de 1 o más a devolver" };
    const hay = (d.estado === "activo" ? Number(d.cantidad) : 0) + (yaEnRecojo[d.id] ?? 0);
    if (hay === 0) return { error: `${d.productos?.nombre} ya fue devuelto` };
    if (cant > hay) return { error: `No puedes devolver ${cant} de ${d.productos?.nombre}: la clienta tiene ${hay}` };
    const precio = Number(l.precio_devolucion ?? NaN);
    if (l.precio_devolucion !== undefined && !(precio >= 0)) return { error: "El costo a devolver no es válido" };
    lineas.push({ detalle_id: d.id, cantidad: cant, precio_devolucion: l.precio_devolucion === undefined ? undefined : precio });
  }
  return { lineas };
}

export async function agregarLineasRecojo(
  viaje: { id: string; pedido_id: string },
  lineas: LineaRecojo[],
  userId: string
): Promise<string | null> {
  const supabase = getSupabase();
  const { data: orig } = await supabase.from("detalles_pedido").select("*").in("id", lineas.map((l) => l.detalle_id));
  // Unidades que ya están en algún recojo de este pedido: no se repiten.
  const { data: recojos } = await supabase.from("viajes").select("id").eq("pedido_id", viaje.pedido_id).eq("tipo", "recojo");
  const { data: usadas } = await supabase
    .from("viaje_producto_unicos")
    .select("producto_unico_id")
    .in("viaje_id", (recojos ?? []).map((r) => r.id));
  const enRecojo = new Set((usadas ?? []).map((u) => u.producto_unico_id));

  for (const l of lineas) {
    const d: any = (orig ?? []).find((o) => o.id === l.detalle_id);
    if (!d) return "Línea de producto inválida";
    const precio = Number(l.precio_devolucion ?? d.precio_unitario);
    const { data: nueva, error } = await supabase
      .from("detalles_pedido")
      .insert({
        pedido_id: viaje.pedido_id,
        viaje_id: viaje.id,
        devolucion_de: d.id,
        producto_id: d.producto_id,
        talla_stock: d.talla_stock,
        talla_vendida: d.talla_vendida,
        entalle: d.entalle,
        cantidad: l.cantidad,
        precio_unitario: precio,
        subtotal: l.cantidad * precio,
        genero: d.genero,
        es_extra_motorizado: d.es_extra_motorizado,
        gamarra_modo: d.gamarra_modo,
        estado: "pendiente_devolucion",
        anadido_por: userId,
      })
      .select("id")
      .single();
    if (error || !nueva) return "No se pudieron registrar los productos del regreso";

    // Unidades que se llevó la clienta. Las que almacén ya regresó con el escáner (pedido
    // "devuelto") van primero y cuentan como recibidas.
    const { data: vpus } = await supabase
      .from("viaje_producto_unicos")
      .select("producto_unico_id, estado")
      .eq("viaje_id", d.viaje_id)
      .eq("detalle_pedido_id", d.id)
      .in("estado", ["enviado", "devuelto"]);
    const elegidas = (vpus ?? [])
      .filter((v) => !enRecojo.has(v.producto_unico_id))
      .sort((a, b) => (a.estado === "devuelto" ? 0 : 1) - (b.estado === "devuelto" ? 0 : 1))
      .slice(0, l.cantidad);
    if (elegidas.length > 0) {
      await supabase.from("viaje_producto_unicos").insert(
        elegidas.map((v) => ({
          viaje_id: viaje.id,
          producto_unico_id: v.producto_unico_id,
          detalle_pedido_id: nueva.id,
          estado: v.estado === "devuelto" ? "devuelto" : "pendiente",
          alistado_por: userId,
        }))
      );
      for (const v of elegidas) enRecojo.add(v.producto_unico_id);
    }

    const queda = Number(d.cantidad) - l.cantidad;
    await supabase
      .from("detalles_pedido")
      .update(queda <= 0 ? { estado: "oculto" } : { cantidad: queda, subtotal: queda * Number(d.precio_unitario || 0) })
      .eq("id", d.id);
  }
  return null;
}

// Devuelve a sus líneas de entrega todo lo que este recojo tenía descontado.
export async function deshacerLineasRecojo(viajeId: string, borrar: boolean) {
  const supabase = getSupabase();
  const { data: lineas } = await supabase
    .from("detalles_pedido")
    .select("id, devolucion_de, cantidad")
    .eq("viaje_id", viajeId)
    .eq("estado", "pendiente_devolucion");
  await supabase.from("viaje_producto_unicos").delete().eq("viaje_id", viajeId).eq("estado", "pendiente");
  for (const l of lineas ?? []) {
    if (l.devolucion_de) {
      const { data: o } = await supabase
        .from("detalles_pedido")
        .select("estado, cantidad, precio_unitario")
        .eq("id", l.devolucion_de)
        .single();
      if (o) {
        // "oculto" = no le quedaba ninguna: vuelve solo con lo de este recojo.
        const cant = (o.estado === "activo" ? Number(o.cantidad) : 0) + Number(l.cantidad);
        await supabase
          .from("detalles_pedido")
          .update({ estado: "activo", cantidad: cant, subtotal: cant * Number(o.precio_unitario ?? 0) })
          .eq("id", l.devolucion_de);
      }
    }
    // Al cancelar el recojo su línea queda oculta: es la foto de lo que se iba a recoger.
    if (borrar) await supabase.from("detalles_pedido").delete().eq("id", l.id);
    else await supabase.from("detalles_pedido").update({ estado: "oculto" }).eq("id", l.id);
  }
}

// La clienta tenía 2 iguales y devuelve "la otra": el recojo esperaba la unidad 1 y llega la 2.
// Si es de la MISMA línea entregada, el recojo pasa a esperar la que de verdad llegó (y la que
// se queda la clienta sigue como entregada).
export async function emparejarRecojo(unidadId: string, recojoId?: string): Promise<void> {
  const supabase = getSupabase();
  const { data: suyos } = await supabase
    .from("viaje_producto_unicos")
    .select("estado, detalle_pedido_id")
    .eq("producto_unico_id", unidadId)
    .in("estado", ["pendiente", "enviado"])
    .order("fecha_enviado", { ascending: false, nullsFirst: false });
  if ((suyos ?? []).some((v) => v.estado === "pendiente")) return;
  const linea = suyos?.[0]?.detalle_pedido_id;
  if (!linea) return;
  let consulta = supabase
    .from("detalles_pedido")
    .select("id")
    .eq("devolucion_de", linea)
    .eq("estado", "pendiente_devolucion");
  if (recojoId) consulta = consulta.eq("viaje_id", recojoId);
  const { data: lineas } = await consulta;
  if (!lineas?.length) return;
  const { data: libre } = await supabase
    .from("viaje_producto_unicos")
    .select("id")
    .in("detalle_pedido_id", lineas.map((l) => l.id))
    .eq("estado", "pendiente")
    .limit(1)
    .maybeSingle();
  if (!libre) return;
  await supabase
    .from("viaje_producto_unicos")
    .update({ producto_unico_id: unidadId })
    .eq("id", libre.id)
    .eq("estado", "pendiente");
}

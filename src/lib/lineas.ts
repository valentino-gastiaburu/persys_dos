import type { SessionUser } from "./auth";
import { registrarAuditoria } from "./auditoria";
import { avisosDinero, asegurarCobroPendiente, recalcularEstadoViaje, refrescarPedido } from "./pedidos";
import { getStockVentasPorTalla } from "./productos";
import { getSupabase } from "./supabase";

// Edición de los productos de un pedido (sin viaje) o de un viaje de entrega. Es el ÚNICO
// camino para cambiar líneas: valida todo antes de escribir, avisa las consecuencias y deja
// totales, resumen, estado y cobros al día.

export type LineaEntrada = {
  detalle_id?: string | null;
  producto_id: string;
  talla_stock: string | null;
  talla_vendida: string | null;
  cantidad: number;
  precio_unitario?: number;
  entalle?: boolean;
  genero?: string;
  es_extra_motorizado?: boolean;
  gamarra_modo?: "directo" | "alistar" | null;
};

// Respuesta "esto trae consecuencias": la pantalla las muestra y, si la persona acepta,
// repite la llamada con { confirmado: true }. Con { simular: true } solo se consultan.
export function pedirConfirmacion(avisos: string[]): Response {
  return Response.json(
    { error: avisos.join(" ") || "Confirma la acción", requiere_confirmacion: true, avisos },
    { status: 409 }
  );
}
export const faltaConfirmar = (body: any, avisos: string[]) =>
  body?.simular === true || (avisos.length > 0 && body?.confirmado !== true);

// Normaliza y valida líneas nuevas o editadas. permiteCero: ids de líneas que pueden quedar en 0.
export async function validarLineas(
  entrada: any,
  permiteCero: Set<string> = new Set()
): Promise<{ error: string } | { lineas: LineaEntrada[]; nombres: Record<string, string> }> {
  if (!Array.isArray(entrada)) return { error: "Lista de productos inválida" };
  const supabase = getSupabase();
  const ids = [...new Set(entrada.map((l) => l?.producto_id).filter(Boolean))] as string[];
  const { data: productos } = ids.length
    ? await supabase.from("productos").select("id, imei, nombre, tipo_talla, es_dropship, estado").in("id", ids)
    : { data: [] as any[] };
  const porId = new Map((productos ?? []).map((p: any) => [p.id, p]));
  const lineas: LineaEntrada[] = [];
  for (const l of entrada) {
    const p = porId.get(l?.producto_id);
    if (!p) return { error: "Uno de los productos no existe" };
    if (p.estado === "eliminado" && !l.detalle_id) return { error: `${p.nombre} fue eliminado del catálogo` };
    const cantidad = Number(l.cantidad);
    const precio = Number(l.precio_unitario ?? 0);
    const cero = cantidad === 0 && l.detalle_id && permiteCero.has(l.detalle_id);
    if (!Number.isInteger(cantidad) || (cantidad < 1 && !cero)) {
      return { error: `La cantidad de ${p.nombre} debe ser un número entero de 1 o más. Si ya no va, quítalo de la lista.` };
    }
    if (!Number.isFinite(precio) || precio < 0) return { error: `El precio de ${p.nombre} no es válido` };
    const tallaStock = l.talla_stock || null;
    const tallaVendida = l.entalle ? l.talla_vendida || tallaStock : tallaStock;
    if (!tallaStock && (p.es_dropship || p.tipo_talla !== "sin_talla")) {
      return { error: `Elige la talla de ${p.nombre}` };
    }
    const modo = p.es_dropship && (l.gamarra_modo === "directo" || l.gamarra_modo === "alistar") ? l.gamarra_modo : null;
    lineas.push({
      detalle_id: l.detalle_id || null,
      producto_id: l.producto_id,
      talla_stock: tallaStock,
      talla_vendida: tallaVendida,
      entalle: Boolean(tallaStock && tallaVendida && tallaStock !== tallaVendida),
      cantidad,
      precio_unitario: precio,
      genero: l.genero === "caballero" ? "caballero" : "dama",
      es_extra_motorizado: Boolean(l.es_extra_motorizado),
      gamarra_modo: modo,
    });
  }
  // Repetidas idénticas se suman; con distinto precio quedan como líneas separadas.
  const unidas = new Map<string, LineaEntrada>();
  for (const l of lineas) {
    const k = [clave(l), l.precio_unitario, l.genero, l.es_extra_motorizado].join("|");
    const e = unidas.get(k);
    if (e) {
      e.cantidad += l.cantidad;
      e.detalle_id = e.detalle_id ?? l.detalle_id;
    } else unidas.set(k, l);
  }
  return {
    lineas: [...unidas.values()],
    nombres: Object.fromEntries((productos ?? []).map((p: any) => [p.id, p.nombre])),
  };
}

const clave = (l: any) => `${l.producto_id}|${l.talla_stock ?? ""}|${l.talla_vendida ?? ""}|${l.gamarra_modo ?? ""}`;
const claveStock = (l: any) => `${l.producto_id}|${l.talla_stock ?? l.talla_vendida ?? ""}`;

export async function guardarLineas(params: {
  user: SessionUser;
  pedido: { id: string; codigo: string; estado: string; costo_envio: number | string | null };
  viaje: { id: string; codigo: string; estado: string; costo_envio: number | string | null; fecha?: string | null } | null;
  lineas: any;
  body: any;
  avisosExtra?: string[];
}): Promise<Response | null> {
  const { user, pedido, viaje, body } = params;
  const supabase = getSupabase();
  const falla = (error: string, status = 400) => Response.json({ error }, { status });

  let consulta = supabase
    .from("detalles_pedido")
    .select("*, productos(nombre, es_dropship)")
    .eq("estado", "activo")
    .order("creado_el");
  consulta = viaje ? consulta.eq("viaje_id", viaje.id) : consulta.eq("pedido_id", pedido.id);
  const { data: actualesData, error: errAct } = await consulta;
  if (errAct) return falla("No se pudieron leer los productos", 500);
  const actuales = (actualesData ?? []) as any[];

  // Unidades alistadas por línea (solo hay si existe viaje).
  const alistadas: Record<string, number> = {};
  if (viaje) {
    const { data: vpus } = await supabase
      .from("viaje_producto_unicos")
      .select("detalle_pedido_id")
      .eq("viaje_id", viaje.id)
      .eq("estado", "alistado");
    for (const v of vpus ?? []) alistadas[v.detalle_pedido_id] = (alistadas[v.detalle_pedido_id] ?? 0) + 1;
  }

  const val = await validarLineas(params.lineas, new Set(Object.keys(alistadas)));
  if ("error" in val) return falla(val.error);
  const { lineas, nombres } = val;
  if (!lineas.some((l) => l.cantidad > 0)) {
    return falla(
      viaje
        ? "El viaje no puede quedar sin productos. Agrega otro producto antes de quitar este, o cancela el viaje."
        : "El pedido no puede quedar sin productos. Agrega otro producto antes de quitar este, o cancela el pedido."
    );
  }

  // Emparejar cada línea con la que ya existía: por id y, si no, por producto+talla+modo.
  const libres = new Map(actuales.map((a) => [a.id as string, a]));
  const pares: { nueva: LineaEntrada; actual: any | null }[] = lineas.map((nueva) => ({ nueva, actual: null }));
  const mismaPrenda = (a: any, l: LineaEntrada) =>
    a.producto_id === l.producto_id &&
    (a.talla_stock ?? null) === l.talla_stock &&
    (a.talla_vendida ?? null) === l.talla_vendida;
  for (const p of pares) {
    const a = p.nueva.detalle_id ? libres.get(p.nueva.detalle_id) : null;
    // Con unidades alistadas, otra prenda/talla es otra línea: las viejas se retiran.
    if (a && (mismaPrenda(a, p.nueva) || !alistadas[a.id])) {
      p.actual = a;
      libres.delete(a.id);
    }
  }
  for (const exacta of [true, false]) {
    for (const p of pares) {
      if (p.actual) continue;
      const a = [...libres.values()].find((a) =>
        exacta ? clave(a) === clave(p.nueva) : mismaPrenda(a, p.nueva)
      );
      if (a) {
        p.actual = a;
        libres.delete(a.id);
      }
    }
  }
  // Una línea Gamarra que no dice de dónde sale conserva lo que ya se había decidido.
  for (const p of pares) {
    if (p.actual && p.nueva.gamarra_modo == null) p.nueva.gamarra_modo = p.actual.gamarra_modo ?? null;
    if (p.nueva.gamarra_modo === "directo" && p.actual && alistadas[p.actual.id]) {
      return falla(
        `${nombres[p.nueva.producto_id]} ya tiene unidades alistadas de la sede: almacén debe regresarlas al stock antes de pasarlo a "directo desde Gamarra".`
      );
    }
  }
  const quitadas = [...libres.values()];

  // Stock: lo que este pedido necesitará de la sede vs. lo libre + lo que ya tenía reservado.
  const { data: gam } = await supabase
    .from("productos")
    .select("id")
    .eq("es_dropship", true)
    .in("id", [...new Set([...lineas, ...actuales].map((l) => l.producto_id))]);
  const gamarra = new Set((gam ?? []).map((g) => g.id));
  const reserva = (l: any, yaAlistadas: number) =>
    gamarra.has(l.producto_id) && l.gamarra_modo !== "alistar" ? 0 : Math.max(0, Number(l.cantidad) - yaAlistadas);
  const propia: Record<string, number> = {};
  if (pedido.estado !== "borrador") {
    for (const a of actuales) propia[claveStock(a)] = (propia[claveStock(a)] ?? 0) + reserva(a, alistadas[a.id] ?? 0);
  }
  const necesita: Record<string, number> = {};
  for (const { nueva, actual } of pares) {
    const k = claveStock(nueva);
    necesita[k] = (necesita[k] ?? 0) + reserva(nueva, actual ? alistadas[actual.id] ?? 0 : 0);
  }
  const stock = await getStockVentasPorTalla();
  for (const [k, n] of Object.entries(necesita)) {
    const [productoId, tallaId] = k.split("|");
    if (!tallaId || n <= (propia[k] ?? 0)) continue;
    const hay = (stock[k] ?? 0) + (propia[k] ?? 0);
    if (n > hay) {
      const { data: t } = await supabase.from("tallas").select("nombre").eq("id", tallaId).maybeSingle();
      return falla(
        `Stock insuficiente de ${nombres[productoId]} talla ${t?.nombre ?? "—"}: necesitas ${n} y solo hay ${Math.max(0, hay)}${
          gamarra.has(productoId) ? " en la sede (puedes pedirlo directo desde Gamarra)" : ""
        }.`
      );
    }
  }

  // ── Consecuencias ──
  const avisos: string[] = [...(params.avisosExtra ?? [])];
  // ¿Cambia lo que almacén tiene que juntar? (el precio no)
  const cambianPrendas =
    quitadas.length > 0 ||
    pares.some(
      ({ nueva, actual }) =>
        !actual || clave(actual) !== clave(nueva) || Number(actual.cantidad) !== nueva.cantidad
    );
  let totalNuevo = lineas.reduce((a, l) => a + l.cantidad * (l.precio_unitario ?? 0), 0);
  totalNuevo += Number((viaje ? viaje.costo_envio : pedido.costo_envio) ?? 0);
  if (viaje) {
    const { data: otros } = await supabase
      .from("viajes")
      .select("total")
      .eq("pedido_id", pedido.id)
      .eq("tipo", "entrega")
      .neq("estado", "cancelado")
      .neq("id", viaje.id);
    totalNuevo += (otros ?? []).reduce((a, v) => a + Number(v.total ?? 0), 0);

    const yaAlistadas = Object.values(alistadas).reduce((a, n) => a + n, 0);
    if (yaAlistadas > 0 && cambianPrendas) {
      avisos.push(
        `Almacén ya alistó ${yaAlistadas} prenda(s) de este viaje. Por favor, avísale que el pedido cambió.`
      );
    }
    let porRetirar = 0;
    for (const q of quitadas) porRetirar += alistadas[q.id] ?? 0;
    for (const { nueva, actual } of pares) {
      if (actual) porRetirar += Math.max(0, (alistadas[actual.id] ?? 0) - nueva.cantidad);
    }
    if (porRetirar > 0) {
      avisos.push(
        `Almacén tendrá que sacar de este viaje ${porRetirar} prenda(s) ya alistada(s) y devolverla(s) al stock. Hasta que lo haga, el viaje no se podrá enviar.`
      );
    }
    const porAlistar = pares.reduce(
      (a, { nueva, actual }) => a + reserva(nueva, actual ? alistadas[actual.id] ?? 0 : 0),
      0
    );
    if (viaje.estado === "alistado" && porAlistar > 0) {
      avisos.push(`El viaje estaba completo y volverá a "Programado" hasta que almacén aliste ${porAlistar} prenda(s) más.`);
    }
  }
  const avisosPlata = await avisosDinero(pedido.id, totalNuevo);
  avisos.push(...avisosPlata);
  if (faltaConfirmar(body, avisos)) return pedirConfirmacion(avisos);

  // ── Escribir ── (primero lo nuevo, al final lo que se quita: nunca queda vacío)
  const columnas = (l: LineaEntrada) => ({
    producto_id: l.producto_id,
    talla_stock: l.talla_stock,
    talla_vendida: l.talla_vendida,
    entalle: Boolean(l.entalle),
    cantidad: l.cantidad,
    precio_unitario: l.precio_unitario ?? 0,
    subtotal: l.cantidad * (l.precio_unitario ?? 0),
    genero: l.genero,
    es_extra_motorizado: Boolean(l.es_extra_motorizado),
    gamarra_modo: l.gamarra_modo ?? null,
  });
  const nuevas = pares.filter((p) => !p.actual);
  if (nuevas.length > 0) {
    const { error } = await supabase.from("detalles_pedido").insert(
      nuevas.map((p) => ({
        ...columnas(p.nueva),
        pedido_id: pedido.id,
        viaje_id: viaje?.id ?? null,
        anadido_por: user.id,
        confirmado_el: viaje ? new Date().toISOString() : null,
      }))
    );
    if (error) return falla("No se pudieron guardar los productos. No se cambió nada.", 500);
  }
  for (const { nueva, actual } of pares) {
    if (!actual) continue;
    const { error } = await supabase.from("detalles_pedido").update(columnas(nueva)).eq("id", actual.id);
    if (error) return falla("No se pudo guardar uno de los productos. Revisa el pedido y vuelve a intentar.", 500);
  }
  for (const q of quitadas) {
    // Con unidades alistadas la línea queda en 0 hasta que almacén las retire.
    const cambio = alistadas[q.id] ? { cantidad: 0, subtotal: 0 } : { estado: "oculto", viaje_id: null };
    await supabase.from("detalles_pedido").update(cambio).eq("id", q.id);
  }

  if (viaje) await recalcularEstadoViaje(viaje.id, user.id);
  else await refrescarPedido(pedido.id, user.id);
  if (avisosPlata.length > 0) await asegurarCobroPendiente(pedido.id, user.id, viaje?.fecha);

  const { data: tallas } = await supabase.from("tallas").select("id, nombre");
  const nomTalla = new Map((tallas ?? []).map((t) => [t.id, t.nombre]));
  const texto = (ls: any[]) =>
    ls.filter((l) => l.cantidad > 0).map((l) => `${l.productos?.nombre ?? nombres[l.producto_id] ?? "?"}${l.talla_stock ? ` (${nomTalla.get(l.talla_stock) ?? "?"})` : ""} x${l.cantidad} a ${Number(l.precio_unitario).toFixed(2)}`).join(", ");
  await registrarAuditoria({
    user,
    entidad: viaje ? "viaje" : "pedido",
    entidad_id: viaje?.id ?? pedido.id,
    entidad_ref: viaje?.codigo ?? pedido.codigo,
    sub_entidad: "pedido",
    sub_entidad_id: pedido.id,
    sub_entidad_ref: pedido.codigo,
    accion: "editar",
    campo: cambianPrendas ? "productos" : "precios",
    valor_anterior: texto(actuales),
    valor_nuevo: texto(lineas),
    nota: `Editó los productos ${viaje ? `del viaje ${viaje.codigo} (pedido ${pedido.codigo})` : `del pedido ${pedido.codigo}`}`,
  });
  return null;
}

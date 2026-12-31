import type { SessionUser } from "./auth";
import { registrarAuditoria } from "./auditoria";
import { getSupabase } from "./supabase";

// Mapa tipo_talla -> tipos de talla a los que corresponde.
export const TIPO_TALLA_TIPOS: Record<string, string[]> = {
  A: ["A"],
  B: ["B"],
  C: ["C"],
  AB: ["A", "B"],
  AC: ["A", "C"],
  BC: ["B", "C"],
  ABC: ["A", "B", "C"],
  sin_talla: [],
};

export const TIPO_TALLA_LABEL: Record<string, string> = {
  A: "A",
  B: "B",
  C: "C",
  AB: "A + B",
  AC: "A + C",
  BC: "B + C",
  ABC: "A + B + C",
  sin_talla: "Sin talla",
};

// Código corto (5 chars, solo minúsculas + dígitos) derivado del id uuid del
// producto. Es determinístico: el mismo id siempre da el mismo código. Se usa
// para nombrar la foto en Drive ("prod-{codigo}-{imei}") sin depender del IMEI.
export function codigoProducto(id: string): string {
  const hex = id.replace(/-/g, "").substring(0, 12);
  const n = parseInt(hex, 16);
  const base36 = n.toString(36); // 0-9a-z, sin caracteres especiales
  return base36.slice(-5).padStart(5, "0");
}

export async function getTallasPorTipo(): Promise<Record<string, any[]>> {
  const supabase = getSupabase();
  const { data } = await supabase
    .from("tallas")
    .select("*")
    .order("orden", { ascending: true });
  const map: Record<string, any[]> = {};
  for (const t of data ?? []) {
    map[t.tipo] = map[t.tipo] ?? [];
    map[t.tipo].push(t);
  }
  return map;
}

// Devuelve los ids de talla que debe tener un producto según su tipo_talla.
export async function tallasParaTipo(tipoTalla: string): Promise<string[]> {
  if (!TIPO_TALLA_TIPOS[tipoTalla]) return [];
  const porTipo = await getTallasPorTipo();
  const ids: string[] = [];
  for (const tipo of TIPO_TALLA_TIPOS[tipoTalla]) {
    for (const t of porTipo[tipo] ?? []) ids.push(t.id);
  }
  return ids;
}

// Crea las filas de producto_tallas faltantes para un producto (solo agrega, nunca elimina).
export async function syncProductoTallas(productoId: string, tipoTalla: string) {
  const supabase = getSupabase();
  const tallaIds = await tallasParaTipo(tipoTalla);
  if (tallaIds.length === 0) return;

  const { data: actuales } = await supabase
    .from("producto_tallas")
    .select("talla_id")
    .eq("producto_id", productoId);

  const existentes = new Set((actuales ?? []).map((r: any) => r.talla_id));
  const faltantes = tallaIds.filter((id) => !existentes.has(id));

  if (faltantes.length > 0) {
    await supabase.from("producto_tallas").insert(
      faltantes.map((talla_id) => ({ producto_id: productoId, talla_id }))
    );
  }
}

// Ids de productos Gamarra (dropshipping): se venden sin stock en almacén, así que no
// reservan ni validan stock por talla.
export async function idsGamarra(): Promise<Set<string>> {
  const { data } = await getSupabase().from("productos").select("id").eq("es_dropship", true);
  return new Set((data ?? []).map((p: any) => p.id as string));
}

export async function tienePedidos(productoId: string): Promise<boolean> {
  const supabase = getSupabase();
  const { data } = await supabase
    .from("detalles_pedido")
    .select("id")
    .eq("producto_id", productoId)
    .eq("estado", "activo")
    .limit(1);
  return (data?.length ?? 0) > 0;
}

// Inserta un registro en historial_productos.
export async function registrarHistorialProducto(params: {
  producto_id: string;
  persona_id: string;
  tipo_evento: "creacion" | "edicion" | "eliminacion";
  campos_editados?: string[];
  imei?: string | null;
  nombre?: string | null;
  tipo_talla?: string | null;
  foto_url?: string | null;
  precio_referencial?: number | null;
}) {
  const supabase = getSupabase();
  const row: Record<string, any> = {
    producto_id: params.producto_id,
    persona_id: params.persona_id,
    tipo_evento: params.tipo_evento,
    campos_editados: params.campos_editados ?? [],
    imei: params.imei ?? null,
    nombre: params.nombre ?? null,
    tipo_talla: params.tipo_talla ?? null,
    foto_url: params.foto_url ?? null,
    precio_referencial: params.precio_referencial ?? null,
  };
  await supabase.from("historial_productos").insert(row);
}

// Supabase devuelve como máximo 1000 filas por consulta: sin esto, al pasar de 1000 unidades
// o líneas el stock saldría recortado.
async function leerTodo<T = any>(consulta: (desde: number, hasta: number) => PromiseLike<{ data: any[] | null; error: { message: string } | null }>): Promise<T[]> {
  const filas: T[] = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await consulta(i, i + 999);
    // Un stock a medias haría vender lo que no hay: mejor fallar.
    if (error) throw new Error("No se pudo leer el stock: " + error.message);
    filas.push(...((data ?? []) as T[]));
    if ((data?.length ?? 0) < 1000) return filas;
  }
}

// conteo por (producto_id|talla_id) de productos_unicos existentes (excluye eliminados)
async function getConteoPorTalla() {
  const supabase = getSupabase();
  const unidades = await leerTodo((a, b) =>
    supabase.from("productos_unicos").select("producto_id, talla_id").eq("estado", "en_almacen").order("id").range(a, b)
  );
  const conteo: Record<string, number> = {};
  for (const u of unidades ?? []) {
    if (!u.talla_id) continue;
    const k = `${u.producto_id}|${u.talla_id}`;
    conteo[k] = (conteo[k] ?? 0) + 1;
  }
  return conteo;
}

// comprometido por (producto_id|talla_id): unidades pendientes en pedidos activos.
// Solo cuentan las unidades que AÚN NO fueron alistadas (sacadas del almacén).
// Una vez alistas, el producto físico salió de en_almacen → ya no compite por stock.
// Reservan stock los pedidos en estados activos (solicitado, confirmado, alistado,
// enviado, entregado, cerrado, esperando_devolucion, esperando_cambio);
// NO reservan los borradores ni los cancelados/devueltos.
// Un detalle con entalle consume la talla STOCK (la unidad física que se toma y
// modifica), no la talla vendida.
async function getComprometidasPorTalla() {
  const supabase = getSupabase();
  const comprometidas: Record<string, number> = {};
  const [gamarra, detalles, vpuRows] = await Promise.all([
    idsGamarra(),
    leerTodo((a, b) =>
      supabase
        .from("detalles_pedido")
        .select("id, producto_id, talla_stock, talla_vendida, cantidad, gamarra_modo, pedidos!detalles_pedido_pedido_id_fkey!inner(estado), viajes!detalles_pedido_viaje_id_fkey(estado)")
        .eq("estado", "activo")
        .not("pedidos.estado", "in", "(borrador,cancelado,devuelto)")
        .order("id")
        .range(a, b)
    ),
    // Unidades vigentes por línea: las devueltas al stock ya no cubren nada.
    leerTodo((a, b) =>
      supabase
        .from("viaje_producto_unicos")
        .select("detalle_pedido_id")
        .in("estado", ["alistado", "enviado"])
        .order("id")
        .range(a, b)
    ),
  ]);
  const alistedPorDetalle: Record<string, number> = {};
  for (const v of vpuRows) {
    alistedPorDetalle[v.detalle_pedido_id] = (alistedPorDetalle[v.detalle_pedido_id] ?? 0) + 1;
  }

  for (const d of detalles) {
    // Lo que ya salió con el motorizado no vuelve a reservar stock.
    if (["enviado", "terminado"].includes(d.viajes?.estado)) continue;
    // Gamarra no reserva stock, salvo las líneas que se alistan desde la sede (almacén).
    if (gamarra.has(d.producto_id) && d.gamarra_modo !== "alistar") continue;
    const tallaReserva = d.talla_stock ?? d.talla_vendida;
    if (!tallaReserva) continue;
    const k = `${d.producto_id}|${tallaReserva}`;
    const alisted = alistedPorDetalle[d.id] ?? 0;
    const pendiente = Math.max(0, Number(d.cantidad) - alisted);
    if (pendiente <= 0) continue;
    comprometidas[k] = (comprometidas[k] ?? 0) + pendiente;
  }
  return comprometidas;
}

// Stock de ventas por (producto_id|talla_id): conteo − comprometidas.
// Es la regla única que usan las validaciones de pedidos (no stock de almacén).
export async function getStockVentasPorTalla() {
  const [conteo, comprometidas] = await Promise.all([
    getConteoPorTalla(),
    getComprometidasPorTalla(),
  ]);
  const stock: Record<string, number> = {};
  const keys = new Set([...Object.keys(conteo), ...Object.keys(comprometidas)]);
  for (const k of keys) stock[k] = (conteo[k] ?? 0) - (comprometidas[k] ?? 0);
  return stock;
}

export interface CatalogoPublicoProducto {
  imei: string | null;
  nombre: string | null;
  tipo_talla: string | null;
  precio_referencial: number | null;
  stock_almacen: Record<string, number>;
  stock_ventas: Record<string, number>;
}

// Catálogo público para la web de la empresa (API /api/public/catalogo).
// Solo campos de catálogo (nada interno), solo productos activos, y stock
// escaleado por nombre de talla usando las mismas reglas del sistema.
export async function listarCatalogoPublico(): Promise<CatalogoPublicoProducto[]> {
  const supabase = getSupabase();
  const [{ data: productos }, { data: tallasRows }, stockVentas, conteo] =
    await Promise.all([
      supabase
        .from("productos")
        .select("id, imei, nombre, tipo_talla, precio_referencial")
        .eq("estado", "activo")
        .order("nombre"),
      supabase.from("tallas").select("id, nombre"),
      getStockVentasPorTalla(),
      getConteoPorTalla(),
    ]);

  const tallaNombre: Record<string, string> = {};
  for (const t of tallasRows ?? []) tallaNombre[t.id] = t.nombre;

  const porTalla = (map: Record<string, number>) => {
    const out: Record<string, Record<string, number>> = {};
    for (const [k, n] of Object.entries(map)) {
      const [productoId, tallaId] = k.split("|");
      const nombre = tallaNombre[tallaId];
      if (!nombre) continue;
      out[productoId] = out[productoId] ?? {};
      out[productoId][nombre] = (out[productoId][nombre] ?? 0) + n;
    }
    return out;
  };

  const stockPorId = porTalla(stockVentas);
  const almacenPorId = porTalla(conteo);

  return (productos ?? []).map((p: any) => ({
    imei: p.imei ?? null,
    nombre: p.nombre ?? null,
    tipo_talla: p.tipo_talla ?? null,
    precio_referencial: p.precio_referencial ?? null,
    stock_almacen: almacenPorId[p.id] ?? {},
    stock_ventas: stockPorId[p.id] ?? {},
  }));
}

// Devuelve productos con su stock por talla.
// stock = conteo de productos_unicos existentes por talla (excluye eliminados).
// stock_ventas = stock almacén − unidades comprometidas en pedidos realizados
// (NO reservan borrador, cancelado ni devuelto).
export async function listarProductos() {
  const supabase = getSupabase();
  const [{ data: productos }, { data: tallasRows }, { data: proveedores }, stockVentas, conteo] =
    await Promise.all([
      supabase.from("productos").select("*").neq("estado", "eliminado").order("nombre"),
      supabase.from("tallas").select("id, tipo, nombre"),
      supabase.from("proveedores").select("id, nombre, telefono, comentario"),
      getStockVentasPorTalla(),
      getConteoPorTalla(),
    ]);

  const proveedorInfo: Record<string, any> = {};
  for (const p of proveedores ?? []) {
    proveedorInfo[p.id] = p;
  }

  const tallaTipo: Record<string, string> = {};
  const tallaNombre: Record<string, string> = {};
  for (const t of tallasRows ?? []) {
    tallaTipo[t.id] = t.tipo;
    tallaNombre[t.id] = t.nombre;
  }

  const nombreDe = (k: string) => {
    const [, tallaId] = k.split("|");
    return { tipo: tallaTipo[tallaId], nombre: tallaNombre[tallaId] };
  };

  // stock[productoId][tipo][nombreTalla] = cantidad
  const stock: Record<string, Record<string, Record<string, number>>> = {};
  for (const [k, n] of Object.entries(conteo)) {
    const { tipo, nombre } = nombreDe(k);
    if (!tipo || !nombre) continue;
    const [productoId] = k.split("|");
    stock[productoId] = stock[productoId] ?? {};
    stock[productoId][tipo] = stock[productoId][tipo] ?? {};
    stock[productoId][tipo][nombre] = n;
  }

  // stockVentas[productoId][tipo][nombreTalla] = conteo − comprometidas
  const stockVentasNombres: Record<string, Record<string, Record<string, number>>> = {};
  for (const [k, n] of Object.entries(stockVentas)) {
    const { tipo, nombre } = nombreDe(k);
    if (!tipo || !nombre) continue;
    const [productoId] = k.split("|");
    stockVentasNombres[productoId] = stockVentasNombres[productoId] ?? {};
    stockVentasNombres[productoId][tipo] = stockVentasNombres[productoId][tipo] ?? {};
    stockVentasNombres[productoId][tipo][nombre] = n;
  }

  return (productos ?? []).map((p: any) => ({
    ...p,
    stock: stock[p.id] ?? {},
    stock_ventas: stockVentasNombres[p.id] ?? {},
    proveedor: p.proveedor_id ? proveedorInfo[p.proveedor_id] ?? null : null,
  }));
}

export interface LineaStock {
  producto_id: string;
  talla_stock: string | null;
  talla_vendida: string | null;
  cantidad: number;
  // Solo Gamarra: "alistar" = sale de la sede (reserva stock); "directo" = desde Gamarra.
  gamarra_modo?: "directo" | "alistar" | null;
}

export interface ConflictoStock {
  producto_id: string;
  talla_id: string | null;
  producto_imei: string | null;
  producto_nombre: string | null;
  talla_nombre: string | null;
  cantidad: number;
  disponible: number;
  pedidos: {
    codigo: string | null;
    estado: string;
    cliente: string | null;
    cantidad: number;
  }[];
}

// Valida un lote de líneas contra el stock de ventas actual (relee la BD).
// Si algo quedara negativo, devuelve los conflictos con los pedidos que ya
// reservaron esa talla (para mostrarlos en el modal).
export async function validarStockLineas(
  lineas: LineaStock[]
): Promise<{ conflictos: ConflictoStock[]; stockVentas: Record<string, number> }> {
  const supabase = getSupabase();
  const [stockVentas, gamarra] = await Promise.all([getStockVentasPorTalla(), idsGamarra()]);

  const necesitado: Record<string, number> = {};
  for (const l of lineas) {
    // Gamarra se vende sin stock en almacén, salvo las líneas que se alistan desde la sede.
    if (gamarra.has(l.producto_id) && l.gamarra_modo !== "alistar") continue;
    // Un entalle consume la talla STOCK: la unidad física que se toma y se
    // modifica a la talla vendida.
    const tallaReserva = l.talla_stock ?? l.talla_vendida;
    if (!tallaReserva) continue;
    const k = `${l.producto_id}|${tallaReserva}`;
    necesitado[k] = (necesitado[k] ?? 0) + Number(l.cantidad || 0);
  }

  const conflictos: ConflictoStock[] = [];
  for (const [k, requerido] of Object.entries(necesitado)) {
    const disponible = (stockVentas[k] ?? 0) - requerido;
    if (disponible >= 0) continue;

    const [productoId, tallaId] = k.split("|");
    const [{ data: producto }, { data: talla }, { data: pedidos }] = await Promise.all([
      supabase.from("productos").select("imei, nombre").eq("id", productoId).maybeSingle(),
      supabase.from("tallas").select("nombre").eq("id", tallaId).maybeSingle(),
      supabase
        .from("pedidos")
        .select("id, codigo, estado, clientes(nombre, apellido)")
        .not("estado", "in", "(borrador,cancelado,devuelto)"),
    ]);
    const ids = (pedidos ?? []).map((p: any) => p.id);
    const cantidades: Record<string, number> = {};
    if (ids.length > 0) {
      const { data: detalles } = await supabase
        .from("detalles_pedido")
        .select("pedido_id, cantidad")
        .eq("estado", "activo")
        .eq("producto_id", productoId)
        .eq("talla_stock", tallaId)
        .in("pedido_id", ids);
      for (const d of detalles ?? []) {
        cantidades[d.pedido_id] = (cantidades[d.pedido_id] ?? 0) + Number(d.cantidad);
      }
    }

    const reservantes = (pedidos ?? [])
      .filter((p: any) => cantidades[p.id])
      .map((p: any) => ({
        codigo: p.codigo,
        estado: p.estado,
        cliente: p.clientes
          ? `${p.clientes.nombre}${p.clientes.apellido ? " " + p.clientes.apellido : ""}`
          : null,
        cantidad: cantidades[p.id],
      }));

    conflictos.push({
      producto_id: productoId,
      talla_id: tallaId,
      producto_imei: producto?.imei ?? null,
      producto_nombre: producto?.nombre ?? null,
      talla_nombre: talla?.nombre ?? null,
      cantidad: requerido,
      disponible: stockVentas[k] ?? 0,
      pedidos: reservantes,
    });
  }

  return { conflictos, stockVentas };
}

// Unidades físicas en almacén (en_almacen) por línea Gamarra, para ayudar a decidir si se
// alista desde almacén o se envía directo desde Gamarra. Devuelve detalle_id → cantidad.
export async function stockAlmacenPorLinea(
  lineas: { id: string; producto_id: string; talla_stock: string | null; talla_vendida: string | null }[]
): Promise<Record<string, number>> {
  const resultado: Record<string, number> = {};
  if (lineas.length === 0) return resultado;
  const { data } = await getSupabase()
    .from("productos_unicos")
    .select("producto_id, talla_id")
    .eq("estado", "en_almacen")
    .in("producto_id", [...new Set(lineas.map((l) => l.producto_id))]);
  const conteo: Record<string, number> = {};
  for (const u of data ?? []) {
    const k = `${(u as any).producto_id}|${(u as any).talla_id}`;
    conteo[k] = (conteo[k] ?? 0) + 1;
  }
  for (const l of lineas) {
    const talla = l.talla_stock ?? l.talla_vendida;
    resultado[l.id] = talla ? conteo[`${l.producto_id}|${talla}`] ?? 0 : 0;
  }
  return resultado;
}

// Elimina (oculta) un producto: estado "eliminado" + historial + bitácora. Lo usan la
// eliminación directa de admin/controller y la aprobación de una solicitud.
export async function eliminarProducto(
  user: SessionUser,
  id: string
): Promise<{ ok: true } | { ok: false; error: string; status: number }> {
  const supabase = getSupabase();
  const { data: actual } = await supabase.from("productos").select("*").eq("id", id).maybeSingle();
  if (!actual) return { ok: false, error: "Producto no encontrado", status: 404 };
  if (actual.estado === "eliminado") return { ok: false, error: "El producto ya fue eliminado", status: 400 };
  if (await tienePedidos(id)) {
    return { ok: false, error: "No se puede eliminar un producto que ya tiene pedidos realizados", status: 400 };
  }
  const { data: producto, error } = await supabase
    .from("productos")
    .update({ estado: "eliminado", actualizado_por: user.id })
    .eq("id", id)
    .select()
    .single();
  if (error || !producto) return { ok: false, error: "No se pudo eliminar el producto", status: 500 };

  await registrarHistorialProducto({
    producto_id: producto.id,
    persona_id: user.id,
    tipo_evento: "eliminacion",
    campos_editados: ["imei", "nombre", "tipo_talla", "imagen", "precio_referencial"],
    imei: producto.imei,
    nombre: producto.nombre,
    tipo_talla: producto.tipo_talla,
    foto_url: producto.foto_url,
    precio_referencial: producto.precio_referencial,
  });
  await registrarAuditoria({
    user,
    entidad: "producto",
    entidad_id: producto.id,
    entidad_ref: producto.imei,
    accion: "eliminar",
    nota: `Eliminó el IMEI ${producto.imei} (${producto.nombre})`,
  });
  return { ok: true };
}

import { NextRequest } from "next/server";
import { getSupabase } from "@/lib/supabase";
import { esRetrasado, obtenerFechaHoyLima } from "@/lib/retraso";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// GET /api/reporte[?fecha=YYYY-MM-DD]
// Un solo JSON de SOLO LECTURA con lo ocurrido en un día (hora de Lima) y el estado actual de
// lo pendiente: pedidos, viajes atrasados, stock, productos, pagos y bitácora.
// Pensado para que un Claude programado lo lea y lo explique.
// Público (sin clave) por decisión del usuario: por eso NO devuelve datos de clientas
// (nombres, teléfonos, direcciones, DNI). Límite: 10 solicitudes por hora en total
// (en memoria de la instancia: best-effort en serverless).

const MAX_POR_HORA = 10;
const intentos: number[] = [];

function excedeLimite(): boolean {
  const ahora = Date.now();
  while (intentos.length && ahora - intentos[0] >= 3600_000) intentos.shift();
  if (intentos.length >= MAX_POR_HORA) return true;
  intentos.push(ahora);
  return false;
}

function sumarDias(fecha: string, n: number): string {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const diaLima = (iso: string) => new Date(Date.parse(iso) - 5 * 3600_000).toISOString().slice(0, 10);
const horaLima = (iso: string) => new Date(Date.parse(iso) - 5 * 3600_000).toISOString().slice(11, 16);

function contar<T>(items: T[], clave: (x: T) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const it of items) out[clave(it)] = (out[clave(it)] ?? 0) + 1;
  return out;
}

type Persona = { nombre: string; apellido: string | null } | null;
const nombre = (u: Persona | undefined) => (u ? `${u.nombre}${u.apellido ? ` ${u.apellido}` : ""}` : null);

type PedidoViaje = { codigo: string; estado: string; fecha_entrega: string | null; vendedora: Persona } | null;
type ViajeFila = { codigo: string; tipo: string; estado: string; fecha: string; pedidos: PedidoViaje };
type PedidoFila = {
  codigo: string;
  estado: string;
  fecha_entrega: string | null;
  monto_total: number;
  vendedora: Persona;
  viajes: { codigo: string; tipo: string; estado: string; fecha: string }[];
  pagos: { monto: number }[];
};
type UnidadFila = {
  estado: string;
  productos: { imei: string; nombre: string } | null;
  tallas: { nombre: string } | null;
};

export async function GET(request: NextRequest) {
  if (excedeLimite()) {
    return Response.json(
      { error: "Demasiadas solicitudes (máximo 10 por hora). Intenta más tarde." },
      { status: 429, headers: { "Retry-After": "3600", "Cache-Control": "no-store" } }
    );
  }

  const hoy = await obtenerFechaHoyLima();
  const p = request.nextUrl.searchParams.get("fecha");
  const fecha = p && /^\d{4}-\d{2}-\d{2}$/.test(p) ? p : hoy;
  const desde = `${fecha}T00:00:00-05:00`;
  const hasta = `${sumarDias(fecha, 1)}T00:00:00-05:00`;
  const desde7 = `${sumarDias(fecha, -6)}T00:00:00-05:00`;
  const manana = sumarDias(fecha, 1);

  const sb = getSupabase();
  const avisos: string[] = [];
  const ver = <T,>(r: { data: T | null; error: { message: string } | null }, et: string): T | null => {
    if (r.error) avisos.push(`${et}: ${r.error.message}`);
    return r.data;
  };

  // Todas las unidades (PostgREST corta en 1000 filas por petición).
  const leerUnidades = async () => {
    const out: UnidadFila[] = [];
    for (let i = 0; i < 30; i++) {
      const r = await sb
        .from("productos_unicos")
        .select("estado, productos(imei, nombre), tallas!productos_unicos_talla_id_fkey(nombre)")
        .order("id")
        .range(i * 1000, i * 1000 + 999);
      if (r.error) {
        avisos.push(`unidades: ${r.error.message}`);
        break;
      }
      out.push(...((r.data ?? []) as unknown as UnidadFila[]));
      if ((r.data ?? []).length < 1000) break;
    }
    return out;
  };

  const [
    pedidosSemana,
    confirmadosDia,
    histPedidos,
    viajesAbiertos,
    pedidosAbiertos,
    unidadesTodas,
    unidadesNuevas,
    productosNuevos,
    movimientos,
    eventosUnidades,
    pagosDia,
    auditoriaDia,
  ] = await Promise.all([
    sb.from("pedidos").select("estado, creado_el, monto_total, oculto").gte("creado_el", desde7).lt("creado_el", hasta).limit(1000),
    sb.from("pedidos").select("codigo", { count: "exact", head: true }).gte("confirmado_el", desde).lt("confirmado_el", hasta),
    sb.from("historial_pedidos").select("estado_nuevo").gte("fecha", desde).lt("fecha", hasta).limit(1000),
    sb
      .from("viajes")
      .select("codigo, tipo, estado, fecha, pedidos(codigo, estado, fecha_entrega, vendedora:usuarios!pedidos_vendedora_1_id_fkey(nombre, apellido))")
      .in("estado", ["programado", "alistado", "enviado"])
      .limit(1000),
    sb
      .from("pedidos")
      .select(
        "codigo, estado, fecha_entrega, monto_total, vendedora:usuarios!pedidos_vendedora_1_id_fkey(nombre, apellido), viajes(codigo, tipo, estado, fecha), pagos(monto)"
      )
      .eq("oculto", false)
      .not("estado", "in", "(borrador,cancelado,devuelto,cerrado)")
      .order("creado_el")
      .limit(1000),
    leerUnidades(),
    sb
      .from("productos_unicos")
      .select("productos(imei, nombre)")
      .gte("fecha_ingreso", desde)
      .lt("fecha_ingreso", hasta)
      .limit(1000),
    sb.from("productos").select("imei, nombre").gte("creado_el", desde).lt("creado_el", hasta).limit(500),
    sb.from("movimientos_stock").select("tipo, cantidad").gte("fecha", desde).lt("fecha", hasta).limit(1000),
    sb.from("historial_producto_unicos").select("evento").gte("fecha", desde).lt("fecha", hasta).limit(1000),
    sb.from("pagos").select("monto, metodo_pago").gte("fecha", desde).lt("fecha", hasta).limit(1000),
    sb
      .from("auditoria")
      .select("fecha, rol, entidad, entidad_ref, accion, campo, valor_anterior, valor_nuevo, nota, usuarios(nombre, apellido)")
      .gte("fecha", desde)
      .lt("fecha", hasta)
      .order("fecha")
      .limit(300),
  ]);

  // ---- Pedidos del día y de la semana ----
  const semana = ((ver(pedidosSemana, "pedidos") ?? []) as { estado: string; creado_el: string; monto_total: number; oculto: boolean }[]).filter(
    (x) => !x.oculto
  );
  const porDia: Record<string, number> = {};
  for (let i = 6; i >= 0; i--) porDia[sumarDias(fecha, -i)] = 0;
  for (const x of semana) {
    const d = diaLima(x.creado_el);
    if (d in porDia) porDia[d] += 1;
  }
  const delDia = semana.filter((x) => diaLima(x.creado_el) === fecha);

  // ---- Viajes atrasados ----
  const viajes = ((ver(viajesAbiertos, "viajes") ?? []) as unknown as ViajeFila[]).filter(
    (v) => v.pedidos && !["cancelado", "devuelto"].includes(v.pedidos.estado)
  );
  const ficha = (v: ViajeFila) => ({
    viaje: v.codigo,
    tipo: v.tipo,
    fecha_programada: v.fecha,
    dias_de_retraso: Math.round((Date.parse(`${fecha}T00:00:00Z`) - Date.parse(`${v.fecha}T00:00:00Z`)) / 86400000),
    pedido: v.pedidos?.codigo ?? null,
    pedido_estado: v.pedidos?.estado ?? null,
    vendedora: nombre(v.pedidos?.vendedora),
  });
  const vencidos = viajes.filter((v) => v.fecha < fecha);
  const sinAlistar = vencidos.filter((v) => v.estado === "programado").map(ficha);
  const alistadosSinEnviar = vencidos.filter((v) => v.estado === "alistado").map(ficha);
  const enviadosSinTerminar = vencidos.filter((v) => v.estado === "enviado").map(ficha);

  // ---- Pedidos abiertos y saldo ----
  const abiertos = ((ver(pedidosAbiertos, "pedidos abiertos") ?? []) as unknown as PedidoFila[]).map((x) => {
    const pagado = x.pagos.reduce((s, y) => s + Number(y.monto), 0);
    const activos = x.viajes.filter((v) => v.estado !== "cancelado");
    return {
      pedido: x.codigo,
      estado: x.estado,
      vendedora: nombre(x.vendedora),
      fecha_entrega: x.fecha_entrega,
      monto_total: Number(x.monto_total),
      pagado,
      saldo_pendiente: Math.max(0, Number(x.monto_total) - pagado),
      retrasado: activos.some((v) => esRetrasado(v.estado, v.fecha, fecha)),
      viajes: activos.map((v) => `${v.codigo} ${v.tipo} ${v.estado} ${v.fecha}`),
    };
  });

  // ---- Stock ----
  const porProducto = new Map<string, { imei: string; nombre: string; en_almacen_por_talla: Record<string, number>; total_en_almacen: number; reservadas: number; en_viaje: number }>();
  for (const u of unidadesTodas) {
    const imei = u.productos?.imei ?? "?";
    let pr = porProducto.get(imei);
    if (!pr) {
      pr = { imei, nombre: u.productos?.nombre ?? "", en_almacen_por_talla: {}, total_en_almacen: 0, reservadas: 0, en_viaje: 0 };
      porProducto.set(imei, pr);
    }
    if (u.estado === "en_almacen") {
      const t = u.tallas?.nombre ?? "?";
      pr.en_almacen_por_talla[t] = (pr.en_almacen_por_talla[t] ?? 0) + 1;
      pr.total_en_almacen += 1;
    } else if (u.estado === "almacen_espera") pr.reservadas += 1;
    else if (u.estado === "en_viaje") pr.en_viaje += 1;
  }
  const stock = [...porProducto.values()].sort((a, b) => a.imei.localeCompare(b.imei));

  const nuevas = (ver(unidadesNuevas, "unidades nuevas") ?? []) as unknown as { productos: { imei: string; nombre: string } | null }[];
  const movs: Record<string, number> = {};
  for (const m of (ver(movimientos, "movimientos") ?? []) as { tipo: string; cantidad: number }[]) {
    movs[m.tipo] = (movs[m.tipo] ?? 0) + m.cantidad;
  }
  const pagos = (ver(pagosDia, "pagos") ?? []) as { monto: number; metodo_pago: string }[];
  const bitacora = (ver(auditoriaDia, "auditoria") ?? []) as unknown as {
    fecha: string;
    rol: string | null;
    entidad: string;
    entidad_ref: string | null;
    accion: string;
    campo: string | null;
    valor_anterior: unknown;
    valor_nuevo: unknown;
    nota: string | null;
    usuarios: Persona;
  }[];

  return Response.json(
    {
      fecha_reporte: fecha,
      hoy_lima: hoy,
      zona_horaria: "America/Lima (UTC-5)",
      pedidos_del_dia: {
        agendados: delDia.length,
        confirmados: confirmadosDia.count ?? 0,
        agendados_por_dia_ultimos_7: porDia,
        agendados_por_estado_actual: contar(delDia, (x) => x.estado),
        monto_agendado: delDia.reduce((s, x) => s + Number(x.monto_total || 0), 0),
        cambios_de_estado: contar((ver(histPedidos, "historial_pedidos") ?? []) as { estado_nuevo: string }[], (h) => h.estado_nuevo),
      },
      viajes_atrasados: {
        vencidos_sin_alistar: { cantidad: sinAlistar.length, detalle: sinAlistar },
        vencidos_alistados_sin_enviar: { cantidad: alistadosSinEnviar.length, detalle: alistadosSinEnviar },
        enviados_pasada_su_fecha_sin_terminar: { cantidad: enviadosSinTerminar.length, detalle: enviadosSinTerminar },
        programados_para_hoy: viajes.filter((v) => v.fecha === fecha).length,
        programados_para_manana: viajes.filter((v) => v.fecha === manana).length,
      },
      pedidos_abiertos: {
        total: abiertos.length,
        por_estado: contar(abiertos, (x) => x.estado),
        retrasados: abiertos.filter((x) => x.retrasado).length,
        con_saldo_pendiente: abiertos.filter((x) => x.saldo_pendiente > 0).length,
        saldo_pendiente_total: abiertos.reduce((s, x) => s + x.saldo_pendiente, 0),
        nota_saldo: "saldo = monto_total - pagos registrados (no distingue si monto_total incluye el envío)",
        detalle: abiertos,
      },
      stock: {
        unidades_nuevas_del_dia: nuevas.length,
        unidades_nuevas_por_producto: contar(nuevas, (u) => `${u.productos?.imei ?? "?"} ${u.productos?.nombre ?? ""}`.trim()),
        kardex_del_dia: movs,
        eventos_de_unidades_del_dia: contar((ver(eventosUnidades, "historial_unidades") ?? []) as { evento: string }[], (h) => h.evento),
        unidades_por_estado_ahora: contar(unidadesTodas, (u) => u.estado),
        productos_sin_stock_en_almacen: stock.filter((x) => x.total_en_almacen === 0).map((x) => `${x.imei} ${x.nombre}`),
        stock_bajo_1_o_2: stock.filter((x) => x.total_en_almacen > 0 && x.total_en_almacen <= 2).map((x) => ({ imei: x.imei, nombre: x.nombre, en_almacen: x.total_en_almacen })),
        por_producto: stock,
      },
      productos_nuevos_del_dia: ((ver(productosNuevos, "productos") ?? []) as { imei: string; nombre: string }[]),
      pagos_del_dia: {
        cantidad: pagos.length,
        total: pagos.reduce((s, x) => s + Number(x.monto), 0),
        por_metodo: contar(pagos, (x) => x.metodo_pago),
      },
      bitacora_del_dia: {
        total_mostrado: bitacora.length,
        truncado_a_300: bitacora.length >= 300,
        por_persona: contar(bitacora, (b) => nombre(b.usuarios) ?? "sistema"),
        por_entidad: contar(bitacora, (b) => b.entidad),
        movimientos: bitacora.map((b) => ({
          hora_lima: horaLima(b.fecha),
          persona: nombre(b.usuarios),
          rol: b.rol,
          entidad: b.entidad,
          ref: b.entidad_ref,
          accion: b.accion,
          campo: b.campo,
          antes: b.valor_anterior,
          despues: b.valor_nuevo,
          nota: b.nota,
        })),
      },
      avisos: avisos.length ? avisos : undefined,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
}

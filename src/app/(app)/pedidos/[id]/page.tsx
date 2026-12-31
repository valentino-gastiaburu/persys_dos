"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { api, apiConfirmando } from "@/lib/api";
import { Button, Input, Select, Badge, Modal, Spinner, ErrorBanner, Textarea } from "@/components/ui";
import MiniFoto from "@/components/MiniFoto";
import ProductoCombobox from "@/components/ProductoCombobox";
import OrigenGamarra, { confirmarPedirAGamarra, type ModoGamarra } from "@/components/OrigenGamarra";
import { textoDisp } from "@/lib/tallasUi";

const ESTADO_BADGE: Record<string, string> = {
  borrador: "slate",
  solicitado: "amber",
  confirmado: "blue",
  alistado: "purple",
  enviado: "greenLight",
  entregado: "greenStrong",
  esperando_devolucion: "red",
  esperando_cambio: "purple",
  cerrado: "slate",
  cancelado: "red",
  devuelto: "amber",
};

const ESTADO_LABEL: Record<string, string> = {
  borrador: "Borrador",
  solicitado: "Solicitado",
  confirmado: "Confirmado",
  alistado: "Alistado",
  enviado: "Enviado",
  entregado: "Entregado",
  esperando_devolucion: "Esperando devolución",
  esperando_cambio: "Esperando cambio",
  cerrado: "Cerrado",
  cancelado: "Cancelado",
  devuelto: "Devuelto",
};

const VIAJE_ESTADO_LABEL: Record<string, string> = {
  programado: "Programado",
  alistado: "Alistado",
  enviado: "Enviado",
  terminado: "Terminado",
  cancelado: "Cancelado",
};

type Pedido = {
  id: string;
  codigo: string;
  estado: string;
  vendedora_1_id: string | null;
  vendedora_contribuyente_id: string | null;
  vendedora_contribuyente_2_id: string | null;
  agendadora_id: string | null;
  vendedora: { id: string; nombre: string } | null;
  contribuyente: { id: string; nombre: string } | null;
  contribuyente2: { id: string; nombre: string } | null;
  agendadora: { id: string; nombre: string } | null;
  cliente_id: string | null;
  fecha_entrega: string | null;
  tipo_pedido: string | null;
  metodo_entrega: string | null;
  empresa_envio: string | null;
  direccion_entrega: string | null;
  ciudad: string | null;
  canal_venta: string | null;
  costo_envio: number;
  metodo_pago: string | null;
  partes_a_pagar: number;
  monto_primer_pago: number | null;
  fecha_siguiente_pago: string | null;
  observaciones: string | null;
  monto_total: number;
  resumen_productos: string | null;
  regalo: string | null;
  clientes: { nombre: string; apellido: string | null; telefono: string; direccion: string | null } | null;
};
type Detalle = {
  id: string;
  producto_id: string;
  talla: string | null;
  talla_stock: string | null;
  talla_stock_nombre: string | null;
  talla_vendida: string | null;
  talla_vendida_nombre: string | null;
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
  imei: string;
  foto_url?: string | null;
  producto_nombre: string;
  entalle: boolean;
  genero?: string | null;
  es_extra_motorizado: boolean;
  es_gamarra?: boolean;
  gamarra_modo?: ModoGamarra | null;
};

type ProductoOpc = { id: string; imei: string; nombre: string; es_dropship?: boolean };
type TallaOpc = { id: string; nombre: string; cantidad_ventas: number; stock_sede?: number };

type Pago = {
  id: string;
  monto: number | null;
  metodo_pago: string | null;
  tipo: string;
  fecha: string;
  estado: string;
  fecha_pactada: string | null;
  fecha_pagada: string | null;
  comprobante: string | null;
  revisado?: boolean;
  revisado_por?: string | null;
  revisado_el?: string | null;
};
type ViajeLinea = {
  id: string;
  foto_url?: string | null;
  imei: string;
  producto_id: string;
  producto_nombre: string;
  talla_stock: string | null;
  talla_stock_nombre: string | null;
  talla_vendida: string | null;
  talla_vendida_nombre: string | null;
  cantidad: number;
  precio_unitario: number;
  subtotal: number;
  entalle: boolean;
  es_extra_motorizado: boolean;
  estado: string;
  devolucion: boolean;
  genero: string | null;
  devolucion_de: string | null;
  pendiente_retorno?: boolean;
  vpu_count?: number;
  vpu_codigos?: string[];
  vpu_pendientes?: number;
  es_gamarra?: boolean;
  gamarra_modo?: "directo" | "alistar" | null;
  gamarra_modo_efectivo?: "directo" | "alistar" | null;
};
type Viaje = {
  id: string;
  codigo: string;
  tipo: string;
  motivo_recojo: string | null;
  estado: string;
  retrasado?: boolean;
  recibidas?: number;
  sin_registrar?: number;
  solo_directo?: boolean; // todo sale directo desde Gamarra: se envía desde aquí
  fecha: string | null;
  fecha_devolucion: string | null;
  direccion: string | null;
  observaciones: string | null;
  costo_envio: number;
  total: number;
  creado_el: string | null;
  lineas: ViajeLinea[];
};

export default function PedidoDetallePage() {
  const params = useParams<{ id: string }>();
  const id = params.id;

  const [pedido, setPedido] = useState<Pedido | null>(null);
  const [detalles, setDetalles] = useState<Detalle[]>([]);
  const [pagos, setPagos] = useState<Pago[]>([]);
  const [viajes, setViajes] = useState<Viaje[]>([]);
  const [totalPagado, setTotalPagado] = useState(0);
  const [deuda, setDeuda] = useState(0);
  const [saldoAFavor, setSaldoAFavor] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [rol, setRol] = useState<string | null>(null);
  const [showPago, setShowPago] = useState(false);
  const [showNuevaDeuda, setShowNuevaDeuda] = useState(false);
  const [editarCobro, setEditarCobro] = useState<Pago | null>(null);
  const [showEditarPedido, setShowEditarPedido] = useState(false);
  const [showEditarProductos, setShowEditarProductos] = useState(false);
  const [showNuevoViajeEntrega, setShowNuevoViajeEntrega] = useState(false);
  const [showViajeRegreso, setShowViajeRegreso] = useState(false);
  const [editarViaje, setEditarViaje] = useState<Viaje | null>(null);
  const [cancelarViajeId, setCancelarViajeId] = useState<string | null>(null);
  const [inconsistencias, setInconsistencias] = useState<any[]>([]);
  const [confirmando, setConfirmando] = useState(false);
  const [cambiandoEstado, setCambiandoEstado] = useState(false);

  useEffect(() => {
    api<{ user: { rol: string } }>("/api/auth/me").then(({ data }) => {
      setRol(data?.user?.rol ?? null);
    });
  }, []);

  const cargar = useCallback(async () => {
    const { data, error } = await api<{
      pedido: Pedido;
      detalles: Detalle[];
      pagos: Pago[];
      viajes: Viaje[];
      total_pagado: number;
      deuda: number;
      saldo_a_favor: number;
    }>(`/api/pedidos/${id}`);
    if (error) setError(error);
    else {
      setPedido(data?.pedido ?? null);
      setDetalles(data?.detalles ?? []);
      setPagos(data?.pagos ?? []);
      setViajes(data?.viajes ?? []);
      setTotalPagado(data?.total_pagado ?? 0);
      setDeuda(data?.deuda ?? 0);
      setSaldoAFavor(data?.saldo_a_favor ?? 0);

      const viajeIds = (data?.viajes ?? []).map((v: any) => v.id);
      if (viajeIds.length > 0) {
        const { data: incData } = await api<{ inconsistencias: any[] }>("/api/inconsistencias?limit=200");
        const viajeIdsSet = new Set(viajeIds);
        setInconsistencias(
          (incData?.inconsistencias ?? []).filter(
            (i: any) => viajeIdsSet.has(i.entidad_id) && !i.resuelto
          )
        );
      } else {
        setInconsistencias([]);
      }
    }
    setLoading(false);
  }, [id]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  async function borrarCobro(cobro: Pago) {
    if (!window.confirm("¿Eliminar este cobro pendiente?")) return;
    setError(null);
    const { error } = await api(`/api/pedidos/${id}/pagos/${cobro.id}`, { method: "DELETE" });
    if (error) setError(error);
    else cargar();
  }

  if (loading) return <Spinner />;
  if (!pedido) return <ErrorBanner message={error ?? "Pedido no encontrado"} />;

  // Monto visual de cada deuda: lo que falta pagar repartido entre los cobros
  // pendientes. Es derivado en memoria (se ajusta solo al crear/borrar/cobrar).
  const pendientes = pagos.filter((p) => p.estado === "pendiente");
  const montoPorCobro = pendientes.length > 0 && deuda > 0 ? deuda / pendientes.length : 0;
  const totalPendienteRetiro = viajes
    .filter((v) => v.estado !== "cancelado" && v.estado !== "terminado" && v.estado !== "enviado")
    .flatMap((v) => v.lineas)
    .reduce((sum, l) => {
      const vpuCount = l.vpu_count ?? 0;
      return sum + Math.max(0, vpuCount - l.cantidad);
    }, 0);
  const hayPendientesRetiro = totalPendienteRetiro > 0;

  // Estado visual derivado "Retrasado" (nunca persistido): algún viaje del
  // pedido no se envió y su fecha programada ya pasó.
  const viajesRetrasados = viajes.filter((v) => v.retrasado);
  const pedidoRetraso = viajesRetrasados.reduce<{ entrega: boolean; recojo: boolean }>(
    (acc, v) => {
      if (v.tipo === "recojo") acc.recojo = true;
      else acc.entrega = true;
      return acc;
    },
    { entrega: false, recojo: false }
  );
  const pedidoRetrasado = pedidoRetraso.entrega || pedidoRetraso.recojo;
  // Las reglas las decide el servidor (src/lib/cancelar.ts); aquí solo se esconden los botones
  // que no aplican. Si ya salió de almacén, solo admin/controller puede cancelar.
  const jefe = rol === "controller" || rol === "admin";
  const yaSalio = viajes.some(
    (v) => v.estado !== "cancelado" && (v.tipo === "recojo" || ["enviado", "terminado"].includes(v.estado))
  );
  // Con algo ya entregado (o en regreso) no se cancela el pedido entero: se devuelve.
  const tieneEntregado = viajes.some((v) =>
    v.tipo === "recojo" ? !["cancelado", "terminado"].includes(v.estado) : v.estado === "terminado"
  );
  const vende = rol != null && ["vendedora", "agendadora", "controller", "admin"].includes(rol);
  const puedeCancelar =
    vende &&
    !["cancelado", "cerrado"].includes(pedido.estado) &&
    (pedido.estado === "devuelto" ? jefe : !tieneEntregado && (!yaSalio || jefe));
  const porQueNoSeCancela =
    puedeCancelar || ["entregado", "cerrado"].includes(pedido.estado) // entregado: ya lo explica cada viaje
      ? null
      : pedido.estado === "cancelado"
        ? "Este pedido está cancelado, así que ya no se puede modificar. Si la clienta vuelve a querer los productos, registra un pedido nuevo."
        : pedido.estado === "devuelto" || !tieneEntregado
          ? "Este pedido ya salió de almacén, así que solo un admin o controller puede cancelarlo. Si la clienta ya no lo quiere, pídele a uno de ellos que lo cancele."
          : 'Ya salieron productos de este pedido, así que no se puede cancelar completo. Si la clienta va a devolver alguno, crea un viaje de regreso. Si hay un viaje que todavía no sale de almacén, puedes cancelar solo ese viaje.';
  const puedeVolverSolicitado = vende && ["confirmado", "alistado"].includes(pedido.estado) && !yaSalio;
  const tuvoViajes = viajes.length > 0;
  const todosViajesCancelados = tuvoViajes && viajes.every((v) => v.estado === "cancelado");
  const puedeEditar = (!tuvoViajes || todosViajesCancelados) && ["borrador", "solicitado", "confirmado", "alistado"].includes(pedido.estado);
  const puedeCrearViajes =
    rol != null && ["vendedora", "agendadora", "controller", "admin"].includes(rol);
  const gestionarViajes = !puedeEditar && tuvoViajes && !todosViajesCancelados && puedeCrearViajes;

  const hayEntregaPendiente = viajes.some((v) => v.tipo === "entrega" && ["programado", "alistado"].includes(v.estado));

  // Viajes ordenados por creado_el descendente (más recientes primero)
  const viajesActivos = viajes
    .filter((v) => v.estado !== "cancelado")
    .sort((a, b) => (b.creado_el ?? "").localeCompare(a.creado_el ?? ""));
  const viajesCancelados = viajes
    .filter((v) => v.estado === "cancelado")
    .sort((a, b) => (b.creado_el ?? "").localeCompare(a.creado_el ?? ""));

  // Detalles que ya fueron enviados al cliente (en viaje de entrega enviado/terminado).
  // Solo estos son elegibles para devolución/cambio.
  const detallesEnviados = (() => {
    const enviados = new Set<string>();
    for (const v of viajes) {
      if (v.tipo !== "entrega") continue;
      if (v.estado !== "enviado" && v.estado !== "terminado") continue;
      for (const l of v.lineas) {
        if (l.estado !== "oculto" && l.estado !== "devuelto") {
          enviados.add(l.id);
        }
      }
    }
    return detalles.filter((d) => enviados.has(d.id));
  })();

  // Estado final de los productos del pedido: lo que sigue en el pedido (activo)
  // más lo que está en devolución. Las líneas ocultas se omiten porque son el
  // espejo "original" de un producto devuelto por completo (ya aparece la línea
  // del viaje de regreso); el historial del viaje de ida se ve en los viajes.
  const lineasFinales = viajes
    .filter((v) => v.estado !== "cancelado")
    .flatMap((v) =>
      v.lineas.map((l) => ({
        ...l,
        viaje_codigo: v.codigo,
        viaje_tipo: v.tipo,
        viaje_estado: v.estado,
      }))
    )
    .filter((l) => l.estado !== "oculto");

  // Separar las líneas del pedido final de las correcciones y devoluciones.
  // - lineasDevolver: devolución (recojo) aún pendiente de completar. Las ya
  //   devueltas (historial) no se muestran aquí; se ven en las tarjetas de viaje.
  // - lineasCorregir: cosas que quedaron físicamente en un viaje pero NO son
  //   del pedido del cliente (residuo de una edición) y deben regresar al stock.
  // - lineasPedido: lo que el cliente pidió al final (viajes de entrega normales).
  // Una línea de devolución se considera PENDIENTE solo si su recojo aún tiene
  // VPUs pendientes (vpu_pendientes > 0). Si la devolución ya se completó
  // (todos los VPU devueltos), desaparece del pedido final: queda como historial.
  const lineasDevolver = lineasFinales.filter(
    (l) => l.devolucion && l.estado === "pendiente_devolucion" && (l.vpu_pendientes ?? 0) > 0
  );
  const lineasCorregir = lineasFinales.filter(
    (l) => l.pendiente_retorno || (l.es_extra_motorizado && !l.devolucion)
  );
  const corregirIds = new Set(lineasCorregir.map((l) => l.id));
  const devolverIds = new Set(lineasDevolver.map((l) => l.id));
  // Una devolución completada (su recojo ya no tiene VPU pendientes) es historial:
  // no debe aparecer en el pedido final como producto.
  const devolucionCompletadaIds = new Set(
    lineasFinales
      .filter((l) => l.devolucion && l.estado === "pendiente_devolucion" && (l.vpu_pendientes ?? 0) === 0)
      .map((l) => l.id)
  );
  const lineasPedido = lineasFinales.filter(
    (l) =>
      !corregirIds.has(l.id) &&
      !devolverIds.has(l.id) &&
      !devolucionCompletadaIds.has(l.id)
  );

  const subtotalDevolver = lineasDevolver.reduce((s, l) => s + Number(l.subtotal ?? 0), 0);
  const subtotalCorregir = lineasCorregir.reduce((s, l) => s + Number(l.subtotal ?? 0), 0);
  const subtotalPedido = lineasPedido.reduce((s, l) => s + Number(l.subtotal ?? 0), 0);

  // Unidades pendientes de devolver por producto+talla. Sirve para distinguir si
  // el exceso de una línea del pedido ya está encaminado a devolver (recojo) o si
  // es un exceso real de alistado que almacén debe corregir.
  const devolucionPorProducto = new Map<string, number>();
  for (const d of lineasDevolver) {
    const key = `${d.producto_id}|${d.talla_vendida ?? ""}`;
    devolucionPorProducto.set(key, (devolucionPorProducto.get(key) ?? 0) + Number(d.cantidad ?? 0));
  }

  async function confirmar() {
    setConfirmando(true);
    setError(null);
    const { error } = await api(`/api/pedidos/${id}/confirmar`, { method: "POST" });
    if (error) setError(error);
    else await cargar();
    setConfirmando(false);
  }

  async function marcarEntregado(viaje: Viaje) {
    if (!window.confirm(`¿Confirmas que la clienta ya recibió el viaje ${viaje.codigo}?`)) return;
    setError(null);
    const { error } = await api(`/api/viajes/${viaje.id}`, { method: "PATCH", body: JSON.stringify({ estado: "terminado" }) });
    if (error) setError(error);
    else await cargar();
  }

  async function enviarDirecto(viaje: Viaje) {
    if (!window.confirm(`¿Confirmas que el viaje ${viaje.codigo} ya salió desde Gamarra? Después ya no se podrán cambiar sus productos.`)) return;
    setError(null);
    const { error } = await api(`/api/viajes/${viaje.id}`, { method: "PATCH", body: JSON.stringify({ estado: "enviado" }) });
    if (error) setError(error);
    else await cargar();
  }

  async function cambiarEstado(nuevoEstado: string) {
    setCambiandoEstado(true);
    setError(null);
    const { error, desistio } = await apiConfirmando(`/api/pedidos/${id}/estado`, {
      method: "POST",
      body: { estado: nuevoEstado },
      pregunta: nuevoEstado === "cancelado" ? "¿Cancelar este pedido?" : '¿Regresar este pedido a "Solicitado"?',
      siempre: true,
    });
    if (error) setError(error);
    else if (!desistio) await cargar();
    setCambiandoEstado(false);
  }

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Link href="/pedidos" className="text-sm text-blue-600 hover:underline">
              ← Pedidos
            </Link>
            <span className="text-slate-300">/</span>
            <h1 className="text-2xl font-bold text-slate-800">{pedido.codigo}</h1>
            <Badge color={pedidoRetrasado ? "red" : ESTADO_BADGE[pedido.estado] ?? "slate"}>
              {pedidoRetrasado
                ? pedidoRetraso.entrega
                  ? "Entrega retrasada"
                  : "Recojo retrasado"
                : ESTADO_LABEL[pedido.estado] ?? pedido.estado}
            </Badge>
            {hayPendientesRetiro && (
              <span className="inline-block rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-700">
                Pendiente de retiro de productos ({totalPendienteRetiro} u.)
              </span>
            )}
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {pedido.clientes
              ? `${pedido.clientes.nombre} ${pedido.clientes.apellido ?? ""} · ${pedido.clientes.telefono}`
              : "Sin cliente"}
          </p>
        </div>
        {(rol === "controller" || rol === "admin") && (
          <div className="flex gap-2">
            <a
              href={`/bitacora?tab=pedidos&id=${id}`}
              className="inline-flex items-center rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-600 shadow-sm transition-colors hover:border-blue-500 hover:text-blue-700"
            >
              Ver historial
            </a>
          </div>
        )}
        {vende && ["borrador", "solicitado"].includes(pedido.estado) && (
          <div className="flex gap-2">
            <Button onClick={confirmar} disabled={confirmando || detalles.length === 0}>
              {confirmando ? "CONFIRMANDO..." : "Confirmar pedido"}
            </Button>
          </div>
        )}
        {puedeCancelar && (
          <div className="flex gap-2">
            {puedeVolverSolicitado && (
              <Button variant="secondary" onClick={() => cambiarEstado("solicitado")} disabled={cambiandoEstado}>
                {cambiandoEstado ? "PROCESANDO..." : "Regresar a 'Solicitado'"}
              </Button>
            )}
            <Button variant="danger" onClick={() => cambiarEstado("cancelado")} disabled={cambiandoEstado}>
              {cambiandoEstado ? "PROCESANDO..." : "Cancelar pedido"}
            </Button>
          </div>
        )}
      </div>
      <ErrorBanner message={error} />

      {vende && porQueNoSeCancela && (
        <p className="mb-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-600">{porQueNoSeCancela}</p>
      )}

      {puedeEditar && detalles.length === 0 && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700">
          <p>
            <strong>Este pedido no tiene productos.</strong> Agrégale uno o cancélalo.
            {totalPagado > 0 && ` La clienta ya pagó S/ ${totalPagado.toFixed(2)}: si lo cancelas, hay que devolvérselo o usarlo en otro pedido.`}
          </p>
          <div className="flex gap-2">
            <Button size="sm" variant="secondary" onClick={() => setShowEditarProductos(true)}>
              Agregar productos
            </Button>
            {puedeCancelar && (
              <Button size="sm" variant="danger" onClick={() => cambiarEstado("cancelado")} disabled={cambiandoEstado}>
                Cancelar pedido
              </Button>
            )}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <section className="overflow-hidden rounded-xl border border-slate-300 bg-white">
            <div className="flex items-center gap-2 border-b border-slate-200 bg-blue-50 px-5 py-3">
              <span className="h-2.5 w-2.5 rounded-full bg-blue-500" />
              <h2 className="flex-1 text-sm font-semibold text-slate-800">Productos</h2>
              {puedeEditar && (
                <Button size="sm" variant="secondary" onClick={() => setShowEditarProductos(true)}>
                  Editar productos
                </Button>
              )}
            </div>
            <div className="p-5">
              {(puedeEditar || pedido.estado === "cancelado") ? (
                detalles.length === 0 ? (
                  <p className="text-sm text-slate-400">Sin productos.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full border-collapse border border-slate-300 text-sm">
                      <thead>
                        <tr className="border-b border-slate-300 bg-slate-100 text-left text-xs uppercase tracking-wide text-slate-600">
                          <th className="border-r border-slate-200 px-3 py-2 font-bold">IMEI</th>
                          <th className="border-r border-slate-200 px-3 py-2 font-bold">Producto</th>
                          <th className="border-r border-slate-200 px-3 py-2 font-bold">Talla</th>
                          <th className="border-r border-slate-200 px-3 py-2 text-right font-bold">Cantidad</th>
                          <th className="px-3 py-2 text-right font-bold">Costo total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {detalles.map((d) => (
                          <tr key={d.id}>
                            <td className="border-r border-slate-200 px-3 py-2 font-mono text-xs text-slate-500">{d.imei}</td>
                            <td className="border-r border-slate-200 px-3 py-2 font-medium text-slate-800">
                              <div className="flex items-center gap-3">
                                <MiniFoto url={d.foto_url} nombre={d.producto_nombre} />
                                <div>
                                  {d.producto_nombre}
                                  {d.es_extra_motorizado ? " · +motorizado" : ""}
                                </div>
                              </div>
                            </td>
                            <td className="border-r border-slate-200 px-3 py-2 text-slate-600">
                              {d.entalle
                                ? `${d.talla_stock_nombre ?? "—"} → ${d.talla_vendida_nombre ?? "Sin talla"}`
                                : d.talla_vendida_nombre ?? "Sin talla"}
                            </td>
                            <td className="border-r border-slate-200 px-3 py-2 text-right">
                              <span className="text-slate-600">{d.cantidad}</span>
                              <span className="ml-1 whitespace-nowrap text-xs text-slate-400">x S/ {Number(d.precio_unitario).toFixed(2)}</span>
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-slate-800">
                              S/ {Number(d.subtotal).toFixed(2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )
              ) : lineasFinales.length === 0 ? (
                <p className="text-sm text-slate-400">Sin productos.</p>
              ) : (
                <div className="space-y-4">
                  {/* Lo que pidió el cliente */}
                  {lineasPedido.length > 0 && (
                  <div className="overflow-x-auto">
                    <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Productos del pedido
                    </p>
                    <table className="w-full border-collapse border border-slate-300 text-sm">
                      <thead>
                        <tr className="border-b border-slate-300 bg-slate-100 text-left text-xs uppercase tracking-wide text-slate-600">
                          <th className="border-r border-slate-200 px-3 py-2 font-bold">IMEI</th>
                          <th className="border-r border-slate-200 px-3 py-2 font-bold">Producto</th>
                          <th className="border-r border-slate-200 px-3 py-2 font-bold">Talla</th>
                          <th className="border-r border-slate-200 px-3 py-2 text-right font-bold">Cantidad</th>
                          <th className="border-r border-slate-200 px-3 py-2 font-bold">VPU</th>
                          <th className="border-r border-slate-200 px-3 py-2 font-bold">Estado</th>
                          <th className="px-3 py-2 text-right font-bold">Subtotal</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {lineasPedido.map((l) => {
                          const vpuCount = l.vpu_count ?? 0;
                          const exceso = Math.max(0, vpuCount - l.cantidad);
                          const porDevolver =
                            devolucionPorProducto.get(`${l.producto_id}|${l.talla_vendida ?? ""}`) ?? 0;
                          const esPorDevolver = exceso > 0 && porDevolver > 0;
                          return (
                            <tr key={l.id}>
                              <td className="border-r border-slate-200 px-3 py-2 font-mono text-xs text-slate-500">{l.imei}</td>
                              <td className="border-r border-slate-200 px-3 py-2 font-medium text-slate-800">
                                <div className="flex items-center gap-3">
                                  <MiniFoto url={l.foto_url} nombre={l.producto_nombre} />
                                  <div>
                                    {l.producto_nombre}
                                    {l.es_extra_motorizado ? " · +motorizado" : ""}
                                    {esPorDevolver ? (
                                      <span className="ml-2 inline-block rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">
                                        {porDevolver} por devolver
                                      </span>
                                    ) : exceso > 0 ? (
                                      <span className="ml-2 inline-block rounded bg-amber-100 px-1.5 py-0.5 text-[11px] font-semibold text-amber-700">
                                        Retirar {exceso} u. al stock
                                      </span>
                                    ) : null}
                                  </div>
                                </div>
                              </td>
                              <td className="border-r border-slate-200 px-3 py-2 text-slate-600">
                                {l.entalle
                                  ? `${l.talla_stock_nombre ?? "—"} → ${l.talla_vendida_nombre ?? "Sin talla"}`
                                  : l.talla_vendida_nombre ?? l.talla_stock_nombre ?? "Sin talla"}
                              </td>
                              <td className="border-r border-slate-200 px-3 py-2 text-right">
                                <span className="text-slate-600">{l.cantidad}</span>
                                <span className="ml-1 whitespace-nowrap text-xs text-slate-400">x S/ {Number(l.precio_unitario).toFixed(2)}</span>
                              </td>
                              <td className="border-r border-slate-200 px-3 py-2 font-mono text-[11px] leading-relaxed text-slate-500">
                                {(l.vpu_codigos ?? []).join("; ") || "—"}
                              </td>
                              <td className="border-r border-slate-200 px-3 py-2">
                                {l.viaje_estado === "terminado" ? (
                                  <Badge color="green">Entregado</Badge>
                                ) : l.viaje_estado === "enviado" ? (
                                  <Badge color="amber">Enviado</Badge>
                                ) : l.es_gamarra && l.gamarra_modo_efectivo === "directo" ? (
                                  // Gamarra que sale directo: no hay nada que alistar.
                                  <Badge color="cyan">Directo Gamarra</Badge>
                                ) : l.viaje_estado === "alistado" ? (
                                  <Badge color="blue">Alistado</Badge>
                                ) : l.es_gamarra && l.gamarra_modo_efectivo == null ? (
                                  <Badge color="amber">Falta elegir: Gamarra o almacén</Badge>
                                ) : (
                                  <Badge color="slate">Por alistar</Badge>
                                )}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-slate-800">
                                S/ {Number(l.subtotal).toFixed(2)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="border-t border-slate-300 bg-slate-50">
                          <td colSpan={6} className="px-3 py-2 text-right text-xs uppercase tracking-wide text-slate-500">
                            Subtotal del pedido
                          </td>
                          <td className="whitespace-nowrap px-3 py-2 text-right font-bold text-slate-800">
                            S/ {subtotalPedido.toFixed(2)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                  )}

                  {/* Por corregir: regresar al stock */}
                  {lineasCorregir.length > 0 && (
                    <div className="overflow-x-auto">
                      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-amber-600">
                        Por corregir · regresar al stock
                      </p>
                      <table className="w-full border-collapse border border-amber-300 text-sm">
                        <thead>
                          <tr className="border-b border-amber-300 bg-amber-50 text-left text-xs uppercase tracking-wide text-amber-700">
                            <th className="border-r border-amber-200 px-3 py-2 font-bold">IMEI</th>
                            <th className="border-r border-amber-200 px-3 py-2 font-bold">Producto</th>
                            <th className="border-r border-amber-200 px-3 py-2 font-bold">Talla</th>
                            <th className="border-r border-amber-200 px-3 py-2 text-right font-bold">Cantidad</th>
                            <th className="border-r border-amber-200 px-3 py-2 font-bold">VPU</th>
                            <th className="border-r border-amber-200 px-3 py-2 font-bold">Viaje</th>
                            <th className="px-3 py-2 text-right font-bold">Subtotal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-amber-100">
                          {lineasCorregir.map((l) => (
                            <tr key={l.id}>
                              <td className="border-r border-amber-200 px-3 py-2 font-mono text-xs text-slate-500">{l.imei}</td>
                              <td className="border-r border-amber-200 px-3 py-2 font-medium text-slate-800">
                                <div className="flex items-center gap-3">
                                  <MiniFoto url={l.foto_url} nombre={l.producto_nombre} />
                                  <div>
                                    {l.producto_nombre}
                                    {l.es_extra_motorizado ? " · +motorizado" : ""}
                                  </div>
                                </div>
                              </td>
                              <td className="border-r border-amber-200 px-3 py-2 text-slate-600">
                                {l.entalle
                                  ? `${l.talla_stock_nombre ?? "—"} → ${l.talla_vendida_nombre ?? "Sin talla"}`
                                  : l.talla_vendida_nombre ?? l.talla_stock_nombre ?? "Sin talla"}
                              </td>
                              <td className="border-r border-amber-200 px-3 py-2 text-right">
                                <span className="text-slate-600">{l.cantidad}</span>
                                <span className="ml-1 whitespace-nowrap text-xs text-slate-400">x S/ {Number(l.precio_unitario).toFixed(2)}</span>
                              </td>
                              <td className="border-r border-amber-200 px-3 py-2 font-mono text-[11px] leading-relaxed text-slate-500">
                                {(l.vpu_codigos ?? []).join("; ") || "—"}
                              </td>
                              <td className="border-r border-amber-200 px-3 py-2 text-xs text-slate-500">
                                {l.viaje_codigo} · {l.viaje_tipo}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-slate-800">
                                S/ {Number(l.subtotal).toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-amber-300 bg-amber-50">
                            <td colSpan={6} className="px-3 py-2 text-right text-xs uppercase tracking-wide text-amber-600">
                              Subtotal a regresar al stock
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right font-bold text-slate-800">
                              S/ {subtotalCorregir.toFixed(2)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}

                  {/* Por devolver */}
                  {lineasDevolver.length > 0 && (
                    <div className="overflow-x-auto">
                      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-red-600">
                        Por devolver
                      </p>
                      <table className="w-full border-collapse border border-red-300 text-sm">
                        <thead>
                          <tr className="border-b border-red-300 bg-red-50 text-left text-xs uppercase tracking-wide text-red-700">
                            <th className="border-r border-red-200 px-3 py-2 font-bold">IMEI</th>
                            <th className="border-r border-red-200 px-3 py-2 font-bold">Producto</th>
                            <th className="border-r border-red-200 px-3 py-2 font-bold">Talla</th>
                            <th className="border-r border-red-200 px-3 py-2 text-right font-bold">Cantidad</th>
                            <th className="border-r border-red-200 px-3 py-2 font-bold">VPU</th>
                            <th className="border-r border-red-200 px-3 py-2 font-bold">Viaje</th>
                            <th className="px-3 py-2 text-right font-bold">Subtotal</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-red-100">
                          {lineasDevolver.map((l) => (
                            <tr key={l.id}>
                              <td className="border-r border-red-200 px-3 py-2 font-mono text-xs text-slate-500">{l.imei}</td>
                              <td className="border-r border-red-200 px-3 py-2 font-medium text-slate-800">
                                <div className="flex items-center gap-3">
                                  <MiniFoto url={l.foto_url} nombre={l.producto_nombre} />
                                  <div>
                                    {l.producto_nombre}
                                    {l.es_extra_motorizado ? " · +motorizado" : ""}
                                  </div>
                                </div>
                              </td>
                              <td className="border-r border-red-200 px-3 py-2 text-slate-600">
                                {l.entalle
                                  ? `${l.talla_stock_nombre ?? "—"} → ${l.talla_vendida_nombre ?? "Sin talla"}`
                                  : l.talla_vendida_nombre ?? l.talla_stock_nombre ?? "Sin talla"}
                              </td>
                              <td className="border-r border-red-200 px-3 py-2 text-right">
                                <span className="text-slate-600">{l.cantidad}</span>
                                <span className="ml-1 whitespace-nowrap text-xs text-slate-400">x S/ {Number(l.precio_unitario).toFixed(2)}</span>
                              </td>
                              <td className="border-r border-red-200 px-3 py-2 font-mono text-[11px] leading-relaxed text-slate-500">
                                {(l.vpu_codigos ?? []).join("; ") || "—"}
                              </td>
                              <td className="border-r border-red-200 px-3 py-2 text-xs text-slate-500">
                                {l.viaje_codigo} · {l.viaje_tipo}
                              </td>
                              <td className="whitespace-nowrap px-3 py-2 text-right font-semibold text-slate-800">
                                S/ {Number(l.subtotal).toFixed(2)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                        <tfoot>
                          <tr className="border-t border-red-300 bg-red-50">
                            <td colSpan={6} className="px-3 py-2 text-right text-xs uppercase tracking-wide text-red-600">
                              Subtotal por devolver
                            </td>
                            <td className="whitespace-nowrap px-3 py-2 text-right font-bold text-slate-800">
                              S/ {subtotalDevolver.toFixed(2)}
                            </td>
                          </tr>
                        </tfoot>
                      </table>
                    </div>
                  )}
                </div>
              )}
              <div className="mt-4 flex justify-between border-t border-slate-300 pt-3 text-sm">
                <span className="text-slate-500">
                  Total {pedido.estado === "cancelado" ? "(incluye envío)" : !puedeEditar ? "(entregas)" : "(incluye envío)"}
                </span>
                <span className="font-bold text-slate-800">S/ {Number(pedido.monto_total).toFixed(2)}</span>
              </div>
            </div>
          </section>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <section className="overflow-hidden rounded-xl border border-slate-300 bg-white">
              <div className="flex items-center gap-2 border-b border-slate-200 bg-emerald-50 px-5 py-3">
                <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />
                <h2 className="text-sm font-semibold text-slate-800">Pagos</h2>
              </div>
              <div className="p-5">
                {pagos.length === 0 ? (
                  <p className="text-sm text-slate-400">Sin cobros registrados.</p>
                ) : (
                  <div className="space-y-3">
                    {pendientes.length > 0 && deuda > 0 && (
                      <div>
                        <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Deudas (por cobrar)</p>
                        <div className="space-y-1">
                          {pendientes.map((p) => (
                            <div key={p.id} className="flex items-center justify-between gap-2 py-1 text-sm">
                              <span className="min-w-0 text-slate-600">
                                Deuda del {p.fecha_pactada ?? "—"}
                                <span className="ml-1 font-medium text-slate-800">
                                  · S/ {montoPorCobro.toFixed(2)}
                                </span>
                              </span>
                              <div className="flex shrink-0 items-center gap-2">
                                <button
                                  className="text-xs text-blue-600 hover:underline"
                                  onClick={() => setEditarCobro(p)}
                                >
                                  Editar fecha
                                </button>
                                <button
                                  className="text-xs text-red-600 hover:underline"
                                  onClick={() => borrarCobro(p)}
                                >
                                  Borrar
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                    {pagos.some((p) => p.estado === "pagado") && (
                      <div>
                        <p className="mb-1 text-xs font-semibold uppercase text-slate-500">Cobros realizados</p>
                        <div className="space-y-1">
                          {pagos
                            .filter((p) => p.estado === "pagado")
                            .map((p) => (
                              <div key={p.id} className="flex items-center justify-between py-1 text-sm">
                                <span className="text-slate-600">
                                  {p.fecha_pagada ? new Date(p.fecha_pagada + "T12:00:00").toLocaleDateString("es-PE") : ""}
                                  {" · "}
                                  {p.metodo_pago ?? ""}
                                  {p.tipo === "primer_pago" ? " (primer pago)" : ""}
                                  {p.comprobante ? (
                                    <a
                                      href={p.comprobante}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="ml-2 text-xs text-blue-600 hover:underline"
                                    >
                                      comprobante
                                    </a>
                                  ) : null}
                                  {["admin", "controller"].includes(rol ?? "") && (
                                    <span
                                      className={`ml-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                        p.revisado ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-700"
                                      }`}
                                    >
                                      {p.revisado ? "Revisado" : "Por revisar"}
                                    </span>
                                  )}
                                </span>
                                <span className="font-medium text-emerald-700">
                                  S/ {Number(p.monto ?? 0).toFixed(2)}
                                </span>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
                <div className="mt-3 flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2 text-sm">
                  <span className="text-slate-600">Deuda pendiente</span>
                  {deuda > 0 ? (
                    <span className="font-bold text-red-600">S/ {deuda.toFixed(2)}</span>
                  ) : saldoAFavor > 0 || pedido.estado === "cancelado" ? (
                    <span className="font-bold text-slate-500">S/ 0.00</span>
                  ) : (
                    <span className="font-bold text-emerald-600">Pagado</span>
                  )}
                </div>
                {saldoAFavor > 0 && (
                  <div className="mt-2 flex items-center justify-between rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">
                    <span>Saldo a favor de la clienta (por devolver)</span>
                    <span className="whitespace-nowrap font-bold">S/ {saldoAFavor.toFixed(2)}</span>
                  </div>
                )}
                {deuda > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button className="flex-1" size="sm" onClick={() => setShowPago(true)}>
                    + Registrar pago
                  </Button>
                  <Button className="flex-1" size="sm" variant="secondary" onClick={() => setShowNuevaDeuda(true)}>
                    + Agregar deuda
                  </Button>
                </div>
                )}
              </div>
          </section>

          <section
            className={`overflow-hidden rounded-xl border border-slate-300 bg-white ${
              gestionarViajes ? "md:col-span-2" : ""
            }`}
          >
            <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-purple-50 px-5 py-3">
              <span className="h-2.5 w-2.5 rounded-full bg-purple-500" />
              <h2 className="flex-1 text-sm font-semibold text-slate-800">Viajes</h2>
              {gestionarViajes && (
                <>
                  {pedido.estado === "devuelto" ? null : hayEntregaPendiente ? (
                    <span className="text-xs text-slate-500">
                      Para agregar productos, edita el viaje de entrega pendiente
                    </span>
                  ) : (
                    <Button size="sm" variant="secondary" onClick={() => setShowNuevoViajeEntrega(true)}>
                      + Nuevo viaje de entrega
                    </Button>
                  )}
                  {detallesEnviados.length > 0 && (
                    <Button size="sm" onClick={() => setShowViajeRegreso(true)}>
                      + Viaje de regreso
                    </Button>
                  )}
                </>
              )}
            </div>
            <div className="p-5">
              {viajes.length === 0 ? (
                <p className="text-sm text-slate-400">
                  Sin viajes {["borrador", "solicitado"].includes(pedido.estado) ? "(confirma el pedido para crear el primer viaje)" : ""}.
                </p>
              ) : gestionarViajes ? (
                <div className="space-y-4">
                  {viajesActivos.map((v) => (
                    <ViajeCard
                      key={v.id}
                      viaje={v}
                      inconsistencias={inconsistencias.filter((i) => i.entidad_id === v.id)}
                      onEdit={(vj) => setEditarViaje(vj)}
                      onCancel={(vj) => setCancelarViajeId(vj.id)}
                      // Con prendas ya regresadas a almacén no se marca entregado: se registra el regreso.
                      onEntregado={pedido.estado === "devuelto" ? undefined : marcarEntregado}
                      onEnviar={enviarDirecto}
                      hayPendiente={hayEntregaPendiente}
                    />
                  ))}
                  {viajesCancelados.length > 0 && (
                    <div className="mt-2 border-t border-slate-200 pt-3">
                      <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-400">Cancelados</p>
                      {viajesCancelados.map((v) => (
                        v.lineas && v.lineas.length > 0 ? (
                          <div key={v.id} className="mb-2">
                            <ViajeCard
                              viaje={v}
                              inconsistencias={inconsistencias.filter((i) => i.entidad_id === v.id)}
                            />
                          </div>
                        ) : (
                          <div
                            key={v.id}
                            className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-1.5 text-xs text-slate-400 opacity-60"
                          >
                            <span className="line-through">{v.codigo}</span>
                            <span>{v.tipo}</span>
                            <Badge color="red">Cancelado</Badge>
                          </div>
                        )
                      ))}
                    </div>
                  )}
                  <div className="flex flex-wrap justify-end gap-4 rounded-lg bg-slate-50 px-4 py-3 text-sm">
                    {viajesDevoluciones(viajes) > 0 && (
                      <span className="text-slate-500">
                        Devoluciones (ya descontadas):{" "}
                        <span className="whitespace-nowrap font-semibold text-red-600">S/ {viajesDevoluciones(viajes).toFixed(2)}</span>
                      </span>
                    )}
                    <span className="text-slate-500">
                      Total del pedido: <span className="whitespace-nowrap font-bold text-slate-800">S/ {Number(pedido.monto_total).toFixed(2)}</span>
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-1">
                  {[...viajesActivos, ...viajesCancelados].map((v) => {
                    const esCancelado = v.estado === "cancelado";
                    return (
                      <Link
                        key={v.id}
                        href={`/almacen/${v.id}`}
                        className={`flex items-center justify-between rounded-lg border px-3 py-2 hover:bg-slate-50 ${
                          esCancelado ? "border-slate-100 bg-slate-50 opacity-50 py-1" : "border-slate-200"
                        }`}
                      >
                        <div>
                          <p className={`text-sm ${esCancelado ? "line-through text-slate-400" : "font-medium"}`}>
                            {v.codigo} · {v.tipo}
                          </p>
                          {!esCancelado && (
                            <p className="text-xs text-slate-400">
                              {v.fecha ? new Date(v.fecha + "T00:00:00").toLocaleDateString("es-PE") : "Sin fecha"}
                            </p>
                          )}
                        </div>
                        <Badge color={ESTADO_BADGE[v.estado] ?? "slate"}>{v.estado}</Badge>
                      </Link>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
          </div>
        </div>

        <section className="h-fit overflow-hidden rounded-xl border border-slate-300 bg-white">
          <div className="flex items-center gap-2 border-b border-slate-200 bg-amber-50 px-5 py-3">
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500" />
            <h2 className="flex-1 text-sm font-semibold text-slate-800">Detalles del pedido</h2>
            {puedeEditar && (
              <Button size="sm" variant="secondary" onClick={() => setShowEditarPedido(true)}>
                Editar
              </Button>
            )}
          </div>
          <div className="p-5">
            <dl className="space-y-2 text-sm">
              <div className="flex justify-between"><dt className="text-slate-500">Vendedora</dt><dd>{pedido.vendedora?.nombre ?? "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Colaboró 1</dt><dd>{pedido.contribuyente?.nombre ?? "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Colaboró 2</dt><dd>{pedido.contribuyente2?.nombre ?? "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Agendadora</dt><dd>{pedido.agendadora?.nombre ?? "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Entrega</dt><dd>{pedido.fecha_entrega ? new Date(pedido.fecha_entrega + "T00:00:00").toLocaleDateString("es-PE") : "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Tipo</dt><dd className="capitalize">{pedido.tipo_pedido ?? "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Método</dt><dd className="capitalize">{pedido.metodo_entrega ?? "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Envío</dt><dd className="capitalize">{pedido.empresa_envio ?? "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Canal</dt><dd className="capitalize">{pedido.canal_venta ?? "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Pago</dt><dd className="capitalize">{pedido.metodo_pago ?? "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Partes</dt><dd>{pedido.partes_a_pagar}</dd></div>
            </dl>
            {pedido.direccion_entrega && (
              <p className="mt-3 text-xs text-slate-500">Dirección: {pedido.direccion_entrega}</p>
            )}
            {pedido.observaciones && (
              <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
                {pedido.observaciones}
              </p>
            )}
          </div>
        </section>
      </div>

      {showPago && (
        <PagoModal
          pedidoId={id}
          deuda={deuda}
          cobros={pagos.filter((p) => p.estado === "pendiente")}
          onClose={() => setShowPago(false)}
          onDone={() => {
            setShowPago(false);
            cargar();
          }}
        />
      )}
      {showNuevaDeuda && (
        <NuevaDeudaModal
          pedidoId={id}
          onClose={() => setShowNuevaDeuda(false)}
          onDone={() => {
            setShowNuevaDeuda(false);
            cargar();
          }}
        />
      )}
      {editarCobro && (
        <EditarCobroModal
          pedidoId={id}
          cobro={editarCobro}
          onClose={() => setEditarCobro(null)}
          onDone={() => {
            setEditarCobro(null);
            cargar();
          }}
        />
      )}
      {showEditarPedido && (
        <EditarPedidoModal
          pedidoId={id}
          pedido={pedido}
          deuda={deuda}
          onClose={() => setShowEditarPedido(false)}
          onDone={() => {
            setShowEditarPedido(false);
            cargar();
          }}
        />
      )}
      {showEditarProductos && (
        <EditarProductosModal
          pedidoId={id}
          detalles={detalles}
          onClose={() => {
            setShowEditarProductos(false);
            cargar();
          }}
        />
      )}
      {showNuevoViajeEntrega && (
        <NuevoViajeEntregaModal
          pedidoId={id}
          pedido={pedido}
          onClose={() => setShowNuevoViajeEntrega(false)}
          onDone={() => {
            setShowNuevoViajeEntrega(false);
            cargar();
          }}
        />
      )}
      {showViajeRegreso && (
        <ViajeRegresoModal
          pedidoId={id}
          detalles={detallesEnviados}
          onClose={() => setShowViajeRegreso(false)}
          onDone={() => {
            setShowViajeRegreso(false);
            cargar();
          }}
        />
      )}
      {editarViaje && (
        <EditarViajeModal
          viaje={editarViaje}
          viajes={viajes}
          onClose={() => setEditarViaje(null)}
          onDone={() => {
            setEditarViaje(null);
            cargar();
          }}
        />
      )}
      {cancelarViajeId && (
        <CancelarViajeModal
          viajeId={cancelarViajeId}
          onClose={() => setCancelarViajeId(null)}
          onDone={() => {
            setCancelarViajeId(null);
            cargar();
          }}
        />
      )}
    </div>
  );
}

// Al abrir pregunta al servidor qué va a pasar (sin cambiar nada) y lo muestra antes de confirmar.
function CancelarViajeModal({
  viajeId,
  onClose,
  onDone,
}: {
  viajeId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [avisos, setAvisos] = useState<string[] | null>(null);

  useEffect(() => {
    let activo = true;
    fetch(`/api/viajes/${viajeId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ estado: "cancelado", simular: true }),
    })
      .then((r) => r.json())
      .then((j) => {
        if (!activo) return;
        if (j.requiere_confirmacion) setAvisos(j.avisos ?? []);
        else setError(j.error ?? "No se pudo consultar el viaje");
      })
      .catch(() => activo && setError("Error de conexión"));
    return () => {
      activo = false;
    };
  }, [viajeId]);

  async function cancelar() {
    setLoading(true);
    const { error: e } = await api(`/api/viajes/${viajeId}`, {
      method: "PATCH",
      body: JSON.stringify({ estado: "cancelado", confirmado: true }),
    });
    setLoading(false);
    if (e) setError(e);
    else onDone();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Cancelar viaje"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Volver</Button>
          <Button variant="danger" onClick={cancelar} disabled={loading || !avisos}>
            {loading ? "Cancelando..." : "Sí, cancelar"}
          </Button>
        </>
      }
    >
      {avisos ? (
        <div className="space-y-2 text-sm text-slate-600">
          <p className="font-medium text-slate-800">Si cancelas este viaje:</p>
          <ul className="list-disc space-y-1 pl-5">
            {avisos.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
          <p className="pt-1 font-medium text-slate-800">¿Estás seguro?</p>
        </div>
      ) : !error ? (
        <p className="text-sm text-slate-400">Revisando...</p>
      ) : null}
      {error && <p className="mt-2 text-sm text-red-600">{error}</p>}
    </Modal>
  );
}

function EditarViajeModal({
  viaje,
  viajes,
  onClose,
  onDone,
}: {
  viaje: Viaje;
  viajes: Viaje[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [fecha, setFecha] = useState(viaje.fecha ?? new Date().toISOString().slice(0, 10));
  const [direccion, setDireccion] = useState(viaje.direccion ?? "");
  const [observaciones, setObservaciones] = useState(viaje.observaciones ?? "");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const esRecojo = viaje.tipo === "recojo";
  const [productos, setProductos] = useState<ProductoOpc[]>([]);
  const [tallasPorProducto, setTallasPorProducto] = useState<
    Record<string, TallaOpc[]>
  >({});
  const [productoId, setProductoId] = useState("");
  const [tallaStock, setTallaStock] = useState("");
  const [entalle, setEntalle] = useState(false);
  const [tallaVendida, setTallaVendida] = useState("");
  const [cantidad, setCantidad] = useState("1");
  const [precio, setPrecio] = useState("");
  const [genero, setGenero] = useState("dama");
  const [modo, setModo] = useState<ModoGamarra>("directo");
  const [lineas, setLineas] = useState<LineaViajeNueva[]>([]);
  const [nuevoN, setNuevoN] = useState(0);
  const [vpuPorDetalle, setVpuPorDetalle] = useState<Record<string, number>>({});
  const cantInicialRef = useRef<Record<string, number>>({});
  // Las líneas en espera de retiro (pendiente_retorno) u ocultas ya no son del viaje: no se editan.
  const lineasEntrega = useMemo(
    () => viaje.lineas.filter((l) => l.estado !== "oculto" && !l.pendiente_retorno),
    [viaje.lineas]
  );
  const reservaInicial = useMemo(() => reservadoEnSede(lineasEntrega), [lineasEntrega]);

  useEffect(() => {
    if (viaje.tipo === "entrega") {
      api<{ productos: ProductoOpc[] }>("/api/productos").then(
        ({ data }) => setProductos(data?.productos ?? [])
      );
      // Fetch VPU counts per detail for this viaje
      api<{ items: { detalle_id: string; alistados: number }[] }>(`/api/viajes/${viaje.id}`).then(
        ({ data }) => {
          const map: Record<string, number> = {};
          for (const item of data?.items ?? []) {
            map[item.detalle_id] = item.alistados;
          }
          setVpuPorDetalle(map);
        }
      );
      // Cargar tallas de los productos que ya están en el viaje (para stock buttons)
      const pidsUnicos = [...new Set(lineasEntrega.map((l) => l.producto_id))];
      for (const pid of pidsUnicos) {
        cargarTallas(pid);
      }
      setLineas(
        lineasEntrega.map((l, i) => ({
          key: `existente-${i}`,
          imei: l.imei,
          nombre: l.producto_nombre,
          talla_stock: l.talla_stock,
          talla_stock_nombre: l.talla_stock_nombre,
          talla_vendida: l.talla_vendida,
          talla_vendida_nombre: l.talla_vendida_nombre,
          producto_id: l.producto_id,
          cantidad: l.cantidad,
          precio: Number(l.precio_unitario ?? 0),
          entalle: l.entalle,
          genero: l.genero ?? "dama",
          es_extra_motorizado: l.es_extra_motorizado ?? false,
          vpu_count: l.vpu_count ?? 0,
          pendiente_retorno: l.pendiente_retorno ?? false,
          vpu_a_restar: 0,
          detalle_id: l.id,
          es_gamarra: l.es_gamarra ?? false,
          gamarra_modo: l.gamarra_modo ?? (l.gamarra_modo_efectivo === "alistar" ? "alistar" : null),
        }))
      );
      // Guardar cantidades iniciales para calcular stock máximo
      const initMap: Record<string, number> = {};
      for (const l of lineasEntrega) {
        initMap[`existente-${lineasEntrega.indexOf(l)}`] = Number(l.cantidad);
      }
      cantInicialRef.current = initMap;
    } else if (viaje.tipo === "recojo") {
      setLineas(
        viaje.lineas.map((l) => ({
          key: `recojo-${l.devolucion_de ?? l.id}`,
          imei: l.imei,
          nombre: l.producto_nombre,
          talla_stock: l.talla_stock,
          talla_stock_nombre: l.talla_stock_nombre,
          talla_vendida: l.talla_vendida,
          talla_vendida_nombre: l.talla_vendida_nombre,
          producto_id: l.producto_id,
          cantidad: l.cantidad,
          precio: Number(l.precio_unitario ?? 0),
          entalle: l.entalle,
          genero: l.genero ?? "dama",
          es_extra_motorizado: l.es_extra_motorizado ?? false,
          vpu_count: 0,
          pendiente_retorno: false,
          vpu_a_restar: 0,
        }))
      );
    }
  }, [viaje.tipo, viaje.lineas, viaje.id, lineasEntrega]);

  function cargarTallas(pid: string) {
    api<{ tallas: TallaOpc[] }>(
      "/api/tallas?producto_id=" + pid
    ).then(({ data }) => {
      const ts = data?.tallas ?? [];
      setTallasPorProducto((prev) => ({ ...prev, [pid]: ts }));
    });
  }

  useEffect(() => {
    if (productoId) {
      setTallaStock("");
      setEntalle(false);
      setTallaVendida("");
      setModo("directo");
      cargarTallas(productoId);
    }
  }, [productoId]);

  const dispLocal = (pid: string, tid: string) => {
    const t = (tallasPorProducto[pid] ?? []).find((x) => x.id === tid);
    const base = t?.cantidad_ventas ?? 0;
    const initKeys = Object.keys(cantInicialRef.current).filter((k) => {
      const ln = lineas.find((x) => x.key === k);
      return ln && ln.producto_id === pid && (ln.talla_stock ?? ln.talla_vendida) === tid;
    });
    const initTotal = initKeys.reduce((a, k) => a + (cantInicialRef.current[k] ?? 0), 0);
    const maxTotal = base + initTotal;
    const currentTotal = lineas
      .filter((l) => l.producto_id === pid && (l.talla_stock ?? l.talla_vendida) === tid)
      .reduce((a, l) => a + l.cantidad, 0);
    return Math.max(0, maxTotal - currentTotal);
  };

  const esGamarraSel = productos.find((p) => p.id === productoId)?.es_dropship === true;
  const sedeSel = sedeLibre(tallasPorProducto, lineas, reservaInicial, productoId, tallaStock || null);

  function agregar() {
    setError(null);
    if (!productoId) return;
    const p = productos.find((x) => x.id === productoId);
    const cant = Number(cantidad);
    if (!p || !cant || cant <= 0) {
      setError("Indica una cantidad válida");
      return;
    }
    if (!tallaStock && tallasPorProducto[productoId]?.length) {
      setError("Elige la talla");
      return;
    }
    const stockId = tallaStock || null;
    const modoGamarra: ModoGamarra | null = p.es_dropship ? modo : null;
    if (modoGamarra === "alistar" && cant > sedeSel) {
      setError(`En la sede solo hay ${sedeSel} libre(s) de esa talla`);
      return;
    }
    const vendidaId = entalle ? tallaVendida || tallaStock : tallaStock;

    if (stockId && dispLocal(productoId, stockId) < cant) {
      setError(`Stock insuficiente: solo hay ${dispLocal(productoId, stockId)} disponible en esa talla`);
      return;
    }
    const tallas = tallasPorProducto[productoId] ?? [];
    const stockSel = tallas.find((t) => t.id === stockId);
    const vendidaSel = tallas.find((t) => t.id === vendidaId);

    const claveMerge = `${productoId}|${stockId}|${(vendidaId || stockId)}|${modoGamarra ?? ""}|${Number(precio || 0)}`;
    const idxExistente = lineas.findIndex(
      (l) => `${l.producto_id}|${l.talla_stock}|${l.talla_vendida}|${l.gamarra_modo ?? ""}|${Number(l.precio)}` === claveMerge
    );
    if (
      modoGamarra === "directo" &&
      !confirmarPedirAGamarra(p.nombre, tallas.find((t) => t.id === stockId)?.nombre ?? null, sedeSel)
    ) return;
    if (idxExistente >= 0) {
      setLineas((prev) =>
        prev.map((l, i) =>
          i === idxExistente
            ? { ...l, cantidad: l.cantidad + cant }
            : l
        )
      );
    } else {
      setNuevoN((n) => n + 1);
      setLineas((prev) => [
        ...prev,
        {
          key: `nuevo-${nuevoN}`,
          imei: p.imei,
          nombre: p.nombre,
          talla_stock: stockId,
          talla_stock_nombre: stockSel?.nombre ?? null,
          talla_vendida: vendidaId || null,
          talla_vendida_nombre: vendidaSel?.nombre ?? null,
          producto_id: p.id,
          cantidad: cant,
          precio: Number(precio || 0),
          entalle: Boolean(stockId && vendidaId && stockId !== vendidaId),
          es_gamarra: p.es_dropship === true,
          gamarra_modo: modoGamarra,
          genero,
          es_extra_motorizado: false,
          vpu_count: 0,
          pendiente_retorno: false,
          vpu_a_restar: 0,
        },
      ]);
    }
    setProductoId("");
    setTallaStock("");
    setEntalle(false);
    setTallaVendida("");
    setCantidad("1");
    setPrecio("");
  }

  function quitar(key: string) {
    const linea = lineas.find((l) => l.key === key);
    if (!linea) return;
    const vpuCount = (linea.vpu_count || vpuPorDetalle[linea.detalle_id ?? ""]) ?? 0;
    if (vpuCount > 0) {
      if (linea.cantidad > 0) {
        // Con VPU y cantidad > 0 → bajar a 0 (todos los VPUs quedan como exceso)
        setLineas((prev) =>
          prev.map((l) => l.key === key ? { ...l, cantidad: 0, vpu_a_restar: vpuCount } : l)
        );
      } else {
        // Con VPU y cantidad === 0 → restaurar a vpu_count (normalizar)
        setLineas((prev) =>
          prev.map((l) => l.key === key ? { ...l, cantidad: vpuCount, vpu_a_restar: 0 } : l)
        );
      }
      return;
    }
    // Sin VPU → eliminar completamente
    setLineas((prev) => prev.filter((l) => l.key !== key));
  }

  function manejarCambioCantidad(key: string, nuevaCant: number) {
    setLineas((prev) =>
      prev.map((l) => {
        if (l.key !== key) return l;
        const vpuCount = (l.vpu_count || vpuPorDetalle[l.detalle_id ?? ""]) ?? 0;
        const tid = l.talla_stock ?? l.talla_vendida;
        const t = (tallasPorProducto[l.producto_id] ?? []).find((x) => x.id === tid);
        const base = t?.cantidad_ventas ?? 0;
        // maxTotal = en_almacen estimado = cantidad_ventas + suma cantidades iniciales de este producto/talla
        const initKeys = Object.keys(cantInicialRef.current).filter((k) => {
          const ln = prev.find((x) => x.key === k);
          return ln && ln.producto_id === l.producto_id && (ln.talla_stock ?? ln.talla_vendida) === tid;
        });
        const initTotal = initKeys.reduce((a, k) => a + (cantInicialRef.current[k] ?? 0), 0);
        const maxTotal = base + initTotal;
        // Restar líneas OTHER actuales (no esta)
        const otherCurrent = prev
          .filter((x) => x.key !== key && x.producto_id === l.producto_id && (x.talla_stock ?? x.talla_vendida) === tid)
          .reduce((a, x) => a + x.cantidad, 0);
        const maxPermitido = maxTotal - otherCurrent;
        const minPermitido = vpuCount > 0 ? 0 : 1;
        const cant = Math.max(minPermitido, Math.min(nuevaCant, maxPermitido));
        return { ...l, cantidad: cant, vpu_a_restar: vpuCount > 0 ? Math.max(0, vpuCount - cant) : 0 };
      })
    );
  }

  async function guardar() {
    setError(null);
    if (!fecha) {
      setError("Indica la fecha del viaje");
      return;
    }
    setLoading(true);
    const body: Record<string, any> = { fecha, direccion: direccion || null, observaciones: observaciones.trim() || null };

    if (esRecojo) {
      const seleccionados = lineas
        .filter((l) => l.key.startsWith("recojo-"))
        .map((l) => ({ detalle_id: l.key.replace("recojo-", ""), cantidad: l.cantidad, precio_devolucion: l.precio }));
      if (seleccionados.length === 0) {
        setShowCancelarDialog(true);
        setLoading(false);
        return;
      }
      body.recojo_lineas = seleccionados;
    } else if (viaje.tipo === "entrega") {
      if (lineas.length === 0) {
        setError("Agrega al menos un producto al viaje");
        setLoading(false);
        return;
      }
      body.lineas = lineas.map((l) => ({
        detalle_id: l.detalle_id || undefined,
        producto_id: l.producto_id,
        talla_stock: l.talla_stock,
        talla_vendida: l.entalle ? l.talla_vendida : l.talla_stock,
        entalle: l.entalle,
        cantidad: l.cantidad,
        precio_unitario: l.precio,
        genero: l.genero,
        es_extra_motorizado: l.es_extra_motorizado,
        gamarra_modo: l.gamarra_modo ?? null,
      }));
    }

    const { error: e, desistio } = await apiConfirmando(`/api/viajes/${viaje.id}`, {
      method: "PATCH",
      body,
      pregunta: "Al guardar estos cambios:",
    });
    setLoading(false);
    if (desistio) return;
    if (e) setError(e);
    else onDone();
  }

  const tallas = tallasPorProducto[productoId] ?? [];
  const [showCancelarDialog, setShowCancelarDialog] = useState(false);

  // Cuántas de esa línea puede llevar este recojo: las que la clienta tiene + las que este mismo
  // recojo ya había descontado.
  const maxRecojo = useCallback(
    (d: ViajeLinea) =>
      (d.estado === "activo" ? d.cantidad : 0) +
      viaje.lineas.filter((l) => l.devolucion_de === d.id).reduce((a, l) => a + l.cantidad, 0),
    [viaje.lineas]
  );
  const maxLineaRecojo = (key: string) => {
    const orig = viajes.flatMap((v) => v.lineas).find((d) => `recojo-${d.id}` === key);
    return orig ? maxRecojo(orig) : 1;
  };

  const detallesDisponiblesRecojo = useMemo(() => {
    if (!esRecojo) return [];
    // Construir pool desde viaje.lineas de viajes de entrega enviados/terminados
    const pool: ViajeLinea[] = [];
    for (const v of viajes) {
      if (v.tipo !== "entrega") continue;
      if (v.estado !== "enviado" && v.estado !== "terminado") continue;
      pool.push(...v.lineas);
    }
    const origIdsSeleccionados = new Set(
      lineas.filter((l) => l.key.startsWith("recojo-")).map((l) => l.key.replace("recojo-", ""))
    );
    return pool.filter((d) => !origIdsSeleccionados.has(d.id) && maxRecojo(d) > 0);
  }, [esRecojo, lineas, viajes, maxRecojo]);

  function toggleRecojo(det: ViajeLinea) {
    const key = `recojo-${det.id}`;
    setLineas((prev) => {
      const exists = prev.some((l) => l.key === key);
      if (exists) return prev.filter((l) => l.key !== key);
      return [
        ...prev,
        {
          key,
          imei: det.imei,
          nombre: det.producto_nombre,
          talla_stock: det.talla_stock,
          talla_stock_nombre: det.talla_stock_nombre,
          talla_vendida: det.talla_vendida,
          talla_vendida_nombre: det.talla_vendida_nombre,
          producto_id: det.producto_id,
          cantidad: maxRecojo(det),
          precio: Number(det.precio_unitario ?? 0),
          entalle: det.entalle,
          genero: det.genero ?? "dama",
          es_extra_motorizado: det.es_extra_motorizado ?? false,
          vpu_count: 0,
          pendiente_retorno: false,
          vpu_a_restar: 0,
        },
      ];
    });
  }

  async function cancelarViaje() {
    setLoading(true);
    const { error: e } = await api(`/api/viajes/${viaje.id}`, {
      method: "PATCH",
      body: JSON.stringify({ estado: "cancelado", confirmado: true }),
    });
    setLoading(false);
    if (e) setError(e);
    else onDone();
  }

  return (
    <>
    <Modal
      open
      onClose={onClose}
      title={`Editar viaje ${viaje.codigo}`}
      xwide
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={guardar} disabled={loading}>
            {loading ? "Guardando..." : "Guardar cambios"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Input label="Fecha del viaje" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
          <Input label="Dirección" value={direccion} onChange={(e) => setDireccion(e.target.value)} />
        </div>
        <Textarea
          label="Observaciones del viaje (color, talla, indicaciones...)"
          value={observaciones}
          onChange={(e) => setObservaciones(e.target.value)}
          rows={2}
          placeholder="Ej: Vestido rosa, talla M"
        />

        {viaje.tipo === "entrega" && (
          <>
            <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-blue-700">
                Agregar producto
              </h3>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
                <ProductoCombobox label="Producto" productos={productos} value={productoId} onChange={setProductoId} className="md:col-span-12" />
                <Select label="Talla" value={tallaStock} onChange={(e) => { setTallaStock(e.target.value); setTallaVendida(e.target.value); }} className="md:col-span-3">
                  <option value="">Sin talla</option>
                  {tallas.filter((t) => dispLocal(productoId, t.id) > 0).length > 0 ? (
                    tallas
                      .filter((t) => dispLocal(productoId, t.id) > 0)
                      .map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.nombre} ({textoDisp(dispLocal(productoId, t.id))})
                        </option>
                      ))
                  ) : (
                    <option value="" disabled>Sin stock</option>
                  )}
                </Select>
                <div className="flex items-end gap-2 md:col-span-3">
                  <label className="flex items-center gap-1 text-xs text-slate-500">
                    <input type="checkbox" checked={entalle} onChange={(e) => setEntalle(e.target.checked)} />
                    Entalle
                  </label>
                  {entalle && (
                    <Select label="" value={tallaVendida} onChange={(e) => setTallaVendida(e.target.value)} className="w-full">
                      <option value="">Destino...</option>
                      {tallas.map((t) => (
                        <option key={t.id} value={t.id}>{t.nombre}</option>
                      ))}
                    </Select>
                  )}
                </div>
                <Input label="Cantidad" type="number" min="1" value={cantidad} onChange={(e) => setCantidad(e.target.value)} className="md:col-span-2" />
                <Input label="Precio (S/)" type="number" step="0.01" value={precio} onChange={(e) => setPrecio(e.target.value)} className="md:col-span-2" />
                <Select label="Género" value={genero} onChange={(e) => setGenero(e.target.value)} className="md:col-span-2">
                  <option value="dama">Dama</option>
                  <option value="caballero">Caballero</option>
                </Select>
                <div className="flex items-end md:col-span-1">
                  <Button size="sm" onClick={agregar} className="w-full">+</Button>
                </div>
              </div>
            {esGamarraSel && tallaStock && (
              <OrigenGamarra modo={modo} enSede={sedeSel} onChange={setModo} className="mt-3" />
            )}
            </div>

            {(() => {
              const excedentes = lineas.filter((l) => {
                const vpuCount = (l.vpu_count || vpuPorDetalle[l.detalle_id ?? ""]) ?? 0;
                return vpuCount > 0 && vpuCount > l.cantidad;
              });
              return (
                <>
                  {lineas.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-xs text-slate-400">
                        Productos del viaje:
                      </p>
                      {lineas.map((l) => {
                        const vpuCount = (l.vpu_count || vpuPorDetalle[l.detalle_id ?? ""]) ?? 0;
                        const exceso = vpuCount > 0 ? Math.max(0, vpuCount - l.cantidad) : 0;
                        return (
                          <div key={l.key} className={`flex items-center justify-between rounded-lg border px-3 py-2 text-sm ${exceso > 0 ? "border-red-200 bg-red-50" : "border-slate-100 bg-white"}`}>
                            <div className="flex items-center gap-1 flex-wrap">
                              <span className="font-medium">{l.nombre}</span>
                              <span className="ml-1 text-xs text-slate-400">({l.imei})</span>
                               <span className="ml-2 text-xs text-slate-500">
                                {l.entalle
                                  ? `${l.talla_stock_nombre ?? "—"} → ${l.talla_vendida_nombre ?? "—"}`
                                  : l.talla_stock_nombre ?? "Sin talla"}{" "}
                                · x
                              </span>
                              {viaje.estado !== "enviado" && viaje.estado !== "terminado" ? (
                                (() => {
                                  const tid = l.talla_stock ?? l.talla_vendida;
                                  const t = (tallasPorProducto[l.producto_id] ?? []).find((x) => x.id === tid);
                                  const base = t?.cantidad_ventas ?? 0;
                                  const initKeys = Object.keys(cantInicialRef.current).filter((k) => {
                                    const ln = lineas.find((x) => x.key === k);
                                    return ln && ln.producto_id === l.producto_id && (ln.talla_stock ?? ln.talla_vendida) === tid;
                                  });
                                  const initTotal = initKeys.reduce((a, k) => a + (cantInicialRef.current[k] ?? 0), 0);
                                  const maxTotal = base + initTotal;
                                  const otherCurrent = lineas
                                    .filter((x) => x.key !== l.key && x.producto_id === l.producto_id && (x.talla_stock ?? x.talla_vendida) === tid)
                                    .reduce((a, x) => a + x.cantidad, 0);
                                  const maxPermitido = maxTotal - otherCurrent;
                                  const minCant = vpuCount > 0 ? 0 : 1;
                                  const puedeBajar = l.cantidad > minCant;
                                  const puedeSubir = l.cantidad < maxPermitido;
                                  return (
                                    <div className="flex items-center gap-0.5 ml-1">
                                      <button
                                        disabled={!puedeBajar}
                                        onClick={() => manejarCambioCantidad(l.key, l.cantidad - 1)}
                                        className={`w-6 h-6 rounded text-xs font-bold flex items-center justify-center border ${puedeBajar ? "border-slate-300 bg-slate-100 hover:bg-slate-200 text-slate-700" : "border-slate-200 bg-slate-50 text-slate-300 cursor-not-allowed"}`}
                                      >−</button>
                                      <span className="w-8 text-center text-xs font-semibold">{l.cantidad}</span>
                                      <button
                                        disabled={!puedeSubir}
                                        onClick={() => manejarCambioCantidad(l.key, l.cantidad + 1)}
                                        className={`w-6 h-6 rounded text-xs font-bold flex items-center justify-center border ${puedeSubir ? "border-blue-300 bg-blue-100 hover:bg-blue-200 text-blue-700" : "border-slate-200 bg-slate-50 text-slate-300 cursor-not-allowed"}`}
                                      >+</button>
                                    </div>
                                  );
                                })()
                              ) : (
                                <span className="text-xs text-slate-500">{l.cantidad}</span>
                              )}
                              {vpuCount > 0 && (
                                <span className="ml-1 inline-block rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-medium text-blue-700">
                                  {vpuCount} ali{l.vpu_count !== 1 ? "s" : ""}
                                </span>
                              )}
                              {exceso > 0 && (
                                <span className="ml-1 inline-block rounded bg-red-200 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                                  exceso: {exceso}
                                </span>
                              )}
                              {l.es_gamarra && l.cantidad > 0 && (
                                <OrigenGamarra
                                  className="ml-2"
                                  modo={l.gamarra_modo ?? null}
                                  enSede={sedeLibre(
                                    tallasPorProducto,
                                    lineas.filter((x) => x.key !== l.key),
                                    reservaInicial,
                                    l.producto_id,
                                    l.talla_stock
                                  )}
                                  onChange={(m) => {
                                    const libres = sedeLibre(tallasPorProducto, lineas, reservaInicial, l.producto_id, l.talla_stock);
                                    if (m === "directo" && l.gamarra_modo !== "directo" && !confirmarPedirAGamarra(l.nombre, l.talla_stock_nombre, libres + (l.gamarra_modo === "alistar" ? l.cantidad : 0))) return;
                                    setLineas((prev) => prev.map((x) => (x.key === l.key ? { ...x, gamarra_modo: m } : x)));
                                  }}
                                />
                              )}
                            </div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold">S/ {(l.cantidad * l.precio).toFixed(2)}</span>
                              <button onClick={() => quitar(l.key)} className="text-red-400 hover:text-red-600" title={exceso > 0 ? "Devolver al stock" : "Quitar del viaje"}>✕</button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {excedentes.length > 0 && (
                    <div className="space-y-1 rounded-lg border-2 border-red-300 bg-red-50 p-3">
                      <p className="text-xs font-semibold uppercase tracking-wide text-red-600">
                        Pendientes de devolver ({excedentes.length} producto{excedentes.length !== 1 ? "s" : ""})
                      </p>
                      <p className="text-[11px] text-red-500">
                        Almacén deberá retirar estos productos y devolverlos al stock.
                      </p>
                      {excedentes.map((l) => {
                        const vpuCount = (l.vpu_count || vpuPorDetalle[l.detalle_id ?? ""]) ?? 0;
                        const unidades = vpuCount - l.cantidad;
                        return (
                          <div key={l.key} className="flex items-center justify-between rounded-lg border border-red-300 bg-white px-3 py-2 text-sm">
                            <div>
                              <span className="font-medium">{l.nombre}</span>
                              <span className="ml-1 text-xs text-slate-400">({l.imei})</span>
                              <span className="ml-2 text-xs text-slate-500">
                                {l.entalle
                                  ? `${l.talla_stock_nombre ?? "—"} → ${l.talla_vendida_nombre ?? "—"}`
                                  : l.talla_stock_nombre ?? "Sin talla"}
                              </span>
                              <span className="ml-2 inline-block rounded bg-red-200 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                                Retirar {unidades} u.
                              </span>
                            </div>
                            <button
                              onClick={() => quitar(l.key)}
                              className="text-blue-500 hover:text-blue-700 text-xs font-medium"
                              title="Restaurar a cantidad completa"
                            >
                              Restaurar
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </>
              );
            })()}
          </>
        )}

        {esRecojo && (
          <>
            {lineas.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-medium text-slate-500">Productos incluidos en el recojo:</p>
                {lineas.map((l) => (
                  <div
                    key={l.key}
                    className="group flex w-full items-center justify-between rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm transition-colors hover:bg-green-100"
                  >
                    <div>
                      <span className="font-medium">{l.nombre}</span>
                      <span className="ml-1 text-xs text-slate-400">({l.imei})</span>
                      <span className="ml-2 text-xs text-slate-500">
                        {l.talla_stock_nombre ?? "Sin talla"}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      {([-1, 1] as const).map((paso) => {
                        const puede = paso < 0 ? l.cantidad > 1 : l.cantidad < maxLineaRecojo(l.key);
                        return (
                          <span key={paso} className="contents">
                            {paso > 0 && <span className="w-6 text-center text-xs font-semibold">{l.cantidad}</span>}
                            <button
                              type="button"
                              disabled={!puede}
                              onClick={() =>
                                setLineas((prev) => prev.map((x) => (x.key === l.key ? { ...x, cantidad: x.cantidad + paso } : x)))
                              }
                              className="h-6 w-6 rounded border border-slate-300 bg-white text-xs font-bold text-slate-700 disabled:cursor-not-allowed disabled:text-slate-300"
                            >
                              {paso < 0 ? "−" : "+"}
                            </button>
                          </span>
                        );
                      })}
                      <span className="text-sm font-semibold">S/ {(l.cantidad * l.precio).toFixed(2)}</span>
                      <button
                        onClick={() => quitar(l.key)}
                        className="rounded-full p-1.5 text-red-300 opacity-50 transition-all hover:bg-red-100 hover:text-red-600 hover:opacity-100"
                        title="Quitar del recojo"
                      >
                        ✕
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {detallesDisponiblesRecojo.length > 0 && (
              <div className="space-y-1">
                <p className="text-xs font-medium text-slate-500">Productos disponibles para agregar al recojo:</p>
                {detallesDisponiblesRecojo.map((d) => (
                  <button
                    key={d.id}
                    onClick={() => toggleRecojo(d)}
                    className="group flex w-full items-center justify-between rounded-lg border border-dashed border-slate-200 bg-white px-3 py-2 text-sm text-left hover:border-blue-300 hover:bg-blue-50"
                  >
                    <div>
                      <span className="font-medium">{d.producto_nombre}</span>
                      <span className="ml-1 text-xs text-slate-400">({d.imei})</span>
                      <span className="ml-2 text-xs text-slate-500">
                        {d.talla_stock_nombre ?? "Sin talla"} · x{maxRecojo(d)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold">S/ {(maxRecojo(d) * d.precio_unitario).toFixed(2)}</span>
                      <span className="text-sm font-medium text-blue-400 transition-colors group-hover:text-blue-600">+ Agregar</span>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {lineas.length === 0 && detallesDisponiblesRecojo.length === 0 && (
              <p className="text-sm text-slate-400 text-center py-4">No hay productos disponibles para devolver.</p>
            )}
          </>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}
      </div>
    </Modal>

    {showCancelarDialog && (
      <Modal open onClose={() => setShowCancelarDialog(false)} title="Cancelar viaje">
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Quitaste todos los productos del viaje. ¿Deseas cancelar el viaje de recojo? Las prendas
            volverán a contar como entregadas y el total del pedido subirá otra vez.
          </p>
          <div className="flex justify-end gap-3">
            <Button variant="secondary" onClick={() => setShowCancelarDialog(false)}>
              Retroceder
            </Button>
            <Button variant="danger" onClick={cancelarViaje} disabled={loading}>
              {loading ? "Cancelando..." : "Cancelar viaje"}
            </Button>
          </div>
        </div>
      </Modal>
    )}
  </>
  );
}

function PagoModal({
  pedidoId,
  deuda,
  cobros,
  onClose,
  onDone,
}: {
  pedidoId: string;
  deuda: number;
  cobros: Pago[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [monto, setMonto] = useState(deuda.toFixed(2));
  const [metodoPago, setMetodoPago] = useState("yape");
  const [cobroId, setCobroId] = useState("");
  const [fechaPago, setFechaPago] = useState("");
  const [comprobanteArchivo, setComprobanteArchivo] = useState<File | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [nuevaFechaCobro, setNuevaFechaCobro] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirmarSinFecha, setConfirmarSinFecha] = useState(false);

  const montoValor = Number(monto);
  const cubreTodo = !Number.isNaN(montoValor) && montoValor >= deuda - 0.001;
  const montoPorCobro = cobros.length > 0 && deuda > 0 ? deuda / cobros.length : 0;

  async function registrar() {
    setError(null);
    setLoading(true);

    let linkComprobante: string | undefined;
    let comprobanteDriveId: string | undefined;
    if (comprobanteArchivo) {
      setSubiendo(true);
      const fd = new FormData();
      fd.append("archivo", comprobanteArchivo);
      const { data, error: subidaErr } = await api<{
        ok: boolean;
        comprobante?: string;
        drive_id?: string;
        error?: string;
      }>("/api/pagos/comprobante", { method: "POST", body: fd });
      if (subidaErr || !data?.ok || !data.comprobante) {
        setSubiendo(false);
        setError(subidaErr || "No se pudo subir el comprobante. Intenta de nuevo.");
        setLoading(false);
        return;
      }
      linkComprobante = data.comprobante;
      comprobanteDriveId = data.drive_id;
    }

    const body: Record<string, unknown> = {
      monto: Number(monto),
      metodo_pago: metodoPago,
      fecha_pagada: fechaPago || undefined,
      comprobante: linkComprobante,
    };
    if (cobroId) body.pago_id = cobroId;

    const { error: err } = await api(`/api/pedidos/${pedidoId}/pagos`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    setLoading(false);
    if (err) {
      if (comprobanteDriveId) {
        void api(`/api/pagos/comprobante?drive_id=${comprobanteDriveId}`, { method: "DELETE" });
      }
      setError(err);
      return;
    }
    if (!cubreTodo && !nuevaFechaCobro) {
      setConfirmarSinFecha(true);
      return;
    }
    if (!cubreTodo && nuevaFechaCobro) {
      await api(`/api/pedidos/${pedidoId}/pagos`, {
        method: "POST",
        body: JSON.stringify({ estado: "pendiente", fecha_pactada: nuevaFechaCobro }),
      });
    }
    onDone();
  }

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title="Registrar pago"
        footer={
          <>
            <Button variant="secondary" onClick={onClose}>Cancelar</Button>
            <Button onClick={registrar} disabled={loading || subiendo}>
              {subiendo ? "Subiendo comprobante..." : "Guardar"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {cobros.length > 0 && (
            <>
              <p className="text-xs font-semibold text-slate-500">Cobrar una deuda programada (opcional)</p>
              <Select value={cobroId} onChange={(e) => setCobroId(e.target.value)}>
                <option value="">Pago sin vincular a un cobro previo</option>
                {cobros.map((c) => (
                  <option key={c.id} value={c.id}>
                    Deuda del {c.fecha_pactada ?? "—"} · S/ {montoPorCobro.toFixed(2)}
                  </option>
                ))}
              </Select>
            </>
          )}
          <Input label="Monto (S/)" type="number" step="0.01" value={monto} onChange={(e) => setMonto(e.target.value)} />
          <Select label="Método de pago" value={metodoPago} onChange={(e) => setMetodoPago(e.target.value)}>
            <option value="yape">Yape</option>
            <option value="bcp">BCP</option>
            <option value="interbank">Interbank</option>
            <option value="bbva">BBVA</option>
            <option value="scotiabank">Scotiabank</option>
            <option value="plin">Plin</option>
            <option value="banco_nacion">Banco de la Nación</option>
            <option value="tarjeta_link">Tarjeta (Link)</option>
            <option value="efectivo">Efectivo</option>
          </Select>
          <Input label="Fecha de pago" type="date" value={fechaPago} onChange={(e) => setFechaPago(e.target.value)} />
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-500">
              Comprobante de pago (foto o PDF)
            </label>
            <input
              type="file"
              accept="image/*,application/pdf"
              onChange={(e) => setComprobanteArchivo(e.target.files?.[0] ?? null)}
              className="block w-full text-sm text-slate-600 file:mr-3 file:rounded-md file:border-0 file:bg-slate-100 file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-slate-700 hover:file:bg-slate-200"
            />
            {comprobanteArchivo && (
              <p className="mt-1 truncate text-xs text-slate-500">
                {comprobanteArchivo.name} ({(comprobanteArchivo.size / 1024 / 1024).toFixed(2)} MB)
              </p>
            )}
          </div>
          {!cubreTodo && (
            <Input
              label="Fecha del siguiente cobro (opcional)"
              type="date"
              value={nuevaFechaCobro}
              onChange={(e) => setNuevaFechaCobro(e.target.value)}
            />
          )}
          <ErrorBanner message={error} />
        </div>
      </Modal>

      {confirmarSinFecha && (
        <Modal
          open
          onClose={() => setConfirmarSinFecha(false)}
          title="Siguiente cobro sin fecha"
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmarSinFecha(false)}>
                Volver
              </Button>
              <Button
                onClick={() => {
                  setConfirmarSinFecha(false);
                  onDone();
                }}
              >
                Continuar
              </Button>
            </>
          }
        >
          <p className="text-sm text-slate-700">
            Te estás yendo sin registrar la fecha del siguiente cobro. ¿Seguro que deseas continuar?
          </p>
        </Modal>
      )}
    </>
  );
}

function NuevaDeudaModal({
  pedidoId,
  onClose,
  onDone,
}: {
  pedidoId: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [fechaPactada, setFechaPactada] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function guardar() {
    setError(null);
    setLoading(true);
    const { error: err } = await api(`/api/pedidos/${pedidoId}/pagos`, {
      method: "POST",
      body: JSON.stringify({ estado: "pendiente", fecha_pactada: fechaPactada }),
    });
    setLoading(false);
    if (err) setError(err);
    else onDone();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Agregar deuda (cobro programado)"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={guardar} disabled={loading || !fechaPactada}>Guardar</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Input label="Fecha pactada de cobro" type="date" value={fechaPactada} onChange={(e) => setFechaPactada(e.target.value)} />
        <ErrorBanner message={error} />
      </div>
    </Modal>
  );
}

function EditarCobroModal({
  pedidoId,
  cobro,
  onClose,
  onDone,
}: {
  pedidoId: string;
  cobro: Pago;
  onClose: () => void;
  onDone: () => void;
}) {
  const [fechaPactada, setFechaPactada] = useState(cobro.fecha_pactada ?? "");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function guardar() {
    setError(null);
    setLoading(true);
    const { error: err } = await api(`/api/pedidos/${pedidoId}/pagos/${cobro.id}`, {
      method: "PATCH",
      body: JSON.stringify({ fecha_pactada: fechaPactada }),
    });
    setLoading(false);
    if (err) setError(err);
    else onDone();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Editar fecha de cobro"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={guardar} disabled={loading || !fechaPactada}>Guardar</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Input label="Fecha pactada de cobro" type="date" value={fechaPactada} onChange={(e) => setFechaPactada(e.target.value)} />
        <ErrorBanner message={error} />
      </div>
    </Modal>
  );
}

function viajesDevoluciones(viajes: Viaje[]): number {
  return viajes.filter((v) => v.tipo === "recojo" && v.estado !== "cancelado").reduce((a, v) => a + Number(v.total ?? 0), 0);
}

// Por qué este viaje no se puede cambiar y qué hacer en su lugar (null = sí se puede).
function porQueNoSeEdita(v: Viaje, hayPendiente = false, sePuedeEntregar = true): string | null {
  const otro = hayPendiente
    ? "Si la clienta quiere otro producto, agrégalo en el viaje de entrega que todavía no sale."
    : "Si la clienta quiere otro producto, crea un nuevo viaje de entrega.";
  if (v.estado === "cancelado") return null;
  if (v.tipo === "recojo") {
    if (v.estado === "terminado") return null;
    return (v.recibidas ?? 0) > 0
      ? `Almacén ya recibió ${v.recibidas} de las prendas que devuelve la clienta, así que este viaje de regreso ya no se puede editar ni cancelar. Quedará como terminado cuando almacén reciba las que faltan. Si la clienta quiere devolver otra prenda, crea un nuevo viaje de regreso.`
      : null;
  }
  if (v.estado === "enviado") {
    return `Este viaje ya salió${v.solo_directo ? "" : " de almacén"}, así que sus productos ya no se pueden cambiar. ${otro}${sePuedeEntregar ? " Cuando la clienta reciba este viaje, márcalo como entregado." : ""}`;
  }
  if (v.estado === "terminado") {
    return `La clienta ya recibió este viaje, así que sus productos ya no se pueden cambiar. ${otro} Si quiere devolver o cambiar una prenda, crea un viaje de regreso.`;
  }
  return null;
}

function ViajeCard({
  viaje,
  inconsistencias,
  onEdit,
  onCancel,
  onEntregado,
  onEnviar,
  hayPendiente,
}: {
  viaje: Viaje;
  hayPendiente?: boolean;
  inconsistencias?: any[];
  onEdit?: (viaje: Viaje) => void;
  onCancel?: (viaje: Viaje) => void;
  onEntregado?: (viaje: Viaje) => void;
  onEnviar?: (viaje: Viaje) => void;
}) {
  const esRegreso = viaje.tipo === "recojo";
  const tieneInconsistencia = (inconsistencias ?? []).length > 0;
  const recibidas = esRegreso ? viaje.recibidas ?? 0 : 0;
  // Un regreso con prendas ya recibidas no se edita ni se cancela: solo falta que llegue el resto.
  const esActivo = (viaje.estado === "programado" || viaje.estado === "alistado") && recibidas === 0;
  const esTerminado = viaje.estado === "enviado" || viaje.estado === "terminado";
  const seEnviaAqui = esActivo && Boolean(viaje.solo_directo) && Boolean(onEnviar);

  const borderClass = esRegreso
    ? esTerminado ? "border-red-200" : "border-red-400"
    : esTerminado ? "border-emerald-200" : "border-emerald-400";
  const headerBg = esRegreso
    ? esTerminado ? "bg-red-50" : "bg-red-100"
    : esTerminado ? "bg-emerald-50" : "bg-emerald-100";
  const headerBorder = esRegreso
    ? esTerminado ? "border-red-100" : "border-red-200"
    : esTerminado ? "border-emerald-100" : "border-emerald-200";

  return (
    <div className={`overflow-hidden rounded-xl border ${tieneInconsistencia ? "border-red-400 ring-2 ring-red-200" : borderClass} ${viaje.estado === "terminado" ? "opacity-75" : ""}`}>
      <div className={`flex flex-wrap items-center gap-2 border-b ${headerBorder} ${headerBg} px-4 py-3`}>
        <Link href={`/almacen/${viaje.id}`} className="text-sm font-semibold text-blue-600 hover:underline">
          {viaje.codigo}
        </Link>
        <Badge color={esRegreso ? "red" : "green"}>{esRegreso ? "Regreso" : "Entrega"}</Badge>
        <Badge color={ESTADO_BADGE[viaje.estado] ?? "slate"}>
          {VIAJE_ESTADO_LABEL[viaje.estado] ?? viaje.estado}
        </Badge>
        {esRegreso && viaje.motivo_recojo && (
          <Badge color={viaje.motivo_recojo === "cambio" ? "purple" : "red"}>
            {viaje.motivo_recojo === "cambio" ? "Cambio" : "Devolución"}
          </Badge>
        )}
        <span className="ml-auto text-xs text-slate-400">
          {viaje.fecha ? new Date(viaje.fecha + "T00:00:00").toLocaleDateString("es-PE") : "Sin fecha"}
        </span>
        {!esRegreso && viaje.estado === "enviado" && onEntregado && (
          <Button size="sm" variant="success" onClick={() => onEntregado(viaje)}>
            Marcar entregado
          </Button>
        )}
        {seEnviaAqui && (
          <Button size="sm" variant="success" onClick={() => onEnviar!(viaje)}>
            Enviar
          </Button>
        )}
        {esActivo && onEdit && (
          <Button size="sm" variant="secondary" onClick={() => onEdit(viaje)}>
            Editar
          </Button>
        )}
        {esActivo && onCancel && (
          <Button size="sm" variant="danger" onClick={() => onCancel(viaje)}>
            Cancelar
          </Button>
        )}
      </div>
      <div className="p-4">
        {tieneInconsistencia && (
          <div className="mb-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">
            <p className="font-semibold">⚠ Hay productos demás</p>
            {inconsistencias!.map((inc: any) => (
              <p key={inc.id}>{inc.descripcion}</p>
            ))}
          </div>
        )}
        {(viaje.sin_registrar ?? 0) > 0 && (
          <div className="mb-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            <p className="font-semibold">
              Falta registrar la devolución de {viaje.sin_registrar === 1 ? "1 prenda" : `${viaje.sin_registrar} prendas`}
            </p>
            <p className="mt-0.5">
              Pregunta a almacén si ya llegó y falta registrarla. Si la clienta todavía no la devuelve, coordina con ella
              la nueva fecha.
            </p>
          </div>
        )}
        {seEnviaAqui && (
          <p className="mb-2 rounded-lg bg-cyan-50 px-3 py-2 text-xs text-cyan-800">
            Este viaje sale directo desde Gamarra y no pasa por almacén. Cuando salga, márcalo aquí con &quot;Enviar&quot;.
          </p>
        )}
        {onEdit && porQueNoSeEdita(viaje, hayPendiente, Boolean(onEntregado)) && (
          <p className="mb-2 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">{porQueNoSeEdita(viaje, hayPendiente, Boolean(onEntregado))}</p>
        )}
        {viaje.direccion && <p className="mb-2 text-xs text-slate-500">Dirección: {viaje.direccion}</p>}
        {viaje.observaciones && (
          <p className="mb-2 rounded-lg bg-amber-50 px-3 py-2 text-xs italic text-amber-700">
            📝 {viaje.observaciones}
          </p>
        )}
        {esRegreso && (
          <div className="mb-2 flex flex-wrap gap-3 text-xs">
            <span className="text-slate-500">
              Programado:{" "}
              <strong className="text-slate-700">
                {viaje.fecha ? new Date(viaje.fecha + "T00:00:00").toLocaleDateString("es-PE") : "—"}
              </strong>
            </span>
            {viaje.fecha_devolucion && (
              <span className="text-emerald-600">
                Devuelto:{" "}
                <strong>
                  {new Date(viaje.fecha_devolucion).toLocaleDateString("es-PE")}
                </strong>
              </span>
            )}
          </div>
        )}
        <div className="space-y-1">
          {viaje.lineas.length === 0 ? (
            <p className="text-sm text-slate-400">Sin productos.</p>
          ) : (
            <>
              {viaje.lineas.filter((l) => {
                const vpuCount = l.vpu_count ?? 0;
                const esEntregaEnviado = viaje.tipo === "entrega" && (viaje.estado === "enviado" || viaje.estado === "terminado");
                if (esEntregaEnviado) return true;
                return !(vpuCount > 0 && vpuCount > l.cantidad);
              }).map((l) => (
                <div
                  key={l.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 bg-white px-3 py-2 text-sm"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <MiniFoto url={l.foto_url} nombre={l.producto_nombre} />
                    <div className="min-w-0">
                      <p className="font-medium text-slate-800">
                        {l.producto_nombre}{" "}
                        <span className="text-xs font-normal text-slate-400">({l.imei})</span>
                      </p>
                      <p className="text-xs text-slate-500">
                        {l.entalle
                          ? `${l.talla_stock_nombre ?? "—"} → ${l.talla_vendida_nombre ?? "Sin talla"}`
                          : l.talla_vendida_nombre ?? l.talla_stock_nombre ?? "Sin talla"}{" "}
                        · x{l.cantidad}
                        {l.es_extra_motorizado ? " · +motorizado" : ""}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {viaje.estado === "cancelado" ? (
                      <Badge color="slate">Cancelado</Badge>
                    ) : l.estado === "oculto" || l.estado === "devuelto" || (l.devolucion && viaje.estado === "terminado") ? (
                      <Badge color="green">Devuelto</Badge>
                    ) : l.devolucion ? (
                      <Badge color="red">Pendiente de devolución</Badge>
                    ) : null}
                    <span className="text-sm font-semibold text-slate-800">S/ {Number(l.subtotal).toFixed(2)}</span>
                  </div>
                </div>
              ))}
              {viaje.lineas.filter((l) => {
                const esEntregaEnviado = viaje.tipo === "entrega" && (viaje.estado === "enviado" || viaje.estado === "terminado");
                if (esEntregaEnviado) return false;
                const vpuCount = l.vpu_count ?? 0;
                return vpuCount > 0 && vpuCount > l.cantidad;
              }).length > 0 && (
                <div className="mt-2 rounded-lg border-2 border-red-200 bg-red-50 p-2">
                  <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-red-600">
                    Pendientes de devolver
                  </p>
                  {viaje.lineas.filter((l) => {
                    const vpuCount = l.vpu_count ?? 0;
                    return vpuCount > 0 && vpuCount > l.cantidad;
                  }).map((l) => {
                    const vpuCount = l.vpu_count ?? 0;
                    const exceso = vpuCount - l.cantidad;
                    return (
                      <div
                        key={l.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-red-200 bg-white px-3 py-2 text-sm"
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <MiniFoto url={l.foto_url} nombre={l.producto_nombre} />
                          <div className="min-w-0">
                            <p className="font-medium text-red-800">
                              {l.producto_nombre}{" "}
                              <span className="text-xs font-normal text-red-400">({l.imei})</span>
                            </p>
                            <p className="text-xs text-red-500">
                              {l.entalle
                                ? `${l.talla_stock_nombre ?? "—"} → ${l.talla_vendida_nombre ?? "Sin talla"}`
                                : l.talla_vendida_nombre ?? l.talla_stock_nombre ?? "Sin talla"}{" "}
                              · x{l.cantidad}
                              {" · "}
                              <span className="font-semibold">Retirar {exceso} u.</span>
                            </p>
                          </div>
                        </div>
                        <Badge color="red">{exceso} para devolver</Badge>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2 text-sm">
          <span className="text-xs text-slate-400">
            {esRegreso
              ? "Valor de lo devuelto"
              : viaje.costo_envio > 0
                ? "Total (incluye envío)"
                : "Total"}
          </span>
          <span className="font-bold text-slate-800">
            S/ {Number(viaje.total).toFixed(2)}
          </span>
        </div>
      </div>
    </div>
  );
}

type LineaViajeNueva = {
  key: string;
  imei: string;
  nombre: string;
  talla_stock: string | null;
  talla_stock_nombre: string | null;
  talla_vendida: string | null;
  talla_vendida_nombre: string | null;
  producto_id: string;
  cantidad: number;
  precio: number;
  entalle: boolean;
  genero: string;
  es_extra_motorizado: boolean;
  vpu_count: number;
  pendiente_retorno: boolean;
  vpu_a_restar: number;
  detalle_id?: string;
  es_gamarra?: boolean;
  gamarra_modo?: ModoGamarra | null;
};

// Unidades libres en la sede de un producto Gamarra y talla, descontando lo que ya toman otras
// líneas del formulario y sumando lo que estas ya tenían reservado al abrirlo.
function sedeLibre(
  tallasPorProducto: Record<string, TallaOpc[]>,
  lineas: { producto_id: string; talla_stock: string | null; cantidad: number; gamarra_modo?: ModoGamarra | null }[],
  reservado: Record<string, number>,
  productoId: string,
  tallaId: string | null
): number {
  const enSede = (tallasPorProducto[productoId] ?? []).find((t) => t.id === tallaId)?.stock_sede ?? 0;
  const usadas = lineas
    .filter((l) => l.producto_id === productoId && l.talla_stock === tallaId && l.gamarra_modo === "alistar")
    .reduce((a, l) => a + l.cantidad, 0);
  return Math.max(0, enSede + (reservado[`${productoId}|${tallaId}`] ?? 0) - usadas);
}

// Lo que las líneas ya tomaban de la sede al abrir el formulario (sin contar lo ya alistado).
function reservadoEnSede(
  lineas: { producto_id: string; talla_stock: string | null; cantidad: number; gamarra_modo?: ModoGamarra | null; vpu_count?: number }[]
): Record<string, number> {
  const r: Record<string, number> = {};
  for (const l of lineas) {
    if (l.gamarra_modo !== "alistar") continue;
    const k = `${l.producto_id}|${l.talla_stock}`;
    r[k] = (r[k] ?? 0) + l.cantidad;
  }
  return r;
}

// Nuevo viaje de ENTREGA: agrega productos a un pedido ya entregado, con su
// propia fecha, dirección y costo de envío.
function NuevoViajeEntregaModal({
  pedidoId,
  pedido,
  onClose,
  onDone,
}: {
  pedidoId: string;
  pedido: Pedido;
  onClose: () => void;
  onDone: () => void;
}) {
  const [fecha, setFecha] = useState(
    pedido.fecha_entrega ?? new Date().toISOString().slice(0, 10)
  );
  const [direccion, setDireccion] = useState(pedido.direccion_entrega ?? "");
  const [observaciones, setObservaciones] = useState(pedido.observaciones ?? "");
  const [costoEnvio, setCostoEnvio] = useState("");
  const [productos, setProductos] = useState<ProductoOpc[]>([]);
  const [tallasPorProducto, setTallasPorProducto] = useState<
    Record<string, TallaOpc[]>
  >({});
  const [productoId, setProductoId] = useState("");
  const [tallaStock, setTallaStock] = useState("");
  const [entalle, setEntalle] = useState(false);
  const [tallaVendida, setTallaVendida] = useState("");
  const [cantidad, setCantidad] = useState("1");
  const [precio, setPrecio] = useState("");
  const [genero, setGenero] = useState("dama");
  const [modo, setModo] = useState<ModoGamarra>("directo");
  const [lineas, setLineas] = useState<LineaViajeNueva[]>([]);
  const [nuevoN, setNuevoN] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api<{ productos: ProductoOpc[] }>("/api/productos").then(
      ({ data }) => setProductos(data?.productos ?? [])
    );
  }, []);

  function cargarTallas(pid: string) {
    api<{ tallas: TallaOpc[] }>(
      "/api/tallas?producto_id=" + pid
    ).then(({ data }) => {
      const ts = data?.tallas ?? [];
      setTallasPorProducto((prev) => ({ ...prev, [pid]: ts }));
    });
  }

  useEffect(() => {
    if (productoId) {
      setTallaStock("");
      setEntalle(false);
      setTallaVendida("");
      setModo("directo");
      cargarTallas(productoId);
    }
  }, [productoId]);

  const dispLocal = (pid: string, tid: string) => {
    const t = (tallasPorProducto[pid] ?? []).find((x) => x.id === tid);
    const base = t?.cantidad_ventas ?? 0;
    const yaSumado = lineas
      .filter((l) => l.producto_id === pid && (l.talla_stock ?? l.talla_vendida) === tid)
      .reduce((a, l) => a + l.cantidad, 0);
    return base - yaSumado;
  };

  const esGamarraSel = productos.find((p) => p.id === productoId)?.es_dropship === true;
  const sedeSel = sedeLibre(tallasPorProducto, lineas, {}, productoId, tallaStock || null);

  function agregar() {
    setError(null);
    if (!productoId) return;
    const p = productos.find((x) => x.id === productoId);
    const cant = Number(cantidad);
    if (!p || !cant || cant <= 0) {
      setError("Indica una cantidad válida");
      return;
    }
    if (!tallaStock && tallasPorProducto[productoId]?.length) {
      setError("Elige la talla");
      return;
    }
    const stockId = tallaStock || null;
    const modoGamarra: ModoGamarra | null = p.es_dropship ? modo : null;
    if (modoGamarra === "alistar" && cant > sedeSel) {
      setError(`En la sede solo hay ${sedeSel} libre(s) de esa talla`);
      return;
    }
    const vendidaId = entalle ? tallaVendida || tallaStock : tallaStock;
    if (stockId && dispLocal(productoId, stockId) < cant) {
      setError(`Stock insuficiente: solo hay ${dispLocal(productoId, stockId)} disponible en esa talla`);
      return;
    }
    const tallas = tallasPorProducto[productoId] ?? [];
    const stockSel = tallas.find((t) => t.id === stockId);
    const vendidaSel = tallas.find((t) => t.id === vendidaId);
    const claveMerge = `${p.id}|${stockId}|${vendidaId}|${modoGamarra ?? ""}|${Number(precio || 0)}`;
    const idxExistente = lineas.findIndex(
      (l) => `${l.producto_id}|${l.talla_stock}|${l.talla_vendida}|${l.gamarra_modo ?? ""}|${Number(l.precio)}` === claveMerge
    );
    if (
      modoGamarra === "directo" &&
      !confirmarPedirAGamarra(p.nombre, tallas.find((t) => t.id === stockId)?.nombre ?? null, sedeSel)
    ) return;
    if (idxExistente >= 0) {
      setLineas((prev) =>
        prev.map((l, i) =>
          i === idxExistente
            ? { ...l, cantidad: l.cantidad + cant }
            : l
        )
      );
    } else {
      setNuevoN((n) => n + 1);
      setLineas((prev) => [
        ...prev,
        {
          key: `nuevo-${nuevoN}`,
          imei: p.imei,
          nombre: p.nombre,
          talla_stock: stockId,
          talla_stock_nombre: stockSel?.nombre ?? null,
          talla_vendida: vendidaId || null,
          talla_vendida_nombre: vendidaSel?.nombre ?? null,
          producto_id: p.id,
          cantidad: cant,
          precio: Number(precio || 0),
          entalle: Boolean(stockId && vendidaId && stockId !== vendidaId),
          es_gamarra: p.es_dropship === true,
          gamarra_modo: modoGamarra,
          genero,
          es_extra_motorizado: false,
          vpu_count: 0,
          pendiente_retorno: false,
          vpu_a_restar: 0,
        },
      ]);
    }
    setProductoId("");
    setTallaStock("");
    setEntalle(false);
    setTallaVendida("");
    setCantidad("1");
    setPrecio("");
  }

  function quitar(key: string) {
    setLineas((prev) => prev.filter((l) => l.key !== key));
  }

  async function guardar() {
    setError(null);
    if (lineas.length === 0) {
      setError("Agrega al menos un producto al viaje");
      return;
    }
    if (!fecha) {
      setError("Indica la fecha del viaje");
      return;
    }
    setLoading(true);
    const { error: e } = await api("/api/viajes", {
      method: "POST",
      body: JSON.stringify({
        pedido_id: pedidoId,
        tipo: "entrega",
        fecha,
        direccion: direccion || null,
        observaciones: observaciones.trim() || null,
        costo_envio: Number(costoEnvio || 0),
        lineas: lineas.map((l) => ({
          producto_id: l.producto_id,
          talla_stock: l.talla_stock,
          talla_vendida: l.entalle ? l.talla_vendida : l.talla_stock,
          entalle: l.entalle,
          cantidad: l.cantidad,
          precio_unitario: l.precio,
          genero: l.genero,
          es_extra_motorizado: l.es_extra_motorizado,
          gamarra_modo: l.gamarra_modo ?? null,
        })),
      }),
    });
    setLoading(false);
    if (e) setError(e);
    else onDone();
  }

  const tallas = tallasPorProducto[productoId] ?? [];

  return (
    <Modal
      open
      onClose={onClose}
      title="Nuevo viaje de entrega"
      xwide
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={guardar} disabled={loading}>
            {loading ? "Guardando..." : "Crear viaje"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Input label="Fecha del viaje" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} />
          <div className="md:col-span-2">
            <Input label="Dirección" value={direccion} onChange={(e) => setDireccion(e.target.value)} />
          </div>
          <Input label="Costo de envío (S/)" type="number" step="0.01" value={costoEnvio} onChange={(e) => setCostoEnvio(e.target.value)} />
        </div>
        <Textarea
          label="Observaciones del viaje (color, talla, indicaciones...)"
          value={observaciones}
          onChange={(e) => setObservaciones(e.target.value)}
          rows={2}
          placeholder="Ej: Vestido rosa, talla M"
        />
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-blue-700">
            Agregar producto
          </h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
            <ProductoCombobox label="Producto" productos={productos} value={productoId} onChange={setProductoId} className="md:col-span-12" />
            <Select label="Talla" value={tallaStock} onChange={(e) => { setTallaStock(e.target.value); setTallaVendida(e.target.value); }} className="md:col-span-3">
              <option value="">Sin talla</option>
              {tallas.filter((t) => dispLocal(productoId, t.id) > 0).length > 0 ? (
                tallas
                  .filter((t) => dispLocal(productoId, t.id) > 0)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.nombre} ({textoDisp(dispLocal(productoId, t.id))})
                    </option>
                  ))
              ) : (
                <option value="" disabled>Sin stock</option>
              )}
            </Select>
            <div className="md:col-span-2">
              <label className="mb-1 flex h-5 cursor-pointer items-center gap-1.5 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={entalle}
                  onChange={(e) => {
                    setEntalle(e.target.checked);
                    if (e.target.checked && !tallaVendida) setTallaVendida(tallaStock);
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                Entallar a
              </label>
              {entalle && (
                <Select value={tallaVendida} onChange={(e) => setTallaVendida(e.target.value)}>
                  <option value="">Sin talla</option>
                  {tallas.map((t) => (
                    <option key={t.id} value={t.id}>{t.nombre}</option>
                  ))}
                </Select>
              )}
            </div>
            <Input label="Cantidad" type="number" min={1} value={cantidad} onChange={(e) => setCantidad(e.target.value)} className="md:col-span-2" />
            <Input label="Precio (S/)" type="number" step="0.01" value={precio} onChange={(e) => setPrecio(e.target.value)} className="md:col-span-3" />
            <Select label="Género" value={genero} onChange={(e) => setGenero(e.target.value)} className="md:col-span-2">
              <option value="dama">Dama</option>
              <option value="caballero">Caballero</option>
            </Select>
          </div>
            {esGamarraSel && tallaStock && (
              <OrigenGamarra modo={modo} enSede={sedeSel} onChange={setModo} className="mt-3" />
            )}
          <Button onClick={agregar} disabled={!productoId} className="mt-3 w-full">
            <span className="text-2xl leading-none">+</span> Añadir este producto
          </Button>
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Productos del viaje{lineas.length > 0 ? ` (${lineas.length})` : ""}
          </h3>
          {lineas.length === 0 && <p className="text-sm text-slate-400">Sin productos.</p>}
          <div className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200">
            {lineas.map((l) => (
              <div key={l.key} className="p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-base font-semibold text-slate-800">
                    {l.nombre} <span className="text-sm font-normal text-slate-400">({l.imei})</span>
                  </p>
                  <Button size="sm" variant="danger" onClick={() => quitar(l.key)}>Quitar</Button>
                </div>
                <p className="mt-1 text-sm text-slate-500">
                  {l.entalle
                    ? `${l.talla_stock_nombre ?? "—"} → ${l.talla_vendida_nombre ?? "Sin talla"}`
                    : l.talla_vendida_nombre ?? l.talla_stock_nombre ?? "Sin talla"}{" "}
                  · x{l.cantidad} · S/ {(l.cantidad * l.precio).toFixed(2)}
                  {l.es_gamarra && (l.gamarra_modo === "alistar" ? " · Desde sede" : " · Desde Gamarra")}
                </p>
              </div>
            ))}
          </div>
        </div>

        <ErrorBanner message={error} />
      </div>
    </Modal>
  );
}

type LineaRegreso = { detalle_id: string; cantidad: string; precio: string };

// Viaje de REGRESO (recojo): quita productos del pedido entregado. Se elige
// cuánto se devuelve y cuánto se descuenta por prenda (0 permitido).
function ViajeRegresoModal({
  pedidoId,
  detalles,
  onClose,
  onDone,
}: {
  pedidoId: string;
  detalles: Detalle[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [motivo, setMotivo] = useState("devolucion");
  const [fecha, setFecha] = useState(new Date().toISOString().slice(0, 10));
  const [observaciones, setObservaciones] = useState("");
  const [lineas, setLineas] = useState<LineaRegreso[]>(() =>
    detalles.map((d) => ({
      detalle_id: d.id,
      cantidad: "0",
      precio: String(d.precio_unitario ?? 0),
    }))
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  function actualizar(detalleId: string, patch: Partial<LineaRegreso>) {
    setLineas((prev) => prev.map((l) => (l.detalle_id === detalleId ? { ...l, ...patch } : l)));
  }

  async function guardar() {
    setError(null);
    const elegidas = lineas
      .filter((l) => Number(l.cantidad) > 0)
      .map((l) => ({ ...l, cantidad: Number(l.cantidad), precio: Number(l.precio) }));
    if (elegidas.length === 0) {
      setError("Indica al menos un producto y su cantidad a devolver");
      return;
    }
    for (const l of elegidas) {
      const d = detalles.find((x) => x.id === l.detalle_id)!;
      if (l.cantidad > Number(d.cantidad)) {
        setError(`Solo hay ${d.cantidad} de ${d.producto_nombre} para devolver`);
        return;
      }
      if (l.precio < 0) {
        setError("El costo a devolver no puede ser negativo");
        return;
      }
    }
    setLoading(true);
    const { error: e } = await api("/api/viajes", {
      method: "POST",
      body: JSON.stringify({
        pedido_id: pedidoId,
        tipo: "recojo",
        motivo,
        fecha,
        observaciones: observaciones.trim() || null,
        lineas: elegidas.map((l) => ({
          detalle_id: l.detalle_id,
          cantidad: l.cantidad,
          precio_devolucion: l.precio,
        })),
      }),
    });
    setLoading(false);
    if (e) setError(e);
    else onDone();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Viaje de regreso (recojo)"
      xwide
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={guardar} disabled={loading}>
            {loading ? "Guardando..." : "Crear viaje de regreso"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <Select label="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)}>
            <option value="devolucion">Devolución</option>
            <option value="cambio">Cambio</option>
          </Select>
          <Input
            label="Fecha programada para la devolución"
            type="date"
            value={fecha}
            onChange={(e) => setFecha(e.target.value)}
          />
        </div>
        <Textarea
          label="Observaciones del viaje (motivo, estado, indicaciones...)"
          value={observaciones}
          onChange={(e) => setObservaciones(e.target.value)}
          rows={2}
          placeholder="Ej: Talla no llegó, se cambia por S"
        />
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
          Al crear el regreso, los productos salen del viaje de entrega y quedan pendientes de
          devolución en este viaje. La unidad devuelta vuelve al almacén con su talla actual.
        </p>
        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Productos a devolver
          </h3>
          {detalles.length === 0 && <p className="text-sm text-slate-400">Sin productos devolubles.</p>}
          <div className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200">
            {detalles.map((d) => {
              const l = lineas.find((x) => x.detalle_id === d.id)!;
              return (
                <div key={d.id} className="p-4">
                  <p className="text-base font-semibold text-slate-800">
                    {d.producto_nombre}{" "}
                    <span className="text-sm font-normal text-slate-400">({d.imei})</span>
                  </p>
                  <p className="mb-3 mt-0.5 text-sm text-slate-500">
                    {d.entalle
                      ? `${d.talla_stock_nombre ?? "—"} → ${d.talla_vendida_nombre ?? "Sin talla"}`
                      : d.talla_vendida_nombre ?? "Sin talla"}{" "}
                    · entregado x{d.cantidad} · S/ {Number(d.precio_unitario).toFixed(2)} c/u
                  </p>
                  <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <Input
                      label="Cantidad a devolver"
                      type="number"
                      min={0}
                      max={d.cantidad}
                      value={l.cantidad}
                      onChange={(e) => actualizar(d.id, { cantidad: e.target.value })}
                    />
                    <Input
                      label="Costo a devolver (S/) por prenda"
                      type="number"
                      step="0.01"
                      min={0}
                      value={l.precio}
                      onChange={(e) => actualizar(d.id, { precio: e.target.value })}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <ErrorBanner message={error} />
      </div>
    </Modal>
  );
}

const METODOS_POR_TIPO: Record<string, string[]> = {
  envio: ["a_domicilio", "agencia"],
  visita: ["a_domicilio", "local_peri"],
};
const EMPRESA_POR_TIPO: Record<string, string[]> = {
  envio: ["olva", "shalom", "otros"],
  visita: ["motorizado"],
};
const METODO_LABEL: Record<string, string> = {
  a_domicilio: "A domicilio",
  agencia: "Agencia",
  local_peri: "Local PERI",
};
const EMPRESA_LABEL: Record<string, string> = {
  motorizado: "Motorizado",
  olva: "Olva",
  shalom: "Shalom",
  otros: "Otros",
};

function EditarPedidoModal({
  pedidoId,
  pedido,
  deuda,
  onClose,
  onDone,
}: {
  pedidoId: string;
  pedido: Pedido;
  deuda: number;
  onClose: () => void;
  onDone: () => void;
}) {
  const [fechaEntrega, setFechaEntrega] = useState(pedido.fecha_entrega ?? "");
  const [tipoPedido, setTipoPedido] = useState(pedido.tipo_pedido ?? "envio");
  const [metodoEntrega, setMetodoEntrega] = useState(pedido.metodo_entrega ?? "agencia");
  const [empresaEnvio, setEmpresaEnvio] = useState(pedido.empresa_envio ?? "olva");
  const [direccion, setDireccion] = useState(pedido.direccion_entrega ?? "");
  const [ciudad, setCiudad] = useState(pedido.ciudad ?? "");
  const [canalVenta, setCanalVenta] = useState(pedido.canal_venta ?? "whatsapp");
  const [costoEnvio, setCostoEnvio] = useState(String(pedido.costo_envio ?? 0));
  const [metodoPago, setMetodoPago] = useState(pedido.metodo_pago ?? "efectivo");
  const [partes, setPartes] = useState(String(pedido.partes_a_pagar ?? 1));
  const [observaciones, setObservaciones] = useState(pedido.observaciones ?? "");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirmacion, setConfirmacion] = useState<string[] | null>(null);

  function cambiarTipoPedido(tipo: string) {
    setTipoPedido(tipo);
    setMetodoEntrega(tipo === "envio" ? "agencia" : "a_domicilio");
    setEmpresaEnvio(tipo === "envio" ? "olva" : "motorizado");
  }

  async function enviar() {
    setError(null);
    setLoading(true);
    const { error } = await api(`/api/pedidos/${pedidoId}`, {
      method: "PATCH",
      body: JSON.stringify({
        fecha_entrega: fechaEntrega || null,
        tipo_pedido: tipoPedido,
        metodo_entrega: metodoEntrega,
        empresa_envio: empresaEnvio,
        direccion_entrega: direccion || null,
        ciudad: ciudad || null,
        canal_venta: canalVenta,
        costo_envio: Number(costoEnvio || 0),
        metodo_pago: metodoPago,
        partes_a_pagar: Number(partes || 1),
        observaciones: observaciones || null,
        confirmado: true, // las consecuencias ya se mostraron en este mismo formulario
      }),
    });
    setLoading(false);
    if (error) setError(error);
    else onDone();
  }

  function guardar() {
    const nuevoCosto = Number(costoEnvio || 0);
    const costoAnterior = Number(pedido.costo_envio ?? 0);
    const cambioCosto = nuevoCosto !== costoAnterior;
    const cambioPartes = Number(partes || 1) !== Number(pedido.partes_a_pagar ?? 1);

    const mensajes: string[] = [];
    if (cambioCosto) {
      const subtotalProductos = Number(pedido.monto_total ?? 0) - costoAnterior;
      const nuevoTotal = subtotalProductos + nuevoCosto;
      const pagada = deuda <= 0;
      if (nuevoCosto > costoAnterior) {
        if (pagada) {
          mensajes.push(
            "Aumentaste el costo de envío y la deuda ya estaba totalmente pagada; esto la volverá a activar."
          );
        } else {
          mensajes.push(
            `Esto aumenta el monto registrado que debe pagar el cliente en S/ ${(nuevoTotal - Number(pedido.monto_total ?? 0)).toFixed(2)}.`
          );
        }
      } else {
        if (pagada) {
          mensajes.push(
            "La deuda ya está pagada; reducir el costo de envío hace que el cliente nos haya pagado más de lo que debía."
          );
        } else {
          mensajes.push("Esto reduce el monto registrado que debe pagar el cliente.");
        }
      }
    }
    if (cambioPartes) {
      mensajes.push("Esto cambia las partes a pagar del pedido.");
    }

    if (mensajes.length > 0) {
      setConfirmacion(mensajes);
      return;
    }
    enviar();
  }

  return (
    <>
    <Modal
      open
      onClose={onClose}
      title="Editar pedido"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={guardar} disabled={loading}>{loading ? "Guardando..." : "Guardar"}</Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Input label="Fecha de entrega" type="date" value={fechaEntrega} onChange={(e) => setFechaEntrega(e.target.value)} />
        <Select label="Tipo de pedido" value={tipoPedido} onChange={(e) => cambiarTipoPedido(e.target.value)}>
          <option value="envio">Envío</option>
          <option value="visita">Visita</option>
        </Select>
        <Select label="Método de entrega" value={metodoEntrega} onChange={(e) => setMetodoEntrega(e.target.value)}>
          {METODOS_POR_TIPO[tipoPedido].map((m) => (
            <option key={m} value={m}>{METODO_LABEL[m]}</option>
          ))}
        </Select>
        <Select label="Empresa de envío" value={empresaEnvio} onChange={(e) => setEmpresaEnvio(e.target.value)}>
          {EMPRESA_POR_TIPO[tipoPedido].map((e) => (
            <option key={e} value={e}>{EMPRESA_LABEL[e]}</option>
          ))}
        </Select>
        <Select label="Canal de venta" value={canalVenta} onChange={(e) => setCanalVenta(e.target.value)}>
          <option value="whatsapp">WhatsApp</option>
          <option value="facebook">Facebook</option>
          <option value="instagram">Instagram</option>
          <option value="tiktok">TikTok</option>
          <option value="telefono">Teléfono</option>
          <option value="otro">Otro</option>
        </Select>
        <Input label="Costo de envío (S/)" type="number" step="0.01" value={costoEnvio} onChange={(e) => setCostoEnvio(e.target.value)} />
        <Select label="Método de pago" value={metodoPago} onChange={(e) => setMetodoPago(e.target.value)}>
          <option value="yape">Yape</option>
          <option value="bcp">BCP</option>
          <option value="interbank">Interbank</option>
          <option value="bbva">BBVA</option>
          <option value="scotiabank">Scotiabank</option>
          <option value="plin">Plin</option>
          <option value="banco_nacion">Banco de la Nación</option>
          <option value="tarjeta_link">Tarjeta (Link)</option>
          <option value="efectivo">Efectivo</option>
        </Select>
        <Input label="Partes a pagar" type="number" min={1} value={partes} onChange={(e) => setPartes(e.target.value)} />
        <Input label="Dirección de entrega" value={direccion} onChange={(e) => setDireccion(e.target.value)} />
        <Input label="Ciudad" value={ciudad} onChange={(e) => setCiudad(e.target.value)} />
        <div className="md:col-span-2">
          <Input label="Observaciones" value={observaciones} onChange={(e) => setObservaciones(e.target.value)} />
        </div>
        <div className="md:col-span-2">
          <ErrorBanner message={error} />
        </div>
      </div>
    </Modal>
    {confirmacion && (
      <Modal
        open
        onClose={() => setConfirmacion(null)}
        title="Confirmar cambios"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmacion(null)}>Cancelar</Button>
            <Button
              onClick={() => {
                setConfirmacion(null);
                enviar();
              }}
            >
              Sí, guardar
            </Button>
          </>
        }
      >
        <div className="space-y-2">
          {confirmacion.map((m, i) => (
            <p key={i} className="text-sm text-slate-700">{m}</p>
          ))}
          <p className="pt-1 text-sm font-medium text-slate-800">¿Estás seguro?</p>
        </div>
      </Modal>
    )}
    </>
  );
}

type LineaEditable = {
  id: string;
  imei: string;
  nombre: string;
  talla_stock: string | null;
  talla_stock_nombre: string | null;
  talla_vendida: string | null;
  talla_vendida_nombre: string | null;
  producto_id: string;
  cantidad: number;
  precio: number;
  entalle: boolean;
  genero?: string;
  es_extra_motorizado?: boolean;
  es_gamarra?: boolean;
  gamarra_modo?: ModoGamarra | null;
  esNueva?: boolean;
  eliminada?: boolean;
  originalCantidad: number;
  originalPrecio: number;
  originalTallaStock: string | null;
  originalTallaVendida: string | null;
};

function EditarProductosModal({
  pedidoId,
  detalles,
  onClose,
}: {
  pedidoId: string;
  detalles: Detalle[];
  onClose: () => void;
}) {
  const [productos, setProductos] = useState<ProductoOpc[]>([]);
  const [tallas, setTallas] = useState<TallaOpc[]>([]);
  const [tallasPorProducto, setTallasPorProducto] = useState<
    Record<string, TallaOpc[]>
  >({});
  const [productoId, setProductoId] = useState("");
  const [tallaStock, setTallaStock] = useState("");
  const [entalle, setEntalle] = useState(false);
  const [tallaVendida, setTallaVendida] = useState("");
  const [cantidad, setCantidad] = useState("1");
  const [precio, setPrecio] = useState("");
  const [genero, setGenero] = useState("dama");
  const [modo, setModo] = useState<ModoGamarra>("directo");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [nuevoN, setNuevoN] = useState(0);
  const [lineas, setLineas] = useState<LineaEditable[]>(() =>
    detalles.map((d) => ({
      id: d.id,
      imei: d.imei,
      nombre: d.producto_nombre,
      talla_stock: d.talla_stock,
      talla_stock_nombre: d.talla_stock_nombre,
      talla_vendida: d.talla_vendida,
      talla_vendida_nombre: d.talla_vendida_nombre ?? d.talla,
      producto_id: d.producto_id,
      cantidad: d.cantidad,
      precio: d.precio_unitario,
      entalle: d.entalle,
      genero: d.genero ?? "dama",
      es_extra_motorizado: d.es_extra_motorizado,
      es_gamarra: d.es_gamarra ?? false,
      gamarra_modo: d.gamarra_modo ?? null,
      originalCantidad: d.cantidad,
      originalPrecio: d.precio_unitario,
      originalTallaStock: d.talla_stock,
      originalTallaVendida: d.talla_vendida,
    }))
  );

  const [reservaInicial] = useState(() => reservadoEnSede(detalles));

  function cargarTallas(pid: string) {
    api<{ tallas: TallaOpc[] }>(
      "/api/tallas?producto_id=" + pid
    ).then(({ data }) => {
      const ts = data?.tallas ?? [];
      setTallas(ts);
      setTallasPorProducto((prev) => ({ ...prev, [pid]: ts }));
    });
  }

  useEffect(() => {
    api<{ productos: ProductoOpc[] }>("/api/productos").then(({ data }) =>
      setProductos(data?.productos ?? [])
    );
    const ids = [...new Set(detalles.map((d) => d.producto_id))];
    for (const pid of ids) cargarTallas(pid);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (productoId) {
      setTallaStock("");
      setEntalle(false);
      setTallaVendida("");
      setModo("directo");
      cargarTallas(productoId);
    }
  }, [productoId]);

  function actualizarLinea(id: string, patch: Partial<LineaEditable>) {
    setLineas((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  }

  // Delta local por (producto_id|talla_stock): lo que este pedido sumaría/quitaría
  // del stock de ventas con los cambios pendientes. La talla que consume stock es
  // SIEMPRE la talla stock (la unidad física que se toma y modifica).
  function deltasLocal() {
    const deltas: Record<string, number> = {};
    for (const l of lineas) {
      const origen = l.talla_stock ?? l.talla_vendida;
      if (!origen) continue;
      const k = `${l.producto_id}|${origen}`;
      if (l.esNueva && l.eliminada) continue;
      if (!l.esNueva && l.eliminada) {
        deltas[k] = (deltas[k] ?? 0) + l.originalCantidad;
        continue;
      }
      if (l.esNueva) {
        deltas[k] = (deltas[k] ?? 0) - l.cantidad;
      } else {
        deltas[k] = (deltas[k] ?? 0) + (l.originalCantidad - l.cantidad);
      }
    }
    return deltas;
  }

  const deltas = deltasLocal();

  // Disponible local por (producto, talla): cantidad_ventas (ya excluye este
  // pedido) + deltas pendientes.
  const dispLocal = (pid: string, tid: string) => {
    const t = (tallasPorProducto[pid] ?? []).find((x) => x.id === tid);
    const base = t?.cantidad_ventas ?? 0;
    return base + (deltas[`${pid}|${tid}`] ?? 0);
  };

  const esGamarraSel = productos.find((p) => p.id === productoId)?.es_dropship === true;
  const sedeSel = sedeLibre(tallasPorProducto, lineas, reservaInicial, productoId, tallaStock || null);

  function agregar() {
    setError(null);
    if (!productoId) return;
    const p = productos.find((x) => x.id === productoId);
    const cant = Number(cantidad);
    if (!p || !cant || cant <= 0) {
      setError("Indica una cantidad válida");
      return;
    }
    // "Talla" es la talla de stock (origen): consume stock. Si se marca "Entallar a",
    // la talla vendida (destino) se toma del select; si no, es la misma.
    if (!tallaStock && tallasPorProducto[productoId]?.length) {
      setError("Elige la talla");
      return;
    }
    const stockId = tallaStock || null;
    const modoGamarra: ModoGamarra | null = p.es_dropship ? modo : null;
    if (modoGamarra === "alistar" && cant > sedeSel) {
      setError(`En la sede solo hay ${sedeSel} libre(s) de esa talla`);
      return;
    }
    const vendidaId = entalle ? (tallaVendida || tallaStock) : tallaStock;
    if (stockId && dispLocal(productoId, stockId) < cant) {
      setError(`Stock insuficiente: solo hay ${dispLocal(productoId, stockId)} disponible en esa talla`);
      return;
    }
    const stockSel = tallas.find((t) => t.id === stockId);
    const vendidaSel = tallas.find((t) => t.id === vendidaId);
    const claveMerge = `${p.id}|${stockId}|${vendidaId}|${modoGamarra ?? ""}|${Number(precio || 0)}`;
    const idxExistente = lineas.findIndex(
      (l) => `${l.producto_id}|${l.talla_stock}|${l.talla_vendida}|${l.gamarra_modo ?? ""}|${Number(l.precio)}` === claveMerge
    );
    if (
      modoGamarra === "directo" &&
      !confirmarPedirAGamarra(p.nombre, tallas.find((t) => t.id === stockId)?.nombre ?? null, sedeSel)
    ) return;
    if (idxExistente >= 0) {
      setLineas((prev) =>
        prev.map((l, i) =>
          i === idxExistente
            ? { ...l, cantidad: l.cantidad + cant }
            : l
        )
      );
    } else {
      setNuevoN((n) => n + 1);
      setLineas((prev) => [
        ...prev,
        {
          id: `nuevo-${nuevoN}`,
          imei: p.imei,
          nombre: p.nombre,
          talla_stock: stockId,
          talla_stock_nombre: stockSel?.nombre ?? null,
          talla_vendida: vendidaId || null,
          talla_vendida_nombre: vendidaSel?.nombre ?? null,
          producto_id: p.id,
          cantidad: cant,
          precio: Number(precio || 0),
          entalle: Boolean(stockId && vendidaId && stockId !== vendidaId),
          es_gamarra: p.es_dropship === true,
          gamarra_modo: modoGamarra,
          genero,
          esNueva: true,
          originalCantidad: cant,
          originalPrecio: Number(precio || 0),
          originalTallaStock: stockId,
          originalTallaVendida: vendidaId || null,
        },
      ]);
    }
    setProductoId("");
    setTallaStock("");
    setEntalle(false);
    setTallaVendida("");
    setCantidad("1");
    setPrecio("");
  }

  function quitar(l: LineaEditable) {
    setError(null);
    if (lineas.filter((x) => !x.eliminada).length === 1) {
      setError("El pedido no puede quedar sin productos: primero agrega el que lo reemplaza, o cierra esto y cancela el pedido.");
      return;
    }
    if (!window.confirm("¿Quitar este producto del pedido?")) return;
    if (l.esNueva) {
      setLineas((prev) => prev.filter((x) => x.id !== l.id));
      return;
    }
    actualizarLinea(l.id, { eliminada: true });
  }

  async function guardarTodo() {
    setError(null);
    setLoading(true);

    // Todo en una sola llamada: o se guarda completo o no se cambia nada.
    const { error: e, desistio } = await apiConfirmando(`/api/pedidos/${pedidoId}/productos`, {
      method: "PUT",
      body: {
        lineas: lineas
          .filter((l) => !l.eliminada)
          .map((l) => ({
            detalle_id: l.esNueva ? null : l.id,
            producto_id: l.producto_id,
            talla_stock: l.talla_stock,
            talla_vendida: l.entalle ? l.talla_vendida : l.talla_stock,
            entalle: l.entalle,
            cantidad: Number(l.cantidad),
            precio_unitario: Number(l.precio),
            genero: l.genero,
            es_extra_motorizado: l.es_extra_motorizado ?? false,
            gamarra_modo: l.gamarra_modo ?? null,
          })),
      },
      pregunta: "Al guardar estos cambios:",
    });
    setLoading(false);
    if (e) setError(e);
    else if (!desistio) onClose();
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Editar productos"
      xwide
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={guardarTodo} disabled={loading}>
            {loading ? "Guardando..." : "Listo"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="rounded-lg border border-blue-200 bg-blue-50 p-3">
          <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-blue-700">
            Agregar producto
          </h3>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
            <ProductoCombobox label="Producto" productos={productos} value={productoId} onChange={setProductoId} className="md:col-span-12" />
            <Select label="Talla" value={tallaStock} onChange={(e) => { setTallaStock(e.target.value); setTallaVendida(e.target.value); }} className="md:col-span-3">
              <option value="">Sin talla</option>
              {tallas.filter((t) => dispLocal(productoId, t.id) > 0).length > 0 ? (
                tallas
                  .filter((t) => dispLocal(productoId, t.id) > 0)
                  .map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.nombre} ({textoDisp(dispLocal(productoId, t.id))})
                    </option>
                  ))
              ) : (
                <option value="" disabled>Sin stock</option>
              )}
            </Select>
            <div className="md:col-span-2">
              <label className="mb-1 flex h-5 cursor-pointer items-center gap-1.5 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={entalle}
                  onChange={(e) => {
                    setEntalle(e.target.checked);
                    if (e.target.checked && !tallaVendida) setTallaVendida(tallaStock);
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                Entallar a
              </label>
              {entalle && (
                <Select
                  value={tallaVendida}
                  onChange={(e) => setTallaVendida(e.target.value)}
                >
                  <option value="">Sin talla</option>
                  {tallas.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.nombre}
                    </option>
                  ))}
                </Select>
              )}
            </div>
            <Input label="Cantidad" type="number" min={1} value={cantidad} onChange={(e) => setCantidad(e.target.value)} className="md:col-span-2" />
            <Input label="Precio (S/)" type="number" step="0.01" value={precio} onChange={(e) => setPrecio(e.target.value)} className="md:col-span-3" />
            <Select label="Género" value={genero} onChange={(e) => setGenero(e.target.value)} className="md:col-span-2">
              <option value="dama">Dama</option>
              <option value="caballero">Caballero</option>
            </Select>
            </div>
            {esGamarraSel && tallaStock && (
              <OrigenGamarra modo={modo} enSede={sedeSel} onChange={setModo} className="mt-3" />
            )}
            <Button
              onClick={agregar}
              disabled={!productoId}
              className="mt-3 w-full"
            >
              <span className="text-2xl leading-none">+</span>
              Añadir este producto
            </Button>
        </div>

        <div className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Productos del pedido{lineas.length > 0 ? ` (${lineas.length})` : ""}
          </h3>
          {lineas.length === 0 && <p className="text-sm text-slate-400">Sin productos.</p>}
          <div className="divide-y divide-slate-100 overflow-hidden rounded-lg border border-slate-200">
            {lineas
              .filter((l) => !l.eliminada)
              .map((l) => (
                <div key={l.id} className="p-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-base font-semibold text-slate-800">
                        {l.nombre} <span className="text-sm font-normal text-slate-400">({l.imei})</span>
                      </p>
                    </div>
                    <Button size="sm" variant="danger" onClick={() => quitar(l)}>Quitar</Button>
                  </div>
                  <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-12">
                    <div className="md:col-span-3">
                      <label className="mb-1 block text-xs font-medium text-slate-600">Talla</label>
                      <select
                        value={l.talla_stock ?? ""}
                        onChange={(e) => {
                          const v = e.target.value || null;
                          const stockNombre =
                            (tallasPorProducto[l.producto_id] ?? []).find((t) => t.id === v)?.nombre ?? null;
                          const vendidaId = l.entalle ? l.talla_vendida : v;
                          const vendidaNombre = l.entalle
                            ? l.talla_vendida_nombre
                            : stockNombre;
                          actualizarLinea(l.id, {
                            talla_stock: v,
                            talla_stock_nombre: stockNombre,
                            talla_vendida: vendidaId,
                            talla_vendida_nombre: vendidaNombre,
                            entalle: Boolean(v && vendidaId && v !== vendidaId),
                          });
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                        title="Talla en stock: la unidad que se toma (la que consume stock)"
                      >
                        <option value="">Sin talla</option>
                        {(tallasPorProducto[l.producto_id] ?? [])
                          .filter((t) => t.id === l.talla_stock || dispLocal(l.producto_id, t.id) > 0)
                          .map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.nombre} ({textoDisp(dispLocal(l.producto_id, t.id))})
                            </option>
                          ))}
                      </select>
                    </div>
                    <div className="md:col-span-3">
                      <label className="mb-1 flex h-4 cursor-pointer items-center gap-1.5 text-xs font-medium text-slate-600">
                        <input
                          type="checkbox"
                          checked={l.entalle}
                          onChange={(e) => {
                            const on = e.target.checked;
                            const vendidaId = on ? l.talla_vendida || l.talla_stock : l.talla_stock;
                            const vendidaNombre = on
                              ? l.talla_vendida_nombre || l.talla_stock_nombre
                              : l.talla_stock_nombre;
                            actualizarLinea(l.id, {
                              entalle: on,
                              talla_vendida: vendidaId,
                              talla_vendida_nombre: vendidaNombre,
                            });
                          }}
                          className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                        />
                        Entallar a
                      </label>
                      {l.entalle ? (
                        <select
                          value={l.talla_vendida ?? ""}
                          onChange={(e) => {
                            const v = e.target.value || null;
                            actualizarLinea(l.id, {
                              talla_vendida: v,
                              talla_vendida_nombre:
                                (tallasPorProducto[l.producto_id] ?? []).find((t) => t.id === v)?.nombre ?? null,
                              entalle: Boolean(l.talla_stock && v && l.talla_stock !== v),
                            });
                          }}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                          title="Talla vendida (destino): lo que pidió el cliente, no limitada por stock"
                        >
                          <option value="">Sin talla</option>
                          {(tallasPorProducto[l.producto_id] ?? []).map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.nombre}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-400">—</p>
                      )}
                    </div>
                    <div className="md:col-span-2">
                      <label className="mb-1 block text-xs font-medium text-slate-600">Cantidad</label>
                      <input
                        type="number"
                        min={1}
                        value={l.cantidad}
                        onChange={(e) => actualizarLinea(l.id, { cantidad: Number(e.target.value) })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="mb-1 block text-xs font-medium text-slate-600">Precio unitario</label>
                      <input
                        type="number"
                        step="0.01"
                        min={0}
                        value={l.precio}
                        onChange={(e) => actualizarLinea(l.id, { precio: Math.max(0, Number(e.target.value)) })}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="mb-1 block text-xs font-medium text-slate-600">Subtotal</label>
                      <p className="rounded-lg bg-slate-50 px-3 py-2 text-right text-sm font-semibold text-slate-800">
                        S/ {(l.cantidad * l.precio).toFixed(2)}
                      </p>
                    </div>
                  </div>
                  {l.es_gamarra && (
                    <OrigenGamarra
                      className="mt-3"
                      modo={l.gamarra_modo ?? null}
                      enSede={sedeLibre(
                        tallasPorProducto,
                        lineas.filter((x) => x.id !== l.id && !x.eliminada),
                        reservaInicial,
                        l.producto_id,
                        l.talla_stock
                      )}
                      onChange={(m) => {
                        const libres = sedeLibre(
                          tallasPorProducto,
                          lineas.filter((x) => x.id !== l.id && !x.eliminada),
                          reservaInicial,
                          l.producto_id,
                          l.talla_stock
                        );
                        if (m === "directo" && l.gamarra_modo !== "directo" && !confirmarPedirAGamarra(l.nombre, l.talla_stock_nombre, libres)) return;
                        actualizarLinea(l.id, { gamarra_modo: m });
                      }}
                    />
                  )}
                </div>
              ))}
          </div>
        </div>

        <ErrorBanner message={error} />
      </div>
    </Modal>
  );
}

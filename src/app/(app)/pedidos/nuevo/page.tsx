"use client";

import { useEffect, useState, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { Button, Input, Select, Modal, ErrorBanner } from "@/components/ui";
import { textoDisp } from "@/lib/tallasUi";
import { BuscadorImagen } from "@/components/BuscadorImagen";

type Producto = {
  id: string;
  imei: string;
  nombre: string;
  tipo_talla?: string;
  es_dropship?: boolean;
  foto_url?: string | null;
  // stock de ventas: [tipo de talla][nombre de talla] = unidades libres
  stock_ventas?: Record<string, Record<string, number>>;
};

// ¿Se puede vender algo de este producto? Dropship y "sin talla" no manejan stock por
// talla (siempre disponibles). Si la API no trajo el dato, no se marca como agotado.
function sinStock(p: Producto): boolean {
  if (p.es_dropship || p.tipo_talla === "sin_talla" || !p.stock_ventas) return false;
  return !Object.values(p.stock_ventas).some((porTalla) =>
    Object.values(porTalla).some((n) => n > 0)
  );
}
type Talla = { id: string; nombre: string; cantidad: number; cantidad_ventas: number; stock_sede?: number };
type Cliente = {
  id: string;
  nombre: string;
  apellido: string | null;
  telefono: string;
  direccion: string | null;
};

type Linea = {
  producto_id: string;
  talla_stock: string | null;
  talla_stock_nombre: string | null;
  talla_vendida: string | null;
  talla_vendida_nombre: string | null;
  cantidad: number;
  precio_unitario: number;
  genero: string;
  entalle: boolean;
  es_extra_motorizado: boolean;
  imei: string;
  nombre: string;
  // Solo Gamarra: de dónde sale. "directo" = desde Gamarra; "alistar" = de la sede (almacén).
  es_gamarra?: boolean;
  gamarra_modo?: "directo" | "alistar" | null;
};

// Aviso al guardar: línea Gamarra pedida a Gamarra aunque la sede tiene esa talla.
type AvisoSede = { idx: number; imei: string; nombre: string; talla: string; enSede: number };

type ConflictoStock = {
  producto_id: string;
  talla_id: string;
  producto_imei: string;
  producto_nombre: string;
  talla_nombre: string;
  cantidad: number;
  disponible: number;
  pedidos: {
    codigo: string | null;
    estado: string;
    cliente: string | null;
    cantidad: number;
  }[];
};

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

export default function NuevoPedidoPage() {
  const router = useRouter();

  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [vendedoras, setVendedoras] = useState<{ id: string; nombre: string }[]>([]);
  const [miId, setMiId] = useState("");
  const [miNombre, setMiNombre] = useState("");
  const [vendedora1, setVendedora1] = useState("");
  const [vendedora2, setVendedora2] = useState("");
  const [vendedora3, setVendedora3] = useState("");
  const [productos, setProductos] = useState<Producto[]>([]);
  const [tallas, setTallas] = useState<Talla[]>([]);
  const [qCliente, setQCliente] = useState("");
  const [clienteAbierto, setClienteAbierto] = useState(false);
  const [cliente, setCliente] = useState<Cliente | null>(null);
  const [showNuevoCliente, setShowNuevoCliente] = useState(false);

  const [fechaEntrega, setFechaEntrega] = useState("");
  const [tipoPedido, setTipoPedido] = useState("envio");
  const [metodoEntrega, setMetodoEntrega] = useState("agencia");
  const [empresaEnvio, setEmpresaEnvio] = useState("olva");
  const [direccion, setDireccion] = useState("");
  const [ciudad, setCiudad] = useState("");
  const [ubicacionMaps, setUbicacionMaps] = useState("");
  const [canalVenta, setCanalVenta] = useState("whatsapp");
  const [costoEnvio, setCostoEnvio] = useState("0");
  const [metodoPago, setMetodoPago] = useState("efectivo");
  const [partes, setPartes] = useState("1");
  const [pagoInicial, setPagoInicial] = useState("no");
  const [montoPrimerPago, setMontoPrimerPago] = useState("");
  const [fechaPagoParte2, setFechaPagoParte2] = useState("");
  const [comprobanteArchivo, setComprobanteArchivo] = useState<File | null>(null);
  const [subiendo, setSubiendo] = useState(false);
  const [observaciones, setObservaciones] = useState("");
  const [regalo, setRegalo] = useState("");

  const [lineas, setLineas] = useState<Linea[]>([]);
  const [prodQ, setProdQ] = useState("");
  const [prodAbierto, setProdAbierto] = useState(false);
  const [selProducto, setSelProducto] = useState("");
  const [selTalla, setSelTalla] = useState("");
  const [selEntallar, setSelEntallar] = useState(false);
  const [selTallaVendida, setSelTallaVendida] = useState("");
  const [selCantidad, setSelCantidad] = useState("1");
  const [selModo, setSelModo] = useState<"directo" | "alistar">("directo");
  const [avisoSede, setAvisoSede] = useState<{ confirmar: boolean; items: AvisoSede[] } | null>(null);
  const [selPrecio, setSelPrecio] = useState("");
  const [selGenero, setSelGenero] = useState("dama");

  // Errores por campo (campo en rojo + mensaje al lado) y resumen junto a los botones de guardar.
  const [errCampos, setErrCampos] = useState<Record<string, string>>({});
  const [errGuardar, setErrGuardar] = useState<string | null>(null);
  const quitarErr = (k: string) => {
    setErrGuardar(null);
    setErrCampos((prev) => {
      if (!(k in prev)) return prev;
      const { [k]: _omit, ...resto } = prev;
      void _omit;
      return resto;
    });
  };
  const [loading, setLoading] = useState(false);
  const [conflictos, setConflictos] = useState<ConflictoStock[] | null>(null);

  const recuadroRef = useRef<HTMLDivElement>(null);
  const [btnTam, setBtnTam] = useState<number | null>(null);

  useEffect(() => {
    const el = recuadroRef.current;
    if (!el) return;
    const medir = () => {
      setBtnTam(window.innerWidth >= 768 ? el.offsetHeight : null);
    };
    medir();
    const ro = new ResizeObserver(medir);
    ro.observe(el);
    window.addEventListener("resize", medir);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", medir);
    };
  }, []);

  useEffect(() => {
    api<{ productos: Producto[] }>("/api/productos").then(({ data }) =>
      setProductos(data?.productos ?? [])
    );
  }, []);

  useEffect(() => {
    api<{ user: { id: string; nombre: string } }>("/api/auth/me").then(({ data }) => {
      const u = data?.user;
      if (!u) return;
      setMiId(u.id);
      setMiNombre(u.nombre);
      setVendedora1(u.id);
      setVendedora2(u.id);
      setVendedora3(u.id);
    });
    api<{ vendedoras: { id: string; nombre: string }[] }>("/api/vendedoras").then(({ data }) => {
      setVendedoras(data?.vendedoras ?? []);
    });
  }, []);

  // Sugerencias de cliente mientras se escribe
  useEffect(() => {
    const q = qCliente.trim();
    if (!q) {
      setClientes([]);
      return;
    }
    const t = setTimeout(async () => {
      const { data } = await api<{ clientes: Cliente[] }>(
        "/api/clientes?q=" + encodeURIComponent(q)
      );
      setClientes(data?.clientes ?? []);
    }, 250);
    return () => clearTimeout(t);
  }, [qCliente]);

  useEffect(() => {
    if (selProducto) {
      setSelTalla("");
      setSelEntallar(false);
      setSelTallaVendida("");
      setSelCantidad("1");
      setSelModo("directo");
      api<{ tallas: Talla[] }>("/api/tallas?producto_id=" + selProducto).then(({ data }) =>
        setTallas(data?.tallas ?? [])
      );
    } else {
      setTallas([]);
    }
  }, [selProducto]);

  const hoyISO = new Date().toISOString().slice(0, 10);
  const fechaPasada = fechaEntrega ? fechaEntrega < hoyISO : false;

  const tallaSel = tallas.find((t) => t.id === selTalla);

  // Los productos que manejan tallas (no dropship / no "sin_talla") exigen elegir
  // una talla de stock con stock disponible antes de poder añadirlos.
  const productoSeleccionado = productos.find((p) => p.id === selProducto);
  const requiereTalla = !!productoSeleccionado && productoSeleccionado.tipo_talla !== "sin_talla";

  // El campo "Talla" es la talla de STOCK (origen): la unidad física que se toma.
  // El entalle es opcional: la talla vendida (destino) se llena con la misma talla
  // si el checkbox no está marcado, y no está limitada por stock cuando lo está.
  const disponible = tallaSel?.cantidad_ventas ?? 0;
  const cantidadExcede = selTalla ? Number(selCantidad) > disponible : false;
  const tallasConStock = tallas.filter((t) => t.cantidad_ventas > 0);

  // Gamarra: se puede pedir "desde sede" solo si la sede (almacén) tiene esa talla libre
  // (descontando lo que ya se eligió de la sede en este mismo pedido).
  const esGamarraSel = !!productos.find((p) => p.id === selProducto)?.es_dropship;
  const yaDeSede = lineas
    .filter((l) => l.producto_id === selProducto && l.talla_stock === selTalla && l.gamarra_modo === "alistar")
    .reduce((a, l) => a + l.cantidad, 0);
  const sedeLibre = Math.max(0, (tallaSel?.stock_sede ?? 0) - yaDeSede);
  const modoEfectivo: "directo" | "alistar" = esGamarraSel && selModo === "alistar" && sedeLibre > 0 ? "alistar" : "directo";

  const filtradosProd = useMemo(() => {
    const q = prodQ.trim().toLowerCase();
    const base = q
      ? productos.filter((p) => p.nombre.toLowerCase().includes(q) || p.imei.toLowerCase().includes(q))
      : productos;
    // Primero los que tienen stock; dentro de cada grupo se conserva el orden por nombre.
    return [...base.filter((p) => !sinStock(p)), ...base.filter((p) => sinStock(p))].slice(0, 20);
  }, [prodQ, productos]);

  const opcionesVendedoras = useMemo(() => {
    const lista = [...vendedoras];
    if (miId && !lista.some((v) => v.id === miId)) {
      lista.unshift({ id: miId, nombre: miNombre || "Yo (creador del pedido)" });
    }
    return lista;
  }, [vendedoras, miId, miNombre]);

  const montoLineas = lineas.reduce((acc, l) => acc + l.cantidad * l.precio_unitario, 0);
  const total = montoLineas + Number(costoEnvio || 0);

  function cambiarTipoPedido(tipo: string) {
    setTipoPedido(tipo);
    setMetodoEntrega(tipo === "envio" ? "agencia" : "a_domicilio");
    setEmpresaEnvio(tipo === "envio" ? "olva" : "motorizado");
  }

  function elegirProducto(p: Producto) {
    quitarErr("producto");
    setSelProducto(p.id);
    setProdQ(`${p.nombre} (${p.imei})`);
    setProdAbierto(false);
  }

  function agregarLinea() {
    setErrCampos((prev) => {
      const { talla: _t, cantidad: _c, ...resto } = prev;
      void _t; void _c;
      return resto;
    });
    if (!selProducto) return;
    const p = productos.find((x) => x.id === selProducto);
    const cant = Number(selCantidad);
    const precio = Number(selPrecio);
    if (!p || !cant || cant <= 0) return;

    const requiere = p.tipo_talla !== "sin_talla";
    if (requiere && !selTalla) {
      setErrCampos((prev) => ({ ...prev, talla: "Elige una talla con stock para añadir este producto." }));
      return;
    }

    // "Talla" es la talla de stock (origen): es la que consume stock.
    // La talla vendida (destino) se llena sola con la misma si no hay entalle.
    const tallaStockId = selTalla || null;
    const tallaVendidaIdFinal = selEntallar ? (selTallaVendida || selTalla) : selTalla;
    const modoGamarra: "directo" | "alistar" | null = p.es_dropship ? modoEfectivo : null;
    if (modoGamarra === "alistar" && cant > sedeLibre) {
      setErrCampos((prev) => ({
        ...prev,
        cantidad: `En la sede solo hay ${sedeLibre} unidad(es) libres de esa talla.`,
      }));
      return;
    }

    if (tallaStockId) {
      const yaEnLineas = lineas
        .filter((l) => l.producto_id === p.id && l.talla_stock === tallaStockId)
        .reduce((acc, l) => acc + l.cantidad, 0);
      if (yaEnLineas + cant > disponible) {
        setErrCampos((prev) => ({
          ...prev,
          cantidad: `Supera el stock: hay ${disponible} unidad(es) en esa talla y ya tienes ${yaEnLineas} en la lista.`,
        }));
        return;
      }
    }

    // Si ya existe una línea con el mismo (producto, talla_stock, talla_vendida), mergear cantidades.
    const claveMerge = `${p.id}|${tallaStockId}|${tallaVendidaIdFinal}|${modoGamarra ?? ""}`;
    const idxExistente = lineas.findIndex(
      (l) => `${l.producto_id}|${l.talla_stock}|${l.talla_vendida}|${l.gamarra_modo ?? ""}` === claveMerge
    );
    if (idxExistente >= 0) {
      setLineas((prev) =>
        prev.map((l, i) =>
          i === idxExistente
            ? { ...l, cantidad: l.cantidad + cant }
            : l
        )
      );
    } else {
      setLineas((prev) => [
        ...prev,
        {
          producto_id: p.id,
          talla_stock: tallaStockId,
          talla_stock_nombre: tallaSel?.nombre ?? null,
          talla_vendida: tallaVendidaIdFinal || null,
          talla_vendida_nombre: (tallas.find((t) => t.id === tallaVendidaIdFinal)?.nombre) ?? null,
          cantidad: cant,
          precio_unitario: precio,
          genero: selGenero,
          entalle: Boolean(tallaStockId && tallaVendidaIdFinal && tallaStockId !== tallaVendidaIdFinal),
          es_extra_motorizado: false,
          imei: p.imei,
          nombre: p.nombre,
          es_gamarra: p.es_dropship === true,
          gamarra_modo: modoGamarra,
        },
      ]);
    }
    setSelModo("directo");
    setSelProducto("");
    setProdQ("");
    setSelTalla("");
    setSelEntallar(false);
    setSelTallaVendida("");
    setSelCantidad("1");
    setSelPrecio("");
    quitarErr("productos");
  }

  async function guardar(confirmar: boolean, opciones?: { saltarAviso?: boolean; lineas?: Linea[] }) {
    setErrGuardar(null);
    const lineasUsar = opciones?.lineas ?? lineas;
    const faltas: Record<string, string> = {};
    if (lineasUsar.length === 0)
      faltas.productos = selProducto
        ? "Elegiste un producto pero no lo añadiste: toca «Añadir este producto» antes de guardar."
        : "Agrega al menos un producto al pedido.";
    if (confirmar && !cliente) faltas.cliente = "Falta seleccionar el cliente.";
    if (confirmar && !fechaEntrega) faltas.fecha = "Falta indicar la fecha de entrega.";
    if (Object.keys(faltas).length > 0) {
      setErrCampos(faltas);
      const nombres: Record<string, string> = { productos: "productos", cliente: "cliente", fecha: "fecha de entrega" };
      setErrGuardar(`No se puede guardar: falta ${Object.keys(faltas).map((k) => nombres[k]).join(", ")}.`);
      const primero = ["cliente", "productos", "fecha"].find((k) => faltas[k]);
      document.getElementById(`campo-${primero}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    setErrCampos({});

    // Líneas Gamarra pedidas a Gamarra aunque la sede tiene esa talla: se avisa antes de guardar
    // para que puedan cambiarlas a "desde sede" (relee el stock de la sede en este momento).
    if (!opciones?.saltarAviso) {
      const idsGam = [...new Set(lineasUsar.filter((l) => l.es_gamarra && l.gamarra_modo === "directo").map((l) => l.producto_id))];
      if (idsGam.length > 0) {
        const frescos = await Promise.all(
          idsGam.map((pid) =>
            api<{ tallas: Talla[] }>("/api/tallas?producto_id=" + pid).then(({ data }) => [pid, data?.tallas ?? []] as const)
          )
        );
        const sedePorClave: Record<string, number> = {};
        for (const [pid, ts] of frescos) for (const t of ts) sedePorClave[`${pid}|${t.id}`] = t.stock_sede ?? 0;
        // Lo que este pedido ya toma de la sede (líneas "alistar") no está libre.
        for (const l of lineasUsar) {
          if (l.es_gamarra && l.gamarra_modo === "alistar") {
            const k = `${l.producto_id}|${l.talla_stock}`;
            if (k in sedePorClave) sedePorClave[k] -= l.cantidad;
          }
        }
        const items: AvisoSede[] = [];
        lineasUsar.forEach((l, idx) => {
          if (!(l.es_gamarra && l.gamarra_modo === "directo")) return;
          const libre = sedePorClave[`${l.producto_id}|${l.talla_stock}`] ?? 0;
          if (libre > 0) {
            items.push({ idx, imei: l.imei, nombre: l.nombre, talla: l.talla_stock_nombre ?? "—", enSede: libre });
            sedePorClave[`${l.producto_id}|${l.talla_stock}`] = libre - l.cantidad;
          }
        });
        if (items.length > 0) {
          setAvisoSede({ confirmar, items });
          return;
        }
      }
    }
    setLoading(true);

    // Si viene comprobante (parte única y pagó), subirlo primero a Google Drive.
    let linkComprobante: string | null = null;
    if (confirmar && Number(partes) === 1 && pagoInicial === "si" && comprobanteArchivo) {
      setSubiendo(true);
      const fd = new FormData();
      fd.append("archivo", comprobanteArchivo);
      const r = await api<{ ok: boolean; comprobante?: string; error?: string }>(
        "/api/pagos/comprobante",
        { method: "POST", body: fd }
      );
      if (r.error || !r.data?.ok || !r.data.comprobante) {
        setSubiendo(false);
        setErrGuardar(`No se pudo subir el comprobante: ${r.error || "intenta de nuevo."}`);
        setLoading(false);
        return;
      }
      linkComprobante = r.data.comprobante;
    }

    // Batch único: el servidor relee el stock de ventas, valida todo el lote y
    // rechaza con { conflictos } si algo dejaría el stock en negativo.
    const { data, error: err } = await api<{
      pedido?: any;
      conflictos?: ConflictoStock[];
    }>("/api/pedidos", {
      method: "POST",
      body: JSON.stringify({
        confirmar,
        cliente_id: cliente?.id ?? null,
        vendedora_1_id: vendedora1 || miId,
        vendedora_contribuyente_id: vendedora2 || miId,
        vendedora_contribuyente_2_id: vendedora3 || miId,
        fecha_entrega: fechaEntrega,
        tipo_pedido: tipoPedido,
        metodo_entrega: metodoEntrega,
        empresa_envio: empresaEnvio,
        direccion_entrega: direccion || null,
        ciudad: ciudad || null,
        ubicacion_maps: ubicacionMaps || null,
        canal_venta: canalVenta,
        costo_envio: Number(costoEnvio || 0),
        metodo_pago: metodoPago,
        partes_a_pagar: Number(partes || 1),
        monto_primer_pago:
          Number(partes) === 1
            ? pagoInicial === "si"
              ? total
              : null
            : montoPrimerPago
              ? Number(montoPrimerPago)
              : null,
        fecha_siguiente_pago: Number(partes) > 1 ? fechaPagoParte2 || null : null,
        comprobante:
          Number(partes) === 1 && pagoInicial === "si" && linkComprobante
            ? linkComprobante
            : null,
        observaciones: observaciones || null,
        regalo: regalo || null,
        lineas: lineasUsar.map((l) => ({
          gamarra_modo: l.es_gamarra ? l.gamarra_modo ?? "directo" : null,
          producto_id: l.producto_id,
          talla_stock: l.talla_stock,
          talla_vendida: l.talla_vendida,
          cantidad: l.cantidad,
          precio_unitario: l.precio_unitario,
          genero: l.genero,
          entalle: l.entalle,
          es_extra_motorizado: l.es_extra_motorizado,
        })),
      }),
    });

    setLoading(false);
    setSubiendo(false);
    if (err || !data?.pedido) {
      if (data?.conflictos && data.conflictos.length > 0) {
        setConflictos(data.conflictos);
        return;
      }
      return setErrGuardar(`No se pudo guardar el pedido: ${err ?? "error desconocido."}`);
    }

    router.push(`/pedidos/${data.pedido.id}`);
    router.refresh();
  }

  // "Usar el de la sede": pasa las líneas avisadas a "desde sede" (lo que no alcance en la sede
  // se queda como Gamarra) y vuelve a guardar sin repetir el aviso.
  function usarSede() {
    if (!avisoSede) return;
    const { confirmar, items } = avisoSede;
    const nuevas: Linea[] = [];
    lineas.forEach((l, idx) => {
      const aviso = items.find((a) => a.idx === idx);
      if (!aviso) {
        nuevas.push(l);
        return;
      }
      const deSede = Math.min(l.cantidad, aviso.enSede);
      nuevas.push({ ...l, cantidad: deSede, gamarra_modo: "alistar" });
      if (l.cantidad > deSede) nuevas.push({ ...l, cantidad: l.cantidad - deSede, gamarra_modo: "directo" });
    });
    setLineas(nuevas);
    setAvisoSede(null);
    guardar(confirmar, { saltarAviso: true, lineas: nuevas });
  }

  return (
    <div>
      <h1 className="mb-6 text-2xl font-bold text-slate-800">Nuevo pedido</h1>

      <div className="space-y-6">
        <section
          id="campo-cliente"
          className={`rounded-xl border bg-white p-5 ${errCampos.cliente ? "border-red-400 ring-2 ring-red-100" : "border-slate-200"}`}
        >
          <h2 className="mb-3 text-sm font-semibold text-slate-700">Cliente</h2>
          {errCampos.cliente && <p className="mb-2 text-sm font-medium text-red-600">{errCampos.cliente}</p>}
          {cliente ? (
            <div className="flex items-center justify-between rounded-lg bg-slate-50 px-3 py-2">
              <div>
                <p className="text-sm font-medium">
                  {cliente.nombre} {cliente.apellido ?? ""}
                </p>
                <p className="text-xs text-slate-500">{cliente.telefono}</p>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setCliente(null);
                  setQCliente("");
                }}
              >
                Cambiar
              </Button>
            </div>
          ) : (
            <div className="relative">
              <Input
                danger={!!errCampos.cliente}
                placeholder="Escribe el número o nombre del cliente..."
                value={qCliente}
                onChange={(e) => {
                  setQCliente(e.target.value);
                  setClienteAbierto(true);
                }}
                onFocus={() => setClienteAbierto(true)}
                onBlur={() => setTimeout(() => setClienteAbierto(false), 150)}
              />
              {clienteAbierto && qCliente.trim() && (
                <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                  <div className="max-h-56 overflow-y-auto">
                    {clientes.length === 0 ? (
                      <button
                        onMouseDown={(e) => {
                          e.preventDefault();
                          setClienteAbierto(false);
                          setShowNuevoCliente(true);
                        }}
                        className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-blue-50"
                      >
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-blue-100 text-lg text-blue-600">
                          +
                        </span>
                        <span>
                          <span className="block text-sm font-medium text-blue-700">
                            Agregar nuevo número
                          </span>
                          <span className="block text-xs text-slate-500">{qCliente}</span>
                        </span>
                      </button>
                    ) : (
                      clientes.map((c) => (
                        <button
                          key={c.id}
                          onMouseDown={(e) => {
                            e.preventDefault();
                            setCliente(c);
                            quitarErr("cliente");
                            setQCliente("");
                            setClienteAbierto(false);
                          }}
                          className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-slate-50"
                        >
                          <div>
                            <p className="text-sm font-medium">
                              {c.nombre} {c.apellido ?? ""}
                            </p>
                            <p className="text-xs text-slate-500">{c.telefono}</p>
                          </div>
                          <span className="text-xs text-blue-600">Seleccionar</span>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-700">Vendedoras</h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Select label="Vendedora" value={vendedora1} onChange={(e) => setVendedora1(e.target.value)}>
              {opcionesVendedoras.map((v) => (
                <option key={v.id} value={v.id}>{v.nombre}</option>
              ))}
            </Select>
            <Select label="Vendedora que colaboró 1" value={vendedora2} onChange={(e) => setVendedora2(e.target.value)}>
              {opcionesVendedoras.map((v) => (
                <option key={v.id} value={v.id}>{v.nombre}</option>
              ))}
            </Select>
            <Select label="Vendedora que colaboró 2" value={vendedora3} onChange={(e) => setVendedora3(e.target.value)}>
              {opcionesVendedoras.map((v) => (
                <option key={v.id} value={v.id}>{v.nombre}</option>
              ))}
            </Select>
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-700">Entrega y pago</h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <div id="campo-fecha">
              <Input
                label="Fecha de entrega"
                type="date"
                value={fechaEntrega}
                onChange={(e) => {
                  setFechaEntrega(e.target.value);
                  quitarErr("fecha");
                }}
                danger={fechaPasada || !!errCampos.fecha}
                required
              />
              {errCampos.fecha && <p className="mt-1 text-xs font-medium text-red-600">{errCampos.fecha}</p>}
              {fechaPasada && (
                <p className="mt-1 text-xs font-medium text-red-600">
                  La fecha seleccionada ya pasó. Igual podrás crear el pedido.
                </p>
              )}
            </div>
            <Select label="Tipo de pedido" value={tipoPedido} onChange={(e) => cambiarTipoPedido(e.target.value)}>
              <option value="envio">Envío</option>
              <option value="visita">Visita</option>
            </Select>
            <Select
              label="Método de entrega"
              value={metodoEntrega}
              onChange={(e) => setMetodoEntrega(e.target.value)}
            >
              {METODOS_POR_TIPO[tipoPedido].map((m) => (
                <option key={m} value={m}>
                  {METODO_LABEL[m]}
                </option>
              ))}
            </Select>
            <Select
              label="Empresa de envío"
              value={empresaEnvio}
              onChange={(e) => setEmpresaEnvio(e.target.value)}
            >
              {EMPRESA_POR_TIPO[tipoPedido].map((e) => (
                <option key={e} value={e}>
                  {EMPRESA_LABEL[e]}
                </option>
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
            <Input
              label="Costo de envío (S/)"
              type="number"
              step="0.01"
              value={costoEnvio}
              onChange={(e) => setCostoEnvio(e.target.value)}
            />
            <Input
              label="Dirección de entrega"
              value={direccion}
              onChange={(e) => setDireccion(e.target.value)}
            />
            <Input label="Ciudad" value={ciudad} onChange={(e) => setCiudad(e.target.value)} />
            <Input
              label="Link ubicación (Maps)"
              value={ubicacionMaps}
              onChange={(e) => setUbicacionMaps(e.target.value)}
            />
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
            <Input
              label="Partes a pagar"
              type="number"
              min={1}
              value={partes}
              onChange={(e) => setPartes(e.target.value)}
            />
            {Number(partes) === 1 ? (
              <>
                <Select
                  label="¿Pagó?"
                  value={pagoInicial}
                  onChange={(e) => setPagoInicial(e.target.value)}
                >
                  <option value="no">No</option>
                  <option value="si">Sí</option>
                </Select>
                {pagoInicial === "si" && (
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
                )}
              </>
            ) : (
              <>
                <Input
                  label="Primer pago (S/)"
                  type="number"
                  step="0.01"
                  value={montoPrimerPago}
                  onChange={(e) => setMontoPrimerPago(e.target.value)}
                />
                <Input
                  label="Fecha de la parte 2"
                  type="date"
                  value={fechaPagoParte2}
                  onChange={(e) => setFechaPagoParte2(e.target.value)}
                />
              </>
            )}
            <div className="md:col-span-3">
              <Input
                label="Observaciones"
                value={observaciones}
                onChange={(e) => setObservaciones(e.target.value)}
              />
            </div>
            <div className="md:col-span-3">
              <Input
                label="Regalo (descripción)"
                value={regalo}
                onChange={(e) => setRegalo(e.target.value)}
                placeholder="Ej: parante de celular"
              />
            </div>
          </div>
        </section>

        <section
          id="campo-productos"
          className={`rounded-xl border bg-white p-5 ${errCampos.productos ? "border-red-400 ring-2 ring-red-100" : "border-slate-200"}`}
        >
          <h2 className="mb-3 text-sm font-semibold text-slate-700">Productos</h2>
          {errCampos.productos && <p className="mb-2 text-sm font-medium text-red-600">{errCampos.productos}</p>}
          <div className="flex flex-col gap-3 md:flex-row md:items-end">
            <div ref={recuadroRef} className="flex-1 rounded-lg border border-blue-200 bg-blue-50 p-3">
            <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
            <div className="relative md:col-span-3">
              <span className="mb-1 flex items-center justify-between font-medium text-slate-700">
                Producto
                <BuscadorImagen productos={productos} onElegir={(p) => elegirProducto(p as Producto)} />
              </span>
              <input
                value={prodQ}
                onChange={(e) => {
                  setProdQ(e.target.value);
                  setSelProducto("");
                  setSelTalla("");
                  setProdAbierto(true);
                }}
                onFocus={() => {
                  setProdAbierto(true);
                  if (selProducto) setProdQ("");
                }}
                onBlur={() => setTimeout(() => setProdAbierto(false), 150)}
                placeholder="Escribe para buscar (nombre o IMEI)..."
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
              />
              {prodAbierto && (
                <div className="absolute z-20 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
                  <div className="max-h-56 overflow-y-auto">
                    {filtradosProd.length === 0 && (
                      <p className="px-3 py-2 text-sm text-slate-400">Sin resultados.</p>
                    )}
                    {filtradosProd.map((p) => (
                      <button
                        key={p.id}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          elegirProducto(p);
                        }}
                        className={`flex w-full items-center justify-between px-3 py-2 text-left hover:bg-slate-50 ${
                          sinStock(p) ? "bg-slate-50" : ""
                        }`}
                      >
                        <div>
                          <p className={`text-sm font-medium ${sinStock(p) ? "text-slate-400" : ""}`}>
                            {p.nombre}
                          </p>
                          <p className={`text-xs ${sinStock(p) ? "text-slate-300" : "text-slate-500"}`}>
                            {p.imei}
                          </p>
                        </div>
                        {sinStock(p) ? (
                          <span className="text-xs font-medium text-slate-400">(sin stock)</span>
                        ) : (
                          <span className="text-xs text-blue-600">Elegir</span>
                        )}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="md:col-span-2">
            <Select label="Talla" danger={!!errCampos.talla} value={selTalla} onChange={(e) => { setSelTalla(e.target.value); setSelTallaVendida(e.target.value); setSelCantidad("1"); setSelModo("directo"); quitarErr("talla"); quitarErr("cantidad"); }}>
                {requiereTalla ? (
                  <>
                    <option value="" disabled hidden>Elige talla</option>
                    {tallasConStock.length > 0 ? (
                      tallasConStock.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.nombre} ({textoDisp(t.cantidad_ventas)})
                        </option>
                      ))
                    ) : (
                      <option value="" disabled>Sin stock</option>
                    )}
                  </>
                ) : (
                  <>
                    <option value="" hidden>Sin talla</option>
                    {tallasConStock.length > 0 ? (
                      tallasConStock.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.nombre} ({textoDisp(t.cantidad_ventas)})
                        </option>
                      ))
                    ) : (
                      <option value="" disabled>Sin stock</option>
                    )}
                  </>
                )}
            </Select>
            {errCampos.talla && <p className="mt-1 text-xs font-medium text-red-600">{errCampos.talla}</p>}
            </div>
            {esGamarraSel && selTalla && (
              <div className="md:col-span-12">
                <span className="mb-1 block text-sm font-medium text-slate-700">Se envía desde</span>
                <div className="flex flex-wrap items-end gap-3">
                  <button
                    type="button"
                    onClick={() => setSelModo("directo")}
                    className={`rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${
                      modoEfectivo === "directo"
                        ? "border-cyan-500 bg-cyan-100 text-cyan-800"
                        : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
                    }`}
                  >
                    Gamarra
                  </button>
                  <div className="flex flex-col items-start">
                    {sedeLibre > 0 && (
                      <span className="mb-0.5 text-[11px] font-semibold text-emerald-700">
                        Hay stock en sede ({sedeLibre})
                      </span>
                    )}
                    <button
                      type="button"
                      disabled={sedeLibre <= 0}
                      onClick={() => setSelModo("alistar")}
                      className={`rounded-lg border px-4 py-2 text-sm font-medium transition-colors ${
                        sedeLibre <= 0
                          ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
                          : modoEfectivo === "alistar"
                            ? "border-emerald-600 bg-emerald-600 text-white shadow"
                            : "border-emerald-500 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
                      }`}
                    >
                      Sede (almacén)
                    </button>
                  </div>
                </div>
              </div>
            )}
            <div className="md:col-span-2">
              <label className="mb-1 flex h-5 cursor-pointer items-center gap-1.5 text-sm font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={selEntallar}
                  onChange={(e) => {
                    setSelEntallar(e.target.checked);
                    if (e.target.checked && !selTallaVendida) setSelTallaVendida(selTalla);
                  }}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                Entallar a
              </label>
              {selEntallar && (
                <Select
                  value={selTallaVendida}
                  onChange={(e) => setSelTallaVendida(e.target.value)}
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
            <div className="md:col-span-1">
              <Input
                label="Cantidad"
                type="number"
                min={1}
                max={selTalla ? disponible : undefined}
                value={selCantidad}
                onChange={(e) => setSelCantidad(e.target.value)}
                danger={cantidadExcede || !!errCampos.cantidad}
              />
              {errCampos.cantidad && <p className="mt-1 text-xs font-medium text-red-600">{errCampos.cantidad}</p>}
              {selTalla && (
                <p className={`mt-1 text-xs ${cantidadExcede ? "font-medium text-red-600" : "text-slate-400"}`}>
                  Disp: {disponible}
                </p>
              )}
            </div>
            <Input
              label="Precio (S/)"
              type="number"
              step="0.01"
              value={selPrecio}
              onChange={(e) => setSelPrecio(e.target.value)}
              className="md:col-span-2"
            />
            <Select label="Género" value={selGenero} onChange={(e) => setSelGenero(e.target.value)} className="md:col-span-2">
              <option value="dama">Dama</option>
              <option value="caballero">Caballero</option>
            </Select>
            </div>
            </div>
            <Button
              onClick={agregarLinea}
              disabled={!selProducto || (requiereTalla && !selTalla)}
              className="flex w-full shrink-0 flex-col rounded-xl"
              style={btnTam ? { width: btnTam, height: btnTam } : undefined}
            >
              <span className="text-3xl leading-none">+</span>
              <span className="mt-1 text-center text-sm leading-tight">Añadir este producto</span>
            </Button>
          </div>

          {lineas.length > 0 && (
            <div className="mt-4">
              <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-400">
                Productos agregados ({lineas.length})
              </h3>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                      <th className="px-3 py-2 font-semibold">IMEI</th>
                      <th className="px-3 py-2 font-semibold">TALLA</th>
                      <th className="px-3 py-2 font-semibold">ENTALLE</th>
                      <th className="px-3 py-2 text-right font-semibold">CANTIDAD</th>
                      <th className="px-3 py-2 text-right font-semibold">PRECIO UNITARIO</th>
                      <th className="px-3 py-2 text-right font-semibold">SUBTOTAL</th>
                      <th className="px-3 py-2" />
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {lineas.map((l, i) => (
                      <tr key={i} className="bg-white">
                        <td className="px-3 py-2">
                          <span className="block font-medium">{l.imei}</span>
                          <span className="block text-xs text-slate-400">{l.nombre}</span>
                          {l.es_gamarra && (
                            <span
                              className={`mt-0.5 inline-block rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                                l.gamarra_modo === "alistar" ? "bg-emerald-100 text-emerald-700" : "bg-cyan-100 text-cyan-700"
                              }`}
                            >
                              {l.gamarra_modo === "alistar" ? "Desde sede" : "Desde Gamarra"}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-slate-600">{l.talla_vendida_nombre ?? "Sin talla"}</td>
                        <td className="px-3 py-2 text-slate-600">
                          {l.entalle ? l.talla_stock_nombre ?? "Sin talla" : "—"}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-600">{l.cantidad}</td>
                        <td className="px-3 py-2 text-right text-slate-600">S/ {l.precio_unitario.toFixed(2)}</td>
                        <td className="px-3 py-2 text-right font-medium text-slate-800">
                          S/ {(l.cantidad * l.precio_unitario).toFixed(2)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <button
                            onClick={() => setLineas((prev) => prev.filter((_, j) => j !== i))}
                            className="text-xs font-medium text-red-500 hover:text-red-700"
                          >
                            Quitar
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm text-slate-500">
                Subtotal productos: <strong>S/ {montoLineas.toFixed(2)}</strong>
              </p>
              <p className="text-sm text-slate-500">
                Envío: <strong>S/ {Number(costoEnvio || 0).toFixed(2)}</strong>
              </p>
              <p className="text-lg font-bold text-slate-800">Total: S/ {total.toFixed(2)}</p>
            </div>
            <div className="flex flex-col items-end gap-2">
              {errGuardar && (
                <p className="max-w-md rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-right text-sm font-medium text-red-700">
                  {errGuardar}
                </p>
              )}
              <div className="flex gap-2">
              <Button variant="secondary" disabled={loading || subiendo} onClick={() => guardar(false)}>
                Terminar después
              </Button>
              <Button disabled={loading || subiendo} onClick={() => guardar(true)}>
                {subiendo ? "Subiendo comprobante..." : loading ? "Procesando..." : "Guardar Pedido"}
              </Button>
              </div>
            </div>
          </div>
        </section>
      </div>

      {showNuevoCliente && (
        <NuevoClienteModal
          telefonoInicial={qCliente}
          onClose={() => setShowNuevoCliente(false)}
          onCreated={(c) => {
            setShowNuevoCliente(false);
            setQCliente("");
            setCliente(c);
          }}
        />
      )}

      {avisoSede && (
        <Modal
          open
          onClose={() => setAvisoSede(null)}
          title="Hay stock en la sede"
          footer={
            <>
              <Button
                variant="secondary"
                onClick={() => {
                  const { confirmar } = avisoSede;
                  setAvisoSede(null);
                  guardar(confirmar, { saltarAviso: true });
                }}
              >
                Pedir de Gamarra igual
              </Button>
              <Button onClick={usarSede}>Usar el de la sede</Button>
            </>
          }
        >
          <div className="space-y-3">
            {avisoSede.items.map((a) => (
              <p key={a.idx} className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                Hay <strong>{a.enSede}</strong> ({a.nombre}) talla <strong>{a.talla}</strong> en almacén.
              </p>
            ))}
            <p className="text-sm text-slate-600">¿Seguro que quieres pedirlo de Gamarra?</p>
          </div>
        </Modal>
      )}

      {conflictos && (
        <Modal
          open
          onClose={() => setConflictos(null)}
          title="Stock insuficiente"
          footer={
            <Button variant="secondary" onClick={() => setConflictos(null)}>
              Entendido
            </Button>
          }
        >
          <div className="space-y-4">
            <p className="text-sm text-slate-600">
              Estos productos ya no tienen stock de ventas disponible. Es posible que otra
              vendedora los haya reservado mientras creabas el pedido.
            </p>
            {conflictos.map((c) => (
              <div
                key={`${c.producto_id}|${c.talla_id}`}
                className="rounded-lg border border-red-200 bg-red-50 p-3"
              >
                <p className="text-sm font-semibold text-red-700">
                  {c.producto_nombre} ({c.producto_imei}) — Talla {c.talla_nombre || "Sin talla"}
                </p>
                <p className="mt-1 text-xs text-red-600">
                  Quieres {c.cantidad}, pero solo hay {c.disponible} disponible.
                </p>
                {c.pedidos.length > 0 && (
                  <div className="mt-2">
                    <p className="text-xs font-medium text-red-700">Ya reservado por:</p>
                    <ul className="mt-1 space-y-1 text-xs text-slate-600">
                      {c.pedidos.map((p, i) => (
                        <li key={i}>
                          {p.codigo} ({p.estado}) — {p.cliente ?? "Sin cliente"}: {p.cantidad} und.
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Modal>
      )}
    </div>
  );
}

function NuevoClienteModal({
  telefonoInicial,
  onClose,
  onCreated,
}: {
  telefonoInicial?: string;
  onClose: () => void;
  onCreated: (c: Cliente) => void;
}) {
  const [telefono, setTelefono] = useState(telefonoInicial ?? "");
  const [nombre, setNombre] = useState("");
  const [apellido, setApellido] = useState("");
  const [dni, setDni] = useState("");
  const [direccion, setDireccion] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function crear() {
    setError(null);
    setLoading(true);
    const { data, error } = await api<{ cliente: Cliente }>("/api/clientes", {
      method: "POST",
      body: JSON.stringify({ telefono, nombre, apellido: apellido || null, dni: dni || null, direccion: direccion || null }),
    });
    setLoading(false);
    if (error || !data?.cliente) setError(error ?? "No se pudo crear el cliente");
    else onCreated(data.cliente);
  }

  return (
    <Modal
      open
      onClose={onClose}
      title="Nuevo cliente"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button onClick={crear} disabled={loading || !telefono || !nombre}>
            {loading ? "Guardando..." : "Crear cliente"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Input label="Teléfono *" value={telefono} onChange={(e) => setTelefono(e.target.value)} required />
        <Input label="Nombre *" value={nombre} onChange={(e) => setNombre(e.target.value)} required />
        <Input label="Apellido" value={apellido} onChange={(e) => setApellido(e.target.value)} />
        <Input label="DNI" maxLength={8} value={dni} onChange={(e) => setDni(e.target.value)} />
        <Input label="Dirección" value={direccion} onChange={(e) => setDireccion(e.target.value)} />
        <ErrorBanner message={error} />
      </div>
    </Modal>
  );
}

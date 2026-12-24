"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QrScanner from "qr-scanner";
import { api } from "@/lib/api";
import { Button, Input, Spinner, ErrorBanner } from "@/components/ui";

const HEX8 = /^[0-9a-f]{8}$/;

type Situacion = "libre" | "reservado" | "enviado" | "entregado" | "devuelto" | "eliminado";

type Unidad = {
  codigo_qr: string;
  estado: string;
  producto_id: string;
  imei: string;
  nombre: string;
  talla: string;
};

type Asignacion = {
  pedido: string;
  pedido_estado: string;
  cliente: string | null;
  viaje: string;
  viaje_estado: string;
  viaje_tipo: string;
  fecha: string | null;
};

type Asignable = {
  detalle_id: string;
  viaje_id: string;
  viaje: string;
  viaje_estado: string;
  fecha: string | null;
  pedido: string;
  cliente: string | null;
  pendiente: number;
};

type Info =
  | { existe: false; codigo: string }
  | {
      existe: true;
      codigo: string;
      unidad: Unidad;
      situacion: Situacion;
      asignacion: Asignacion | null;
      asignables: Asignable[];
    };

type ProductoLista = {
  id: string;
  imei: string;
  nombre: string;
  tipo_talla: string;
  es_dropship?: boolean;
  estado?: string;
};

type TallaLista = { id: string; nombre: string };

type Fase = "inicio" | "camara" | "cargando" | "resultado";

const ESTILO: Record<Situacion, { caja: string; titulo: string }> = {
  libre: { caja: "border-emerald-300 bg-emerald-50", titulo: "text-emerald-800" },
  reservado: { caja: "border-amber-300 bg-amber-50", titulo: "text-amber-800" },
  enviado: { caja: "border-blue-300 bg-blue-50", titulo: "text-blue-800" },
  entregado: { caja: "border-slate-300 bg-slate-50", titulo: "text-slate-700" },
  devuelto: { caja: "border-slate-300 bg-slate-50", titulo: "text-slate-700" },
  eliminado: { caja: "border-red-300 bg-red-50", titulo: "text-red-800" },
};

function fechaCorta(f: string | null) {
  if (!f) return "";
  const [y, m, d] = f.split("-");
  return y && m && d ? `${d}/${m}/${y}` : f;
}

export default function EscanerAlmacen() {
  const [fase, setFase] = useState<Fase>("inicio");
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exito, setExito] = useState<string | null>(null);
  const [camMsg, setCamMsg] = useState<string | null>(null);
  const [manual, setManual] = useState("");
  const [asignando, setAsignando] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lecturaRef = useRef<{ codigo: string; desde: number } | null>(null);

  const consultar = useCallback(async (raw: string) => {
    const codigo = raw.trim().toLowerCase();
    setError(null);
    setExito(null);
    setInfo(null);
    if (!HEX8.test(codigo)) {
      setError("Ese QR no es de un producto de Persys. Prueba con otro.");
      setFase("resultado");
      return;
    }
    setFase("cargando");
    const { data, error: err } = await api<Info>(`/api/escanear/${codigo}`);
    if (err || !data) {
      setError(err ?? "No se pudo consultar el código. Intenta de nuevo.");
      setFase("resultado");
      return;
    }
    setInfo(data);
    setFase("resultado");
  }, []);

  // Cámara: vive mientras la fase es "camara". Un QR se acepta recién cuando se
  // lee igual de forma sostenida (evita lecturas falsas al mover el celular).
  useEffect(() => {
    if (fase !== "camara") return;
    const video = videoRef.current;
    if (!video) return;
    lecturaRef.current = null;
    let activo = true;
    let scanner: QrScanner | null = null;
    try {
      scanner = new QrScanner(
        video,
        (result) => {
          if (!activo) return;
          const codigo = result.data.trim().toLowerCase();
          const ahora = Date.now();
          const previa = lecturaRef.current;
          if (!previa || previa.codigo !== codigo) {
            lecturaRef.current = { codigo, desde: ahora };
            return;
          }
          if (ahora - previa.desde >= 400) {
            activo = false;
            lecturaRef.current = null;
            void consultar(codigo);
          }
        },
        {
          preferredCamera: "environment",
          maxScansPerSecond: 12,
          onDecodeError: () => {
            const previa = lecturaRef.current;
            if (previa && Date.now() - previa.desde > 1500) lecturaRef.current = null;
          },
        }
      );
      scanner.start().catch((err: unknown) => {
        if (!activo) return;
        setCamMsg(
          err instanceof DOMException && err.name === "NotAllowedError"
            ? "Permiso de cámara denegado: habilítalo en el navegador y reintenta."
            : err instanceof DOMException && err.name === "NotFoundError"
              ? "No se encontró ninguna cámara en este equipo."
              : "No se pudo abrir la cámara. Verifica los permisos."
        );
        setFase("inicio");
      });
    } catch {
      setCamMsg("No se pudo abrir la cámara.");
      setFase("inicio");
    }
    return () => {
      activo = false;
      try {
        scanner?.stop();
        scanner?.destroy();
      } catch {
        // ignore
      }
    };
  }, [fase, consultar]);

  function escanearOtro() {
    setInfo(null);
    setError(null);
    setExito(null);
    setCamMsg(null);
    setManual("");
    setFase("camara");
  }

  async function asignar(a: Asignable) {
    if (!info || !info.existe) return;
    setAsignando(a.detalle_id);
    setError(null);
    const { error: err } = await api(`/api/viajes/${a.viaje_id}/alistar`, {
      method: "POST",
      body: JSON.stringify({ codigo_qr: info.codigo, detalle_id: a.detalle_id }),
    });
    setAsignando(null);
    if (err) {
      setError(err);
      return;
    }
    setInfo(null);
    setExito(`Listo: ${info.unidad.nombre} (${info.unidad.talla}) quedó asignado al pedido ${a.pedido}.`);
  }

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <div>
        <h1 className="text-xl font-bold text-slate-800">Escanear prenda</h1>
        <p className="text-sm text-slate-500">Escanea el QR de una prenda para ver su estado.</p>
      </div>

      {fase === "inicio" && (
        <div className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
          <Button size="lg" className="w-full py-4 text-lg" onClick={escanearOtro}>
            Abrir cámara y escanear
          </Button>
          {camMsg && <ErrorBanner message={camMsg} />}
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void consultar(manual);
            }}
          >
            <Input
              label="¿Sin cámara? Escribe el código"
              value={manual}
              onChange={(e) => setManual(e.target.value)}
              placeholder="ej. 6e5bd35b"
              maxLength={8}
              autoCapitalize="none"
              autoCorrect="off"
              className="flex-1"
            />
            <Button type="submit" variant="secondary" disabled={manual.trim().length === 0}>
              Buscar
            </Button>
          </form>
        </div>
      )}

      {fase === "camara" && (
        <div className="space-y-3">
          <div className="overflow-hidden rounded-2xl border border-slate-300 bg-black">
            <video ref={videoRef} className="aspect-square w-full object-cover" muted playsInline />
          </div>
          <p className="text-center text-sm text-slate-500">
            Apunta al QR de la prenda y mantenlo quieto un momento.
          </p>
          <Button variant="secondary" className="w-full" onClick={() => setFase("inicio")}>
            Cancelar
          </Button>
        </div>
      )}

      {fase === "cargando" && <Spinner label="Consultando..." />}

      {fase === "resultado" && (
        <div className="space-y-4">
          <ErrorBanner message={error} />

          {exito && (
            <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4 text-sm font-medium text-emerald-800">
              {exito}
            </div>
          )}

          {info && info.existe && (
            <ResultadoExiste info={info} asignando={asignando} onAsignar={asignar} />
          )}

          {info && !info.existe && (
            <CrearUnidad
              codigo={info.codigo}
              onCreada={(msg) => {
                setInfo(null);
                setExito(msg);
              }}
            />
          )}

          <Button size="lg" className="w-full py-3" onClick={escanearOtro}>
            Escanear otro
          </Button>
        </div>
      )}
    </div>
  );
}

function ResultadoExiste({
  info,
  asignando,
  onAsignar,
}: {
  info: Extract<Info, { existe: true }>;
  asignando: string | null;
  onAsignar: (a: Asignable) => void;
}) {
  const { unidad, situacion, asignacion, asignables } = info;
  const est = ESTILO[situacion];
  const refPedido = asignacion
    ? `${asignacion.pedido}${asignacion.cliente ? ` · ${asignacion.cliente}` : ""}`
    : null;

  const titulo: Record<Situacion, string> = {
    libre: "Disponible en almacén",
    reservado: "Reservada para un pedido",
    enviado: "Ya se envió",
    entregado: "Entregada al cliente",
    devuelto: "Devuelta",
    eliminado: "Eliminada del sistema",
  };

  const detalle: Record<Situacion, string> = {
    libre: "Está en stock y no está apartada para ningún pedido.",
    reservado: asignacion
      ? `Está apartada para el pedido ${refPedido}. Aún no sale (viaje ${asignacion.viaje}, ${asignacion.viaje_estado}${asignacion.fecha ? `, ${fechaCorta(asignacion.fecha)}` : ""}).`
      : "Está apartada para un pedido.",
    enviado: asignacion
      ? `Salió en el viaje ${asignacion.viaje} del pedido ${refPedido}. Se supone que ya no está en almacén.`
      : "Figura como enviada. Se supone que ya no está en almacén.",
    entregado: asignacion
      ? `Se entregó en el pedido ${refPedido}. No debería estar en almacén.`
      : "Figura como entregada. No debería estar en almacén.",
    devuelto: "Figura como devuelta.",
    eliminado: "Esta prenda fue dada de baja. No debería estar en almacén.",
  };

  return (
    <div className="space-y-3">
      <div className={`rounded-2xl border-2 p-5 ${est.caja}`}>
        <p className={`text-xl font-bold ${est.titulo}`}>{titulo[situacion]}</p>
        <p className="mt-1 text-sm text-slate-700">{detalle[situacion]}</p>
        <div className="mt-3 rounded-lg bg-white/70 px-3 py-2 text-sm">
          <p className="font-semibold text-slate-800">{unidad.nombre}</p>
          <p className="text-slate-600">
            {unidad.imei} · Talla {unidad.talla}
          </p>
          <p className="text-xs text-slate-400">QR {unidad.codigo_qr}</p>
        </div>
      </div>

      {situacion === "libre" && (
        <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-sm font-semibold text-slate-800">Asignar a un pedido</p>
          {asignables.length === 0 ? (
            <p className="text-sm text-slate-500">
              Ningún pedido está esperando este producto en talla {unidad.talla}.
            </p>
          ) : (
            <ul className="space-y-2">
              {asignables.map((a) => (
                <li
                  key={a.detalle_id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 px-3 py-2"
                >
                  <div className="min-w-0 text-sm">
                    <p className="font-medium text-slate-800">
                      {a.pedido}
                      {a.cliente ? ` · ${a.cliente}` : ""}
                    </p>
                    <p className="text-xs text-slate-500">
                      Viaje {a.viaje} ({a.viaje_estado}){a.fecha ? ` · ${fechaCorta(a.fecha)}` : ""}
                      {a.pendiente > 1 ? ` · faltan ${a.pendiente}` : ""}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="success"
                    disabled={asignando !== null}
                    onClick={() => onAsignar(a)}
                  >
                    {asignando === a.detalle_id ? "Asignando..." : "Asignar"}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function CrearUnidad({ codigo, onCreada }: { codigo: string; onCreada: (msg: string) => void }) {
  const [productos, setProductos] = useState<ProductoLista[] | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [producto, setProducto] = useState<ProductoLista | null>(null);
  const [tallas, setTallas] = useState<TallaLista[] | null>(null);
  const [tallaId, setTallaId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    let vivo = true;
    (async () => {
      const { data, error: err } = await api<{ productos: ProductoLista[] }>("/api/productos");
      if (!vivo) return;
      if (err || !data) {
        setError(err ?? "No se pudieron cargar los productos.");
        setProductos([]);
        return;
      }
      setProductos(
        (data.productos ?? []).filter(
          (p) => !p.es_dropship && p.tipo_talla !== "sin_talla" && p.estado !== "eliminado"
        )
      );
    })();
    return () => {
      vivo = false;
    };
  }, []);

  const coincidencias = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    if (!q || !productos) return [];
    return productos
      .filter((p) => p.nombre.toLowerCase().includes(q) || p.imei.toLowerCase().includes(q))
      .slice(0, 8);
  }, [busqueda, productos]);

  async function elegirProducto(p: ProductoLista) {
    setProducto(p);
    setTallas(null);
    setTallaId("");
    setError(null);
    const { data, error: err } = await api<{ tallas: TallaLista[] }>(
      `/api/tallas?producto_id=${p.id}`
    );
    if (err || !data) {
      setError(err ?? "No se pudieron cargar las tallas.");
      setTallas([]);
      return;
    }
    setTallas(data.tallas);
  }

  async function crear() {
    if (!producto || !tallaId) return;
    setGuardando(true);
    setError(null);
    const { data, error: err } = await api<{ nombre: string; talla: string }>(
      "/api/escanear/crear",
      {
        method: "POST",
        body: JSON.stringify({ codigo_qr: codigo, producto_id: producto.id, talla_id: tallaId }),
      }
    );
    setGuardando(false);
    if (err || !data) {
      setError(err ?? "No se pudo agregar al stock.");
      return;
    }
    onCreada(`Listo: ${data.nombre} (talla ${data.talla}) se agregó al stock con el QR ${codigo}.`);
  }

  const tallaNombre = tallas?.find((t) => t.id === tallaId)?.nombre;

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border-2 border-red-300 bg-red-50 p-5">
        <p className="text-xl font-bold text-red-800">Este código no existe</p>
        <p className="mt-1 text-sm text-slate-700">
          El QR <span className="font-mono">{codigo}</span> no está registrado. Puedes agregarlo al
          stock.
        </p>
      </div>

      <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
        <p className="text-sm font-semibold text-slate-800">Agregar al stock</p>
        <ErrorBanner message={error} />

        {!producto ? (
          <>
            <Input
              label="¿Qué prenda es?"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Busca por nombre o código (ej. 0705RG)"
              autoComplete="off"
            />
            {productos === null && <Spinner label="Cargando productos..." />}
            {productos !== null && busqueda.trim() && coincidencias.length === 0 && (
              <p className="text-sm text-slate-500">No encontré ninguna prenda con ese nombre.</p>
            )}
            <ul className="space-y-1.5">
              {coincidencias.map((p) => (
                <li key={p.id}>
                  <button
                    onClick={() => void elegirProducto(p)}
                    className="w-full rounded-lg border border-slate-200 px-3 py-2 text-left text-sm hover:bg-slate-50"
                  >
                    <span className="font-medium text-slate-800">{p.nombre}</span>
                    <span className="ml-2 text-xs text-slate-500">{p.imei}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <>
            <div className="flex items-start justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
              <div>
                <p className="font-medium text-slate-800">{producto.nombre}</p>
                <p className="text-xs text-slate-500">{producto.imei}</p>
              </div>
              <button
                className="text-xs text-blue-600 hover:underline"
                onClick={() => {
                  setProducto(null);
                  setTallas(null);
                  setTallaId("");
                }}
              >
                Cambiar
              </button>
            </div>

            <div>
              <p className="mb-1.5 text-sm font-medium text-slate-700">Talla</p>
              {tallas === null ? (
                <Spinner label="Cargando tallas..." />
              ) : tallas.length === 0 ? (
                <p className="text-sm text-slate-500">Este producto no tiene tallas disponibles.</p>
              ) : (
                <div className="grid grid-cols-4 gap-2">
                  {tallas.map((t) => (
                    <button
                      key={t.id}
                      onClick={() => setTallaId(t.id)}
                      className={`rounded-lg border px-2 py-3 text-sm font-semibold ${
                        tallaId === t.id
                          ? "border-blue-600 bg-blue-600 text-white"
                          : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
                      }`}
                    >
                      {t.nombre}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <Button
              size="lg"
              variant="success"
              className="w-full"
              disabled={!tallaId || guardando}
              onClick={() => void crear()}
            >
              {guardando
                ? "Agregando..."
                : tallaId
                  ? `Agregar al stock (talla ${tallaNombre})`
                  : "Elige una talla"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

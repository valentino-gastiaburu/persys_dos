"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import QrScanner from "qr-scanner";
import { api } from "@/lib/api";
import { Button, Input, Spinner, ErrorBanner } from "@/components/ui";
import MiniFoto from "@/components/MiniFoto";
import CrearUnidad from "@/components/CrearUnidad";
import AvisoDevolucion, { type AvisoDevolucionData } from "@/components/AvisoDevolucion";

const HEX8 = /^[0-9a-f]{8}$/;

type Situacion = "libre" | "reservado" | "enviado" | "entregado" | "devuelto" | "eliminado";

type Unidad = {
  codigo_qr: string;
  estado: string;
  producto_id: string;
  imei: string;
  nombre: string;
  foto_url?: string | null;
  talla: string;
};

type Asignacion = {
  pedido: string;
  pedido_estado: string;
  cliente: string | null;
  vendedora?: string | null;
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
  | { existe: false; codigo: string; formato_valido?: boolean }
  | {
      existe: true;
      codigo: string;
      unidad: Unidad;
      situacion: Situacion;
      asignacion: Asignacion | null;
      asignables: Asignable[];
    };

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
  const [retornando, setRetornando] = useState(false);
  const [aviso, setAviso] = useState<AvisoDevolucionData | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const lecturaRef = useRef<{ codigo: string; desde: number } | null>(null);

  const consultar = useCallback(async (raw: string) => {
    const codigo = raw.trim().toLowerCase();
    setError(null);
    setExito(null);
    setInfo(null);
    if (!codigo) return;
    if (!HEX8.test(codigo)) {
      // No es un QR de Persys (texto cualquiera, QR de otra cosa o mal escrito):
      // no se consulta la base, pero igual se ofrece agregar la prenda.
      setInfo({
        existe: false,
        codigo: codigo.length > 24 ? `${codigo.slice(0, 24)}…` : codigo,
        formato_valido: false,
      });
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

  async function retornar() {
    if (!info || !info.existe) return;
    const ped = info.asignacion?.pedido;
    const ok = window.confirm(
      `¿Regresar esta prenda al stock?${
        !ped
          ? ""
          : info.situacion === "reservado"
            ? ` Se liberará del pedido ${ped}.`
            : ` Si el pedido ${ped} aún no fue modificado, pasará a "Devuelto".`
      }`
    );
    if (!ok) return;
    setRetornando(true);
    setError(null);
    const { data, error: err } = await api<{ pedido: string | null; pedido_devuelto: boolean; aviso: boolean; vendedora: string | null; cliente: string | null; fecha: string | null }>(
      `/api/escanear/${info.codigo}/retornar`,
      { method: "POST" }
    );
    setRetornando(false);
    if (err || !data) {
      setError(err ?? "No se pudo regresar la prenda al stock.");
      return;
    }
    setInfo(null);
    if (data.pedido && data.aviso) {
      setAviso({
        pedido: data.pedido,
        vendedora: data.vendedora,
        cliente: data.cliente,
        fecha: data.fecha,
        prenda: `${info.unidad.imei} (talla ${info.unidad.talla}) · ${info.unidad.nombre}`,
      });
    }
    setExito(
      `Listo: ${info.unidad.nombre} (${info.unidad.talla}) volvió al stock.` +
        (data.pedido_devuelto && data.pedido ? ` El pedido ${data.pedido} quedó como devuelto.` : "")
    );
  }

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <AvisoDevolucion aviso={aviso} onClose={() => setAviso(null)} />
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
            <ResultadoExiste
              info={info}
              asignando={asignando}
              onAsignar={asignar}
              retornando={retornando}
              onRetornar={retornar}
            />
          )}

          {info && !info.existe && (
            <CrearUnidad
              codigo={info.codigo}
              formatoValido={info.formato_valido !== false}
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
  retornando,
  onRetornar,
}: {
  info: Extract<Info, { existe: true }>;
  asignando: string | null;
  onAsignar: (a: Asignable) => void;
  retornando: boolean;
  onRetornar: () => void;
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
        <div className="mt-3 flex items-center gap-4 rounded-lg bg-white/70 px-3 py-3 text-sm">
          <MiniFoto key={unidad.codigo_qr} url={unidad.foto_url} nombre={unidad.nombre} tamano="lg" />
          <div className="min-w-0">
            <p className="text-base font-semibold text-slate-800">{unidad.nombre}</p>
            <p className="text-slate-600">
              {unidad.imei} · Talla {unidad.talla}
            </p>
            <p className="text-xs text-slate-400">QR {unidad.codigo_qr}</p>
          </div>
        </div>
      </div>

      {(situacion === "enviado" || situacion === "reservado" || situacion === "entregado") && (
        <div className="space-y-2 rounded-2xl border border-slate-200 bg-white p-4">
          {asignacion && (
            <p className="text-sm text-slate-700">
              Pedido <span className="font-mono font-semibold">{asignacion.pedido}</span>
              {asignacion.fecha ? ` · entrega ${fechaCorta(asignacion.fecha)}` : ""}
              {asignacion.vendedora ? ` · vendió ${asignacion.vendedora}` : ""}
            </p>
          )}
          <p className="text-sm text-slate-600">
            ¿La prenda está de vuelta en el almacén? Puedes regresarla al stock
            {!asignacion
              ? "."
              : situacion === "reservado"
                ? `; se liberará del pedido ${asignacion.pedido}.`
                : `; si el pedido ${asignacion.pedido} aún no fue modificado, pasará a "Devuelto".`}
          </p>
          <Button variant="success" className="w-full" disabled={retornando} onClick={onRetornar}>
            {retornando ? "Regresando..." : "Regresar al stock"}
          </Button>
        </div>
      )}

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

"use client";

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { api } from "@/lib/api";
import { Button, Input, Spinner, ErrorBanner, Modal } from "@/components/ui";
import ProductoCombobox from "@/components/ProductoCombobox";
import CrearUnidad, { type Creada } from "@/components/CrearUnidad";
import AvisoDevolucion, { type AvisoDevolucionData } from "@/components/AvisoDevolucion";
import QrScanner from "qr-scanner";
import { descargarReporteConteo } from "@/lib/reporteConteo";

const STORAGE_KEY = "persys:conteo";
const HEX8 = /^[0-9a-f]{8}$/;

type Unidad = {
  id: string;
  codigo_qr: string;
  estado: string;
  imei: string;
  nombre: string;
  talla: string;
  pedido: string | null;
  viaje: string | null;
  fecha: string | null;
};

type Resultado = "ok" | "fuera";

type Escaneo = {
  key: string;
  codigo: string;
  res: Resultado;
  estado?: string;
  imei?: string;
  nombre?: string;
  talla?: string;
  pedido?: string;
  viaje?: string;
  fecha?: string;
  // Cómo entró al stock durante este conteo (solo para el reporte).
  origen?: "creada" | "regresada";
  when: number;
};

// Código escaneado que no existe en el sistema (o que no es un QR de Persys).
type Desconocido = { codigo: string; valido: boolean; when: number };

type Guardado = {
  v: number;
  iniciadoEl: number;
  escaneados: Escaneo[];
  desconocidos?: Desconocido[];
  filtroImei?: string;
};

const ESTADO_LABEL: Record<string, string> = {
  en_almacen: "en almacén",
  almacen_espera: "almacén en espera",
  en_viaje: "en viaje (con cliente)",
  entregado: "entregado",
  devuelto: "devuelto",
  eliminado: "eliminado",
};

function mapUnidades(rows: unknown[]): Unidad[] {
  return rows.map((r) => {
    const raw = r as {
      id: string;
      codigo_qr: string;
      estado: string;
      viaje: string | null;
      pedido: string | null;
      fecha?: string | null;
      productos: { imei: string; nombre: string } | null;
      tallas: { nombre: string } | null;
    };
    return {
      id: raw.id,
      codigo_qr: raw.codigo_qr,
      estado: raw.estado,
      imei: raw.productos?.imei ?? "—",
      nombre: raw.productos?.nombre ?? "—",
      talla: raw.tallas?.nombre ?? "—",
      pedido: raw.pedido ?? null,
      viaje: raw.viaje ?? null,
      fecha: raw.fecha ?? null,
    };
  });
}

type DetalleAsignacion = {
  pedido: string;
  pedido_estado: string;
  cliente: string | null;
  vendedora: string | null;
  viaje: string;
  viaje_estado: string;
  viaje_tipo: string;
  fecha: string | null;
};

function fechaCorta(f: string) {
  const [y, m, d] = f.split("-");
  return y && m && d ? `${d}/${m}/${y}` : f;
}

function genKey() {
  return `esc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function rebuild(list: Escaneo[], mapU: Map<string, Unidad>): Escaneo[] {
  const vistos = new Set<string>();
  const out: Escaneo[] = [];
  for (const s of list) {
    const u = mapU.get(s.codigo);
    if (!u) continue;
    if (vistos.has(s.codigo)) continue; // una prenda cuenta una sola vez
    vistos.add(s.codigo);
    const res: Resultado = u.estado !== "en_almacen" ? "fuera" : "ok";
    out.push({
      ...s,
      res,
      estado: u.estado,
      imei: u.imei,
      nombre: u.nombre,
      talla: u.talla,
      pedido: u.pedido ?? undefined,
      viaje: u.viaje ?? undefined,
      fecha: u.fecha ?? undefined,
    });
  }
  return out;
}

export default function ConteoAlmacen() {
  const [unidades, setUnidades] = useState<Unidad[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [escaneados, setEscaneados] = useState<Escaneo[]>([]);
  const [iniciadoEl, setIniciadoEl] = useState<number | null>(null);
  const [desconocidos, setDesconocidos] = useState<Desconocido[]>([]);
  const [agregando, setAgregando] = useState<string | null>(null);
  // Filtro: cuadrar solo las prendas de un IMEI ("" = todos los productos).
  const [filtroImei, setFiltroImei] = useState("");
  const filtroImeiRef = useRef("");
  const unidadesByQrRef = useRef<Map<string, Unidad>>(new Map());
  // Aviso grande que aparece arriba y se desvanece (se ve incluso con la cámara abierta).
  const [toast, setToast] = useState<{
    id: number;
    tipo: "ok" | "err" | "warn";
    titulo: string;
    detalle: string;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [inputQr, setInputQr] = useState("");
  const [scannerActivo, setScannerActivo] = useState(false);
  const [camMsg, setCamMsg] = useState<string | null>(null);
  const [scanStatus, setScanStatus] = useState<string | null>(null);
  const [detectado, setDetectado] = useState(false);
  const [pendiente, setPendiente] = useState(false);
  const [flash, setFlash] = useState<{ tipo: "ok" | "err" | "warn"; texto: string } | null>(null);
  const [ultimo, setUltimo] = useState<{ tipo: "ok" | "err" | "warn"; texto: string } | null>(null);
  const scannerRef = useRef<QrScanner | null>(null);
  const scannerVideoRef = useRef<HTMLVideoElement | null>(null);
  const escaneadosRef = useRef<Escaneo[]>([]);
  const lastScanRef = useRef<{ codigo: string; ts: number }>({ codigo: "", ts: 0 });
  const frameErrRef = useRef(0);
  const lastStatusSyncRef = useRef(0);
  const pendingScanRef = useRef<{ codigo: string; timeout: number } | null>(null);
  const solvedScanRef = useRef<{ codigo: string; ts: number }>({ codigo: "", ts: 0 });
  const lastDecodeRef = useRef<{ codigo: string; ts: number }>({ codigo: "", ts: 0 });

  useEffect(() => {
    escaneadosRef.current = escaneados;
  }, [escaneados]);

  useEffect(() => {
    filtroImeiRef.current = filtroImei;
  }, [filtroImei]);

  const unidadesByQr = useMemo(() => {
    const m = new Map<string, Unidad>();
    for (const u of unidades) m.set(u.codigo_qr, u);
    return m;
  }, [unidades]);

  useEffect(() => {
    unidadesByQrRef.current = unidadesByQr;
  }, [unidadesByQr]);

  const escaneadosOk = useMemo(() => {
    const s = new Set<string>();
    for (const e of escaneados) if (e.res === "ok") s.add(e.codigo);
    return s;
  }, [escaneados]);

  const pendientes = useMemo(() => {
    return unidades
      .filter(
        (u) =>
          u.estado === "en_almacen" &&
          !escaneadosOk.has(u.codigo_qr) &&
          (!filtroImei || u.imei === filtroImei)
      )
      .sort(
        (a, b) =>
          a.imei.localeCompare(b.imei) ||
          a.talla.localeCompare(b.talla, undefined, { numeric: true }) ||
          a.codigo_qr.localeCompare(b.codigo_qr)
      );
  }, [unidades, escaneadosOk, filtroImei]);

  const rojas = useMemo(
    () => escaneados.filter((e) => e.res === "fuera" && (!filtroImei || e.imei === filtroImei)),
    [escaneados, filtroImei]
  );
  const verdes = useMemo(
    () =>
      escaneados
        .filter((e) => e.res === "ok" && (!filtroImei || e.imei === filtroImei))
        .sort((a, b) => (a.imei ?? "").localeCompare(b.imei ?? "") || (a.codigo ?? "").localeCompare(b.codigo ?? "")),
    [escaneados, filtroImei]
  );
  const ocultasPorFiltro = escaneados.length - verdes.length - rojas.length;

  // Productos (IMEI) con stock en almacén, para el filtro.
  const imeisEnStock = useMemo(() => {
    const m = new Map<string, { nombre: string; cantidad: number }>();
    for (const u of unidades) {
      if (u.estado !== "en_almacen") continue;
      const prev = m.get(u.imei);
      if (prev) prev.cantidad += 1;
      else m.set(u.imei, { nombre: u.nombre, cantidad: 1 });
    }
    return [...m.entries()]
      .map(([imei, v]) => ({ imei, ...v }))
      .sort((a, b) => a.imei.localeCompare(b.imei));
  }, [unidades]);

  // Opciones del filtro (el valor es el IMEI). Si el filtro guardado ya no tiene stock, se conserva igual.
  const opcionesFiltro = useMemo(() => {
    const lista = imeisEnStock.map((i) => ({
      id: i.imei,
      imei: i.imei,
      nombre: i.nombre,
      detalle: `${i.cantidad} en stock`,
    }));
    if (filtroImei && !lista.some((o) => o.id === filtroImei)) {
      lista.unshift({ id: filtroImei, imei: filtroImei, nombre: "Sin stock en almacén", detalle: "" });
    }
    return lista;
  }, [imeisEnStock, filtroImei]);

  const restaurar = useCallback((mapU: Map<string, Unidad>) => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Guardado;
      if (!parsed || parsed.v !== 2 || !Array.isArray(parsed.escaneados)) return;
      setEscaneados(rebuild(parsed.escaneados, mapU));
      setIniciadoEl(parsed.iniciadoEl ?? Date.now());
      setDesconocidos((parsed.desconocidos ?? []).filter((d) => !mapU.has(d.codigo)));
      setFiltroImei(parsed.filtroImei ?? "");
    } catch {
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch {
        // ignore
      }
    }
  }, []);

  useEffect(() => {
    let cancelado = false;
    (async () => {
      setLoading(true);
      setError(null);
      const { data, error } = await api<{ productos_unicos: unknown[] }>("/api/productos-unicos");
      if (cancelado) return;
      setLoading(false);
      if (error || !data) {
        setError(error ?? "No se pudieron cargar los productos.");
        return;
      }
      const us = mapUnidades(data.productos_unicos ?? []);
      setUnidades(us);
      const mapU = new Map<string, Unidad>();
      for (const u of us) mapU.set(u.codigo_qr, u);
      restaurar(mapU);
    })();
    return () => {
      cancelado = true;
    };
  }, [restaurar]);

  useEffect(() => {
    if (!escaneados.length && !iniciadoEl && !desconocidos.length && !filtroImei) return;
    try {
      const data: Guardado = {
        v: 2,
        iniciadoEl: iniciadoEl ?? Date.now(),
        escaneados,
        desconocidos,
        filtroImei,
      };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // ignore
    }
  }, [escaneados, iniciadoEl, desconocidos, filtroImei]);

  useEffect(() => {
    return () => {
      if (scannerRef.current) {
        try {
          scannerRef.current.destroy();
        } catch {
          // ignore
        }
      }
    };
  }, []);

  async function detenerScanner() {
    if (scannerRef.current) {
      try {
        scannerRef.current.stop();
        scannerRef.current.destroy();
      } catch {
        // ignore
      }
      scannerRef.current = null;
    }
    setScannerActivo(false);
    setScanStatus(null);
    setDetectado(false);
    setPendiente(false);
  }

  async function iniciarScanner() {
    setCamMsg(null);
    setScanStatus("Iniciando cámara...");
    setDetectado(false);
    setPendiente(false);
    frameErrRef.current = 0;
    lastStatusSyncRef.current = 0;
    solvedScanRef.current = { codigo: "", ts: 0 };
    lastDecodeRef.current = { codigo: "", ts: 0 };
    if (pendingScanRef.current?.timeout) clearTimeout(pendingScanRef.current.timeout);
    pendingScanRef.current = null;
    setScannerActivo(true);
    setTimeout(() => {
      const video = scannerVideoRef.current;
      if (!video) {
        setScannerActivo(false);
        setCamMsg("No se pudo iniciar la cámara. Reintentá.");
        return;
      }
      try {
        const scanner = new QrScanner(
          video,
          (result) => {
            const codigo = result.data.trim().toLowerCase();
            lastDecodeRef.current = { codigo, ts: Date.now() };
            if (
              !pendingScanRef.current &&
              solvedScanRef.current.codigo === codigo &&
              Date.now() - solvedScanRef.current.ts < 2500
            ) {
              setDetectado(true);
              return;
            }
            if (!pendingScanRef.current || pendingScanRef.current.codigo !== codigo) {
              if (pendingScanRef.current?.timeout) {
                clearTimeout(pendingScanRef.current.timeout);
              }
              pendingScanRef.current = {
                codigo,
                timeout: window.setTimeout(() => {
                  if (pendingScanRef.current?.codigo === codigo) {
                    pendingScanRef.current = null;
                  }
                  solvedScanRef.current = { codigo, ts: Date.now() };
                  setPendiente(false);
                  procesar(codigo);
                }, 900),
              };
              setPendiente(true);
              setScanStatus("Sostén el QR y confirmo...");
            }
            setDetectado(true);
          },
          {
            preferredCamera: "environment",
            maxScansPerSecond: 12,
            onDecodeError: () => {
              const now = Date.now();
              const gapOk =
                lastDecodeRef.current.codigo === pendingScanRef.current?.codigo &&
                now - lastDecodeRef.current.ts < 700;

              if (pendingScanRef.current && !gapOk && !solvedScanRef.current.codigo) {
                clearTimeout(pendingScanRef.current.timeout);
                pendingScanRef.current = null;
                setPendiente(false);
                setDetectado(false);
              } else if (!pendingScanRef.current) {
                const solucionadoReciente =
                  solvedScanRef.current.codigo && now - solvedScanRef.current.ts < 2500;
                if (!solucionadoReciente) {
                  setDetectado(false);
                }
              }

              frameErrRef.current += 1;
              if (now - lastStatusSyncRef.current > 800) {
                lastStatusSyncRef.current = now;
                setScanStatus(
                  pendingScanRef.current
                    ? "Sostén el QR, confirmo..."
                    : `Escaneando... (intento ${frameErrRef.current}). Acercá el código, centrado y quieto.`
                );
              }
            },
          }
        );
        scannerRef.current = scanner;
        scanner
          .start()
          .then(() => setScanStatus("Cámara activa. Apunta un QR y mantenelo fijo."))
          .catch((err: unknown) => {
            setScannerActivo(false);
            setScanStatus(null);
            setDetectado(false);
            setCamMsg(
              "No se pudo abrir la cámara. " +
                (err instanceof DOMException && err.name === "NotAllowedError"
                  ? "Permiso de cámara denegado: habilitalo en el navegador y reintentá."
                  : err instanceof DOMException && err.name === "NotFoundError"
                    ? "No se encontró ninguna cámara en este equipo."
                    : "Verifica los permisos.")
            );
          });
      } catch {
        setScannerActivo(false);
        setScanStatus(null);
        setDetectado(false);
        setCamMsg("No se pudo abrir la cámara.");
      }
    }, 200);
  }

  // Todo lo que lee (stock, filtro, escaneados) va por referencias: no se queda con datos viejos
  // aunque la cámara siga abierta.
  const procesar = (rawCodigo: string) => {
    const codigo = rawCodigo.trim().toLowerCase();
    if (!codigo) return;

    const now = Date.now();
    if (lastScanRef.current.codigo === codigo && now - lastScanRef.current.ts < 2500) {
      return;
    }
    lastScanRef.current = { codigo, ts: now };

    const mostrarFlash = (tipo: "ok" | "err" | "warn", texto: string, detalle?: string) => {
      setFlash({ tipo, texto });
      setUltimo({ tipo, texto });
      setTimeout(() => setFlash(null), 1800);
      const titulo =
        tipo === "ok" ? "Escaneado correctamente" : tipo === "warn" ? "Atención" : "No se pudo contar";
      setToast({ id: Date.now(), tipo, titulo, detalle: detalle ?? texto });
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => setToast(null), 2000);
    };

    // Lo que no existe en el sistema queda en una lista para agregarlo (o descartarlo).
    const registrarDesconocido = (cod: string, valido: boolean) =>
      setDesconocidos((prev) =>
        prev.some((d) => d.codigo === cod) ? prev : [{ codigo: cod, valido, when: now }, ...prev]
      );

    if (!HEX8.test(codigo)) {
      const cod = codigo.slice(0, 40);
      registrarDesconocido(cod, false);
      mostrarFlash(
        "err",
        `"${cod}" no es un QR de Persys. Quedó en "No existen en el sistema" para agregarlo o descartarlo.`
      );
      return;
    }

    const u = unidadesByQrRef.current.get(codigo);
    const agregar = (e: Escaneo) => setEscaneados((prev) => [e, ...prev]);

    if (!u) {
      registrarDesconocido(codigo, true);
      mostrarFlash("err", `Código no existe en el sistema: ${codigo}. Quedó en la lista para agregarlo.`);
      return;
    }

    const filtro = filtroImeiRef.current;
    if (filtro && u.imei !== filtro) {
      mostrarFlash("warn", `Es de otro producto (${u.imei}). Estás cuadrando solo ${filtro}: no se cuenta.`);
      return;
    }

    if (u.estado !== "en_almacen") {
      if (escaneadosRef.current.some((e) => e.codigo === codigo)) {
        mostrarFlash("warn", `Ya escaneado (no se cuenta dos veces): ${codigo} — ${u.imei} (${u.talla})`);
        return;
      }
      agregar({
        key: genKey(),
        codigo,
        res: "fuera",
        estado: u.estado,
        imei: u.imei,
        nombre: u.nombre,
        talla: u.talla,
        pedido: u.pedido ?? undefined,
        viaje: u.viaje ?? undefined,
        fecha: u.fecha ?? undefined,
        when: now,
      });
      mostrarFlash(
        "warn",
        `No debería estar en stock: ${u.imei} (${u.talla}) — ${ESTADO_LABEL[u.estado] ?? u.estado}` +
          (u.pedido ? ` · Pedido ${u.pedido}${u.fecha ? ` (${fechaCorta(u.fecha)})` : ""}` : "")
      );
      return;
    }

    const ya = escaneadosRef.current.some((e) => e.codigo === codigo);
    if (ya) {
      mostrarFlash("warn", `Ya escaneado (no se agrega): ${codigo} — ${u.imei} (${u.talla})`);
      return;
    }

    agregar({
      key: genKey(),
      codigo,
      res: "ok",
      estado: u.estado,
      imei: u.imei,
      nombre: u.nombre,
      talla: u.talla,
      when: now,
    });
    mostrarFlash("ok", `OK: ${u.imei} (${u.talla})`, `${u.nombre} · talla ${u.talla}`);
  };

  async function recargarUnidades() {
    const { data } = await api<{ productos_unicos: unknown[] }>("/api/productos-unicos");
    if (data) setUnidades(mapUnidades(data.productos_unicos ?? []));
  }

  const [retornando, setRetornando] = useState<string | null>(null);
  // Confirmación antes de borrar el conteo en curso.
  const [confirmarNuevo, setConfirmarNuevo] = useState(false);
  // Prenda contada (verde) abierta para ver su detalle / sacarla del conteo.
  const [verdeSel, setVerdeSel] = useState<Escaneo | null>(null);
  // Detalle de una prenda "fuera de lugar" (cuadro que se abre al tocar la fila).
  const [detalle, setDetalle] = useState<{
    e: Escaneo;
    cargando: boolean;
    error: string | null;
    asig: DetalleAsignacion | null;
  } | null>(null);

  async function abrirDetalle(e: Escaneo) {
    setDetalle({ e, cargando: true, error: null, asig: null });
    const { data, error: err } = await api<{ asignacion: DetalleAsignacion | null }>(
      `/api/escanear/${e.codigo}`
    );
    setDetalle((d) =>
      d && d.e.key === e.key
        ? { ...d, cargando: false, error: err, asig: data?.asignacion ?? null }
        : d
    );
  }
  const [aviso, setAviso] = useState<AvisoDevolucionData | null>(null);

  // Prenda que figuraba como enviada pero está físicamente en almacén: vuelve al
  // stock (y su pedido pasa a "devuelto"); en el conteo pasa a contarse como OK.
  async function retornar(e: Escaneo) {
    setRetornando(e.key);
    const { data, error: err } = await api<{ pedido: string | null; pedido_devuelto: boolean; aviso: boolean; vendedora: string | null; cliente: string | null; fecha: string | null }>(`/api/escanear/${e.codigo}/retornar`, {
      method: "POST",
    });
    setRetornando(null);
    if (err) {
      setError(err);
      return;
    }
    setError(null);
    setDetalle(null);
    if (data?.pedido && data.aviso) {
      setAviso({
        pedido: data.pedido,
        vendedora: data.vendedora,
        cliente: data.cliente,
        fecha: data.fecha ?? e.fecha ?? null,
        prenda: `${e.imei ?? e.codigo} (talla ${e.talla ?? "—"})${e.nombre ? ` · ${e.nombre}` : ""}`,
      });
    }
    await recargarUnidades();
    setEscaneados((prev) => {
      const yaOk = prev.some((x) => x.codigo === e.codigo && x.res === "ok");
      return prev.flatMap((x) => {
        if (x.key !== e.key) return [x];
        if (yaOk) return [];
        return [{ ...x, res: "ok" as const, origen: "regresada" as const, estado: "en_almacen", pedido: undefined, viaje: undefined, fecha: undefined }];
      });
    });
    setFlash({ tipo: "ok", texto: `Regresada al stock: ${e.imei ?? e.codigo} (${e.talla ?? ""})` });
    setTimeout(() => setFlash(null), 3000);
  }

  function descartar(codigo: string) {
    setDesconocidos((prev) => prev.filter((d) => d.codigo !== codigo));
    setAgregando((a) => (a === codigo ? null : a));
  }

  // La prenda ya se creó en el sistema: sale de la lista y cuenta como escaneada.
  function alCrear(desc: Desconocido, msg: string, creada: Creada) {
    descartar(desc.codigo);
    void recargarUnidades();
    setEscaneados((prev) => [
      {
        key: genKey(),
        codigo: creada.codigo_qr,
        res: "ok",
        estado: "en_almacen",
        imei: creada.imei,
        nombre: creada.nombre,
        talla: creada.talla,
        origen: "creada",
        when: Date.now(),
      },
      ...prev,
    ]);
    setFlash({ tipo: "ok", texto: msg });
    setTimeout(() => setFlash(null), 8000);
  }

  function quitar(k: string) {
    setEscaneados((prev) => prev.filter((e) => e.key !== k));
  }

  function nuevoConteo() {
    detenerScanner();
    setEscaneados([]);
    setDesconocidos([]);
    setAgregando(null);
    setFiltroImei("");
    setIniciadoEl(null);
    setFlash(null);
    setInputQr("");
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      // ignore
    }
  }

  const [generandoPdf, setGenerandoPdf] = useState(false);

  async function descargarReporte() {
    setGenerandoPdf(true);
    try {
      const fila = (e: Escaneo, extra?: string) => ({
        codigo: e.codigo,
        imei: e.imei ?? "—",
        talla: e.talla ?? "—",
        nombre: e.nombre ?? "—",
        extra,
      });
      await descargarReporteConteo({
        iniciadoEl,
        filtroImei,
        verificadas: verdes.filter((e) => !e.origen).map((e) => fila(e)),
        agregadas: verdes
          .filter((e) => e.origen)
          .map((e) =>
            fila(e, e.origen === "creada" ? "Creada en el conteo" : "Regresada al stock (estaba como enviada/reservada)")
          ),
        fueraDeLugar: rojas.map((e) =>
          fila(
            e,
            `${ESTADO_LABEL[e.estado ?? ""] ?? e.estado ?? ""}` +
              (e.pedido ? ` · Pedido ${e.pedido}` : "") +
              (e.viaje ? ` · Viaje ${e.viaje}` : "") +
              (e.fecha ? ` · ${fechaCorta(e.fecha)}` : "")
          )
        ),
        noExisten: desconocidos.map((d) => ({
          codigo: d.codigo,
          nota: d.valido ? "No está registrado" : "No es un QR de Persys",
        })),
        faltan: pendientes.map((u) => ({
          codigo: u.codigo_qr,
          imei: u.imei,
          talla: u.talla,
          nombre: u.nombre,
        })),
      });
    } catch {
      setError("No se pudo generar el PDF.");
    } finally {
      setGenerandoPdf(false);
    }
  }

  function terminarConteo() {
    detenerScanner();
    setFlash({ tipo: "ok", texto: "Conteo terminado. Los rojos no deberían estar en stock; la izquierda muestra lo que falta." });
    setTimeout(() => setFlash(null), 4000);
  }

  return (
    <div className="space-y-4">
      <AvisoDevolucion aviso={aviso} onClose={() => setAviso(null)} />
      <Modal
        open={verdeSel !== null}
        onClose={() => setVerdeSel(null)}
        title="Prenda contada"
        footer={
          verdeSel && (
            <>
              <Button variant="secondary" onClick={() => setVerdeSel(null)}>
                Cerrar
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  quitar(verdeSel.key);
                  setVerdeSel(null);
                }}
              >
                Devolver a &quot;Stock que debería estar&quot;
              </Button>
            </>
          )
        }
      >
        {verdeSel && (
          <div className="space-y-3 text-sm text-slate-700">
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="font-semibold text-slate-800">{verdeSel.nombre ?? "—"}</p>
              <p>
                <span className="font-mono">{verdeSel.imei ?? "—"}</span> · Talla {verdeSel.talla ?? "—"}
              </p>
              <p className="text-xs text-slate-400">QR {verdeSel.codigo}</p>
            </div>
            <p className="text-xs text-slate-500">
              Si la devuelves a &quot;Stock que debería estar&quot; (columna de la izquierda), deja de contar como
              escaneada y tendrás que escanearla otra vez. No cambia nada en el sistema.
            </p>
          </div>
        )}
      </Modal>
      <Modal
        open={confirmarNuevo}
        onClose={() => setConfirmarNuevo(false)}
        title="¿Empezar un conteo nuevo?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmarNuevo(false)}>
              Cancelar
            </Button>
            <Button
              variant="danger"
              onClick={() => {
                setConfirmarNuevo(false);
                nuevoConteo();
              }}
            >
              Sí, borrar y empezar de nuevo
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-sm text-slate-700">
          <p>
            Se va a <span className="font-semibold text-red-700">borrar todo lo que escaneaste</span>:{" "}
            {escaneados.length} prenda(s) escaneada(s)
            {desconocidos.length > 0 ? ` y ${desconocidos.length} código(s) que no existen` : ""}. No se puede
            deshacer.
          </p>
          <p className="text-slate-500">
            Si solo quieres dejar de escanear, usa &quot;Terminar&quot;: no borra nada.
          </p>
        </div>
      </Modal>
      <Modal
        open={detalle !== null}
        onClose={() => setDetalle(null)}
        title="Prenda fuera de lugar"
        footer={
          detalle && ["en_viaje", "almacen_espera", "entregado"].includes(detalle.e.estado ?? "") ? (
            <>
              <Button variant="secondary" onClick={() => setDetalle(null)}>
                Cerrar
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  quitar(detalle.e.key);
                  setDetalle(null);
                }}
              >
                Sacar de esta lista
              </Button>
              <Button
                variant="success"
                disabled={retornando !== null || detalle.cargando}
                onClick={() => void retornar(detalle.e)}
              >
                {retornando ? "Regresando..." : "Regresar al stock"}
              </Button>
            </>
          ) : (
            detalle && (
              <>
                <Button variant="secondary" onClick={() => setDetalle(null)}>
                  Cerrar
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => {
                    quitar(detalle.e.key);
                    setDetalle(null);
                  }}
                >
                  Sacar de esta lista
                </Button>
              </>
            )
          )
        }
      >
        {detalle && (
          <div className="space-y-3 text-sm text-slate-700">
            <div className="rounded-lg bg-slate-50 p-3">
              <p className="font-semibold text-slate-800">{detalle.e.nombre ?? "—"}</p>
              <p>
                <span className="font-mono">{detalle.e.imei ?? "—"}</span> · Talla {detalle.e.talla ?? "—"}
              </p>
              <p className="text-xs text-slate-400">QR {detalle.e.codigo}</p>
            </div>
            <p>
              En el sistema figura como{" "}
              <span className="font-semibold text-red-700">
                {ESTADO_LABEL[detalle.e.estado ?? ""] ?? detalle.e.estado}
              </span>
              , pero la tienes físicamente en el almacén.
            </p>
            {detalle.cargando && <Spinner label="Buscando el pedido..." />}
            <ErrorBanner message={detalle.error} />
            {!detalle.cargando && !detalle.error && !detalle.asig && (
              <p className="text-slate-500">No tiene un pedido asignado.</p>
            )}
            {detalle.asig && (
              <dl className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 p-3">
                <div>
                  <dt className="text-xs text-slate-500">Código del pedido</dt>
                  <dd className="font-mono text-base font-semibold">{detalle.asig.pedido}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Fecha de entrega</dt>
                  <dd className="font-semibold">
                    {detalle.asig.fecha ? fechaCorta(detalle.asig.fecha) : "—"}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Lo vendió</dt>
                  <dd className="font-semibold">{detalle.asig.vendedora ?? "—"}</dd>
                </div>
                <div>
                  <dt className="text-xs text-slate-500">Cliente</dt>
                  <dd className="font-semibold">{detalle.asig.cliente ?? "—"}</dd>
                </div>
                <div className="col-span-2 text-xs text-slate-500">
                  Viaje {detalle.asig.viaje} ({detalle.asig.viaje_tipo}, {detalle.asig.viaje_estado}) · pedido{" "}
                  {detalle.asig.pedido_estado}
                </div>
              </dl>
            )}
            <p className="text-xs text-slate-500">
              &quot;Sacar de esta lista&quot; solo la saca de lo escaneado en este conteo (no cambia nada en el
              sistema); podrás escanearla otra vez.
            </p>
            {detalle.e.estado === "almacen_espera" ? (
              <p className="text-xs text-slate-500">
                Al regresarla se libera del pedido; el viaje queda con una prenda por alistar.
              </p>
            ) : (
              <p className="text-xs text-slate-500">
                Al regresarla, si el pedido aún no fue modificado pasará a &quot;Devuelto&quot; y se te dirá a
                quién avisar.
              </p>
            )}
          </div>
        )}
      </Modal>
      {toast && (
        <div
          key={toast.id}
          className="pointer-events-none fixed inset-x-0 top-6 z-[60] flex justify-center px-4"
          style={{ animation: "conteo-toast 2s ease-out forwards" }}
          role="status"
          aria-live="polite"
        >
          <style>{`@keyframes conteo-toast { 0% { opacity: 0; transform: translateY(-10px) scale(0.96); } 10% { opacity: 1; transform: translateY(0) scale(1); } 75% { opacity: 1; } 100% { opacity: 0; transform: translateY(-4px); } }`}</style>
          <div
            className={`flex max-w-sm items-center gap-3 rounded-2xl px-5 py-3 text-white shadow-xl ${
              toast.tipo === "ok"
                ? "bg-emerald-600"
                : toast.tipo === "warn"
                  ? "bg-amber-500"
                  : "bg-red-600"
            }`}
          >
            <span className="text-3xl leading-none">
              {toast.tipo === "ok" ? "✓" : toast.tipo === "warn" ? "!" : "✕"}
            </span>
            <div>
              <p className="text-base font-bold">{toast.titulo}</p>
              <p className="text-sm opacity-95">{toast.detalle}</p>
            </div>
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-800">Conteo de almacén</h2>
          <p className="text-xs text-slate-500">
            A la izquierda el stock que debería haber; a la derecha lo que escaneas. Lo que no
            debería estar en stock se marca en rojo.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {scannerActivo ? (
            <Button variant="secondary" size="sm" onClick={detenerScanner}>
              Apagar cámara
            </Button>
          ) : (
            <Button size="sm" onClick={iniciarScanner}>
              Activar cámara
            </Button>
          )}
          <Button variant="success" size="sm" onClick={terminarConteo}>
            Terminar
          </Button>
          <Button
            variant="secondary"
            size="sm"
            disabled={generandoPdf || loading}
            onClick={() => void descargarReporte()}
          >
            {generandoPdf ? "Generando..." : "Descargar reporte (PDF)"}
          </Button>
          <Button
            variant="danger"
            size="sm"
            onClick={() =>
              escaneados.length + desconocidos.length > 0 ? setConfirmarNuevo(true) : nuevoConteo()
            }
          >
            Nuevo conteo
          </Button>
        </div>
      </div>

      <ErrorBanner message={error} />

      {flash && (
        <div
          className={`rounded-lg border px-4 py-2 text-sm font-medium ${
            flash.tipo === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-700"
              : flash.tipo === "warn"
                ? "border-amber-200 bg-amber-50 text-amber-700"
                : "border-red-200 bg-red-50 text-red-700"
          }`}
        >
          {flash.texto}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const c = inputQr.trim().toLowerCase();
            if (c) {
              procesar(c);
              setInputQr("");
            }
          }}
        >
          <Input
            placeholder="ID del QR (8 dígitos)"
            value={inputQr}
            onChange={(e) => {
              const v = e.target.value;
              setInputQr(v);
              const c = v.trim().toLowerCase();
              if (HEX8.test(c)) {
                procesar(c);
                setInputQr("");
              }
            }}
            className="w-44"
          />
          <Button type="submit" variant="secondary" size="sm">
            Agregar
          </Button>
        </form>
        <span className="text-xs text-slate-400">
          Escaneadas {verdes.length + rojas.length} · Fuera de lugar {rojas.length} · Faltan en stock{" "}
          {pendientes.length} · No existen {desconocidos.length}
        </span>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3 shadow-sm">
        <ProductoCombobox
          label="Cuadrar solo un producto (IMEI)"
          productos={opcionesFiltro}
          value={filtroImei}
          onChange={setFiltroImei}
          vacio="Todos los productos"
        />
        {filtroImei && (
          <p className="mt-1 text-xs text-slate-500">
            Solo se cuentan las prendas de <span className="font-mono">{filtroImei}</span>; las de otros
            productos se ignoran al escanear.
            {ocultasPorFiltro > 0 && <> Hay {ocultasPorFiltro} escaneada(s) de otros productos ocultas.</>}
          </p>
        )}
      </div>

      {desconocidos.length > 0 && (
        <div className="rounded-lg border-2 border-red-300 bg-red-50 p-3">
          <p className="text-sm font-semibold text-red-800">
            No existen en el sistema ({desconocidos.length})
          </p>
          <p className="text-xs text-red-700">
            Escaneaste estos códigos y no están registrados. Agrégalos al sistema o descártalos.
          </p>
          <ul className="mt-2 space-y-2">
            {desconocidos.map((d) => (
              <li key={d.codigo} className="rounded-lg border border-red-200 bg-white p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold text-slate-800">{d.codigo}</span>
                  {!d.valido && (
                    <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs text-red-700">
                      no es un QR de Persys
                    </span>
                  )}
                  <div className="ml-auto flex gap-2">
                    <Button
                      size="sm"
                      variant="success"
                      onClick={() => setAgregando(agregando === d.codigo ? null : d.codigo)}
                    >
                      {agregando === d.codigo ? "Cerrar" : "Agregar al sistema"}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => descartar(d.codigo)}>
                      Descartar
                    </Button>
                  </div>
                </div>
                {agregando === d.codigo && (
                  <div className="mt-3">
                    <CrearUnidad
                      codigo={d.codigo}
                      formatoValido={d.valido}
                      onCreada={(msg, creada) => alCrear(d, msg, creada)}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {loading ? (
        <Spinner label="Cargando stock..." />
      ) : (
        <>
          {scannerActivo && (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
              onClick={detenerScanner}
            >
              <div
                className="w-full max-w-md"
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
              >
                <div
                  className={`relative aspect-square max-w-md overflow-hidden rounded-lg border-2 bg-slate-900 ${
                    detectado ? "border-emerald-500" : "border-slate-600"
                  }`}
                >
                  <video
                    ref={scannerVideoRef}
                    muted
                    playsInline
                    className="block h-full w-full object-cover"
                  />
                  <div className="pointer-events-none absolute inset-0" aria-hidden="true">
                    <div className="absolute left-1/2 top-1/2 aspect-square w-[54%] -translate-x-1/2 -translate-y-1/2">
                      <span
                        className="absolute left-0 top-0 h-7 w-7 rounded-tl-lg border-l-4 border-t-4 border-emerald-400"
                      />
                      <span
                        className="absolute right-0 top-0 h-7 w-7 rounded-tr-lg border-r-4 border-t-4 border-emerald-400"
                      />
                      <span
                        className="absolute bottom-0 left-0 h-7 w-7 rounded-bl-lg border-b-4 border-l-4 border-emerald-400"
                      />
                      <span
                        className="absolute bottom-0 right-0 h-7 w-7 rounded-br-lg border-b-4 border-r-4 border-emerald-400"
                      />
                      <div
                        className="absolute left-2 right-2 h-1 rounded-full bg-amber-400/90"
                        style={{
                          animation: "conteo-scan-line 2.4s ease-in-out infinite",
                          boxShadow: "0 0 10px rgba(251,191,36,0.9)",
                        }}
                      />
                    </div>
                  </div>
                </div>
                <div className="mt-2">
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-600">
                    <div
                      className="h-full rounded-full bg-emerald-500"
                      style={{
                        width: pendiente ? "100%" : "0%",
                        transition: pendiente ? "width 0.9s linear" : "none",
                      }}
                    />
                  </div>
                </div>
                {ultimo && (
                  <div
                    className={`mt-2 rounded-lg border px-3 py-2 text-center text-sm font-medium ${
                      ultimo.tipo === "ok"
                        ? "border-emerald-400/40 bg-emerald-500/20 text-emerald-300"
                        : ultimo.tipo === "warn"
                          ? "border-amber-400/40 bg-amber-500/20 text-amber-300"
                          : "border-red-400/40 bg-red-500/20 text-red-300"
                    }`}
                  >
                    {ultimo.texto}
                  </div>
                )}
                <p
                  className={`mt-2 text-center text-xs font-medium ${
                    detectado ? "text-emerald-400" : "text-red-400"
                  }`}
                >
                  {pendiente
                    ? "Sostené el QR hasta llenar la barra..."
                    : detectado
                      ? "QR procesado. Pasá el siguiente."
                      : scanStatus ?? "Apunta un QR al cuadro."}
                </p>
                <div className="mt-3 flex justify-center">
                  <button
                    onClick={detenerScanner}
                    className="rounded-lg bg-slate-700 px-4 py-2 text-sm font-medium text-white hover:bg-slate-600"
                  >
                    Cerrar cámara
                  </button>
                </div>
              </div>
            </div>
          )}
          <style>{`@keyframes conteo-scan-line { 0% { top: 6%; } 50% { top: 92%; } 100% { top: 6%; } }`}</style>
          {camMsg && !scannerActivo && <p className="text-xs text-amber-600">{camMsg}</p>}

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-lg border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Stock que debería estar
                </span>
                <span className="text-xs text-slate-400">{pendientes.length} revisar</span>
              </div>
              {pendientes.length === 0 ? (
                <p className="px-3 py-8 text-center text-sm text-slate-400">
                  No queda nada pendiente en stock o la lista está vacía.
                </p>
              ) : (
                <ul className="max-h-[60vh] divide-y divide-slate-100 overflow-y-auto">
                  {pendientes.map((u) => (
                    <li key={u.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 text-sm">
                      <span className="font-mono text-xs text-slate-400">{u.codigo_qr}</span>
                      <span className="font-mono font-medium text-slate-700">{u.imei}</span>
                      <span className="text-slate-500">{u.talla}</span>
                      <span className="hidden truncate text-xs text-slate-400 sm:inline">
                        {u.nombre}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 bg-white shadow-sm">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Lo que vas escaneando
                </span>
                <span className="text-xs text-slate-400">{verdes.length + rojas.length} escaneados</span>
              </div>

              {verdes.length + rojas.length === 0 ? (
                <p className="px-3 py-8 text-center text-sm text-slate-400">
                  Aún no escaneas nada.
                </p>
              ) : (
                <ul className="max-h-[60vh] divide-y divide-slate-100 overflow-y-auto">
                  {rojas.length > 0 && (
                    <li className="bg-red-100 px-3 py-1.5 text-xs font-semibold text-red-800">
                      Fuera de lugar ({rojas.length}) — el sistema no las tiene en almacén; toca
                      cada una para ver el detalle y regresarla al stock
                    </li>
                  )}
                  {rojas.map((e) => (
                    <li
                      key={e.key}
                      onClick={() => void abrirDetalle(e)}
                      className="cursor-pointer border-l-4 border-red-500 bg-red-50/60 px-3 py-2 text-sm hover:bg-red-100/70"
                    >
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-semibold text-red-700">
                          No debería estar: {ESTADO_LABEL[e.estado ?? ""] ?? e.estado}
                        </span>
                        {e.viaje && (
                          <span className="text-xs text-red-500">
                            Pedido {e.pedido ?? "—"} · Viaje {e.viaje}
                            {e.fecha && <> · {fechaCorta(e.fecha)}</>}
                          </span>
                        )}
                      </div>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-red-600">
                        <span className="font-mono">{e.codigo}</span>
                        <span className="font-mono font-medium">{e.imei ?? ""}</span>
                        <span>{e.talla ?? ""}</span>
                        <span className="hidden text-red-400 sm:inline">{e.nombre ?? ""}</span>
                      </div>
                    </li>
                  ))}
                  {verdes.map((e) => (
                    <li
                      key={e.key}
                      onClick={() => setVerdeSel(e)}
                      className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 text-sm hover:bg-emerald-50"
                    >
                      <span className="text-emerald-600">✓</span>
                      <span className="font-mono text-xs text-slate-400">{e.codigo}</span>
                      <span className="font-mono font-medium text-slate-700">{e.imei}</span>
                      <span className="text-slate-500">{e.talla}</span>
                      <span className="hidden truncate text-xs text-slate-400 sm:inline">
                        {e.nombre}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
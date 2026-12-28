"use client";

import { useEffect, useMemo, useState } from "react";
import { api } from "@/lib/api";
import { Button, Input, Spinner, ErrorBanner } from "@/components/ui";

type ProductoLista = {
  id: string;
  imei: string;
  nombre: string;
  tipo_talla: string;
  es_dropship?: boolean;
  estado?: string;
};

type TallaLista = { id: string; nombre: string };

export type Creada = { codigo_qr: string; imei: string; nombre: string; talla: string };

// Flujo para dar de alta una prenda que no existe en el sistema: elegir prenda y talla.
// Si el código es un QR de Persys (8 hex) se usa tal cual; si no, el servidor genera uno
// nuevo y se pide confirmación antes de agregar.
export default function CrearUnidad({
  codigo,
  formatoValido,
  onCreada,
}: {
  codigo: string;
  formatoValido: boolean;
  onCreada: (msg: string, creada: Creada) => void;
}) {
  const [productos, setProductos] = useState<ProductoLista[] | null>(null);
  const [busqueda, setBusqueda] = useState("");
  const [producto, setProducto] = useState<ProductoLista | null>(null);
  const [tallas, setTallas] = useState<TallaLista[] | null>(null);
  const [tallaId, setTallaId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);
  // Con un código que no es QR de Persys se pide confirmar antes de agregar.
  const [confirmando, setConfirmando] = useState(false);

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
    // Con un QR de Persys se usa ese mismo código; si no lo es, el servidor genera uno nuevo.
    const { data, error: err } = await api<Creada>(
      "/api/escanear/crear",
      {
        method: "POST",
        body: JSON.stringify({
          codigo_qr: formatoValido ? codigo : undefined,
          producto_id: producto.id,
          talla_id: tallaId,
        }),
      }
    );
    setGuardando(false);
    if (err || !data) {
      setError(err ?? "No se pudo agregar al stock.");
      return;
    }
    onCreada(
      formatoValido
        ? `Listo: ${data.nombre} (talla ${data.talla}) se agregó al stock con el QR ${data.codigo_qr}.`
        : `Listo: ${data.nombre} (talla ${data.talla}) se agregó al stock con un QR NUEVO: ${data.codigo_qr}. Imprímelo desde Productos Únicos y pégalo en la prenda.`,
      data
    );
  }

  const tallaNombre = tallas?.find((t) => t.id === tallaId)?.nombre;

  return (
    <div className="space-y-3">
      <div className="rounded-2xl border-2 border-red-300 bg-red-50 p-5">
        <p className="text-xl font-bold text-red-800">Este código no existe</p>
        {formatoValido ? (
          <p className="mt-1 text-sm text-slate-700">
            El QR <span className="font-mono">{codigo}</span> no está registrado. Puedes agregarlo
            al stock.
          </p>
        ) : (
          <div className="mt-1 space-y-1 text-sm text-slate-700">
            <p>
              <span className="font-mono font-semibold">{codigo}</span> no pertenece al stock porque{" "}
              <strong>no es un QR de Persys</strong>.
            </p>
            <p>
              Los QR de Persys tienen exactamente 8 caracteres, solo números y letras de la a a la
              f (otras letras, como la t, no valen). Puede que se haya leído mal, que esté mal
              escrito o que sea de otra cosa.
            </p>
            <p>
              Si de todas formas quieres agregar la prenda, el sistema le creará un QR nuevo para
              que lo imprimas y lo pegues.
            </p>
          </div>
        )}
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
                  setConfirmando(false);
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
                      onClick={() => {
                        setTallaId(t.id);
                        setConfirmando(false);
                      }}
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

            {confirmando ? (
              <div className="space-y-3 rounded-xl border-2 border-amber-400 bg-amber-50 p-4">
                <p className="text-sm font-semibold text-amber-900">¿Seguro que quieres agregarla?</p>
                <p className="text-sm text-amber-900">
                  <span className="font-mono">{codigo}</span> <strong>no es un QR de Persys</strong>,
                  por eso no pertenece al stock. Si continúas, se agregará{" "}
                  <strong>
                    {producto.nombre} (talla {tallaNombre})
                  </strong>{" "}
                  con un QR nuevo que tendrás que imprimir y pegar en la prenda.
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="secondary"
                    className="flex-1"
                    disabled={guardando}
                    onClick={() => setConfirmando(false)}
                  >
                    Cancelar
                  </Button>
                  <Button
                    variant="success"
                    className="flex-1"
                    disabled={guardando}
                    onClick={() => void crear()}
                  >
                    {guardando ? "Agregando..." : "Sí, agregar"}
                  </Button>
                </div>
              </div>
            ) : (
              <Button
                size="lg"
                variant="success"
                className="w-full"
                disabled={!tallaId || guardando}
                onClick={() => (formatoValido ? void crear() : setConfirmando(true))}
              >
                {guardando
                  ? "Agregando..."
                  : tallaId
                    ? `Agregar al stock (talla ${tallaNombre})`
                    : "Elige una talla"}
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}

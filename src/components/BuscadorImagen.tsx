"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { driveImageUrl } from "@/lib/utils";
import { huellaDeImagen, similitud } from "@/lib/huellas";
import { Button, Modal } from "@/components/ui";

type ProductoBusqueda = { id: string; imei: string; nombre: string; foto_url?: string | null };
type Huella = { producto_id: string; vector: number[] };
type Pendiente = { id: string; foto_url: string };
type Resultado = { p: ProductoBusqueda; sim: number };

// Buscador de productos por imagen: la vendedora pega/sube la foto que le mostraron
// y se listan los productos más parecidos. Todo corre en el navegador (gratis).
export function BuscadorImagen({
  productos,
  onElegir,
}: {
  productos: ProductoBusqueda[];
  onElegir: (p: ProductoBusqueda) => void;
}) {
  const [abierto, setAbierto] = useState(false);
  const [huellas, setHuellas] = useState<Huella[]>([]);
  const [pendientes, setPendientes] = useState<Pendiente[]>([]);
  const [vista, setVista] = useState<string | null>(null);
  const [resultados, setResultados] = useState<Resultado[]>([]);
  const [trabajando, setTrabajando] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [indexando, setIndexando] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const cargarHuellas = useCallback(async () => {
    const { data, error: e } = await api<{ huellas: Huella[]; pendientes: Pendiente[] }>("/api/huellas");
    if (e || !data) {
      setError("No se pudieron cargar las huellas. ¿Ya se creó la tabla producto_huellas?");
      return;
    }
    setHuellas(data.huellas);
    setPendientes(data.pendientes);
  }, []);

  useEffect(() => {
    if (abierto) void cargarHuellas();
  }, [abierto, cargarHuellas]);

  const buscar = useCallback(
    async (blob: Blob) => {
      setError(null);
      setResultados([]);
      setVista((antes) => {
        if (antes) URL.revokeObjectURL(antes);
        return URL.createObjectURL(blob);
      });
      try {
        setTrabajando("Descargando el modelo (solo la primera vez)… 0%");
        const v = await huellaDeImagen(blob, (pct) =>
          setTrabajando(`Descargando el modelo (solo la primera vez)… ${pct}%`)
        );
        setTrabajando("Buscando…");
        const porId = new Map(productos.map((p) => [p.id, p]));
        const lista: Resultado[] = [];
        for (const h of huellas) {
          const p = porId.get(h.producto_id);
          if (p) lista.push({ p, sim: similitud(v, h.vector) });
        }
        lista.sort((a, b) => b.sim - a.sim);
        setResultados(lista.slice(0, 8));
        if (lista.length === 0) setError("Aún no hay fotos indexadas para comparar.");
      } catch (e) {
        setError(`No se pudo analizar la imagen: ${e instanceof Error ? e.message : "error"}`);
      } finally {
        setTrabajando(null);
      }
    },
    [huellas, productos]
  );

  // Ctrl+V con el modal abierto
  useEffect(() => {
    if (!abierto) return;
    function alPegar(e: ClipboardEvent) {
      const f = Array.from(e.clipboardData?.files ?? []).find((x) => x.type.startsWith("image/"));
      if (f) {
        e.preventDefault();
        void buscar(f);
      }
    }
    document.addEventListener("paste", alPegar);
    return () => document.removeEventListener("paste", alPegar);
  }, [abierto, buscar]);

  async function indexarPendientes() {
    setIndexando(true);
    setError(null);
    let hechas = 0;
    try {
      for (const p of pendientes) {
        setTrabajando(`Indexando fotos nuevas… ${hechas}/${pendientes.length}`);
        const r = await fetch(`/api/imagen?url=${encodeURIComponent(p.foto_url)}`);
        if (!r.ok) continue;
        const v = await huellaDeImagen(await r.blob());
        const { error: e } = await api("/api/huellas", {
          method: "PUT",
          body: JSON.stringify({ producto_id: p.id, vector: v, foto_url: p.foto_url }),
        });
        if (!e) hechas++;
      }
      await cargarHuellas();
    } catch (e) {
      setError(`Error al indexar: ${e instanceof Error ? e.message : "error"}`);
    } finally {
      setTrabajando(null);
      setIndexando(false);
    }
  }

  function cerrar() {
    setAbierto(false);
    setResultados([]);
    setError(null);
    setVista((antes) => {
      if (antes) URL.revokeObjectURL(antes);
      return null;
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setAbierto(true)}
        className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        📷 Buscar por foto
      </button>
      <Modal open={abierto} onClose={cerrar} title="Buscar producto por foto" wide>
        <div className="space-y-4">
          <div
            onClick={() => inputRef.current?.click()}
            className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-slate-300 bg-slate-50 p-5 text-center text-sm text-slate-500 hover:border-blue-400"
          >
            {vista ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={vista} alt="Foto a buscar" className="max-h-40 rounded-lg object-contain" />
            ) : (
              <span>Pega la foto aquí (Ctrl+V) o toca para subirla desde la galería</span>
            )}
            <input
              ref={inputRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void buscar(f);
                e.target.value = "";
              }}
            />
          </div>

          {trabajando && <p className="text-sm text-blue-600">{trabajando}</p>}
          {error && <p className="text-sm text-red-600">{error}</p>}

          {resultados.length > 0 && (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {resultados.map(({ p, sim }) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    onElegir(p);
                    cerrar();
                  }}
                  className="overflow-hidden rounded-lg border border-slate-200 bg-white text-left hover:border-blue-400"
                >
                  <div className="aspect-[3/4] bg-slate-100">
                    {p.foto_url && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={driveImageUrl(p.foto_url, 400) ?? p.foto_url}
                        alt={p.nombre}
                        className="h-full w-full object-cover object-top"
                      />
                    )}
                  </div>
                  <div className="p-2">
                    <p className="line-clamp-2 text-xs font-semibold text-slate-800">{p.nombre}</p>
                    <p className="font-mono text-xs text-slate-500">{p.imei}</p>
                    <p className="text-xs font-medium text-emerald-600">{Math.round(sim * 100)}% parecido</p>
                  </div>
                </button>
              ))}
            </div>
          )}

          {pendientes.length > 0 && (
            <div className="flex items-center justify-between rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
              <span>{pendientes.length} foto(s) de productos aún sin indexar.</span>
              <Button variant="secondary" onClick={indexarPendientes} disabled={indexando}>
                Indexar ahora
              </Button>
            </div>
          )}
        </div>
      </Modal>
    </>
  );
}

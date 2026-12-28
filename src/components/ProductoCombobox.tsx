"use client";

import { useMemo, useState } from "react";

export type ProductoOpcion = { id: string; imei: string; nombre: string; detalle?: string };

const MAX_RESULTADOS = 40;

// Sin tildes y en minúsculas, para que "vestido" encuentre "VESTIDO" y "versatil" a "VERSÁTIL".
const norm = (s: string) =>
  s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// Selector de producto con búsqueda: se escribe nombre o IMEI y se muestran las
// coincidencias en una lista chica debajo del campo (no el desplegable nativo, que en
// el celular ocupa toda la pantalla y no deja escribir). Pensado para catálogos grandes.
export default function ProductoCombobox({
  productos,
  value,
  onChange,
  label,
  placeholder = "Escribe para buscar (nombre o IMEI)...",
  className = "",
  vacio,
}: {
  productos: ProductoOpcion[];
  value: string;
  onChange: (id: string) => void;
  label?: string;
  placeholder?: string;
  className?: string;
  // Si se da, aparece una primera opción (ej. "Todos los productos") que deja el valor en "".
  vacio?: string;
}) {
  const [q, setQ] = useState("");
  const [abierto, setAbierto] = useState(false);
  const [activo, setActivo] = useState(0);

  const seleccionado = productos.find((p) => p.id === value) ?? null;
  const textoSeleccionado = seleccionado ? `${seleccionado.nombre} (${seleccionado.imei})` : (vacio ?? "");

  const indice = useMemo(
    () => productos.map((p) => ({ p, texto: norm(`${p.nombre} ${p.imei}`) })),
    [productos]
  );

  const { resultados, total } = useMemo(() => {
    const palabras = norm(q).split(/\s+/).filter(Boolean);
    const coinciden = palabras.length
      ? indice.filter((x) => palabras.every((w) => x.texto.includes(w)))
      : indice;
    return { resultados: coinciden.slice(0, MAX_RESULTADOS).map((x) => x.p), total: coinciden.length };
  }, [q, indice]);

  const opciones = useMemo<ProductoOpcion[]>(
    () =>
      vacio && !q.trim() ? [{ id: "", imei: "", nombre: vacio }, ...resultados] : resultados,
    [vacio, q, resultados]
  );

  function elegir(p: ProductoOpcion) {
    onChange(p.id);
    setAbierto(false);
    setQ("");
  }

  function cerrar() {
    setAbierto(false);
    setQ("");
  }

  return (
    <div className={`relative text-sm ${className}`}>
      {label && <span className="mb-1 block font-medium text-slate-700">{label}</span>}
      <input
        value={abierto ? q : textoSeleccionado}
        onChange={(e) => {
          setQ(e.target.value);
          setActivo(0);
          setAbierto(true);
        }}
        onFocus={() => {
          setQ("");
          setActivo(0);
          setAbierto(true);
        }}
        onBlur={() => setTimeout(cerrar, 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setAbierto(true);
            setActivo((a) => Math.min(a + 1, opciones.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActivo((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter") {
            // Evita enviar el formulario; elige la coincidencia resaltada.
            e.preventDefault();
            if (abierto && opciones[activo]) elegir(opciones[activo]);
          } else if (e.key === "Escape") {
            cerrar();
          }
        }}
        placeholder={seleccionado ? textoSeleccionado : placeholder}
        autoComplete="off"
        autoCorrect="off"
        enterKeyHint="search"
        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
      />
      {abierto && (
        <div className="absolute z-30 mt-1 w-full overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
          <div className="max-h-60 overflow-y-auto">
            {opciones.length === 0 && (
              <p className="px-3 py-2 text-sm text-slate-400">Ningún producto coincide.</p>
            )}
            {opciones.map((p, i) => (
              <button
                type="button"
                key={p.id || "__vacio"}
                ref={(el) => {
                  if (el && i === activo) el.scrollIntoView({ block: "nearest" });
                }}
                // mousedown sin perder el foco del campo (si no, la lista se cierra antes del click).
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => elegir(p)}
                onMouseEnter={() => setActivo(i)}
                className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left ${
                  i === activo ? "bg-blue-50" : "hover:bg-slate-50"
                }`}
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium text-slate-800">{p.nombre}</span>
                  {(p.imei || p.detalle) && (
                    <span className="block text-xs text-slate-500">
                      {p.imei}
                      {p.imei && p.detalle ? " · " : ""}
                      {p.detalle}
                    </span>
                  )}
                </span>
                {p.id === value && <span className="text-xs text-blue-600">✓</span>}
              </button>
            ))}
          </div>
          {total > MAX_RESULTADOS && (
            <p className="border-t border-slate-100 bg-slate-50 px-3 py-1.5 text-xs text-slate-500">
              Mostrando {MAX_RESULTADOS} de {total}. Sigue escribiendo para afinar.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

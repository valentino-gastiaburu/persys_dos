"use client";

import { useEffect, useMemo, useState, useCallback } from "react";
import { api } from "@/lib/api";
import { Button, Input, Select, ErrorBanner, Modal } from "@/components/ui";
import ProductoCombobox from "@/components/ProductoCombobox";

type Producto = {
  id: string;
  imei: string;
  nombre: string;
  tipo_talla: string;
  es_dropship?: boolean;
};
type Talla = { id: string; nombre: string };
type Item = { key: string; producto_id: string; talla_id: string; cantidad: string };
type TandaResumen = {
  id: string;
  codigo: string;
  fecha_creacion: string;
  creado_por?: string | null;
  unidades: number;
};

type FilaUnidad = {
  id: string;
  codigo_qr: string;
  imei: string | null;
  producto_nombre: string | null;
  talla: string | null;
  tanda_codigo: string | null;
};

// Hasta este número de unidades se lista cada QR; más que eso, solo el resumen.
const MAX_DETALLE = 20;

let itemKey = 0;
const nuevoItem = (): Item => ({
  key: `item-${++itemKey}`,
  producto_id: "",
  talla_id: "",
  cantidad: "1",
});

export default function TandaForm() {
  const [productos, setProductos] = useState<Producto[]>([]);
  const [tallasPorProducto, setTallasPorProducto] = useState<Record<string, Talla[]>>({});
  const [items, setItems] = useState<Item[]>([]);
  const [empezada, setEmpezada] = useState(false);
  const [creando, setCreando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultado, setResultado] = useState<{ codigo: string; creados: number } | null>(null);
  const [tandas, setTandas] = useState<TandaResumen[]>([]);
  const [filas, setFilas] = useState<FilaUnidad[]>([]);
  const [tandaAbierta, setTandaAbierta] = useState<TandaResumen | null>(null);

  useEffect(() => {
    (async () => {
      const [p, t] = await Promise.all([
        api<{ productos: Producto[] }>("/api/productos"),
        api<{ tandas: TandaResumen[]; filas: FilaUnidad[] }>("/api/tandas"),
      ]);
      // Dropship / sin talla no tienen stock físico ni QR: no se les crean unidades.
      setProductos(
        (p.data?.productos ?? []).filter((x) => !x.es_dropship && x.tipo_talla !== "sin_talla")
      );
      setTandas(t.data?.tandas ?? []);
      setFilas(t.data?.filas ?? []);
    })();
  }, []);

  const recargarTandas = useCallback(async () => {
    const { data } = await api<{ tandas: TandaResumen[]; filas: FilaUnidad[] }>("/api/tandas");
    if (data) {
      setTandas(data.tandas ?? []);
      setFilas(data.filas ?? []);
    }
  }, []);

  const unidadesAbierta = useMemo(
    () => (tandaAbierta ? filas.filter((f) => f.tanda_codigo === tandaAbierta.codigo) : []),
    [filas, tandaAbierta]
  );

  // Resumen por IMEI + talla con su cantidad.
  const resumenAbierta = useMemo(() => {
    const m = new Map<string, { imei: string; nombre: string; talla: string; cantidad: number }>();
    for (const f of unidadesAbierta) {
      const k = `${f.imei}|${f.talla}`;
      const e = m.get(k) ?? { imei: f.imei ?? "—", nombre: f.producto_nombre ?? "", talla: f.talla ?? "—", cantidad: 0 };
      e.cantidad += 1;
      m.set(k, e);
    }
    return [...m.values()].sort((a, b) => a.imei.localeCompare(b.imei) || a.talla.localeCompare(b.talla));
  }, [unidadesAbierta]);

  const nuevaTanda = () => {
    setItems([nuevoItem()]);
    setEmpezada(true);
    setResultado(null);
    setError(null);
  };

  const cargarTallas = useCallback(async (productoId: string) => {
    if (tallasPorProducto[productoId]) return;
    const { data } = await api<{ tallas: Talla[] }>("/api/tallas?producto_id=" + productoId);
    if (data) setTallasPorProducto((prev) => ({ ...prev, [productoId]: data.tallas ?? [] }));
  }, [tallasPorProducto]);

  const cambiarProducto = (key: string, productoId: string) => {
    setItems((prev) =>
      prev.map((it) => (it.key === key ? { ...it, producto_id: productoId, talla_id: "" } : it))
    );
    if (productoId) cargarTallas(productoId);
  };

  const cambiarTalla = (key: string, tallaId: string) => {
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, talla_id: tallaId } : it)));
  };

  const cambiarCantidad = (key: string, cantidad: string) => {
    setItems((prev) => prev.map((it) => (it.key === key ? { ...it, cantidad } : it)));
  };

  const quitarItem = (key: string) => {
    setItems((prev) => prev.filter((it) => it.key !== key));
  };

  const completo = items.every(
    (it) =>
      it.producto_id &&
      it.talla_id &&
      Number.isInteger(Number(it.cantidad)) &&
      Number(it.cantidad) > 0
  );

  const totalUnidades = items.reduce((acc, it) => {
    const n = Number(it.cantidad);
    return acc + (Number.isInteger(n) && n > 0 ? n : 0);
  }, 0);

  async function confirmar() {
    setError(null);
    setCreando(true);
    const payload = items.map((it) => ({
      producto_id: it.producto_id,
      talla_id: it.talla_id,
      cantidad: Number(it.cantidad),
    }));
    const { data, error } = await api<{ tanda: { codigo: string }; creados: number }>(
      "/api/tandas",
      {
        method: "POST",
        body: JSON.stringify({ items: payload }),
      }
    );
    setCreando(false);
    if (error) setError(error);
    else if (data) {
      setResultado({ codigo: data.tanda.codigo, creados: data.creados });
      setItems([nuevoItem()]); // deja el formulario limpio para la siguiente tanda
      recargarTandas();
    }
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-slate-500">
          Crea una tanda de productos únicos: elige producto, talla y cantidad por fila.
        </p>
        <Button onClick={nuevaTanda}>Nueva tanda de productos</Button>
      </div>
      <ErrorBanner message={error} />

      {!empezada ? (
        <div className="rounded-xl border-2 border-dashed border-slate-200 bg-white py-12 text-center">
          <p className="text-sm font-medium text-slate-600">Aún no hay una tanda en preparación.</p>
          <p className="mt-1 text-xs text-slate-400">
            Pulsa &quot;Nueva tanda de productos&quot; para empezar.
          </p>
        </div>
      ) : (
        <div className="space-y-3 rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          {items.map((it, idx) => {
            const tallas = it.producto_id ? tallasPorProducto[it.producto_id] ?? [] : [];
            return (
              <div key={it.key} className="flex flex-wrap items-end gap-2">
                <ProductoCombobox
                  label={`Producto ${idx + 1}`}
                  productos={productos}
                  value={it.producto_id}
                  onChange={(id) => cambiarProducto(it.key, id)}
                  className="min-w-[240px] flex-1"
                />
                <Select
                  label="Talla"
                  value={it.talla_id}
                  onChange={(e) => cambiarTalla(it.key, e.target.value)}
                  className="w-28"
                >
                  <option value="">Talla</option>
                  {tallas.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.nombre}
                    </option>
                  ))}
                </Select>
                <Input
                  label="Cantidad"
                  type="number"
                  min={1}
                  value={it.cantidad}
                  onChange={(e) => cambiarCantidad(it.key, e.target.value)}
                  className="w-28"
                />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => quitarItem(it.key)}
                  disabled={items.length === 1}
                >
                  Quitar
                </Button>
              </div>
            );
          })}

          <div className="flex items-center justify-between border-t border-slate-100 pt-3">
            <div className="flex gap-2">
              <Button variant="secondary" size="sm" onClick={() => setItems((p) => [...p, nuevoItem()])}>
                + Agregar producto
              </Button>
              <span className="self-center text-xs text-slate-500">
                {items.length} fila(s) · {totalUnidades} unidad(es)
              </span>
            </div>
            <Button variant="success" onClick={confirmar} disabled={!completo || creando}>
              {creando ? "Creando..." : "Confirmar tanda"}
            </Button>
          </div>

          {resultado && (
            <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
              Tanda <strong>{resultado.codigo}</strong> creada con <strong>{resultado.creados}</strong>{" "}
              producto(s) único(s). Los QRs quedaron registrados en la pestaña &quot;Imprimir QRs&quot;.
            </div>
          )}
        </div>
      )}

      <div className="mt-8">
        <h2 className="mb-3 text-sm font-semibold text-slate-700">Tandas creadas</h2>
        {tandas.length === 0 ? (
          <p className="text-sm text-slate-400">Aún no hay tandas registradas.</p>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
            {tandas.map((t) => (
              <button
                type="button"
                key={t.id}
                onClick={() => setTandaAbierta(t)}
                className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-3 text-left shadow-sm transition hover:border-blue-300 hover:bg-blue-50/40"
              >
                <div>
                  <p className="font-mono text-sm font-semibold text-blue-700">{t.codigo}</p>
                  <p className="text-xs text-slate-500">
                    {new Date(t.fecha_creacion).toLocaleString("es-PE", {
                      dateStyle: "short",
                      timeStyle: "short",
                    })}
                  </p>
                  <p className="text-xs text-slate-500">Creada por {t.creado_por ?? "—"}</p>
                </div>
                <div className="text-right">
                  <p className="text-lg font-bold text-slate-800">{t.unidades}</p>
                  <p className="text-xs text-slate-400">unidades</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      <Modal
        open={!!tandaAbierta}
        onClose={() => setTandaAbierta(null)}
        title={tandaAbierta ? `Tanda ${tandaAbierta.codigo}` : ""}
        wide
        footer={
          <Button variant="secondary" onClick={() => setTandaAbierta(null)}>
            Cerrar
          </Button>
        }
      >
        {tandaAbierta && (
          <div className="space-y-3">
            <p className="text-xs text-slate-500">
              {new Date(tandaAbierta.fecha_creacion).toLocaleString("es-PE", {
                dateStyle: "short",
                timeStyle: "short",
              })}{" "}
              · <strong>{unidadesAbierta.length}</strong> unidad(es) · Creada por{" "}
              {tandaAbierta.creado_por ?? "—"}
            </p>

            {unidadesAbierta.length > MAX_DETALLE ? (
              <>
                <p className="text-xs text-slate-500">
                  Son más de {MAX_DETALLE} unidades, así que se muestra solo el resumen por producto y talla.
                </p>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                      <th className="py-1.5 pr-2">IMEI</th>
                      <th className="py-1.5 pr-2">Producto</th>
                      <th className="py-1.5 pr-2">Talla</th>
                      <th className="py-1.5 text-right">Cantidad</th>
                    </tr>
                  </thead>
                  <tbody>
                    {resumenAbierta.map((r) => (
                      <tr key={`${r.imei}|${r.talla}`} className="border-b border-slate-100">
                        <td className="py-1.5 pr-2 font-mono">{r.imei}</td>
                        <td className="py-1.5 pr-2">{r.nombre}</td>
                        <td className="py-1.5 pr-2">{r.talla}</td>
                        <td className="py-1.5 text-right font-semibold">{r.cantidad}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                    <th className="py-1.5 pr-2">QR</th>
                    <th className="py-1.5 pr-2">IMEI</th>
                    <th className="py-1.5 pr-2">Producto</th>
                    <th className="py-1.5">Talla</th>
                  </tr>
                </thead>
                <tbody>
                  {unidadesAbierta.map((u) => (
                    <tr key={u.id} className="border-b border-slate-100">
                      <td className="py-1.5 pr-2 font-mono font-semibold text-blue-700">{u.codigo_qr}</td>
                      <td className="py-1.5 pr-2 font-mono">{u.imei ?? "—"}</td>
                      <td className="py-1.5 pr-2">{u.producto_nombre ?? ""}</td>
                      <td className="py-1.5">{u.talla ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}
      </Modal>
    </div>
  );
}

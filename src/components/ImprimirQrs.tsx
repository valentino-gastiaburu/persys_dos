"use client";

import { useEffect, useState, useCallback } from "react";
import { QRCodeSVG } from "qrcode.react";
import { api } from "@/lib/api";
import { Button, Input, Select, Spinner, ErrorBanner } from "@/components/ui";

type Fila = {
  id: string;
  codigo_qr: string;
  imei: string | null;
  producto_nombre: string | null;
  talla: string | null;
  tanda_codigo: string | null;
  fecha_creacion: string | null;
};

export default function ImprimirQrs() {
  const [filas, setFilas] = useState<Fila[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [fFecha, setFFecha] = useState("");
  const [fCodigo, setFCodigo] = useState("");
  const [fId, setFId] = useState("");
  const [fImei, setFImei] = useState("");
  const [fTalla, setFTalla] = useState("");

  const [imprimiendo, setImprimiendo] = useState(false);
  // Por defecto TODO está seleccionado; aquí se guardan solo los que se desmarcan.
  const [excluidos, setExcluidos] = useState<Set<string>>(new Set());

  const cargar = useCallback(async () => {
    const { data, error } = await api<{ filas: Fila[] }>("/api/tandas");
    if (error) setError(error);
    else setFilas(data?.filas ?? []);
    setLoading(false);
  }, []);

  useEffect(() => {
    cargar();
  }, [cargar]);

  const tallasUnicas = [
    ...new Set(filas.map((f) => f.talla).filter((t): t is string => Boolean(t))),
  ].sort((a, b) => Number(a) - Number(b) || String(a).localeCompare(String(b)));

  const filtradas = filas.filter((f) => {
    if (fFecha) {
      const d = f.fecha_creacion ? new Date(f.fecha_creacion).toISOString().slice(0, 10) : "";
      if (d !== fFecha) return false;
    }
    if (fCodigo && !(f.tanda_codigo ?? "").toLowerCase().includes(fCodigo.toLowerCase())) return false;
    if (fId && !f.codigo_qr.toLowerCase().includes(fId.toLowerCase())) return false;
    if (fImei && !(f.imei ?? "").toLowerCase().includes(fImei.toLowerCase())) return false;
    if (fTalla && f.talla !== fTalla) return false;
    return true;
  });

  const seleccionadas = filtradas.filter((f) => !excluidos.has(f.id));
  const todasMarcadas = filtradas.length > 0 && seleccionadas.length === filtradas.length;
  const algunaMarcada = seleccionadas.length > 0 && !todasMarcadas;

  const alternarTodas = () => {
    setExcluidos((prev) => {
      const sig = new Set(prev);
      // Si ya estaban todas marcadas, se desmarcan; si no, se marcan todas las visibles.
      for (const f of filtradas) {
        if (todasMarcadas) sig.add(f.id);
        else sig.delete(f.id);
      }
      return sig;
    });
  };

  const alternarUna = (id: string) => {
    setExcluidos((prev) => {
      const sig = new Set(prev);
      if (sig.has(id)) sig.delete(id);
      else sig.add(id);
      return sig;
    });
  };

  useEffect(() => {
    if (!imprimiendo) return;
    const timer = setTimeout(() => window.print(), 100);
    return () => clearTimeout(timer);
  }, [imprimiendo]);

  useEffect(() => {
    if (!imprimiendo) return;
    const onAfter = () => setImprimiendo(false);
    window.addEventListener("afterprint", onAfter);
    return () => window.removeEventListener("afterprint", onAfter);
  }, [imprimiendo]);

  const limpiar = () => {
    setFFecha("");
    setFCodigo("");
    setFId("");
    setFImei("");
    setFTalla("");
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-end gap-2">
        <Input
          label="Fecha creación"
          type="date"
          value={fFecha}
          onChange={(e) => setFFecha(e.target.value)}
          className="max-w-[160px]"
        />
        <Input
          label="Código tanda"
          placeholder="00001"
          value={fCodigo}
          onChange={(e) => setFCodigo(e.target.value)}
          className="max-w-[140px]"
        />
        <Input
          label="ID producto"
          placeholder="ID o QR"
          value={fId}
          onChange={(e) => setFId(e.target.value)}
          className="max-w-[160px]"
        />
        <Input
          label="IMEI"
          value={fImei}
          onChange={(e) => setFImei(e.target.value)}
          className="max-w-[160px]"
        />
        <Select label="Talla" value={fTalla} onChange={(e) => setFTalla(e.target.value)} className="w-28">
          <option value="">Todas</option>
          {tallasUnicas.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </Select>
        <Button variant="secondary" onClick={limpiar}>
          Limpiar
        </Button>
      </div>

      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-slate-500">
          {filtradas.length} producto(s) único(s) con QR ·{" "}
          <strong className="text-slate-700">{seleccionadas.length} seleccionado(s)</strong>
        </p>
        <Button onClick={() => setImprimiendo(true)} disabled={seleccionadas.length === 0}>
          Imprimir QRs ({seleccionadas.length})
        </Button>
      </div>
      <ErrorBanner message={error} />

      {loading ? (
        <Spinner />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="px-4 py-2">
                  <input
                    type="checkbox"
                    aria-label="Seleccionar todo"
                    title="Seleccionar todo"
                    checked={todasMarcadas}
                    ref={(el) => {
                      if (el) el.indeterminate = algunaMarcada;
                    }}
                    onChange={alternarTodas}
                    disabled={filtradas.length === 0}
                    className="h-4 w-4 cursor-pointer rounded border-slate-300 text-blue-600"
                  />
                </th>
                <th className="px-4 py-2">Fecha y hora creación</th>
                <th className="px-4 py-2">Código tanda</th>
                <th className="px-4 py-2">ID</th>
                <th className="px-4 py-2">IMEI</th>
                <th className="px-4 py-2">Talla</th>
                <th className="px-4 py-2">QR</th>
              </tr>
            </thead>
            <tbody>
              {filtradas.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-4 py-10 text-center text-sm text-slate-400">
                    No hay productos únicos que coincidan.
                  </td>
                </tr>
              )}
              {filtradas.map((f) => (
                <tr
                  key={f.id}
                  className={`border-b border-slate-100 last:border-0 hover:bg-slate-50 ${
                    excluidos.has(f.id) ? "opacity-50" : ""
                  }`}
                >
                  <td className="px-4 py-2">
                    <input
                      type="checkbox"
                      aria-label={`Seleccionar ${f.codigo_qr}`}
                      checked={!excluidos.has(f.id)}
                      onChange={() => alternarUna(f.id)}
                      className="h-4 w-4 cursor-pointer rounded border-slate-300 text-blue-600"
                    />
                  </td>
                  <td className="px-4 py-2 text-slate-600">
                    {f.fecha_creacion
                      ? new Date(f.fecha_creacion).toLocaleString("es-PE", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })
                      : "—"}
                  </td>
                  <td className="px-4 py-2 font-mono text-blue-700">{f.tanda_codigo ?? "—"}</td>
                  <td className="px-4 py-2 font-mono text-slate-700">{f.codigo_qr}</td>
                  <td className="px-4 py-2 text-slate-700">{f.imei ?? "—"}</td>
                  <td className="px-4 py-2 text-slate-600">{f.talla ?? "—"}</td>
                  <td className="px-4 py-2">
                    <QRCodeSVG value={f.codigo_qr} size={36} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {imprimiendo && (
        <div id="print-sheet" className="fixed inset-0 z-[100] overflow-y-auto bg-white p-6">
          <div className="mb-4 flex items-center justify-between print:hidden">
            <p className="text-sm text-slate-500">
              Hoja de QRs — {seleccionadas.length} unidad(es). Configura tu impresora y pulsa Imprimir.
            </p>
            <Button variant="secondary" onClick={() => setImprimiendo(false)}>
              Cancelar
            </Button>
          </div>
          {/* Etiquetas: QR de 1,65 x 1,65 cm exactos y el texto pegado al QR. */}
          <div
            className="grid gap-x-2 gap-y-3"
            style={{ gridTemplateColumns: "repeat(auto-fill, 2.8cm)" }}
          >
            {seleccionadas.map((f) => (
              <div
                key={f.id}
                className="flex flex-col items-center break-inside-avoid rounded-sm border border-dashed border-slate-300 px-1 py-1"
                style={{ width: "2.8cm" }}
              >
                <p
                  className="font-mono font-normal text-slate-900"
                  style={{ fontSize: "8pt", lineHeight: 1.1 }}
                >
                  {f.codigo_qr}
                </p>
                <QRCodeSVG
                  value={f.codigo_qr}
                  size={62}
                  level="M"
                  marginSize={1}
                  style={{ width: "1.65cm", height: "1.65cm", display: "block" }}
                />
                <p
                  className="flex w-full items-baseline justify-center gap-1.5 font-normal text-slate-900"
                  style={{ fontSize: "5.5pt", lineHeight: 1.1 }}
                >
                  <span className="truncate">{f.imei ?? "—"}</span>
                  <span>-</span>
                  <span className="shrink-0">{f.talla ?? "—"}</span>
                </p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

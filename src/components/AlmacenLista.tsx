"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/api";
import { Button, Input, Select, Badge, Spinner, ErrorBanner } from "@/components/ui";

const ESTADO_BADGE: Record<string, string> = {
  programado: "slate",
  alistado: "purple",
  enviado: "greenLight",
  terminado: "greenStrong",
  cancelado: "red",
};

const ESTADO_LABEL: Record<string, string> = {
  programado: "Programado",
  alistado: "Alistado",
  enviado: "Enviado",
  terminado: "Terminado",
  cancelado: "Cancelado",
};

const TIPO_BADGE: Record<string, string> = {
  entrega: "blue",
  recojo: "amber",
};

const TIPO_LABEL: Record<string, string> = {
  entrega: "Entrega",
  recojo: "Recojo",
};

type Viaje = {
  id: string;
  codigo: string;
  tipo: string;
  estado: string;
  retrasado?: boolean;
  sin_registrar?: number; // prendas de un regreso que ya debían estar registradas
  modificado?: boolean; // cambió después de que almacén empezó a alistarlo
  solo_gamarra_directo?: boolean;
  fecha: string | null;
  fecha_devolucion: string | null;
  cliente_nombre: string | null;
  cliente_telefono: string | null;
  pedido_codigo: string | null;
  motivo_recojo: string | null;
  unidades_alistadas: number;
  pendientes_retorno: number;
  actualizado_el: string | null;
};

function ViajeRow({
  v,
  esHoy,
  onClick,
}: {
  v: Viaje;
  esHoy: boolean;
  onClick: () => void;
}) {
  const esCancelado = v.estado === "cancelado";
  const esHistorial = v.estado === "enviado" || v.estado === "terminado";
  const filaClase = esCancelado
    ? "bg-slate-50 opacity-60"
    : v.retrasado
      ? "bg-red-50"
      : esHistorial
        ? "bg-slate-100 opacity-80"
        : v.solo_gamarra_directo
          ? "bg-cyan-50"
          : esHoy
            ? "bg-blue-50"
            : "";
  return (
    <tr
      onClick={onClick}
      className={`cursor-pointer border-b border-slate-100 transition-colors last:border-0 hover:bg-slate-50 ${filaClase}`}
    >
      <td className="whitespace-nowrap px-4 py-2 text-slate-600">
        {v.fecha ? new Date(v.fecha + "T00:00:00").toLocaleDateString("es-PE") : "—"}
      </td>
      <td className={`px-4 py-2 font-semibold ${esCancelado ? "text-slate-400 line-through" : esHistorial ? "text-slate-600" : "text-blue-700"}`}>
        {v.codigo}
        {esHoy && (
          <span className="ml-2 inline-block rounded-full bg-blue-100 px-2 py-0.5 text-xs font-semibold text-blue-700">
            Hoy
          </span>
        )}
        {v.modificado && (
          <span className="ml-2 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-700">
            Modificado
          </span>
        )}
        {(v.sin_registrar ?? 0) > 0 && (
          <span className="ml-2 inline-block rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
            Falta registrar devolución
          </span>
        )}
        {v.solo_gamarra_directo && !esCancelado && !esHistorial && (
          <span className="ml-2 inline-block rounded-full bg-cyan-100 px-2 py-0.5 text-xs font-semibold text-cyan-700">
            Directo Gamarra
          </span>
        )}
        {esCancelado && (
          <span className="ml-2 inline-block rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-600">
            Cancelado
          </span>
        )}
        {esHistorial && (
          <span className="ml-2 inline-block rounded-full bg-slate-200 px-2 py-0.5 text-xs font-semibold text-slate-500">
            {v.estado === "enviado" ? "Enviado" : "Entregado"}
          </span>
        )}
      </td>
      <td className="px-4 py-2 font-medium text-slate-700">{v.pedido_codigo ?? "—"}</td>
      <td className="px-4 py-2 text-slate-700">
        {v.cliente_nombre ?? "Sin cliente"}
        {v.cliente_telefono ? ` · ${v.cliente_telefono}` : ""}
      </td>
      <td className="px-4 py-2 text-center font-semibold text-slate-700">
        {v.unidades_alistadas}
      </td>
      <td className="px-4 py-2">
        <Badge color={TIPO_BADGE[v.tipo] ?? "slate"}>
          {TIPO_LABEL[v.tipo] ?? v.tipo}
        </Badge>
        {v.motivo_recojo && <span className="ml-1 text-xs text-amber-600">{v.motivo_recojo}</span>}
      </td>
      <td className="px-4 py-2">
        <Badge color={ESTADO_BADGE[v.estado] ?? "slate"}>
          {ESTADO_LABEL[v.estado] ?? v.estado}
        </Badge>
      </td>
    </tr>
  );
}

const MAS_POR_VEZ = 20;

function TablaViajes({
  viajes,
  titulo,
  router,
  hoy,
}: {
  viajes: Viaje[];
  titulo: string;
  router: any;
  hoy: string;
}) {
  const [limite, setLimite] = useState(MAS_POR_VEZ);
  useEffect(() => {
    setLimite(MAS_POR_VEZ);
  }, [titulo]);

  if (viajes.length === 0) return null;
  const mostrados = viajes.slice(0, limite);
  return (
    <section className="mb-6">
      <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-slate-500">{titulo}</h2>
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <th className="px-4 py-2">Fecha</th>
              <th className="px-4 py-2">ID</th>
              <th className="px-4 py-2">Pedido</th>
              <th className="px-4 py-2">Cliente</th>
              <th className="px-4 py-2 text-center">Productos</th>
              <th className="px-4 py-2">Tipo</th>
              <th className="px-4 py-2">Estado</th>
            </tr>
          </thead>
          <tbody>
            {mostrados.map((v) => {
              const esHoy = v.fecha === hoy;
              return (
                <ViajeRow
                  key={v.id}
                  v={v}
                  esHoy={esHoy}
                  onClick={() => router.push(`/almacen/${v.id}`)}
                />
              );
            })}
          </tbody>
        </table>
        {viajes.length > limite && (
          <div className="border-t border-slate-200 p-3 text-center">
            <Button variant="secondary" size="sm" onClick={() => setLimite((l) => l + MAS_POR_VEZ)}>
              Cargar {MAS_POR_VEZ} más ({viajes.length - limite} restantes)
            </Button>
          </div>
        )}
      </div>
    </section>
  );
}

export default function AlmacenLista() {
  const router = useRouter();
  const [viajes, setViajes] = useState<Viaje[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [fecha, setFecha] = useState("");
  const [estado, setEstado] = useState("");

  const hoy = new Date().toISOString().slice(0, 10);

  const cargar = useCallback(async () => {
    const params = new URLSearchParams();
    if (fecha) params.set("fecha", fecha);
    if (estado) params.set("estado", estado);
    const { data, error } = await api<{ viajes: Viaje[] }>(`/api/viajes?${params}`);
    if (error) setError(error);
    else setViajes(data?.viajes ?? []);
    setLoading(false);
  }, [fecha, estado]);

  useEffect(() => {
    cargar();
  }, [cargar]);

  // Separar: hoy vs otros días (orden ya viene del API por actualizado_el desc)
  const viajesConRetorno = viajes.filter((v) => v.pendientes_retorno > 0);
  const retornoIds = new Set(viajesConRetorno.map((v) => v.id));
  const viajesHoy = viajes.filter((v) => v.fecha === hoy && v.estado !== "cancelado" && !retornoIds.has(v.id));
  const viajesOtros = viajes.filter((v) => v.fecha !== hoy && v.estado !== "cancelado" && !retornoIds.has(v.id));
  const sinRegistrar = viajes.filter((v) => (v.sin_registrar ?? 0) > 0);
  const viajesCancelados = viajes.filter((v) => v.estado === "cancelado");

  return (
    <div>
      <h1 className="mb-6 text-2xl font-bold text-slate-800">Almacén / Viajes</h1>

      <div className="mb-4 flex flex-wrap gap-2">
        <Input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className="max-w-[160px]" />
        <Select value={estado} onChange={(e) => setEstado(e.target.value)} className="max-w-[180px]">
          <option value="">Todos</option>
          <option value="programado">Programado</option>
          <option value="alistado">Alistado</option>
          <option value="enviado">Enviado</option>
          <option value="terminado">Terminado</option>
          <option value="cancelado">Cancelado</option>
        </Select>
        <button
          className="text-sm text-blue-600 hover:underline"
          onClick={() => {
            setFecha("");
            setEstado("");
          }}
        >
          Limpiar
        </button>
      </div>
      <ErrorBanner message={error} />

      {loading ? (
        <Spinner />
      ) : viajes.length === 0 ? (
        <p className="py-10 text-center text-sm text-slate-400">No hay viajes.</p>
      ) : (
        <>
          {sinRegistrar.length > 0 && (
            <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              <p className="font-semibold">
                {sinRegistrar.length === 1
                  ? "Hay 1 devolución que falta registrar"
                  : `Hay ${sinRegistrar.length} devoluciones que faltan registrar`}
              </p>
              <p className="mt-0.5 text-xs">
                Si las prendas ya llegaron, ábrela y regístralas. Si todavía no llegan, avísale a la vendedora.
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {sinRegistrar.map((v) => (
                  <Button key={v.id} size="sm" variant="secondary" onClick={() => router.push(`/almacen/${v.id}`)}>
                    {v.pedido_codigo ?? v.codigo} · {v.sin_registrar === 1 ? "1 prenda" : `${v.sin_registrar} prendas`}
                  </Button>
                ))}
              </div>
            </div>
          )}
          <TablaViajes viajes={viajesHoy} titulo="Viajes de hoy" router={router} hoy={hoy} />
          <TablaViajes viajes={viajesOtros} titulo="Otros viajes" router={router} hoy={hoy} />
          <TablaViajes viajes={viajesCancelados} titulo="Cancelados" router={router} hoy={hoy} />

          {viajesConRetorno.length > 0 && (
            <section className="mb-6">
              <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-amber-600">
                Pendientes a regresar al stock
              </h2>
              <div className="overflow-x-auto rounded-lg border border-amber-200 bg-amber-50 shadow-sm">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-amber-200 bg-amber-100/50 text-left text-xs font-semibold uppercase tracking-wide text-amber-700">
                      <th className="px-4 py-2">ID</th>
                      <th className="px-4 py-2">Pedido</th>
                      <th className="px-4 py-2">Tipo</th>
                      <th className="px-4 py-2 text-center">Pendientes</th>
                    </tr>
                  </thead>
                  <tbody>
                    {viajesConRetorno.map((v) => (
                      <tr key={v.id} className="border-b border-amber-100 last:border-0 hover:bg-amber-100/30 cursor-pointer" onClick={() => router.push(`/almacen/${v.id}`)}>
                        <td className="px-4 py-2 font-semibold text-blue-700">{v.codigo}</td>
                        <td className="px-4 py-2 text-slate-600">{v.pedido_codigo ?? "—"}</td>
                        <td className="px-4 py-2">
                          <Badge color={TIPO_BADGE[v.tipo] ?? "slate"}>
                            {TIPO_LABEL[v.tipo] ?? v.tipo}
                          </Badge>
                        </td>
                        <td className="px-4 py-2 text-center">
                          <span className="font-bold text-amber-700">{v.pendientes_retorno}</span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}

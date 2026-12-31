"use client";

export type ModoGamarra = "directo" | "alistar";

// Un producto Gamarra puede salir directo desde Gamarra o de la sede (almacén), si ahí hay
// esa talla libre. Se elige por producto, no por pedido.
export default function OrigenGamarra({
  modo,
  enSede,
  onChange,
  className = "",
}: {
  modo: ModoGamarra | null;
  // Unidades libres en la sede para esta línea (incluye las que ella misma ya reservó).
  enSede: number;
  onChange: (m: ModoGamarra) => void;
  className?: string;
}) {
  const base = "rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors";
  const sinSede = enSede <= 0 && modo !== "alistar";
  return (
    <div className={`flex flex-wrap items-center gap-2 ${className}`}>
      <span className="text-xs font-medium text-slate-600">Se envía desde</span>
      <button
        type="button"
        onClick={() => onChange("directo")}
        className={`${base} ${
          modo === "directo"
            ? "border-cyan-500 bg-cyan-100 text-cyan-800"
            : "border-slate-300 bg-white text-slate-600 hover:bg-slate-50"
        }`}
      >
        Gamarra
      </button>
      <button
        type="button"
        disabled={sinSede}
        onClick={() => onChange("alistar")}
        className={`${base} ${
          sinSede
            ? "cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400"
            : modo === "alistar"
              ? "border-emerald-600 bg-emerald-600 text-white"
              : "border-emerald-500 bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
        }`}
      >
        Sede (almacén)
      </button>
      <span className={`text-[11px] font-semibold ${enSede > 0 ? "text-emerald-700" : "text-slate-400"}`}>
        {enSede > 0 ? `Hay stock en sede (${enSede})` : "Sin stock libre en sede"}
      </span>
      {modo == null && <span className="text-[11px] text-amber-700">Sin elegir: lo decide almacén</span>}
    </div>
  );
}

// Aviso al pedir a Gamarra algo que la sede ya tiene. true = seguir con Gamarra.
export function confirmarPedirAGamarra(nombre: string, talla: string | null, enSede: number): boolean {
  if (enSede <= 0) return true;
  return window.confirm(
    `Hay ${enSede} en la sede de ${nombre} talla ${talla ?? "—"}.\n\n¿Seguro que quieres pedirlo de Gamarra?\n\n(Aceptar = de Gamarra. Cancelar = volver y elegir "Sede".)`
  );
}

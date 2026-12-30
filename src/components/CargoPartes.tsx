import type { ReactNode } from "react";
import type { CargoDetalle } from "@/lib/cargos";

// Piezas compartidas por los dos cargos impresos: una ficha de casillas (etiqueta chica arriba,
// dato debajo) sobre una grilla de 12 columnas, para que todo quede alineado y ocupe poco alto.

export function fmtFecha(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = iso.slice(0, 10).split("-");
  if (d.length !== 3) return iso;
  return `${d[2]}/${d[1]}/${d[0]}`;
}

export function tallaStr(d: CargoDetalle): string {
  if (d.entalle && d.talla_stock && d.talla_vendida) return `${d.talla_stock}→${d.talla_vendida}`;
  return d.talla_stock ?? d.talla_vendida ?? "";
}

export function Cargo({
  nro,
  titulo,
  derecha,
  children,
}: {
  nro: number;
  titulo: string;
  derecha?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="overflow-hidden break-inside-avoid rounded border-2 border-slate-800 text-[10.5px] leading-tight text-slate-900">
      <div className="flex items-baseline gap-2 px-1.5 py-0.5">
        <span className="text-[8px] font-medium text-slate-500">V{nro}</span>
        <span className="font-bold uppercase tracking-wide">{titulo}</span>
        <span className="ml-auto font-bold uppercase">{derecha}</span>
      </div>
      {/* -ml-px: el borde izquierdo de la primera casilla queda debajo del marco. */}
      <div className="-ml-px grid grid-cols-12">{children}</div>
    </div>
  );
}

const ANCHO: Record<number, string> = {
  2: "col-span-2",
  3: "col-span-3",
  4: "col-span-4",
  6: "col-span-6",
};

// min-w-0 + break-words: un texto largo baja de línea dentro de su casilla, nunca empuja a otra.
export function Casilla({
  label,
  ancho,
  mono,
  seccion,
  children,
}: {
  label: string;
  // Fila que abre una parte de la ficha (Remitente, Destinatario): línea gruesa; "titulo" además
  // resalta la etiqueta.
  seccion?: "titulo" | "fila";
  ancho: 2 | 3 | 4 | 6;
  mono?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`${ANCHO[ancho]} min-w-0 border-l border-l-slate-400 px-1.5 py-0.5 break-words ${
        seccion ? "border-t-2 border-t-slate-800" : "border-t border-t-slate-400"
      }`}>
      <p
        className={`uppercase tracking-wide ${
          seccion === "titulo" ? "text-[8.5px] font-bold text-slate-900" : "text-[7.5px] text-slate-500"
        }`}
      >
        {label}
      </p>
      <div className={mono ? "font-mono font-semibold" : "font-medium"}>{children || "—"}</div>
    </div>
  );
}

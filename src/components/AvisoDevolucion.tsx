"use client";

import { Button, Modal } from "@/components/ui";

export type AvisoDevolucionData = {
  pedido: string | null;
  vendedora: string | null;
  cliente: string | null;
  fecha: string | null;
  prenda: string; // ej. "1201NE (M) · Zapatilla"
};

function fechaCorta(f: string | null) {
  if (!f) return "—";
  const [y, m, d] = f.slice(0, 10).split("-");
  return y && m && d ? `${d}/${m}/${y}` : f;
}

// Aviso que sale cuando una prenda enviada vuelve al stock: la vendedora debe
// modificar el pedido si se acordó con el cliente que ya no lo llevará.
export default function AvisoDevolucion({
  aviso,
  onClose,
}: {
  aviso: AvisoDevolucionData | null;
  onClose: () => void;
}) {
  return (
    <Modal
      open={aviso !== null}
      onClose={onClose}
      title="Avisar a la vendedora"
      footer={<Button onClick={onClose}>Entendido</Button>}
    >
      {aviso && (
        <div className="space-y-3 text-sm text-slate-700">
          <p>
            Según el pedido{aviso.pedido ? ` ${aviso.pedido}` : ""}
            {aviso.cliente ? ` (${aviso.cliente})` : ""}, el cliente pidió{" "}
            <span className="font-semibold">{aviso.prenda}</span>.
          </p>
          <p>
            Si se acordó que <span className="font-semibold">ya no lo querrá</span>, hay que{" "}
            <span className="font-semibold">modificar el pedido</span>.
          </p>
          <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
            <p className="font-semibold text-amber-900">
              {aviso.vendedora
                ? `Avísale a ${aviso.vendedora} (hizo la venta) que modifique el pedido.`
                : "Avisa a la vendedora que hizo la venta que modifique el pedido."}
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3">
            <div>
              <dt className="text-xs text-slate-500">Código del pedido</dt>
              <dd className="font-mono font-semibold">{aviso.pedido ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Fecha de envío</dt>
              <dd className="font-semibold">{fechaCorta(aviso.fecha)}</dd>
            </div>
          </dl>
        </div>
      )}
    </Modal>
  );
}

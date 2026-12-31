"use client";

import { useState } from "react";
import { driveImageUrl } from "@/lib/utils";
import { Modal } from "@/components/ui";

const TAMANO = {
  md: "h-20 w-16", // filas de productos
  lg: "h-36 w-28", // resultado del escáner
};

// Miniatura de un producto; al tocarla se ve grande. Sin foto: recuadro del mismo tamaño.
export default function MiniFoto({
  url,
  nombre,
  tamano = "md",
}: {
  url?: string | null;
  nombre?: string | null;
  tamano?: keyof typeof TAMANO;
}) {
  const [abierta, setAbierta] = useState(false);
  const [falla, setFalla] = useState(false);
  const caja = `${TAMANO[tamano]} block shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-slate-100`;

  if (!url || falla) {
    return (
      <span className={`${caja} flex items-center justify-center text-center text-[11px] font-normal text-slate-400`}>
        Sin foto
      </span>
    );
  }
  return (
    <>
      <button
        type="button"
        title="Ver foto"
        onClick={(e) => {
          e.stopPropagation();
          setAbierta(true);
        }}
        className={`${caja} transition-shadow hover:ring-2 hover:ring-blue-300`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={driveImageUrl(url, 300) ?? url}
          alt={nombre ?? "Producto"}
          loading="lazy"
          onError={() => setFalla(true)}
          className="h-full w-full object-cover object-top"
        />
      </button>
      <Modal open={abierta} onClose={() => setAbierta(false)} title={nombre ?? "Foto"}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={driveImageUrl(url, 1200) ?? url} alt={nombre ?? "Producto"} className="mx-auto max-h-[70vh] rounded-lg object-contain" />
      </Modal>
    </>
  );
}

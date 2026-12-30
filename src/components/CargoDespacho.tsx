import { CargoPedido, CargoConfig, METODO_PAGO_LABEL, EMPRESA_ENVIO_LABEL } from "@/lib/cargos";
import { Cargo, Casilla, fmtFecha, tallaStr } from "./CargoPartes";

function fmtMonto(n: number | null | undefined): string {
  if (n === null || n === undefined) return "—";
  return "S/ " + Number(n).toFixed(2);
}

export default function CargoDespacho({ p, config }: { p: CargoPedido; config: CargoConfig }) {
  const esVisita = p.tipo_pedido === "visita";
  return (
    <Cargo
      nro={p.nro_viaje}
      titulo="Cargo de Despacho"
      derecha={<span className="text-red-700">Pago a Destino</span>}
    >
      <Casilla label="Cód. envío" ancho={2} mono>{p.codigo_viaje}</Casilla>
      <Casilla label="Cód. del pedido" ancho={2} mono>{p.codigo_pedido}</Casilla>
      <Casilla label={esVisita ? "Mediante" : "Tipo de envío"} ancho={2}>{esVisita ? "MOTORIZADO" : "X Menor"}</Casilla>
      <Casilla label="Ej. comercial" ancho={3}>{p.vendedora?.nombre}</Casilla>
      <Casilla label="E. despacho" ancho={3}>{config.cargo_encargado_despacho}</Casilla>

      <Casilla label="Cliente" ancho={4}>{p.cliente?.nombre}</Casilla>
      <Casilla label="DNI" ancho={2}>{p.cliente?.dni}</Casilla>
      <Casilla label="Celular" ancho={2}>{p.cliente?.telefono}</Casilla>
      <Casilla label={esVisita ? "Distrito" : "Ciudad"} ancho={4}>{p.ciudad}</Casilla>

      <Casilla label="Fecha envío" ancho={2}>{fmtFecha(p.fecha_entrega)}</Casilla>
      {!esVisita && <Casilla label="Fecha de pago" ancho={2}>{fmtFecha(p.fecha_pago)}</Casilla>}
      <Casilla label="Monto" ancho={2}>{fmtMonto(p.monto_total)}</Casilla>
      <Casilla label="Banco" ancho={esVisita ? 2 : 3}>{METODO_PAGO_LABEL[p.metodo_pago ?? ""] ?? p.metodo_pago}</Casilla>
      {esVisita ? (
        <>
          <Casilla label="Regalo" ancho={2}>{p.regalo}</Casilla>
          <Casilla label="Observación" ancho={4}>{p.observaciones}</Casilla>
        </>
      ) : (
        <Casilla label="Empresa" ancho={3}>{EMPRESA_ENVIO_LABEL[p.empresa_envio ?? ""] ?? p.empresa_envio}</Casilla>
      )}

      <Casilla label="Dirección" ancho={!esVisita && p.regalo ? 4 : 6}>{p.direccion_entrega}</Casilla>
      {!esVisita && p.regalo && <Casilla label="Regalo" ancho={2}>{p.regalo}</Casilla>}
      <Casilla label="Productos" ancho={6}>
        <span className="grid">
          {p.detalles.map((d, i) => (
            <span key={i} className="min-w-0">
              <span className="font-mono font-semibold">{d.imei}</span> · {d.cantidad} x {tallaStr(d)}
              {d.genero === "caballero" ? "/C" : "/D"}
              {esVisita && d.entalle ? ` [Entallar a: ${d.talla_vendida ?? ""}]` : ""}
              {" · "}
              <span className="font-normal text-slate-700">{d.producto_nombre}</span>
            </span>
          ))}
        </span>
      </Casilla>
    </Cargo>
  );
}

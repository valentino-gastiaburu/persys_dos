import { CargoPedido, CargoConfig, EMPRESA_ENVIO_LABEL } from "@/lib/cargos";
import { Cargo, Casilla, fmtFecha, tallaStr } from "./CargoPartes";

// Remitente (dueña, desde configuración) y destinatario (clienta), en envíos y en visitas.
export default function CargoAgencia({ p, config }: { p: CargoPedido; config: CargoConfig }) {
  const esVisita = p.tipo_pedido === "visita";
  return (
    <Cargo
      nro={p.nro_viaje}
      titulo="Cargo de Agencia"
      derecha={esVisita ? `Visita · ${fmtFecha(p.fecha_viaje)}` : null}
    >
      <Casilla label="Remitente" ancho={4} seccion="titulo">{config.cargo_duenia_nombre}</Casilla>
      <Casilla label="DNI" ancho={2} seccion="fila">{config.cargo_duenia_dni}</Casilla>
      <Casilla label="Celular" ancho={2} seccion="fila">{config.cargo_duenia_celular}</Casilla>
      <Casilla label="Dirección" ancho={4} seccion="fila">{config.cargo_duenia_direccion}</Casilla>

      <Casilla label="Destinatario" ancho={4} seccion="titulo">{p.cliente?.nombre}</Casilla>
      {!esVisita && <Casilla label="DNI" ancho={2} seccion="fila">{p.cliente?.dni}</Casilla>}
      <Casilla label="Celular" ancho={2} seccion="fila">{p.cliente?.telefono}</Casilla>
      <Casilla label="Ciudad" ancho={2} seccion="fila">{p.ciudad}</Casilla>
      {esVisita ? (
        <Casilla label="Observación" ancho={4} seccion="fila">{p.observaciones}</Casilla>
      ) : (
        <Casilla label="Empresa" ancho={2} seccion="fila">
          {EMPRESA_ENVIO_LABEL[p.empresa_envio ?? ""] ?? p.empresa_envio}
        </Casilla>
      )}

      <Casilla label="Dirección" ancho={6}>{p.direccion_entrega}</Casilla>
      <Casilla label="Productos" ancho={p.regalo ? 4 : 6}>
        <span className="flex flex-wrap gap-x-3 font-mono">
          {p.detalles.map((d, i) => (
            <span key={i}>
              {d.imei} ({d.cantidad}/{tallaStr(d)}/{d.genero === "caballero" ? "C" : "D"})
            </span>
          ))}
        </span>
      </Casilla>
      {p.regalo && <Casilla label="Regalo" ancho={2}>{p.regalo}</Casilla>}
    </Cargo>
  );
}

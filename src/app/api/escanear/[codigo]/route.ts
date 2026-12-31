import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";

const HEX8 = /^[0-9a-f]{8}$/;

type Situacion = "libre" | "reservado" | "enviado" | "entregado" | "devuelto" | "eliminado";

const SITUACION_POR_ESTADO: Record<string, Situacion> = {
  en_almacen: "libre",
  almacen_espera: "reservado",
  en_viaje: "enviado",
  entregado: "entregado",
  devuelto: "devuelto",
  eliminado: "eliminado",
};

function nombreCliente(c: { nombre: string | null; apellido: string | null } | null | undefined) {
  if (!c) return null;
  return [c.nombre, c.apellido].filter(Boolean).join(" ") || null;
}

// GET /api/escanear/[codigo]
// Estado de una unidad física a partir de su QR (pantalla de escaneo de almacén).
// Solo LEE: no modifica nada. Si la unidad está libre en almacén, devuelve además
// los pedidos/viajes que todavía necesitan ese producto y talla ("asignables").
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ codigo: string }> }
) {
  const { user, error } = await requireRoles(["almacen", "controller", "admin"]);
  if (error) return error;
  void user;

  const { codigo: raw } = await params;
  const codigo = decodeURIComponent(raw).trim().toLowerCase();
  if (!HEX8.test(codigo)) {
    return Response.json({ error: "Ese QR no es de un producto de Persys" }, { status: 400 });
  }

  const supabase = getSupabase();

  const { data: u, error: uErr } = await supabase
    .from("productos_unicos")
    .select(
      "id, codigo_qr, estado, producto_id, talla_id, productos(imei, nombre, foto_url), tallas!productos_unicos_talla_id_fkey(nombre)"
    )
    .eq("codigo_qr", codigo)
    .maybeSingle();
  if (uErr) return Response.json({ error: "No se pudo consultar el código" }, { status: 500 });
  if (!u) return Response.json({ existe: false, codigo });

  const producto = u.productos as unknown as { imei: string; nombre: string; foto_url: string | null } | null;
  const talla = u.tallas as unknown as { nombre: string } | null;
  const situacion = SITUACION_POR_ESTADO[u.estado as string] ?? "libre";

  const unidad = {
    codigo_qr: u.codigo_qr as string,
    estado: u.estado as string,
    producto_id: u.producto_id as string,
    imei: producto?.imei ?? "—",
    nombre: producto?.nombre ?? "—",
    foto_url: producto?.foto_url ?? null,
    talla: talla?.nombre ?? "—",
  };

  // Última asignación a un viaje (si la hay). Se prefiere la que no fue devuelta.
  const { data: vpus } = await supabase
    .from("viaje_producto_unicos")
    .select(
      "estado, fecha_alistado, viajes!viaje_producto_unicos_viaje_id_fkey(codigo, estado, tipo, fecha, pedidos!viajes_pedido_id_fkey(codigo, estado, cliente_id, vendedora:usuarios!pedidos_vendedora_1_id_fkey(nombre, apellido)))"
    )
    .eq("producto_unico_id", u.id)
    .order("fecha_alistado", { ascending: false });

  let asignacion: {
    pedido: string;
    pedido_estado: string;
    cliente: string | null;
    vendedora: string | null;
    viaje: string;
    viaje_estado: string;
    viaje_tipo: string;
    fecha: string | null;
  } | null = null;

  const vpu = (vpus ?? []).find((v) => v.estado !== "devuelto") ?? (vpus ?? [])[0];
  if (vpu) {
    const v = vpu.viajes as unknown as {
      codigo: string;
      estado: string;
      tipo: string;
      fecha: string | null;
      pedidos: {
        codigo: string;
        estado: string;
        cliente_id: string | null;
        vendedora: { nombre: string | null; apellido: string | null } | { nombre: string | null; apellido: string | null }[] | null;
      } | null;
    } | null;
    if (v) {
      let cliente: string | null = null;
      if (v.pedidos?.cliente_id) {
        const { data: c } = await supabase
          .from("clientes")
          .select("nombre, apellido")
          .eq("id", v.pedidos.cliente_id)
          .maybeSingle();
        cliente = nombreCliente(c);
      }
      asignacion = {
        pedido: v.pedidos?.codigo ?? "—",
        pedido_estado: v.pedidos?.estado ?? "—",
        cliente,
        vendedora: nombreCliente(
          Array.isArray(v.pedidos?.vendedora) ? v.pedidos?.vendedora[0] : v.pedidos?.vendedora
        ),
        viaje: v.codigo,
        viaje_estado: v.estado,
        viaje_tipo: v.tipo,
        fecha: v.fecha,
      };
    }
  }

  // Pedidos que todavía necesitan este producto y talla (solo si está libre).
  const asignables: {
    detalle_id: string;
    viaje_id: string;
    viaje: string;
    viaje_estado: string;
    fecha: string | null;
    pedido: string;
    cliente: string | null;
    pendiente: number;
  }[] = [];

  if (situacion === "libre") {
    const { data: detalles } = await supabase
      .from("detalles_pedido")
      .select("id, cantidad, talla_stock, talla_vendida, viaje_id, pedido_id")
      .eq("producto_id", u.producto_id)
      .neq("estado", "oculto")
      .not("viaje_id", "is", null);

    // La unidad física debe tener la talla de STOCK del detalle (la que se toma).
    const candidatos = (detalles ?? []).filter(
      (d) => (d.talla_stock ?? d.talla_vendida) === u.talla_id
    );

    if (candidatos.length > 0) {
      const viajeIds = [...new Set(candidatos.map((d) => d.viaje_id as string))];
      const pedidoIds = [...new Set(candidatos.map((d) => d.pedido_id as string))];
      const detalleIds = candidatos.map((d) => d.id as string);

      const [{ data: viajes }, { data: pedidos }, { data: vpuRows }] = await Promise.all([
        supabase
          .from("viajes")
          .select("id, codigo, estado, tipo, fecha")
          .in("id", viajeIds)
          .eq("tipo", "entrega")
          .in("estado", ["programado", "alistado"]),
        supabase
          .from("pedidos")
          .select("id, codigo, estado, cliente_id")
          .in("id", pedidoIds)
          .not("estado", "in", "(borrador,cancelado,devuelto)"),
        supabase
          .from("viaje_producto_unicos")
          .select("detalle_pedido_id")
          .in("detalle_pedido_id", detalleIds)
          .neq("estado", "devuelto"),
      ]);

      const clienteIds = [
        ...new Set((pedidos ?? []).map((p) => p.cliente_id).filter(Boolean) as string[]),
      ];
      const { data: clientes } = clienteIds.length
        ? await supabase.from("clientes").select("id, nombre, apellido").in("id", clienteIds)
        : { data: [] as { id: string; nombre: string; apellido: string | null }[] };

      const viajePorId = new Map((viajes ?? []).map((v) => [v.id as string, v]));
      const pedidoPorId = new Map((pedidos ?? []).map((p) => [p.id as string, p]));
      const clientePorId = new Map((clientes ?? []).map((c) => [c.id as string, c]));
      const cubiertos: Record<string, number> = {};
      for (const r of vpuRows ?? []) {
        const k = r.detalle_pedido_id as string;
        cubiertos[k] = (cubiertos[k] ?? 0) + 1;
      }

      for (const d of candidatos) {
        const viaje = viajePorId.get(d.viaje_id as string);
        const pedido = pedidoPorId.get(d.pedido_id as string);
        if (!viaje || !pedido) continue;
        const pendiente = Number(d.cantidad) - (cubiertos[d.id as string] ?? 0);
        if (pendiente <= 0) continue;
        asignables.push({
          detalle_id: d.id as string,
          viaje_id: viaje.id as string,
          viaje: viaje.codigo as string,
          viaje_estado: viaje.estado as string,
          fecha: (viaje.fecha as string) ?? null,
          pedido: pedido.codigo as string,
          cliente: nombreCliente(clientePorId.get(pedido.cliente_id as string)),
          pendiente,
        });
      }
      asignables.sort((a, b) => (a.fecha ?? "").localeCompare(b.fecha ?? ""));
    }
  }

  return Response.json({ existe: true, codigo, unidad, situacion, asignacion, asignables });
}

import type { SessionUser } from "./auth";
import { guardarLineas } from "./lineas";
import { getSupabase } from "./supabase";

// Cambia los productos de un pedido que todavía no tiene viaje. `armar` recibe las líneas
// actuales y devuelve la lista completa que debe quedar.
export async function editarProductosPedido(
  id: string,
  user: SessionUser,
  body: any,
  armar: (actuales: any[]) => any[] | { error: string }
): Promise<Response> {
  const supabase = getSupabase();
  const { data: pedido } = await supabase
    .from("pedidos")
    .select("id, codigo, estado, costo_envio, monto_total")
    .eq("id", id)
    .maybeSingle();
  if (!pedido) return Response.json({ error: "Pedido no encontrado" }, { status: 404 });
  const { data: viajes } = await supabase.from("viajes").select("id").eq("pedido_id", id).neq("estado", "cancelado");
  if ((viajes?.length ?? 0) > 0) {
    return Response.json({ error: "El pedido ya tiene viaje: edita los productos desde el viaje." }, { status: 400 });
  }
  if (!["borrador", "solicitado"].includes(pedido.estado)) {
    return Response.json({ error: "El pedido ya no se puede editar" }, { status: 400 });
  }
  const { data: actuales } = await supabase
    .from("detalles_pedido")
    .select("*")
    .eq("pedido_id", id)
    .eq("estado", "activo")
    .order("creado_el");
  const lineas = armar((actuales ?? []).map((a) => ({ ...a, detalle_id: a.id })));
  if (!Array.isArray(lineas)) return Response.json(lineas, { status: 404 });
  const fallo = await guardarLineas({ user, pedido, viaje: null, lineas, body });
  if (fallo) return fallo;
  const { data: final } = await supabase.from("pedidos").select("monto_total").eq("id", id).single();
  return Response.json({ ok: true, monto_total: Number(final?.monto_total ?? 0) });
}

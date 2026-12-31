import { getSupabase } from "./supabase";

// Aparta una unidad para un viaje de forma segura: primero se toma la unidad (solo si sigue
// libre) y luego se asigna. Si dos personas escanean la misma prenda a la vez, solo una gana.
export async function apartarUnidad(params: {
  unico: { id: string; talla_id: string; talla_original: string | null };
  viajeId: string;
  detalleId: string;
  tallaNueva: string;
  entallado: boolean;
  userId: string;
}): Promise<boolean> {
  const { unico, viajeId, detalleId, tallaNueva, entallado, userId } = params;
  const supabase = getSupabase();
  const { data: tomada } = await supabase
    .from("productos_unicos")
    .update({
      estado: "almacen_espera",
      talla_original: entallado ? unico.talla_id : unico.talla_original,
      talla_id: tallaNueva,
    })
    .eq("id", unico.id)
    .eq("estado", "en_almacen")
    .select("id");
  if (!tomada || tomada.length === 0) return false;
  // upsert: si esta misma unidad ya estuvo en el viaje y volvió al stock, se reactiva su fila.
  const { error } = await supabase.from("viaje_producto_unicos").upsert(
    {
      viaje_id: viajeId,
      producto_unico_id: unico.id,
      detalle_pedido_id: detalleId,
      estado: "alistado",
      alistado_por: userId,
      fecha_alistado: new Date().toISOString(),
      fecha_enviado: null,
    },
    { onConflict: "viaje_id,producto_unico_id" }
  );
  if (error) {
    await supabase
      .from("productos_unicos")
      .update({ estado: "en_almacen", talla_id: unico.talla_id, talla_original: unico.talla_original })
      .eq("id", unico.id);
    return false;
  }
  return true;
}

import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";

const ROLES = ["vendedora", "agendadora", "almacen", "controller", "admin"];

// GET: todas las huellas + los productos con foto cuya huella falta o quedó vieja.
export async function GET() {
  const { error } = await requireRoles(ROLES);
  if (error) return error;
  const supabase = getSupabase();

  const huellas: { producto_id: string; vector: number[]; foto_url: string | null }[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error: e } = await supabase
      .from("producto_huellas")
      .select("producto_id, vector, foto_url")
      .range(desde, desde + 999);
    if (e) return Response.json({ error: e.message }, { status: 500 });
    huellas.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }

  const productos: { id: string; foto_url: string }[] = [];
  for (let desde = 0; ; desde += 1000) {
    const { data, error: e } = await supabase
      .from("productos")
      .select("id, foto_url")
      .not("foto_url", "is", null)
      .neq("estado", "eliminado")
      .range(desde, desde + 999);
    if (e) return Response.json({ error: e.message }, { status: 500 });
    productos.push(...((data ?? []) as { id: string; foto_url: string }[]));
    if (!data || data.length < 1000) break;
  }

  const hechas = new Map(huellas.map((h) => [h.producto_id, h.foto_url]));
  const pendientes = productos.filter((p) => p.foto_url && hechas.get(p.id) !== p.foto_url);
  return Response.json({ huellas, pendientes });
}

// PUT: guarda (o reemplaza) la huella de un producto.
export async function PUT(request: NextRequest) {
  const { error } = await requireRoles(ROLES);
  if (error) return error;
  const body = await request.json();
  const vector = body.vector;
  if (!body.producto_id || !Array.isArray(vector) || vector.length !== 512 || vector.some((n: unknown) => typeof n !== "number")) {
    return Response.json({ error: "Huella inválida" }, { status: 400 });
  }
  const { error: e } = await getSupabase()
    .from("producto_huellas")
    .upsert({
      producto_id: body.producto_id,
      vector,
      foto_url: body.foto_url ?? null,
      actualizado_el: new Date().toISOString(),
    });
  if (e) return Response.json({ error: e.message }, { status: 500 });
  return Response.json({ ok: true });
}

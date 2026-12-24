import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";
import { registrarAuditoria } from "@/lib/auditoria";
import { TIPO_TALLA_TIPOS } from "@/lib/productos";

const HEX8 = /^[0-9a-f]{8}$/;

// POST /api/escanear/crear
// Da de alta UNA unidad física que ya tiene su QR pegado pero no existe en el
// sistema: { codigo_qr, producto_id, talla_id }. Usa el código escaneado (no
// genera uno nuevo) y deja kardex + historial como la entrada manual de stock.
export async function POST(request: NextRequest) {
  const { user, error } = await requireRoles(["almacen", "controller", "admin"]);
  if (error) return error;

  const body = await request.json().catch(() => ({}));
  const codigo = String(body.codigo_qr ?? "").trim().toLowerCase();
  const productoId = String(body.producto_id ?? "");
  const tallaId = String(body.talla_id ?? "");

  if (!HEX8.test(codigo)) {
    return Response.json({ error: "Código QR inválido" }, { status: 400 });
  }
  if (!productoId) return Response.json({ error: "Elige el tipo de prenda" }, { status: 400 });
  if (!tallaId) return Response.json({ error: "Elige la talla" }, { status: 400 });

  const supabase = getSupabase();

  const { data: producto } = await supabase
    .from("productos")
    .select("id, imei, nombre, tipo_talla, estado, es_dropship")
    .eq("id", productoId)
    .maybeSingle();
  if (!producto || producto.estado === "eliminado") {
    return Response.json({ error: "Producto no encontrado" }, { status: 404 });
  }
  if (producto.es_dropship) {
    return Response.json({ error: "Un producto dropship no maneja stock físico" }, { status: 400 });
  }

  // La talla debe pertenecer a la escala del producto (misma regla que /api/tallas).
  const tipos = TIPO_TALLA_TIPOS[producto.tipo_talla as string] ?? [];
  const { data: talla } = await supabase
    .from("tallas")
    .select("id, nombre, tipo")
    .eq("id", tallaId)
    .maybeSingle();
  if (!talla || !tipos.includes(talla.tipo as string)) {
    return Response.json({ error: "Ese producto no tiene esa talla" }, { status: 400 });
  }

  const { data: existente } = await supabase
    .from("productos_unicos")
    .select("id")
    .eq("codigo_qr", codigo)
    .maybeSingle();
  if (existente) {
    return Response.json({ error: "Ese código ya existe en el sistema" }, { status: 409 });
  }

  const { data: creado, error: insertError } = await supabase
    .from("productos_unicos")
    .insert({ producto_id: productoId, talla_id: tallaId, codigo_qr: codigo })
    .select("id, codigo_qr")
    .single();
  if (insertError || !creado) {
    const duplicado = (insertError as { code?: string } | null)?.code === "23505";
    return Response.json(
      { error: duplicado ? "Ese código ya existe en el sistema" : "No se pudo crear la unidad" },
      { status: duplicado ? 409 : 500 }
    );
  }

  await supabase.from("movimientos_stock").insert({
    producto_id: productoId,
    talla_id: tallaId,
    tipo: "entrada",
    cantidad: 1,
    referencia_tipo: "ajuste",
    persona_id: user.id,
    nota: `Alta por escaneo (${codigo})`,
  });

  await supabase.from("historial_producto_unicos").insert({
    producto_unico_id: creado.id,
    evento: "ingreso",
    persona_id: user.id,
    nota: "Ingreso por escaneo de almacén",
  });

  await registrarAuditoria({
    user,
    entidad: "producto",
    entidad_id: productoId,
    entidad_ref: producto.imei,
    accion: "ingresar_stock",
    valor_nuevo: { cantidad: 1, talla_id: tallaId, codigo_qr: codigo },
    nota: `Dio de alta 1 unidad por escaneo (${codigo}) en talla ${talla.nombre}`,
  });

  return Response.json(
    { creado: true, codigo_qr: creado.codigo_qr, imei: producto.imei, nombre: producto.nombre, talla: talla.nombre },
    { status: 201 }
  );
}

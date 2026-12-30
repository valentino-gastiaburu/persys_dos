import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { getSupabase } from "@/lib/supabase";
import { PERMISOS, PERMISO_IDS, permisosPorRol } from "@/lib/permisos";

// GET: catálogo de permisos + usuarios con sus permisos (del rol y extra). Admin/controller.
export async function GET() {
  const { error } = await requireRoles(["admin", "controller"]);
  if (error) return error;
  const supabase = getSupabase();
  const [{ data: usuarios }, { data: extras }] = await Promise.all([
    supabase.from("usuarios").select("id, nombre, apellido, rol, estado").eq("estado", "activo").order("nombre"),
    supabase.from("permisos_usuario").select("usuario_id, permiso"),
  ]);
  const extraPorUsuario: Record<string, string[]> = {};
  for (const e of extras ?? []) (extraPorUsuario[e.usuario_id] ??= []).push(e.permiso);
  return Response.json({
    catalogo: PERMISO_IDS.map((id) => ({ id, label: PERMISOS[id].label, descripcion: PERMISOS[id].descripcion })),
    usuarios: (usuarios ?? []).map((u: any) => ({
      ...u,
      del_rol: permisosPorRol(u.rol),
      extra: (extraPorUsuario[u.id] ?? []).filter((p) => p in PERMISOS),
    })),
  });
}

// PUT { usuario_id, permiso, concedido }: da o quita un permiso EXTRA a un usuario.
export async function PUT(request: NextRequest) {
  const { user, error } = await requireRoles(["admin", "controller"]);
  if (error) return error;
  const body = await request.json();
  const usuarioId = String(body.usuario_id ?? "");
  const permiso = String(body.permiso ?? "");
  if (!usuarioId || !(permiso in PERMISOS) || typeof body.concedido !== "boolean") {
    return Response.json({ error: "Datos inválidos" }, { status: 400 });
  }
  const supabase = getSupabase();
  const { data: u } = await supabase.from("usuarios").select("id, nombre, apellido, rol").eq("id", usuarioId).maybeSingle();
  if (!u) return Response.json({ error: "Usuario no encontrado" }, { status: 404 });

  if (body.concedido) {
    const { error: e } = await supabase
      .from("permisos_usuario")
      .upsert({ usuario_id: usuarioId, permiso, concedido_por: user.id });
    if (e) return Response.json({ error: e.message }, { status: 500 });
  } else {
    const { error: e } = await supabase.from("permisos_usuario").delete().eq("usuario_id", usuarioId).eq("permiso", permiso);
    if (e) return Response.json({ error: e.message }, { status: 500 });
  }
  return Response.json({ ok: true });
}

import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";

// Proxy de solo lectura para fotos de Drive: el navegador no puede leerlas
// directamente (CORS) y lo necesita para calcular la huella de la imagen.
// Solo acepta ids de Drive (nada de URLs arbitrarias).
export async function GET(request: NextRequest) {
  const { error } = await requireRoles(["vendedora", "agendadora", "almacen", "controller", "admin"]);
  if (error) return error;

  const url = request.nextUrl.searchParams.get("url") ?? "";
  const id = url.match(/[?&]id=([\w-]+)/)?.[1] ?? url.match(/\/(?:file\/)?d\/([\w-]+)/)?.[1];
  if (!id) return Response.json({ error: "Foto no válida" }, { status: 400 });

  const r = await fetch(`https://drive.google.com/thumbnail?id=${id}&sz=w400`, { redirect: "follow" });
  const tipo = r.headers.get("content-type") ?? "";
  if (!r.ok || !tipo.startsWith("image/")) {
    return Response.json({ error: "No se pudo leer la foto" }, { status: 502 });
  }
  return new Response(await r.arrayBuffer(), {
    headers: { "content-type": tipo, "cache-control": "private, max-age=86400" },
  });
}

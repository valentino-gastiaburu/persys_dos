import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { editarProductosPedido } from "@/lib/editarPedido";

type Ctx = { params: Promise<{ id: string; detalleId: string }> };
const NO_ESTA = { error: "Ese producto ya no está en el pedido. Recarga la página." };

// PATCH / DELETE de un producto de un pedido sin viaje. (La pantalla usa PUT /productos; esto
// queda por compatibilidad y sigue las mismas reglas.)
export async function PATCH(request: NextRequest, { params }: Ctx) {
  const { user, error } = await requireRoles(["vendedora", "agendadora", "controller", "admin"]);
  if (error) return error;
  const { id, detalleId } = await params;
  const body = await request.json().catch(() => ({}));
  return editarProductosPedido(id, user, body, (actuales) =>
    actuales.some((a) => a.id === detalleId)
      ? actuales.map((a) => (a.id === detalleId ? { ...a, ...body, detalle_id: a.id, producto_id: a.producto_id } : a))
      : NO_ESTA
  );
}

export async function DELETE(request: NextRequest, { params }: Ctx) {
  const { user, error } = await requireRoles(["vendedora", "agendadora", "controller", "admin"]);
  if (error) return error;
  const { id, detalleId } = await params;
  const body = await request.json().catch(() => ({}));
  return editarProductosPedido(id, user, body, (actuales) =>
    actuales.some((a) => a.id === detalleId) ? actuales.filter((a) => a.id !== detalleId) : NO_ESTA
  );
}

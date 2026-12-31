import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { editarProductosPedido } from "@/lib/editarPedido";

// PUT /api/pedidos/[id]/productos { lineas, confirmado?, simular? }
// Reemplaza TODOS los productos de un pedido sin viaje en una sola llamada: o se guarda todo
// o no se guarda nada.
export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { user, error } = await requireRoles(["vendedora", "agendadora", "controller", "admin"]);
  if (error) return error;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  return editarProductosPedido(id, user, body, () => body.lineas ?? []);
}

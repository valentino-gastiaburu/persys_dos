import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { editarProductosPedido } from "@/lib/editarPedido";

// POST /api/pedidos/[id]/detalles — agrega un producto a un pedido sin viaje. (La pantalla
// usa PUT /productos; esto queda por compatibilidad y sigue las mismas reglas.)
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { user, error } = await requireRoles(["vendedora", "agendadora", "controller", "admin"]);
  if (error) return error;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  return editarProductosPedido(id, user, body, (actuales) => [...actuales, { ...body, detalle_id: null, cantidad: body.cantidad ?? 1 }]);
}

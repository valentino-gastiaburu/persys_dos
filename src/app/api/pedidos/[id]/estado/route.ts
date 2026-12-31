import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { cancelarPedido, volverASolicitado } from "@/lib/cancelar";

// POST /api/pedidos/[id]/estado — { estado: "cancelado" | "solicitado", confirmado?, simular? }
// solicitado -> confirmado pasa por /api/pedidos/[id]/confirmar.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { user, error } = await requireRoles(["vendedora", "agendadora", "controller", "admin"]);
  if (error) return error;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  if (body.estado === "cancelado") return cancelarPedido(id, user, body);
  if (body.estado === "solicitado") return volverASolicitado(id, user, body);
  return Response.json({ error: "Ese cambio de estado no se hace a mano" }, { status: 400 });
}

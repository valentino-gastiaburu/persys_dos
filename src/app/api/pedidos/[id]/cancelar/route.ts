import { NextRequest } from "next/server";
import { requireRoles } from "@/lib/auth";
import { cancelarPedido } from "@/lib/cancelar";

// POST /api/pedidos/[id]/cancelar { confirmado?, simular? }
// Si cancelar trae consecuencias responde 409 { requiere_confirmacion, avisos }; se repite
// con confirmado: true. Las reglas (quién y cuándo) están en src/lib/cancelar.ts.
export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { user, error } = await requireRoles(["vendedora", "agendadora", "controller", "admin"]);
  if (error) return error;
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  return cancelarPedido(id, user, body);
}

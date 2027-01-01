// Escenarios de QA. Uso: node qa/escenarios.mjs [filtro]   (con qa/entorno.mjs levantado)
// Tras CADA paso se revisan todas las reglas de consistencia (ver revisar() en base.mjs).
import * as B from "./base.mjs";
const { C, L, q } = B;
const filtro = process.argv[2]?.toLowerCase();
const S = [];
const esc = (nombre, fn) => S.push([nombre, fn]);
let fallas;

async function cuadre(paso) { for (const m of await B.revisar()) fallas.push(`${paso} → ${m}`); }
const desc = (r) => `${r.s} ${r.error ?? ""}`;
async function ok(paso, pr) { const r = await pr; if (r.s >= 300) fallas.push(`${paso}: se esperaba OK y dio ${desc(r)}`); await cuadre(paso); return r; }
async function no(paso, pr) { const r = await pr; if (r.s < 400 || r.s >= 500 || r.requiere_confirmacion) fallas.push(`${paso}: debía bloquearse y dio ${desc(r)}`); await cuadre(paso); return r; }
// Debe avisar (409 + avisos), no cambiar nada, y al confirmar hacerlo.
async function avisa(paso, fn, texto) {
  const a = await fn({});
  if (a.s !== 409 || !a.requiere_confirmacion) fallas.push(`${paso}: debía AVISAR antes y dio ${desc(a)}`);
  else if (texto && !JSON.stringify(a.avisos).toLowerCase().includes(texto.toLowerCase())) fallas.push(`${paso}: el aviso no menciona "${texto}": ${JSON.stringify(a.avisos)}`);
  await cuadre(paso + " (avisado)");
  if (a.s < 300) return a;
  return ok(paso + " (confirmado)", fn({ confirmado: true }));
}
const igual = (que, a, b) => { if (String(a) !== String(b)) fallas.push(`${que}: es ${a}, debía ser ${b}`); };
const ped = B.pedido;
const estado = async (id, e) => igual("estado del pedido", (await ped(id)).estado, e);
const pagosDe = (id, e) => q("select * from pagos where pedido_id=$1 and estado=$2", [id, e]);
const cancelar = (id, quien = C.admin) => (x) => quien.post(`/api/pedidos/${id}/cancelar`, x);
const volver = (id, quien = C.vende) => (x) => quien.post(`/api/pedidos/${id}/estado`, { estado: "solicitado", ...x });
const patchV = (v, body, quien = C.vende) => (x) => quien.patch(`/api/viajes/${v}`, { ...body, ...x });
const idLinea = async (id, imei) => (await q("select d.id from detalles_pedido d join productos p on p.id=d.producto_id where pedido_id=$1 and imei=$2 and d.estado='activo'", [id, imei]))[0]?.id;

// ── A. Solicitado ────────────────────────────────────────────────
esc("A1 crear y editar en solicitado: subir, bajar, cambiar talla, precio, agregar, quitar", async () => {
  const { pedido: p } = await ok("crear", B.crear([L("N1", "S", 2)]));
  await ok("subir a 3", B.editar(p.id, [L("N1", "S", 3)]));
  await no("subir a 4 (hay 3)", B.editar(p.id, [L("N1", "S", 4)]));
  await ok("bajar a 1", B.editar(p.id, [L("N1", "S", 1)]));
  await ok("cambiar a talla M", B.editar(p.id, [L("N1", "M", 1)]));
  await ok("cambiar precio", B.editar(p.id, [L("N1", "M", 1, 70)]));
  await ok("agregar N2", B.editar(p.id, [L("N1", "M", 1, 70), L("N2", "S", 2, 30)]));
  await ok("quitar N1", B.editar(p.id, [L("N2", "S", 2, 30)]));
  igual("total", (await ped(p.id)).monto_total, "70.00");
});
esc("A2 quitar todos los productos se bloquea (rutas nueva y antiguas)", async () => {
  const { pedido: p } = await ok("crear", B.crear([L("N1", "S")]));
  await no("lista vacía", B.editar(p.id, []));
  await no("borrar la única línea", C.vende.del(`/api/pedidos/${p.id}/detalles/${await idLinea(p.id, "N1")}`));
});
esc("A3 quitar un producto y volver a agregarlo", async () => {
  const { pedido: p } = await ok("crear", B.crear([L("N1", "S"), L("N2", "S")]));
  await ok("quitar", C.vende.del(`/api/pedidos/${p.id}/detalles/${await idLinea(p.id, "N1")}`));
  await ok("volver a agregar", C.vende.post(`/api/pedidos/${p.id}/detalles`, L("N1", "S", 2, 40)));
  igual("total", (await ped(p.id)).monto_total, "140.00");
});
esc("A4 agregar el mismo producto con otro precio no descuadra", async () => {
  const { pedido: p } = await ok("crear", B.crear([L("N1", "S", 1, 50)]));
  await ok("agregar igual", C.vende.post(`/api/pedidos/${p.id}/detalles`, L("N1", "S", 1, 30)));
});
esc("A5 cambiar de talla a una sin stock se bloquea", async () => {
  const { pedido: a } = await ok("otro pedido toma las 2 M", B.crear([L("N1", "M", 2)]));
  const { pedido: p } = await ok("crear", B.crear([L("N1", "S")]));
  await no("PATCH talla M", C.vende.patch(`/api/pedidos/${p.id}/detalles/${await idLinea(p.id, "N1")}`, { talla_stock: C.t.M }));
  await no("PUT talla M", B.editar(p.id, [L("N1", "M")]));
  await no("si falla una línea no se pierde nada", B.editar(p.id, [L("N2", "S"), L("N1", "M")]));
  igual("conserva N1", Boolean(await idLinea(p.id, "N1")), true); void a;
});
esc("A6 cantidades y precios absurdos", async () => {
  await no("cantidad 0", B.crear([L("N1", "S", 0)]));
  await no("cantidad -1", B.crear([L("N1", "S", -1)]));
  await no("cantidad 1.5", B.crear([L("N1", "S", 1.5)]));
  await no("precio negativo", B.crear([L("N1", "S", 1, -5)]));
  await no("sin talla un producto con tallas", B.crear([{ ...L("N1", "S"), talla_stock: null, talla_vendida: null }]));
  const { pedido: p } = await ok("crear", B.crear([L("N1", "S")]));
  await no("editar a 0", B.editar(p.id, [L("N1", "S", 0)]));
  await no("editar a -2", B.editar(p.id, [L("N1", "S", -2)]));
});
esc("A7 cancelar en solicitado libera el stock", async () => {
  const { pedido: p } = await ok("crear", B.crear([L("N1", "S", 3)]));
  await no("no hay para otro", B.crear([L("N1", "S")]));
  await ok("cancelar", cancelar(p.id, C.vende)({}));
  await ok("ahora sí hay", B.crear([L("N1", "S", 3)]));
});
esc("A8 borrador: no reserva, y al confirmar revisa el stock", async () => {
  const { pedido: p } = await ok("borrador", B.crear([L("N1", "S", 3)], { confirmar: false }));
  await ok("otra vende las 3", B.crear([L("N1", "S", 3)]));
  await no("confirmar sin stock", B.confirmar(p.id));
});
esc("A9 dos vendedoras piden a la vez la última unidad", async () => {
  await Promise.all([B.crear([L("N1", "S", 3)]), B.crear([L("N1", "S", 3)])]);
  await cuadre("a la vez");
});

// ── B. Confirmar / regresar / pagos ──────────────────────────────
esc("B1 confirmar crea viaje y cobro pendiente; doble clic no duplica", async () => {
  const { pedido: p } = await ok("crear", B.crear([L("N1", "S")]));
  await Promise.all([B.confirmar(p.id), B.confirmar(p.id)]);
  await cuadre("doble clic");
  igual("viajes", (await B.viajesDe(p.id)).length, 1);
  igual("cobros", (await pagosDe(p.id, "pendiente")).length, 1);
});
esc("B2 pagó en solicitado y luego se confirma: el primer pago no se duplica (caso 2K4TH6D7)", async () => {
  const { pedido: p } = await ok("crear", B.crear([L("N1", "S", 1, 89)], { monto_primer_pago: 50, partes_a_pagar: 2 }));
  await ok("cobro de 50", B.pagar(p.id, 50));
  await ok("confirmar", B.confirmar(p.id));
  igual("cobrado", (await pagosDe(p.id, "pagado")).reduce((a, x) => a + Number(x.monto), 0), 50);
});
esc("B3 confirmar → solicitado → confirmar: ni pagos ni cobros duplicados", async () => {
  const x = await B.confirmado([L("N1", "S", 1, 90)], { monto_primer_pago: 50 });
  await cuadre("confirmado");
  await avisa("regresar", volver(x.id));
  await ok("confirmar otra vez", B.confirmar(x.id));
  igual("pagos", (await pagosDe(x.id, "pagado")).length, 1);
  const y = await B.confirmado([L("N2", "S")]);
  await avisa("regresar 2", volver(y.id));
  await ok("confirmar 2", B.confirmar(y.id));
  igual("cobros pendientes", (await pagosDe(y.id, "pendiente")).length, 1);
});
esc("B4 regresar, cambiar fecha/dirección/envío y confirmar: el viaje nuevo lleva lo nuevo", async () => {
  const x = await B.confirmado([L("N1", "S")]);
  await avisa("regresar", volver(x.id));
  await ok("editar datos", C.vende.patch(`/api/pedidos/${x.id}`, { direccion_entrega: "Calle 2", costo_envio: 20 }));
  await ok("confirmar", B.confirmar(x.id));
  const v = (await B.viajesDe(x.id)).find((v) => v.estado !== "cancelado");
  igual("dirección", v.direccion, "Calle 2"); igual("envío", v.costo_envio, "20.00");
});
esc("B5 regresar con unidades alistadas: avisa y vuelven al stock", async () => {
  const x = await B.confirmado([L("N1", "S", 2)]);
  await ok("alistar", B.alistarTodo(x.v)); await estado(x.id, "alistado");
  await avisa("regresar a solicitado", volver(x.id), "alistad");
  await estado(x.id, "solicitado");
});
esc("B6 no se puede regresar si algo ya salió", async () => {
  const x = await B.confirmado([L("N1", "S")]);
  await B.alistarTodo(x.v); await ok("enviar", B.estadoViaje(x.v, "enviado"));
  await no("regresar", volver(x.id)({ confirmado: true }));
  await ok("entregar", B.estadoViaje(x.v, "terminado"));
  await ok("segundo viaje", C.vende.post("/api/viajes", { pedido_id: x.id, tipo: "entrega", fecha: B.MANANA, costo_envio: 5, lineas: [L("N2", "S")] }));
  await estado(x.id, "confirmado");
  await no("regresar con un viaje entregado", volver(x.id)({ confirmado: true }));
});
esc("B7 pagos: de más, cero, negativo, cancelado, doble clic", async () => {
  const x = await B.confirmado([L("N1", "S", 1, 50)]);
  await no("más que la deuda", B.pagar(x.id, 100)); await no("cero", B.pagar(x.id, 0)); await no("negativo", B.pagar(x.id, -5));
  await Promise.all([B.pagar(x.id, 60), B.pagar(x.id, 60)]); await cuadre("doble clic en pagar");
  igual("pagos", (await pagosDe(x.id, "pagado")).length, 1);
  await avisa("cancelar pagado", cancelar(x.id), "60");
  await no("pagar un pedido cancelado", B.pagar(x.id, 10));
});
esc("B8 primer pago mayor que el total se bloquea", async () => {
  const r = await no("crear con primer pago 500", B.crear([L("N1", "S")], { monto_primer_pago: 500 })); void r;
});
esc("B9 pago parcial: queda deuda; al completar se limpia el cobro", async () => {
  const x = await B.confirmado([L("N1", "S")]);
  await ok("parcial", B.pagar(x.id, 20)); igual("pendientes", (await pagosDe(x.id, "pendiente")).length, 1);
  await ok("resto", B.pagar(x.id, 40)); igual("pendientes", (await pagosDe(x.id, "pendiente")).length, 0);
});

// ── C. Editar con viaje ──────────────────────────────────────────
esc("C1 editar viaje programado: cantidades, precio, agregar, quitar", async () => {
  const x = await B.confirmado([L("N1", "S")]);
  await ok("subir a 3", patchV(x.v, { lineas: [L("N1", "S", 3)] })({}));
  await no("subir a 4", patchV(x.v, { lineas: [L("N1", "S", 4)] })({}));
  await ok("solo precio", patchV(x.v, { lineas: [L("N1", "S", 3, 80)] })({}));
  await ok("agregar N2", patchV(x.v, { lineas: [L("N1", "S", 3, 80), L("N2", "S")] })({}));
  await ok("quitar N1", patchV(x.v, { lineas: [L("N2", "S")] })({}));
  await no("vaciar", patchV(x.v, { lineas: [] })({ confirmado: true }));
  await no("cantidad 0", patchV(x.v, { lineas: [L("N2", "S", 0)] })({ confirmado: true }));
  await no("sin stock", patchV(x.v, { lineas: [L("N1", "M", 9)] })({}));
});
esc("C2 editar viaje alistado: agregar lo vuelve a programado; bajar deja sobrante que se retira", async () => {
  const x = await B.confirmado([L("N1", "S", 2)]);
  await ok("alistar", B.alistarTodo(x.v));
  const [d] = await B.lineasDe(x.v);
  await avisa("agregar N2", patchV(x.v, { lineas: [{ ...L("N1", "S", 2), detalle_id: d.id }, L("N2", "S")] }));
  await estado(x.id, "confirmado");
  await ok("alistar lo que falta", B.alistarTodo(x.v)); await estado(x.id, "alistado");
  const ls = await B.lineasDe(x.v);
  const n2 = ls.find((l) => l.producto_id === C.p.N2);
  await avisa("bajar N1 a 1", patchV(x.v, { lineas: [{ ...L("N1", "S", 1), detalle_id: d.id }, { ...L("N2", "S"), detalle_id: n2.id }] }), "sacar de este viaje");
  await no("no se envía con sobrante", B.estadoViaje(x.v, "enviado"));
  const vp = await q("select id from viaje_producto_unicos where detalle_pedido_id=$1 and estado='alistado' limit 1", [d.id]);
  await ok("almacén retira 1", C.alma.del(`/api/viajes/${x.v}/alistar`, { vpu_ids: [vp[0].id] }));
  await ok("enviar", B.estadoViaje(x.v, "enviado"));
});
esc("C3 solo cambiar el precio en un viaje alistado sí actualiza el total", async () => {
  const x = await B.confirmado([L("N1", "S")]); await B.alistarTodo(x.v);
  const [d] = await B.lineasDe(x.v);
  await ok("precio 99", patchV(x.v, { lineas: [{ ...L("N1", "S", 1, 99), detalle_id: d.id }] })({}));
  igual("total", (await ped(x.id)).monto_total, "109.00"); await estado(x.id, "alistado");
});
esc("C4 quitar un producto alistado: queda por retirar y luego se libera", async () => {
  const x = await B.confirmado([L("N1", "S"), L("N2", "S")]); await B.alistarTodo(x.v);
  const ls = await B.lineasDe(x.v); const n1 = ls.find((l) => l.producto_id === C.p.N1), n2 = ls.find((l) => l.producto_id === C.p.N2);
  await avisa("N1 a 0", patchV(x.v, { lineas: [{ ...L("N1", "S", 0), detalle_id: n1.id }, { ...L("N2", "S"), detalle_id: n2.id }] }), "sacar de este viaje");
  const qr = (await q("select u.codigo_qr c from viaje_producto_unicos v join productos_unicos u on u.id=v.producto_unico_id where v.detalle_pedido_id=$1", [n1.id]))[0].c;
  await ok("almacén la regresa con el escáner", C.alma.post(`/api/escanear/${qr}/retornar`));
  await ok("enviar", B.estadoViaje(x.v, "enviado"));
});
esc("C5 editar tras alistar y des-alistar (historial no debe trabar)", async () => {
  const x = await B.confirmado([L("N1", "S")]); await B.alistarTodo(x.v);
  const vp = await q("select id from viaje_producto_unicos");
  await ok("des-alistar", C.alma.del(`/api/viajes/${x.v}/alistar`, { vpu_ids: [vp[0].id] }));
  await estado(x.id, "confirmado");
  await ok("cambiar a N2", patchV(x.v, { lineas: [L("N2", "S")] })({}));
  await ok("alistar", B.alistarTodo(x.v)); await estado(x.id, "alistado");
});
esc("C6 bajar productos de un pedido pagado: avisa saldo a favor; subir: avisa deuda nueva", async () => {
  const x = await B.confirmado([L("N1", "S", 2, 50)]); await ok("pagar todo", B.pagar(x.id, 110));
  await avisa("bajar a 1", patchV(x.v, { lineas: [L("N1", "S", 1, 50)] }), "a favor");
  await avisa("subir a 3", patchV(x.v, { lineas: [L("N1", "S", 3, 50)] }), "deb");
  igual("se crea el cobro", (await pagosDe(x.id, "pendiente")).length, 1);
});
esc("C7 las rutas de solicitado no tocan un pedido con viaje", async () => {
  const x = await B.confirmado([L("N1", "S")]);
  await no("PUT productos", B.editar(x.id, [L("N2", "S")]));
  await no("DELETE detalle", C.vende.del(`/api/pedidos/${x.id}/detalles/${await idLinea(x.id, "N1")}`));
  await no("PATCH pedido", C.vende.patch(`/api/pedidos/${x.id}`, { costo_envio: 99 }));
});
esc("C8 entalle: alistar cambia la talla; el sobrante vuelve con su talla de origen", async () => {
  const x = await B.confirmado([{ ...L("N1", "S"), talla_vendida: C.t.M, entalle: true }]);
  await ok("alistar con entalle", B.alistarTodo(x.v)); await estado(x.id, "alistado");
  await ok("enviar", B.estadoViaje(x.v, "enviado"));
});
esc("C9 no se puede editar lo enviado", async () => {
  const x = await B.confirmado([L("N1", "S")]); await B.alistarTodo(x.v); await B.estadoViaje(x.v, "enviado");
  await no("editar", patchV(x.v, { lineas: [L("N2", "S")] })({ confirmado: true }));
  await no("alistar", C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: "00000006" }));
});

// ── D. Almacén ───────────────────────────────────────────────────
esc("D1 alistar por partes, saltos y retrocesos de estado", async () => {
  const x = await B.confirmado([L("N1", "S", 2)]);
  await ok("alistar 1 de 2", C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: "00000001" })); await estado(x.id, "confirmado");
  await no("marcar alistado incompleto", B.estadoViaje(x.v, "alistado", C.alma));
  await no("enviar sin alistar", B.estadoViaje(x.v, "enviado"));
  await no("la misma unidad", C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: "00000001" }));
  await no("talla equivocada", C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: "00000004" }));
  await ok("la segunda", C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: "00000002" })); await estado(x.id, "alistado");
  await no("una tercera", C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: "00000003" }));
  await ok("enviar", B.estadoViaje(x.v, "enviado")); await no("enviar otra vez", B.estadoViaje(x.v, "enviado"));
  await no("retroceder", B.estadoViaje(x.v, "alistado")); await ok("terminar", B.estadoViaje(x.v, "terminado")); await estado(x.id, "entregado");
});
esc("D2 dos personas alistan la misma unidad a la vez en dos viajes", async () => {
  const a = await B.confirmado([L("N1", "S")]), b = await B.confirmado([L("N1", "S")]);
  await Promise.all([a, b].map((x) => C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: "00000001" }))); await cuadre("individual a la vez");
  await Promise.all([a, b].map((x) => C.alma.post(`/api/viajes/${x.v}/alistar/batch`, { lineas: [{ codigo_qr: "00000002" }] }))); await cuadre("en lote a la vez");
});
esc("D3 alistada, se regresa por escáner, y se vuelve a alistar la MISMA unidad", async () => {
  const x = await B.confirmado([L("N1", "S")]);
  await ok("alistar", C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: "00000001" }));
  await ok("regresar", C.alma.post("/api/escanear/00000001/retornar")); await estado(x.id, "confirmado");
  await ok("alistar la misma", C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: "00000001" })); await estado(x.id, "alistado");
  await ok("regresar otra vez", C.alma.post("/api/escanear/00000001/retornar"));
  await ok("alistar en lote", C.alma.post(`/api/viajes/${x.v}/alistar/batch`, { lineas: [{ codigo_qr: "00000001" }] })); await estado(x.id, "alistado");
  await ok("enviar", B.estadoViaje(x.v, "enviado")); await ok("terminar", B.estadoViaje(x.v, "terminado"));
});
esc("D4 doble clic en Enviar no duplica la salida del kardex", async () => {
  const x = await B.confirmado([L("N1", "S")]); await B.alistarTodo(x.v);
  await Promise.all([B.estadoViaje(x.v, "enviado"), B.estadoViaje(x.v, "enviado")]); await cuadre("doble enviar");
});
esc("D5 no se alista en un viaje cancelado", async () => {
  const x = await B.confirmado([L("N1", "S")]); await avisa("cancelar pedido", cancelar(x.id));
  await no("alistar", C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: "00000001" }));
  await no("en lote", C.alma.post(`/api/viajes/${x.v}/alistar/batch`, { lineas: [{ codigo_qr: "00000001" }] }));
});

// ── E. Cancelar ──────────────────────────────────────────────────
esc("E1 cancelar pedido desde la lista y desde el detalle hace lo mismo", async () => {
  for (const f of [(id) => cancelar(id, C.vende), (id) => (y) => C.vende.post(`/api/pedidos/${id}/estado`, { estado: "cancelado", ...y })]) {
    const x = await B.confirmado([L("N1", "S")]); await avisa("cancelar confirmado", f(x.id)); await estado(x.id, "cancelado");
    await ok("la prenda queda libre", B.crear([L("N1", "S")]));
  }
});
esc("E2 cancelar alistado: avisa que las unidades vuelven al stock", async () => {
  const x = await B.confirmado([L("N1", "S", 2)]); await B.alistarTodo(x.v);
  await avisa("cancelar", cancelar(x.id), "alistad"); await estado(x.id, "cancelado");
});
esc("E3 cancelar con el viaje en la calle: avisa; la unidad queda por regresar y luego vuelve", async () => {
  const x = await B.confirmado([L("N1", "S")]); await B.alistarTodo(x.v); await B.estadoViaje(x.v, "enviado");
  await avisa("cancelar", cancelar(x.id), "regres");
  await ok("almacén la recibe", C.alma.post(`/api/viajes/${x.v}/retorno-stock`, { codigo_qr: "00000001" }));
  igual("unidad", (await q("select estado from productos_unicos where codigo_qr='00000001'"))[0].estado, "en_almacen");
});
esc("E4 no se cancela un pedido entregado: se registra una devolución", async () => {
  const x = await B.entregado([L("N1", "S")]); await no("cancelar", cancelar(x.id)({ confirmado: true }));
});
esc("E5 cancelar el único viaje cancela el pedido (avisando) y no deja nada suelto", async () => {
  const x = await B.confirmado([L("N1", "S")]); await B.alistarTodo(x.v);
  await avisa("cancelar viaje", patchV(x.v, { estado: "cancelado" }), "pedido"); await estado(x.id, "cancelado");
});
esc("E6 cancelar un segundo viaje quita sus productos del pedido", async () => {
  const x = await B.entregado([L("N1", "S")]); await ok("pagar", B.pagar(x.id, 60));
  const r = await ok("segundo viaje", C.vende.post("/api/viajes", { pedido_id: x.id, tipo: "entrega", fecha: B.MANANA, costo_envio: 5, lineas: [L("N2", "S")] }));
  await ok("alistar", B.alistarTodo(r.viaje.id));
  await avisa("cancelar el segundo", patchV(r.viaje.id, { estado: "cancelado" }), "producto");
  await estado(x.id, "entregado"); igual("total", (await ped(x.id)).monto_total, "60.00");
});
esc("E7 devolver con el escáner una unidad ajena al viaje cancelado se rechaza", async () => {
  const a = await B.confirmado([L("N1", "S")]), b = await B.confirmado([L("N1", "S")]);
  for (const [x, c] of [[a, "00000001"], [b, "00000002"]]) { await C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: c }); await B.estadoViaje(x.v, "enviado"); }
  await avisa("cancelar A", cancelar(a.id));
  await no("traen la de B", C.alma.post(`/api/viajes/${a.v}/retorno-stock`, { codigo_qr: "00000002" }));
  await ok("traen la correcta", C.alma.post(`/api/viajes/${a.v}/retorno-stock`, { codigo_qr: "00000001" }));
});
esc("E8 cancelar dos veces / agregar viaje a un cancelado", async () => {
  const x = await B.confirmado([L("N1", "S")]); await avisa("cancelar", cancelar(x.id)); await ok("otra vez", cancelar(x.id)({}));
  await no("nuevo viaje", C.vende.post("/api/viajes", { pedido_id: x.id, tipo: "entrega", fecha: B.MANANA, lineas: [L("N2", "S")] }));
  const { pedido: s } = await ok("solicitado", B.crear([L("N1", "S")]));
  await no("viaje sin confirmar", C.vende.post("/api/viajes", { pedido_id: s.id, tipo: "entrega", fecha: B.MANANA, lineas: [L("N2", "S")] }));
});

// ── F. Devoluciones ──────────────────────────────────────────────
esc("F1 devolución total: vuelve al stock y queda saldo a favor", async () => {
  const x = await B.entregado([L("N1", "S")]); await ok("pagar", B.pagar(x.id, 60));
  const r = await ok("recojo", B.recojo(x.id, [{ detalle_id: await idLinea(x.id, "N1"), cantidad: 1 }])); await estado(x.id, "esperando_devolucion");
  await ok("recibir", C.alma.post(`/api/viajes/${r.viaje.id}/retorno`, { codigo_qr: "00000001" })); await estado(x.id, "entregado");
  await no("recibir dos veces", C.alma.post(`/api/viajes/${r.viaje.id}/retorno`, { codigo_qr: "00000001" }));
});
esc("F2 devolución parcial y arrepentimiento (cancelar el recojo)", async () => {
  const x = await B.entregado([L("N1", "S", 3)]); const d = await idLinea(x.id, "N1");
  const r = await ok("recojo de 2", B.recojo(x.id, [{ detalle_id: d, cantidad: 2 }]));
  await ok("cancelar recojo", patchV(r.viaje.id, { estado: "cancelado" })({ confirmado: true }));
  igual("total restaurado", (await ped(x.id)).monto_total, "160.00"); await estado(x.id, "entregado");
  const r2 = await ok("recojo de todo", B.recojo(x.id, [{ detalle_id: d, cantidad: 3 }]));
  await ok("cancelar", patchV(r2.viaje.id, { estado: "cancelado" })({ confirmado: true }));
  igual("total restaurado", (await ped(x.id)).monto_total, "160.00");
});
esc("F3 dos recojos de la misma línea y cancelar uno o ambos", async () => {
  const x = await B.entregado([L("N1", "S", 3)]); const d = await idLinea(x.id, "N1");
  const a = await ok("recojo 1", B.recojo(x.id, [{ detalle_id: d, cantidad: 1 }]));
  const b = await ok("recojo 2 (el resto)", B.recojo(x.id, [{ detalle_id: d, cantidad: 2 }]));
  const us = await q("select producto_unico_id from viaje_producto_unicos where viaje_id=any($1)", [[a.viaje.id, b.viaje.id]]);
  igual("unidades distintas en cada recojo", new Set(us.map((u) => u.producto_unico_id)).size, 3);
  await ok("cancelar 1", patchV(a.viaje.id, { estado: "cancelado" })({ confirmado: true }));
  igual("cantidad", (await q("select cantidad from detalles_pedido where id=$1 and estado='activo'", [d]))[0]?.cantidad, 1);
  await ok("cancelar 2", patchV(b.viaje.id, { estado: "cancelado" })({ confirmado: true }));
  igual("cantidad", (await q("select cantidad from detalles_pedido where id=$1 and estado='activo'", [d]))[0]?.cantidad, 3);
});
esc("F4 editar un recojo: cambiar cantidad, quitar y agregar", async () => {
  const x = await B.entregado([L("N1", "S", 3), L("N2", "S")]); const d = await idLinea(x.id, "N1"), e = await idLinea(x.id, "N2");
  const r = await ok("recojo de 2", B.recojo(x.id, [{ detalle_id: d, cantidad: 2 }]));
  const ed = (l) => patchV(r.viaje.id, { recojo_lineas: l })({ confirmado: true });
  await ok("bajar a 1", ed([{ detalle_id: d, cantidad: 1 }])); igual("quedan", (await q("select cantidad from detalles_pedido where id=$1", [d]))[0].cantidad, 2);
  await ok("subir a 3", ed([{ detalle_id: d, cantidad: 3 }])); await no("subir a 4", ed([{ detalle_id: d, cantidad: 4 }]));
  await ok("cambiar por N2", ed([{ detalle_id: e, cantidad: 1 }])); igual("N1 vuelve a 3", (await q("select cantidad from detalles_pedido where id=$1 and estado='activo'", [d]))[0]?.cantidad, 3);
  await no("vaciar", ed([]));
  const qr = (await q("select codigo_qr c from productos_unicos u join viaje_producto_unicos v on v.producto_unico_id=u.id where v.viaje_id=$1", [r.viaje.id]))[0]?.c;
  await ok("recibir N2", C.alma.post(`/api/viajes/${r.viaje.id}/retorno`, { codigo_qr: qr })); await estado(x.id, "entregado");
});
esc("F5 recojo a medias: llegó 1 de 2", async () => {
  const x = await B.entregado([L("N1", "S", 2)]);
  const r = await ok("recojo de 2", B.recojo(x.id, [{ detalle_id: await idLinea(x.id, "N1"), cantidad: 2 }]));
  await ok("llega 1", C.alma.post(`/api/viajes/${r.viaje.id}/retorno`, { codigo_qr: "00000001" })); await estado(x.id, "esperando_devolucion");
  await no("cancelar con uno ya recibido", patchV(r.viaje.id, { estado: "cancelado" })({ confirmado: true }));
  await ok("llega el otro", C.alma.post(`/api/viajes/${r.viaje.id}/retorno`, { codigo_qr: "00000002" })); await estado(x.id, "entregado");
});
esc("F10 tenía 2 iguales, se recoge 1 y devuelve la otra unidad (por recojo y por escáner)", async () => {
  for (const via of ["recojo", "escaner"]) {
    await B.limpiar(); const x = await B.entregado([L("N1", "S", 2)]);
    const r = await ok("recojo de 1", B.recojo(x.id, [{ detalle_id: await idLinea(x.id, "N1"), cantidad: 1 }]));
    const espera = (await q("select u.codigo_qr c from viaje_producto_unicos v join productos_unicos u on u.id=v.producto_unico_id where v.viaje_id=$1", [r.viaje.id]))[0].c;
    const otra = espera === "00000001" ? "00000002" : "00000001";
    await ok("llega la otra: " + via, via === "recojo" ? C.alma.post(`/api/viajes/${r.viaje.id}/retorno`, { codigo_qr: otra }) : C.alma.post(`/api/escanear/${otra}/retornar`));
    await estado(x.id, "entregado"); await cuadre(via);
    igual("la esperada sigue con la clienta", (await q("select estado e from productos_unicos where codigo_qr=$1", [espera]))[0].e, "entregado");
  }
});
const edR = (v, l) => patchV(v, { recojo_lineas: l })({ confirmado: true });
const nuevoViaje = (id, lineas, costo_envio = 5) => C.vende.post("/api/viajes", { pedido_id: id, tipo: "entrega", fecha: B.MANANA, costo_envio, lineas });
esc("F11 recojo recibido a medias: ya no se edita, y no cambia nada", async () => {
  const x = await B.entregado([L("N1", "S", 3), L("N2", "S")]); const d = await idLinea(x.id, "N1"), e = await idLinea(x.id, "N2");
  const r = await ok("recojo de 2", B.recojo(x.id, [{ detalle_id: d, cantidad: 2 }]));
  await ok("llega 1", C.alma.post(`/api/viajes/${r.viaje.id}/retorno`, { codigo_qr: "00000001" }));
  const antes = (await ped(x.id)).monto_total;
  for (const [n, l] of [["bajar", [{ detalle_id: d, cantidad: 1 }]], ["subir", [{ detalle_id: d, cantidad: 3 }]], ["agregar", [{ detalle_id: d, cantidad: 2 }, { detalle_id: e, cantidad: 1 }]]]) await no(n, edR(r.viaje.id, l));
  igual("total intacto", (await ped(x.id)).monto_total, antes);
  await ok("otro recojo por lo demás", B.recojo(x.id, [{ detalle_id: e, cantidad: 1 }]));
});
esc("F12 editar dos recojos a la vez sobre el mismo producto", async () => {
  const x = await B.entregado([L("N1", "S", 3), L("N2", "S")]); const d = await idLinea(x.id, "N1"), e = await idLinea(x.id, "N2");
  const a = await ok("recojo A de 1", B.recojo(x.id, [{ detalle_id: d, cantidad: 1 }])), b = await ok("recojo B de 1", B.recojo(x.id, [{ detalle_id: d, cantidad: 1 }]));
  await ok("A sube a 2", edR(a.viaje.id, [{ detalle_id: d, cantidad: 2 }])); await no("B sube a 2", edR(b.viaje.id, [{ detalle_id: d, cantidad: 2 }]));
  await ok("B agrega N2", edR(b.viaje.id, [{ detalle_id: d, cantidad: 1 }, { detalle_id: e, cantidad: 1 }]));
  await ok("cancelar A", patchV(a.viaje.id, { estado: "cancelado" })({ confirmado: true }));
  igual("vuelven 2 de N1", (await q("select cantidad from detalles_pedido where id=$1 and estado='activo'", [d]))[0]?.cantidad, 2);
});
esc("F13 dos viajes de entrega, un recojo con productos de ambos, y se edita", async () => {
  const x = await B.entregado([L("N1", "S", 2)]);
  const n = await ok("viaje extra", nuevoViaje(x.id, [L("N2", "S", 2, 70)])); await estado(x.id, "confirmado");
  await ok("editar el extra", patchV(n.viaje.id, { lineas: [L("N2", "S", 1, 70), L("N1", "M", 1, 30)] })({ confirmado: true })); igual("total", (await ped(x.id)).monto_total, "215.00");
  await ok("alistar", B.alistarTodo(n.viaje.id)); for (const s of ["enviado", "terminado"]) await ok(s, B.estadoViaje(n.viaje.id, s));
  const d = (await q("select id from detalles_pedido where viaje_id=$1", [x.v]))[0].id; const e = await idLinea(x.id, "N2");
  const r = await ok("recojo de ambos", B.recojo(x.id, [{ detalle_id: d, cantidad: 1 }, { detalle_id: e, cantidad: 1 }])); igual("total", (await ped(x.id)).monto_total, "95.00");
  await ok("quitar N2 del recojo", edR(r.viaje.id, [{ detalle_id: d, cantidad: 2 }])); igual("total", (await ped(x.id)).monto_total, "115.00");
});
esc("F14 viaje extra sin entregar + recojo a la vez: editar y cancelar cada uno", async () => {
  const x = await B.entregado([L("N1", "S", 2)]); const d = await idLinea(x.id, "N1");
  const r = await ok("recojo", B.recojo(x.id, [{ detalle_id: d, cantidad: 1 }])); const n = await ok("viaje extra", nuevoViaje(x.id, [L("N2", "S")]));
  await ok("editar extra", patchV(n.viaje.id, { lineas: [L("N2", "S", 2)] })({ confirmado: true })); await ok("editar recojo", edR(r.viaje.id, [{ detalle_id: d, cantidad: 2 }]));
  await no("viaje extra sin stock", nuevoViaje(x.id, [L("N2", "S", 1)])); await no("viaje extra vacío", nuevoViaje(x.id, []));
  await ok("cancelar recojo", patchV(r.viaje.id, { estado: "cancelado" })({ confirmado: true })); await estado(x.id, "confirmado");
  await ok("cancelar extra", patchV(n.viaje.id, { estado: "cancelado" })({ confirmado: true })); await estado(x.id, "entregado"); igual("total", (await ped(x.id)).monto_total, "110.00");
});
esc("F6 devolver más de lo entregado o lo ya devuelto", async () => {
  const x = await B.entregado([L("N1", "S")]); const d = await idLinea(x.id, "N1");
  await no("devolver 2 de 1", B.recojo(x.id, [{ detalle_id: d, cantidad: 2 }])); await no("devolver 0.5", B.recojo(x.id, [{ detalle_id: d, cantidad: 0.5 }]));
  await no("misma línea dos veces", B.recojo(x.id, [{ detalle_id: d, cantidad: 1 }, { detalle_id: d, cantidad: 1 }]));
  const y = await B.confirmado([L("N2", "S")]); await no("de algo no entregado", B.recojo(y.id, [{ detalle_id: await idLinea(y.id, "N2"), cantidad: 1 }]));
});
esc("F7 cambio: recojo + nuevo viaje con otra prenda", async () => {
  const x = await B.entregado([L("N1", "S", 1, 50)]); await ok("pagar", B.pagar(x.id, 60));
  const r = await ok("recojo por cambio", B.recojo(x.id, [{ detalle_id: await idLinea(x.id, "N1"), cantidad: 1 }], "cambio")); await estado(x.id, "esperando_cambio");
  const v = await ok("nuevo viaje", C.vende.post("/api/viajes", { pedido_id: x.id, tipo: "entrega", fecha: B.MANANA, costo_envio: 0, lineas: [L("N2", "S", 1, 70)] }));
  await ok("recibir", C.alma.post(`/api/viajes/${r.viaje.id}/retorno`, { codigo_qr: "00000001" })); await estado(x.id, "confirmado");
  await ok("alistar", B.alistarTodo(v.viaje.id)); await ok("enviar", B.estadoViaje(v.viaje.id, "enviado")); await ok("terminar", B.estadoViaje(v.viaje.id, "terminado"));
  await estado(x.id, "entregado"); await ok("pagar diferencia", B.pagar(x.id, 20));
});
esc("F8 vuelve por escáner lo enviado: pedido 'devuelto', y se puede cerrar cancelándolo", async () => {
  const x = await B.confirmado([L("N1", "S")]); await B.alistarTodo(x.v); await B.estadoViaje(x.v, "enviado");
  await ok("escáner", C.alma.post("/api/escanear/00000001/retornar")); await estado(x.id, "devuelto");
  await avisa("cancelar", cancelar(x.id)); await estado(x.id, "cancelado");
});
esc("F9 terminar un recojo sin escanear", async () => {
  const x = await B.entregado([L("N1", "S")]); const r = await ok("recojo", B.recojo(x.id, [{ detalle_id: await idLinea(x.id, "N1"), cantidad: 1 }]));
  for (const e of ["alistado", "enviado", "terminado"]) await B.estadoViaje(r.viaje.id, e);
  await cuadre("recojo empujado a mano");
});

// ── G. Gamarra ───────────────────────────────────────────────────
esc("G1 solo Gamarra directo: nace alistado, se envía sin escanear, y se puede regresar o cancelar", async () => {
  const x = await B.confirmado([L("G1", "M", 1, 40, { gamarra_modo: "directo" })]); await cuadre("confirmado"); await estado(x.id, "alistado");
  await avisa("regresar", volver(x.id)); await ok("confirmar", B.confirmar(x.id)); await estado(x.id, "alistado");
  const v = (await B.viajesDe(x.id)).find((v) => v.estado !== "cancelado").id;
  await ok("enviar", B.estadoViaje(v, "enviado")); await ok("terminar", B.estadoViaje(v, "terminado")); await estado(x.id, "entregado");
  const y = await B.confirmado([L("G1", "M", 1, 40, { gamarra_modo: "directo" })]); await avisa("cancelar", cancelar(y.id, C.vende));
});
esc("G9 directo de Gamarra lo envía ventas; con algo de almacén lo envía almacén", async () => {
  const x = await B.confirmado([L("G1", "M", 1, 40, { gamarra_modo: "directo" })]);
  await no("almacén no envía", B.estadoViaje(x.v, "enviado", C.alma)); await estado(x.id, "alistado");
  await ok("ventas envía", B.estadoViaje(x.v, "enviado", C.vende)); await estado(x.id, "enviado"); await cuadre("enviado por ventas");
  await ok("ventas entrega", B.estadoViaje(x.v, "terminado", C.vende)); await estado(x.id, "entregado");
  // Viaje antiguo que se quedó en programado: se envía de una vez.
  const y = await B.confirmado([L("G1", "M", 1, 40, { gamarra_modo: "directo" })]);
  await q("update viajes set estado='programado' where id=$1", [y.v]); await q("update pedidos set estado='confirmado' where id=$1", [y.id]);
  await ok("envía desde programado", B.estadoViaje(y.v, "enviado", C.vende)); await cuadre("antiguo");
  const z = await B.confirmado([L("G1", "M", 1, 40, { gamarra_modo: "directo" }), L("N1", "S")]);
  await no("mezclado sin alistar no salta", B.estadoViaje(z.v, "enviado", C.vende)); await B.alistarTodo(z.v);
  await ok("mezclado lo envía almacén", B.estadoViaje(z.v, "enviado", C.alma)); await cuadre("mezclado");
});
esc("G8 no se alista una unidad de la sede en una línea que sale directo de Gamarra", async () => {
  const x = await B.confirmado([L("G1", "S", 1, 40, { gamarra_modo: "directo" }), L("N1", "S")]); const d = await idLinea(x.id, "G1");
  await no("individual", C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: "00000008", detalle_id: d }));
  await C.alma.post(`/api/viajes/${x.v}/alistar/batch`, { lineas: [{ codigo_qr: "00000008", detalle_id: d }] });
  igual("sigue libre", (await q("select estado e from productos_unicos where codigo_qr='00000008'"))[0].e, "en_almacen");
});
esc("G2 mismo pedido: Gamarra directo + Gamarra desde sede + normal", async () => {
  const x = await B.confirmado([L("G1", "S", 1, 40, { gamarra_modo: "alistar" }), L("G1", "M", 2, 40, { gamarra_modo: "directo" }), L("N1", "S")]);
  await cuadre("confirmado"); await estado(x.id, "confirmado");
  const ls = (await B.lineasDe(x.v)).filter((l) => l.gamarra_modo !== "directo"); const usa = { [C.p.G1]: "00000008", [C.p.N1]: "00000001" };
  for (const l of ls) await ok("alistar", C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: usa[l.producto_id], detalle_id: l.id }));
  await estado(x.id, "alistado"); await ok("enviar", B.estadoViaje(x.v, "enviado"));
});
esc("G3 desde sede reserva la unidad; pedir otra desde sede se bloquea, desde Gamarra no", async () => {
  await ok("sede", B.crear([L("G1", "S", 1, 40, { gamarra_modo: "alistar" })]));
  await no("otra desde sede", B.crear([L("G1", "S", 1, 40, { gamarra_modo: "alistar" })]));
  await ok("otra desde Gamarra", B.crear([L("G1", "S", 1, 40, { gamarra_modo: "directo" })]));
});
esc("G4 cambiar Gamarra ↔ sede editando (solicitado y con viaje)", async () => {
  const { pedido: p } = await ok("crear directo", B.crear([L("G1", "S", 1, 40, { gamarra_modo: "directo" })]));
  await ok("a sede", B.editar(p.id, [L("G1", "S", 1, 40, { gamarra_modo: "alistar" })]));
  igual("modo", (await q("select gamarra_modo m from detalles_pedido where pedido_id=$1 and estado='activo'", [p.id]))[0].m, "alistar");
  await no("2 desde sede (hay 1)", B.editar(p.id, [L("G1", "S", 2, 40, { gamarra_modo: "alistar" })]));
  await ok("1 y 1", B.editar(p.id, [L("G1", "S", 1, 40, { gamarra_modo: "alistar" }), L("G1", "S", 1, 40, { gamarra_modo: "directo" })]));
  await ok("confirmar", B.confirmar(p.id)); const v = (await B.viajesDe(p.id))[0].id; await estado(p.id, "confirmado");
  await ok("todo directo en el viaje", patchV(v, { lineas: [L("G1", "S", 2, 40, { gamarra_modo: "directo" })] })({ confirmado: true })); await estado(p.id, "alistado");
});
esc("G5 sin decidir y con stock en sede: almacén decide; antes no avanza", async () => {
  const x = await B.confirmado([L("G1", "S", 1, 40)]); await cuadre("confirmado"); await estado(x.id, "confirmado");
  await no("marcar alistado", B.estadoViaje(x.v, "alistado", C.alma)); const [d] = await B.lineasDe(x.v);
  await ok("decide directo", C.alma.post(`/api/viajes/${x.v}/gamarra-modo`, { detalle_id: d.id, modo: "directo" })); await estado(x.id, "alistado");
  await ok("cambia a alistar", C.alma.post(`/api/viajes/${x.v}/gamarra-modo`, { detalle_id: d.id, modo: "alistar" })); await estado(x.id, "confirmado");
  await ok("alista", C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: "00000008" })); await estado(x.id, "alistado");
  await no("a directo con unidad alistada", C.alma.post(`/api/viajes/${x.v}/gamarra-modo`, { detalle_id: d.id, modo: "directo" }));
});
esc("G6 devolución de Gamarra directo (sin QR): el recojo se puede cerrar", async () => {
  const x = await B.entregado([L("G1", "M", 1, 40, { gamarra_modo: "directo" })]);
  const r = await ok("recojo", B.recojo(x.id, [{ detalle_id: await idLinea(x.id, "G1"), cantidad: 1 }])); await estado(x.id, "esperando_devolucion");
  await ok("almacén confirma que llegó", C.alma.patch(`/api/viajes/${r.viaje.id}`, { estado: "terminado" })); await estado(x.id, "entregado");
});
esc("G7 nuevo viaje con Gamarra guarda la decisión", async () => {
  const x = await B.entregado([L("N1", "S")]);
  await ok("viaje directo", C.vende.post("/api/viajes", { pedido_id: x.id, tipo: "entrega", fecha: B.MANANA, costo_envio: 0, lineas: [L("G1", "S", 1, 40, { gamarra_modo: "directo" })] })); await estado(x.id, "alistado");
});

// ── I. Recordatorios ─────────────────────────────────────────────
const enAlmacen = async (v) => (await C.alma.get("/api/viajes")).viajes.find((x) => x.id === v);
esc("I1 alistado a medias y se modifica: avisa, y almacén lo ve hasta que vuelve a alistar", async () => {
  const x = await B.confirmado([L("N1", "S", 2)]); await C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: "00000001" });
  igual("antes no dice modificado", (await enAlmacen(x.v)).modificado, false);
  await ok("cambiar solo el precio no avisa", patchV(x.v, { lineas: [L("N1", "S", 2, 45)] })({})); igual("precio no es modificación", (await enAlmacen(x.v)).modificado, false);
  await avisa("agregar producto", patchV(x.v, { lineas: [L("N1", "S", 2, 45), L("N2", "S")] }), "avísale que el pedido cambió"); igual("modificado", (await enAlmacen(x.v)).modificado, true);
  const c = (await C.alma.get(`/api/viajes/${x.v}`)).viaje.cambio; if (!/Normal dos \(S\) x1/.test(c?.despues ?? "")) fallas.push("el cambio no dice qué producto: " + JSON.stringify(c));
  await ok("alistar", B.alistarTodo(x.v)); igual("al alistar se quita", (await enAlmacen(x.v)).modificado, false);
});
esc("I2 quitar uno ya alistado por edición", async () => {
  const x = await B.confirmado([L("N1", "S"), L("N2", "S")]); await B.alistarTodo(x.v);
  await avisa("quitar", patchV(x.v, { lineas: [L("N1", "S")] }), "sacar de este viaje 1"); igual("modificado", (await enAlmacen(x.v)).modificado, true);
  await no("no se envía con sobrante", B.estadoViaje(x.v, "enviado"));
  const u = (await q("select u.codigo_qr c from viaje_producto_unicos v join productos_unicos u on u.id=v.producto_unico_id join productos p on p.id=u.producto_id where v.viaje_id=$1 and p.imei='N2'", [x.v]))[0].c;
  await ok("almacén lo regresa", C.alma.post(`/api/viajes/${x.v}/retorno-stock`, { codigo_qr: u })); igual("ya no dice modificado", (await enAlmacen(x.v)).modificado, false); await ok("enviar", B.estadoViaje(x.v, "enviado"));
});
esc("I3 cambiar la fecha con prendas alistadas avisa; sin alistar no", async () => {
  const x = await B.confirmado([L("N1", "S")]); await ok("sin alistar", patchV(x.v, { fecha: "2030-01-01" })({})); await B.alistarTodo(x.v);
  await ok("misma fecha", patchV(x.v, { fecha: "2030-01-01" })({})); await avisa("otra fecha", patchV(x.v, { fecha: "2030-01-05" }), "05/01/2030"); igual("modificado", (await enAlmacen(x.v)).modificado, true);
});
esc("I4 devolución sin registrar: vencida o a medias alerta; al recibirla se quita", async () => {
  const x = await B.entregado([L("N1", "S", 2)]); const r = await ok("recojo de 2", B.recojo(x.id, [{ detalle_id: await idLinea(x.id, "N1"), cantidad: 2 }])); const id = r.viaje.id;
  const enPedido = async () => (await C.vende.get(`/api/pedidos/${x.id}`)).viajes.find((v) => v.id === id).sin_registrar;
  const las3 = async (n, m) => { igual(m + " (lista almacén)", (await enAlmacen(id)).sin_registrar, n); igual(m + " (viaje)", (await C.alma.get(`/api/viajes/${id}`)).viaje.sin_registrar, n); igual(m + " (pedido)", await enPedido(), n); };
  await las3(0, "a tiempo"); await q("update viajes set fecha='2020-01-01' where id=$1", [id]); await las3(2, "vencida"); await q("update viajes set fecha='2099-01-01' where id=$1", [id]);
  await ok("llega 1", C.alma.post(`/api/viajes/${id}/retorno`, { codigo_qr: "00000001" })); await las3(1, "a medias"); await ok("llega el otro", C.alma.post(`/api/viajes/${id}/retorno`, { codigo_qr: "00000002" })); await las3(0, "completa");
});
esc("I5 con prendas ya regresadas no se marca entregado", async () => {
  const x = await B.confirmado([L("N1", "S")]); await B.alistarTodo(x.v); await B.estadoViaje(x.v, "enviado"); await ok("escáner", C.alma.post("/api/escanear/00000001/retornar")); await no("marcar entregado", B.estadoViaje(x.v, "terminado"));
});

// ── H. Azar: acciones al azar de personas distintas, siempre debe cuadrar ──
const semillas = Number(process.env.QA_AZAR ?? 12);
for (let s = 1; s <= semillas; s++) esc(`H${s} azar (semilla ${s})`, async () => {
  let x = s * 7919; const rnd = (n) => ((x = (x * 1103515245 + 12345) % 2147483648) >> 8) % n; const uno = (a) => a[rnd(a.length)];
  const lin = () => { const m = new Map(); for (let i = 0; i <= rnd(3); i++) { const l = uno([L("N1", "S", 1 + rnd(2)), L("N1", "M"), L("N2", "S", 1 + rnd(2)), L("G1", "S", 1, 40, { gamarra_modo: uno(["directo", "alistar"]) }), L("G1", "M", 1, 40, { gamarra_modo: "directo" })]); m.set(l.producto_id + l.talla_stock, l); } return [...m.values()]; };
  const ids = []; const traza = [];
  for (let i = 0; i < 22 && !fallas.length; i++) {
    if (!ids.length || rnd(6) === 0) { const r = await B.crear(lin()); if (r.s === 201) ids.push(r.pedido.id); traza.push("crear " + r.s); await cuadre(traza.join(" · ")); continue; }
    const id = uno(ids); const vs = await B.viajesDe(id); const v = vs.length ? uno(vs) : null; const d = (await q("select id,cantidad from detalles_pedido where pedido_id=$1 and estado='activo'", [id])); const k = { confirmado: true };
    const unid = (await q("select codigo_qr from productos_unicos order by codigo_qr")).map((u) => u.codigo_qr);
    const [n, r] = await uno([
      async () => ["confirmar", await B.confirmar(id)], async () => ["confirmar", await B.confirmar(id)],
      async () => ["editar", await B.editar(id, lin(), k)], async () => ["volver", await volver(id)(k)],
      async () => ["cancelar", rnd(3) ? { s: "-" } : await cancelar(id)(k)],
      async () => ["pagar", await B.pagar(id, 10 + rnd(60))],
      async () => ["escáner", await C.alma.post(`/api/escanear/${uno(unid)}/retornar`)],
      ...(v ? [
        async () => ["editarViaje", await patchV(v.id, { lineas: lin() })(k)], async () => ["alistar", await B.alistarTodo(v.id)], async () => ["alistar", await B.alistarTodo(v.id)],
        async () => ["enviar", await B.estadoViaje(v.id, "enviado")], async () => ["terminar", await B.estadoViaje(v.id, "terminado")], async () => ["cancelarViaje", await patchV(v.id, { estado: "cancelado" })(k)],
        async () => ["retorno", await C.alma.post(`/api/viajes/${v.id}/retorno`, { codigo_qr: uno(unid) })], async () => ["retornoStock", await C.alma.post(`/api/viajes/${v.id}/retorno-stock`, { codigo_qr: uno(unid) })],
        async () => { const o = await q("select d.id,d.cantidad from detalles_pedido d join viajes v on v.id=d.viaje_id where d.pedido_id=$1 and v.tipo='entrega' and d.estado in ('activo','oculto')", [id]); const rs = vs.filter((w) => w.tipo === "recojo"); if (!rs.length || !o.length) return ["editarRecojo", { s: "-" }]; const m = new Map([uno(o), uno(o)].map((e) => [e.id, { detalle_id: e.id, cantidad: 1 + rnd(3) }])); return ["editarRecojo", await edR(uno(rs).id, [...m.values()])]; },
        async () => ["nuevoViaje", await C.vende.post("/api/viajes", { pedido_id: id, tipo: "entrega", fecha: B.MANANA, costo_envio: 5, lineas: lin() })],
        ...(d.length ? [async () => { const e = uno(d); return ["recojo", await B.recojo(id, [{ detalle_id: e.id, cantidad: 1 + rnd(Math.max(1, e.cantidad)) }])]; }] : []),
      ] : []),
    ])();
    traza.push(`${n} ${r.s}`); if (r.s >= 500) fallas.push(`${traza.join(" · ")}: error 500 ${r.error}`);
    await cuadre(traza.join(" · "));
  }
});

// ── Correr ───────────────────────────────────────────────────────
await B.preparar();
let bien = 0; const t0 = Date.now();
for (const [nombre, fn] of S.filter(([n]) => !filtro || filtro.split(",").some((f) => n.toLowerCase().startsWith(f)))) {
  fallas = []; await B.limpiar();
  try { await fn(); } catch (e) { fallas.push("se cortó: " + e.message); }
  const u = [...new Set(fallas)];
  if (!u.length) { bien++; console.log("✓ " + nombre); } else { console.log("✗ " + nombre); for (const f of u.slice(0, 5)) console.log("    " + f); if (u.length > 5) console.log(`    … y ${u.length - 5} más`); }
}
console.log(`\n${bien} bien, ${S.filter(([n]) => !filtro || filtro.split(",").some((f) => n.toLowerCase().startsWith(f))).length - bien} con fallas (${Math.round((Date.now() - t0) / 1000)} s)`);
await B.db.end();
process.exitCode = bien === S.filter(([n]) => !filtro || filtro.split(",").some((f) => n.toLowerCase().startsWith(f))).length ? 0 : 1;

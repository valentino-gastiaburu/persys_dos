// Explorador: desde cada situación posible de un pedido prueba TODAS las acciones, y sigue desde
// cada situación nueva. Uso: QA_MIN=15 node qa/mapa.mjs   (con qa/entorno.mjs levantado)
// Resultado: %LOCALAPPDATA%\persys-qa\mapa.json (cada situación × acción → qué pasó).
import fs from "node:fs";
import path from "node:path";
import * as B from "./base.mjs";
const { L, q } = B;
const FIN = Date.now() + Number(process.env.QA_MIN ?? 15) * 60000;
const SALIDA = path.join(process.env.LOCALAPPDATA, "persys-qa", "mapa.json");
await B.preparar();
const { vende, alma, admin, p: P, t: T } = B.C;

// ── Fotos de la base (volver a una situación sin repetir los pasos) ──
const TABLAS = ["pedidos", "viajes", "detalles_pedido", "productos_unicos", "viaje_producto_unicos", "pagos", "movimientos_stock", "inconsistencias"];
const foto = async () => Object.fromEntries(await Promise.all(TABLAS.map(async (t) => [t, JSON.stringify((await q(`select coalesce(json_agg(x),'[]') j from ${t} x`))[0].j)])));
async function volverA(f) {
  await q("begin"); await q("set local session_replication_role = replica");
  await q(`truncate ${TABLAS.join(",")}, historial_pedidos, historial_producto_unicos, auditoria cascade`);
  for (const t of TABLAS) await q(`insert into ${t} select * from json_populate_recordset(null::${t}, $1::json)`, [f[t]]);
  await q("commit");
}

// ── Situación actual ──
const nomT = Object.fromEntries(Object.entries(T).map(([k, v]) => [v, k])), nomP = Object.fromEntries(Object.entries(P).map(([k, v]) => [v, k]));
async function leer() {
  const [p] = await q("select * from pedidos");
  const vs = await q("select * from viajes order by creado_el"), ds = await q("select * from detalles_pedido order by creado_el, id");
  const us = await q("select v.id, v.viaje_id, v.detalle_pedido_id d, v.estado, u.codigo_qr qr, u.estado ue from viaje_producto_unicos v join productos_unicos u on u.id=v.producto_unico_id order by u.codigo_qr");
  const pagado = Number((await q("select coalesce(sum(monto),0) s from pagos where estado='pagado'"))[0].s), cobros = await q("select * from pagos where estado='pendiente'");
  const libres = await q("select codigo_qr qr, producto_id, talla_id from productos_unicos where estado='en_almacen' order by 1");
  const lin = (d) => { const mios = us.filter((u) => u.d === d.id); const c = {}; for (const u of mios) c[u.estado] = (c[u.estado] ?? 0) + 1; return `${nomP[d.producto_id]}${nomT[d.talla_stock]}${d.gamarra_modo ? "/" + d.gamarra_modo : ""} x${d.cantidad}${d.estado === "activo" ? "" : " " + d.estado}${Object.entries(c).sort().map(([k, n]) => ` ${n} ${k}`).join("")}`; };
  const visibles = (id) => ds.filter((d) => d.viaje_id === id && d.estado !== "oculto").map(lin).sort().join(" + ");
  const dif = Number(p.monto_total) - pagado;
  const dinero = pagado === 0 ? "sin pagar" : dif > 0.001 ? "pagó parte" : dif < -0.001 ? "a favor" : "pagado";
  const firma = [p.estado, p.estado === "solicitado" ? visibles(null) : "", ...vs.filter((v) => v.estado !== "cancelado" || us.some((u) => u.viaje_id === v.id && u.estado !== "devuelto")).map((v) => `${v.tipo}:${v.estado}[${visibles(v.id)}]`).sort(), dinero, cobros.length ? "cobro pend." : ""].filter(Boolean).join(" | ");
  return { p, vs, ds, us, pagado, dif, cobros, libres, firma, dinero };
}
const alist = (S, v) => S.us.filter((u) => u.viaje_id === v.id && u.estado === "alistado");
function etiqueta(S) {
  const vv = S.vs.filter((v) => v.estado !== "cancelado").map((v) => {
    const n = alist(S, v).length;
    if (v.tipo === "recojo") { const r = S.us.filter((u) => u.viaje_id === v.id); const ya = r.filter((u) => u.estado === "devuelto").length; return `devolución ${v.estado === "terminado" ? "recibida" : ya ? "a medias" : "pendiente"}`; }
    const pide = S.ds.filter((d) => d.viaje_id === v.id && d.estado === "activo").reduce((a, d) => a + d.cantidad, 0);
    const suyas = S.ds.filter((d) => d.viaje_id === v.id && d.estado === "activo");
    const directo = suyas.length > 0 && suyas.every((d) => d.gamarra_modo === "directo"); // lo envía ventas, no almacén
    return `viaje ${directo ? "directo de Gamarra " : ""}${v.estado}${v.estado === "programado" && n ? (n > pide ? " con sobrantes" : " alistado a medias") : ""}`;
  });
  return `${S.p.estado}${vv.length ? " · " + vv.join(" + ") : ""} · ${S.dinero}`;
}

// ── Todas las acciones posibles ──
const aLinea = (d) => ({ detalle_id: d.id, producto_id: d.producto_id, talla_stock: d.talla_stock, talla_vendida: d.talla_vendida, cantidad: d.cantidad, precio_unitario: Number(d.precio_unitario), gamarra_modo: d.gamarra_modo });
function ediciones(ds) {
  const ls = ds.filter((d) => d.cantidad > 0).map(aLinea); if (!ls.length) return [];
  const con = (i, c) => ls.map((l, k) => (k === i ? { ...l, ...c } : l)); const E = [];
  if (ls[0].cantidad < 3) E.push(["aumentar 1", con(0, { cantidad: ls[0].cantidad + 1 })]);
  if (ls[0].cantidad > 1) E.push(["bajar 1", con(0, { cantidad: ls[0].cantidad - 1 })]);
  E.push([ls.length > 1 ? "quitar un producto" : "quitar el único producto", ls.slice(1)]);
  if (!ls.some((l) => l.producto_id === P.N2)) { E.push(["agregar producto", [...ls, L("N2", "S")]]); E.push(["reemplazar producto", [L("N2", "S"), ...ls.slice(1)]]); }
  if (ls[0].producto_id === P.N1) { const o = ls[0].talla_stock === T.S ? T.M : T.S; E.push(["cambiar talla", con(0, { talla_stock: o, talla_vendida: o, cantidad: Math.min(2, ls[0].cantidad) })]); }
  if (ls[0].precio_unitario === 50) E.push(["cambiar precio", con(0, { precio_unitario: 40 })]);
  const g = ls.findIndex((l) => l.producto_id === P.G1); if (g >= 0) E.push(["cambiar Gamarra↔sede", con(g, { gamarra_modo: ls[g].gamarra_modo === "alistar" ? "directo" : "alistar", cantidad: 1 })]);
  return E;
}
function acciones(S) {
  const { p, vs, ds, us } = S, id = p.id, A = []; const a = (n, f) => A.push([n, f]);
  a("confirmar", (x) => vende.post(`/api/pedidos/${id}/confirmar`, x)); a("regresar a solicitado", (x) => vende.post(`/api/pedidos/${id}/estado`, { estado: "solicitado", ...x }));
  a("cancelar pedido (vendedora)", (x) => vende.post(`/api/pedidos/${id}/cancelar`, x)); a("cancelar pedido (admin)", (x) => admin.post(`/api/pedidos/${id}/cancelar`, x));
  if (S.pagado === 0) a("pagar una parte", () => B.pagar(id, 20)); if (S.dif > 0.001) a("pagar todo lo que falta", () => B.pagar(id, S.dif)); else a("pagar de más", () => B.pagar(id, 10));
  if (S.cobros[0]) a("borrar cobro pendiente", () => vende.del(`/api/pedidos/${id}/pagos/${S.cobros[0].id}`));
  a("cambiar costo de envío", (x) => vende.patch(`/api/pedidos/${id}`, { costo_envio: Number(p.costo_envio) === 10 ? 15 : 10, ...x }));
  if (!vs.some((v) => v.estado !== "cancelado")) for (const [n, l] of ediciones(ds.filter((d) => d.estado === "activo"))) a("editar pedido: " + n, (x) => B.editar(id, l, x));
  if (vs.filter((v) => v.estado !== "cancelado").length < 3) {
    a("crear viaje de entrega extra", () => vende.post("/api/viajes", { pedido_id: id, tipo: "entrega", fecha: B.MANANA, costo_envio: 5, lineas: [L("N2", "S")] }));
    const o = ds.filter((d) => d.estado === "activo" && d.viaje_id && d.cantidad > 0);
    if (o[0]) { a("crear devolución de 1", () => B.recojo(id, [{ detalle_id: o[0].id, cantidad: 1 }])); a("crear devolución de todo", () => B.recojo(id, o.map((d) => ({ detalle_id: d.id, cantidad: d.cantidad })))); a("crear cambio de 1", () => B.recojo(id, [{ detalle_id: o[0].id, cantidad: 1 }], "cambio")); }
  }
  vs.forEach((v, i) => {
    const N = vs.length > 1 ? ` [viaje ${i + 1} ${v.tipo === "recojo" ? "devolución" : "entrega"}]` : v.tipo === "recojo" ? " [devolución]" : ""; const parche = (b) => (x) => vende.patch(`/api/viajes/${v.id}`, { ...b, ...x });
    const mios = us.filter((u) => u.viaje_id === v.id), l = ds.filter((d) => d.viaje_id === v.id && d.estado !== "oculto");
    a("cancelar viaje" + N, parche({ estado: "cancelado" })); a("cambiar fecha del viaje" + N, parche({ fecha: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10) }));
    for (const e of ["alistado", "enviado", "terminado"]) a(`marcar ${e}` + N, () => B.estadoViaje(v.id, e, alma));
    if (v.tipo === "entrega") {
      a("ventas marca enviado" + N, () => B.estadoViaje(v.id, "enviado", vende)); // lo directo de Gamarra lo envía ventas
      for (const [n, ls] of ediciones(l)) a("editar viaje: " + n + N, parche({ lineas: ls }));
      const falta = l.find((d) => d.gamarra_modo !== "directo" && mios.filter((u) => u.d === d.id && u.estado === "alistado").length < d.cantidad); const u = falta && S.libres.find((x) => x.producto_id === falta.producto_id && x.talla_id === falta.talla_stock);
      if (u) a("alistar 1 unidad" + N, () => alma.post(`/api/viajes/${v.id}/alistar/batch`, { lineas: [{ codigo_qr: u.qr, detalle_id: falta.id }] }));
      const ya = mios.find((u) => u.estado === "alistado") ?? mios.find((u) => u.estado === "enviado");
      if (ya) { a("almacén quita 1 alistada" + N, () => alma.del(`/api/viajes/${v.id}/alistar`, { vpu_ids: [ya.id] })); a("almacén regresa 1 al stock" + N, () => alma.post(`/api/viajes/${v.id}/retorno-stock`, { codigo_qr: ya.qr })); }
    } else {
      const orig = (d) => ({ detalle_id: d.devolucion_de, cantidad: d.cantidad }); const ls = l.filter((d) => d.devolucion_de).map(orig);
      if (ls[0]) {
        a("editar devolución: aumentar 1" + N, parche({ recojo_lineas: [{ ...ls[0], cantidad: ls[0].cantidad + 1 }, ...ls.slice(1)] }));
        if (ls[0].cantidad > 1) a("editar devolución: bajar 1" + N, parche({ recojo_lineas: [{ ...ls[0], cantidad: ls[0].cantidad - 1 }, ...ls.slice(1)] }));
        const otro = ds.find((d) => d.estado === "activo" && d.viaje_id && !ls.some((x) => x.detalle_id === d.id)); if (otro) a("editar devolución: agregar producto" + N, parche({ recojo_lineas: [...ls, { detalle_id: otro.id, cantidad: 1 }] }));
        a("editar devolución: " + (ls.length > 1 ? "quitar un producto" : "quitar el único producto") + N, parche({ recojo_lineas: ls.slice(1) }));
      }
      const u = mios.find((u) => u.estado === "pendiente"); if (u) a("almacén recibe 1 de la devolución" + N, () => alma.post(`/api/viajes/${v.id}/retorno`, { codigo_qr: u.qr }));
    }
  });
  for (const [e, n] of [["almacen_espera", "apartada"], ["en_viaje", "en camino"], ["entregado", "entregada"]]) { const u = us.find((u) => u.ue === e); if (u) a(`escáner: regresar unidad ${n}`, () => alma.post(`/api/escanear/${u.qr}/retornar`)); }
  return A;
}

// ── Recorrido ──
const vistos = new Set(), filas = []; const colas = []; const porEtiqueta = {}; // una foto por tipo de situación, para qa/botones.mjs
const G = (m) => L("G1", "S", 1, 40, { gamarra_modo: m });
const PEDIDOS = [["2 normales", [L("N1", "S", 2)]], ["normal + Gamarra directo", [L("N1", "S"), G("directo")]], ["solo Gamarra directo", [G("directo")]], ["normal + Gamarra desde sede", [L("N1", "S"), G("alistar")]]];
// Se parte de cada etapa, no solo del registro: así las finales también se recorren.
const ETAPAS = [["registrado", async () => {}], ["confirmado", async (id) => { await B.confirmar(id); }], ["enviado y pagado", async (id) => { await B.confirmar(id); const v = (await B.viajesDe(id))[0]; await B.alistarTodo(v.id); await B.estadoViaje(v.id, "enviado"); await B.pagar(id, Number((await B.pedido(id)).monto_total)); }], ["entregado", async (id) => { await B.confirmar(id); const v = (await B.viajesDe(id))[0]; await B.alistarTodo(v.id); await B.estadoViaje(v.id, "enviado"); await B.estadoViaje(v.id, "terminado"); }]];
for (const [e, hacer] of ETAPAS) for (const [n, l] of PEDIDOS) { await B.limpiar(); const r = await B.crear(l); if (r.s !== 201) throw new Error(r.error); await hacer(r.pedido.id); const S = await leer(); vistos.add(S.firma); colas.push([{ foto: await foto(), camino: [`${n} (${e})`], S }]); }
const explorados = {}, revisadas = new Set(); let probadas = 0, mal = 0;
while (colas.some((c) => c.length) && Date.now() < FIN) {
  const cola = colas.length > 1 ? (colas[0] = colas.splice(0).flat(), colas[0]) : colas[0];
  // Primero los TIPOS de situación menos vistos: si no, gasta el tiempo en variantes de las primeras etapas.
  const veces = (x) => explorados[etiqueta(x.S)] ?? 0; let k = 0; for (let i = 1; i < cola.length; i++) if (veces(cola[i]) < veces(cola[k])) k = i;
  const [nodo] = cola.splice(k, 1); explorados[etiqueta(nodo.S)] = veces(nodo) + 1;
  porEtiqueta[etiqueta(nodo.S)] ??= { foto: nodo.foto, firma: nodo.S.firma, camino: nodo.camino };
  for (const [n, f] of acciones(nodo.S)) {
    await volverA(nodo.foto); probadas++;
    let r = await f({}), avisos = null; const E = [];
    let D = await leer();
    if (r.s === 409 && r.requiere_confirmacion) { avisos = r.avisos; if (D.firma !== nodo.S.firma) E.push("cambió algo ANTES de confirmar"); r = await f({ confirmado: true }); D = await leer(); }
    const cambio = D.firma !== nodo.S.firma;
    if (r.s >= 500) E.push("error 500: " + r.error); if (r.s >= 400 && cambio) E.push("dijo que no, pero cambió algo: " + r.error);
    if (cambio || r.s < 300) E.push(...(await B.revisar(revisadas.has(D.firma)))), revisadas.add(D.firma);
    filas.push({ situacion: etiqueta(nodo.S), detalle: nodo.S.firma, accion: n, s: r.s, avisos, error: r.s >= 400 ? r.error : null, queda: cambio ? etiqueta(D) : null, detalleQueda: cambio ? D.firma : null, alistadas: nodo.S.us.filter((u) => u.estado === "alistado").length, fallas: E, camino: nodo.camino });
    if (E.length) { mal++; if (mal <= 40) console.log(`✗ ${nodo.camino.join(" → ")} → ${n}\n    ${E.slice(0, 3).join("\n    ")}`); }
    else if (cambio && !vistos.has(D.firma)) { vistos.add(D.firma); cola.push({ foto: await foto(), camino: [...nodo.camino, n], S: D }); }
  }
}
fs.writeFileSync(SALIDA, JSON.stringify(filas));
fs.writeFileSync(SALIDA.replace("mapa.json", "situaciones.json"), JSON.stringify(porEtiqueta));
console.log(`\n${probadas} combinaciones, ${vistos.size} situaciones distintas (${Object.keys(explorados).length} tipos), ${mal} con fallas; quedaron ${colas.reduce((a, c) => a + c.length, 0)} situaciones por explorar`);
await B.db.end();
process.exitCode = mal ? 1 : 0;

// Utilidades de QA: siembra, clientes por rol e INVARIANTES (lo que siempre debe cuadrar).
// Solo se conecta a la base local de qa/entorno.mjs (puertos fijos), nunca a la real.
import { createRequire } from "node:module";
import path from "node:path";

const req = createRequire(path.join(process.env.LOCALAPPDATA, "persys-qa", "package.json"));
const { Client } = req("pg");
const APP = "http://localhost:3100";
export const db = new Client({ host: "127.0.0.1", port: 55432, user: "postgres", password: "qa", database: "postgres" });
await db.connect();
export const q = async (sql, p = []) => (await db.query(sql, p)).rows;

// ── Clientes por rol ─────────────────────────────────────────────
async function sesion(dni, password) {
  const r = await fetch(APP + "/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ dni, password }) });
  if (!r.ok) throw new Error("login " + dni + " " + r.status);
  const cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const f = async (method, url, body) => {
    const x = await fetch(APP + url, { method, headers: { cookie, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
    const texto = await x.text();
    let j; try { j = JSON.parse(texto); } catch { j = { error: "respuesta no JSON: " + texto.slice(0, 80) }; }
    return { s: x.status, ...j };
  };
  return { get: (u) => f("GET", u), post: (u, b = {}) => f("POST", u, b), patch: (u, b) => f("PATCH", u, b), put: (u, b) => f("PUT", u, b), del: (u, b) => f("DELETE", u, b) };
}
const cfg = {};
export async function preparar() {
  await q("insert into usuarios (dni,nombre,password,rol) values ('11111111','Vende','qa','vendedora'),('22222222','Alma','qa','almacen') on conflict do nothing");
  await q("insert into clientes (telefono,nombre) values ('999000111','Clienta QA') on conflict do nothing");
  await q(`insert into productos (imei,nombre,tipo_talla,es_dropship) values ('N1','Normal uno','A',false),('N2','Normal dos','A',false),('G1','Gamarra uno','ABC',true) on conflict do nothing`);
  await q("insert into producto_tallas (producto_id,talla_id) select p.id,t.id from productos p, tallas t where t.tipo='A' on conflict do nothing");
  cfg.p = Object.fromEntries((await q("select id,imei from productos")).map((x) => [x.imei, x.id]));
  cfg.t = Object.fromEntries((await q("select id,nombre from tallas where tipo='A'")).map((x) => [x.nombre, x.id]));
  cfg.cliente = (await q("select id from clientes limit 1"))[0].id;
  cfg.admin = await sesion("00000000", "admin123");
  cfg.vende = await sesion("11111111", "qa");
  cfg.alma = await sesion("22222222", "qa");
  return cfg;
}
export const C = cfg;

// Base limpia: 3 unidades de N1/S, 2 de N1/M, 2 de N2/S y 1 de G1/S.
export async function limpiar() {
  await q("truncate pedidos, viajes, detalles_pedido, viaje_producto_unicos, pagos, historial_pedidos, historial_producto_unicos, movimientos_stock, inconsistencias, productos_unicos, auditoria cascade");
  let n = 0;
  for (const [i, t, c] of [["N1", "S", 3], ["N1", "M", 2], ["N2", "S", 2], ["G1", "S", 1]]) {
    for (let k = 0; k < c; k++) await q("insert into productos_unicos (producto_id,talla_id,codigo_qr) values ($1,$2,$3)", [cfg.p[i], cfg.t[t], (++n).toString(16).padStart(8, "0")]);
    await q("insert into movimientos_stock (producto_id,talla_id,tipo,cantidad) values ($1,$2,'entrada',$3)", [cfg.p[i], cfg.t[t], c]);
  }
}

// ── Atajos ───────────────────────────────────────────────────────
export const L = (imei, talla, cantidad = 1, precio = 50, extra = {}) => ({
  producto_id: cfg.p[imei], talla_stock: cfg.t[talla], talla_vendida: cfg.t[talla], cantidad, precio_unitario: precio, ...extra,
});
export const MANANA = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
export async function crear(lineas, extra = {}) {
  const r = await cfg.vende.post("/api/pedidos", { cliente_id: cfg.cliente, fecha_entrega: MANANA, tipo_pedido: "visita", metodo_entrega: "a_domicilio", direccion_entrega: "Calle 1", costo_envio: 10, metodo_pago: "yape", lineas, confirmar: true, ...extra });
  return r;
}
export const confirmar = (id, quien = cfg.vende) => quien.post(`/api/pedidos/${id}/confirmar`);
export const viajesDe = (id) => q("select * from viajes where pedido_id=$1 order by creado_el", [id]);
export const pedido = async (id) => (await q("select * from pedidos where id=$1", [id]))[0];
export const lineasDe = (viajeId) => q("select * from detalles_pedido where viaje_id=$1 and estado<>'oculto' order by creado_el", [viajeId]);
export async function confirmado(lineas, extra) {
  const r = await crear(lineas, extra);
  if (r.s !== 201) throw new Error("crear: " + r.error);
  const c = await confirmar(r.pedido.id);
  if (c.s !== 200) throw new Error("confirmar: " + c.error);
  return { id: r.pedido.id, v: (await viajesDe(r.pedido.id)).at(-1).id };
}
export async function alistarTodo(v) {
  const lineas = [];
  const usadas = new Set();
  for (const d of await lineasDe(v)) {
    if (d.gamarra_modo === "directo") continue; // sale de Gamarra: no se alista
    const ya = (await q("select count(*)::int n from viaje_producto_unicos where detalle_pedido_id=$1 and estado<>'devuelto'", [d.id]))[0].n;
    const us = await q("select codigo_qr from productos_unicos where producto_id=$1 and talla_id=$2 and estado='en_almacen' order by codigo_qr", [d.producto_id, d.talla_stock]);
    for (const u of us.filter((u) => !usadas.has(u.codigo_qr)).slice(0, d.cantidad - ya)) { usadas.add(u.codigo_qr); lineas.push({ codigo_qr: u.codigo_qr, detalle_id: d.id }); }
  }
  return cfg.alma.post(`/api/viajes/${v}/alistar/batch`, { lineas });
}
export const estadoViaje = (v, estado, quien = cfg.admin, extra = {}) => quien.patch(`/api/viajes/${v}`, { estado, ...extra });
export async function entregado(lineas, extra) {
  const x = await confirmado(lineas, extra);
  await alistarTodo(x.v);
  for (const e of ["enviado", "terminado"]) { const r = await estadoViaje(x.v, e); if (r.s !== 200) throw new Error(e + ": " + r.error); }
  return x;
}
export const recojo = (id, lineas, motivo = "devolucion") => cfg.vende.post("/api/viajes", { pedido_id: id, tipo: "recojo", motivo, fecha: MANANA, lineas });
export const editar = (id, lineas, extra = {}) => cfg.vende.put(`/api/pedidos/${id}/productos`, { lineas, ...extra });
export const pagar = (id, monto) => cfg.vende.post(`/api/pedidos/${id}/pagos`, { monto, metodo_pago: "yape" });

// ── INVARIANTES ──────────────────────────────────────────────────
const n2 = (x) => Math.round(Number(x) * 100) / 100;
const RANK = { programado: 0, alistado: 1, enviado: 2, terminado: 3 };
// rapido: solo la base (para situaciones cuyas pantallas ya se compararon).
export async function revisar(rapido = false) {
  const pedidas = {}; const ver = (u) => (pedidas[u] ??= cfg.admin.get(u)); // cada pantalla se pide una vez
  const E = [];
  const [peds, vjs, dets, vpus, uns, pagos, prods, movs, incs] = await Promise.all([
    q("select * from pedidos"), q("select * from viajes"),
    q("select d.*, p.imei, p.es_dropship from detalles_pedido d join productos p on p.id=d.producto_id"),
    q("select * from viaje_producto_unicos"), q("select * from productos_unicos"), q("select * from pagos"), q("select * from productos"),
    q("select producto_id,talla_id,sum(case when tipo='entrada' then cantidad else -cantidad end)::int n from movimientos_stock group by 1,2"),
    q("select * from inconsistencias where not resuelto"),
  ]);
  const vById = new Map(vjs.map((v) => [v.id, v]));
  for (const p of peds) {
    const e = (m) => E.push(`pedido(${p.estado}): ${m}`);
    const pv = vjs.filter((v) => v.pedido_id === p.id);
    const act = pv.filter((v) => v.estado !== "cancelado");
    const ent = act.filter((v) => v.tipo === "entrega");
    const pd = dets.filter((d) => d.pedido_id === p.id);
    const activos = pd.filter((d) => d.estado === "activo");
    const vivo = !["cancelado", "devuelto"].includes(p.estado);
    const pagado = pagos.filter((x) => x.pedido_id === p.id && x.estado === "pagado").reduce((a, x) => a + Number(x.monto), 0);
    const pend = pagos.filter((x) => x.pedido_id === p.id && x.estado === "pendiente");

    for (const d of pd.filter((d) => d.estado !== "oculto")) {
      if (n2(d.subtotal) !== n2(d.cantidad * d.precio_unitario)) e(`subtotal de ${d.imei} no es cantidad × precio`);
    }
    if (p.estado === "cancelado") {
      if (act.some((v) => v.estado !== "terminado")) e("cancelado con viajes vivos");
      if (pend.length) e("cancelado con cobros pendientes");
    }
    if (vivo) {
      for (const v of ent) {
        const ls = pd.filter((d) => d.viaje_id === v.id && d.estado !== "oculto");
        const t = ls.reduce((a, d) => a + Number(d.subtotal), 0) + Number(v.costo_envio);
        if (n2(t) !== n2(v.total)) e(`total del viaje ${v.total} ≠ líneas+envío ${n2(t)}`);
        if (["programado", "alistado"].includes(v.estado) && !ls.some((d) => d.cantidad > 0)) e("viaje de entrega sin productos");
      }
      const esperado = ent.length ? ent.reduce((a, v) => a + Number(v.total), 0) : activos.reduce((a, d) => a + Number(d.subtotal), 0) + Number(p.costo_envio);
      if (n2(p.monto_total) !== n2(esperado)) e(`monto_total ${p.monto_total} ≠ suma ${n2(esperado)}`);
      if (!activos.length && !pd.some((d) => ["pendiente_devolucion", "devuelto"].includes(d.estado))) e("sin productos");
      for (const d of activos) {
        const v = vById.get(d.viaje_id);
        if (ent.length && !d.viaje_id) e(`línea ${d.imei} fuera de todo viaje`);
        if (v?.estado === "cancelado") e(`línea activa ${d.imei} en viaje cancelado`);
      }
      const antes = ["borrador", "solicitado"].includes(p.estado);
      if (antes && act.length) e("tiene viajes activos sin estar confirmado");
      if (!antes && !act.length) e("sin viajes activos");
      if (!antes && act.length) {
        const rec = act.filter((v) => v.tipo === "recojo" && v.estado !== "terminado");
        const min = Math.min(...ent.map((v) => RANK[v.estado]));
        const debe = rec.length ? (rec.some((v) => v.motivo_recojo === "cambio") ? "esperando_cambio" : "esperando_devolucion") : ["confirmado", "alistado", "enviado", "entregado"][min];
        if (p.estado !== debe) e(`estado debería ser ${debe}`);
      }
      if (pend.length && p.monto_total - pagado <= 0.001) e("cobro pendiente sin deuda");
      if (pend.length > 1 && !p.observaciones?.includes("varios")) e(`${pend.length} cobros pendientes`);
      const partes = activos.filter((d) => d.cantidad > 0).map((d) => `${d.imei} (${d.cantidad}/`);
      for (const x of partes) if (!(p.resumen_productos ?? "").includes(x)) e(`resumen "${p.resumen_productos}" no incluye ${x}`);
      const enResumen = (p.resumen_productos ?? "").split("), ").filter(Boolean).length;
      if (p.estado !== "borrador" && enResumen !== partes.length) e(`resumen con ${enResumen} líneas, hay ${partes.length}`);
      const api = rapido ? { saldo_a_favor: Math.max(0, pagado - p.monto_total) } : await ver(`/api/pedidos/${p.id}`);
      if (n2(api.saldo_a_favor ?? 0) !== n2(Math.max(0, pagado - p.monto_total))) e(`no avisa saldo a favor de ${n2(pagado - p.monto_total)}`);
    } else if (p.estado === "cancelado" && pagado > 0) {
      const api = rapido ? { saldo_a_favor: pagado } : await ver(`/api/pedidos/${p.id}`);
      if (n2(api.saldo_a_favor ?? 0) !== n2(pagado)) e(`cancelado con S/${pagado} cobrados y no avisa que hay que devolverlos`);
    }
  }
  // Viajes ↔ unidades
  for (const v of vjs) {
    const e = (m) => E.push(`viaje ${v.tipo}(${v.estado}): ${m}`);
    const ls = dets.filter((d) => d.viaje_id === v.id && !["oculto", "devuelto"].includes(d.estado));
    if (v.tipo === "entrega" && ["alistado", "programado"].includes(v.estado)) {
      const falta = ls.some((d) => {
        const c = vpus.filter((x) => x.detalle_pedido_id === d.id && x.estado === "alistado").length;
        const sede = uns.filter((u) => u.producto_id === d.producto_id && u.talla_id === d.talla_stock && u.estado === "en_almacen").length;
        const directo = d.es_dropship && (d.gamarra_modo === "directo" || (!d.gamarra_modo && c === 0 && sede === 0));
        return !directo && c < d.cantidad;
      });
      if (falta && v.estado === "alistado") e("alistado pero falta alistar");
      if (!falta && v.estado === "programado") e("todo listo pero sigue programado");
    }
    const mios = vpus.filter((x) => x.viaje_id === v.id);
    if (v.tipo === "entrega" && ["programado", "alistado"].includes(v.estado) && mios.some((x) => x.estado === "enviado")) e("unidad 'enviada' en viaje sin enviar");
    if (v.tipo === "entrega" && ["enviado", "terminado"].includes(v.estado)) {
      if (mios.some((x) => x.estado === "alistado")) e("unidad solo 'alistada' en viaje enviado");
    }
    if (v.tipo === "recojo" && v.estado === "terminado" && mios.some((x) => x.estado === "pendiente")) e("recojo terminado con unidades pendientes");
  }
  for (const u of uns) {
    const mias = vpus.filter((x) => x.producto_unico_id === u.id);
    const vivas = mias.filter((x) => x.estado === "alistado");
    const e = (m) => E.push(`unidad ${u.codigo_qr}(${u.estado}): ${m}`);
    if (u.estado === "almacen_espera" && vivas.length !== 1) e(`apartada con ${vivas.length} asignaciones`);
    if (u.estado === "en_almacen" && vivas.length) e("libre en almacén pero alistada en un viaje");
    if (["en_viaje", "entregado"].includes(u.estado) && !mias.some((x) => x.estado === "enviado")) e("fuera sin viaje que la tenga");
    if (u.estado === "entregado" && !mias.some((x) => x.estado === "enviado" && ["terminado"].includes(vById.get(x.viaje_id)?.estado))) e("entregada sin viaje terminado");
    if (vivas.length > 1) e("en dos viajes a la vez");
  }
  // Kardex = unidades físicas dentro de la sede
  for (const p of prods) for (const [t, tid] of Object.entries(cfg.t)) {
    const k = movs.find((m) => m.producto_id === p.id && m.talla_id === tid)?.n ?? 0;
    const f = uns.filter((u) => u.producto_id === p.id && u.talla_id === tid && ["en_almacen", "almacen_espera"].includes(u.estado)).length;
    if (k !== f) E.push(`kardex ${p.imei}/${t}: dice ${k}, hay ${f}`);
  }
  // Lo entregado no se pierde ni se duplica: salieron = siguen con la clienta + están en regresos
  for (const d of dets.filter((d) => !d.devolucion_de && ["enviado", "terminado"].includes(vById.get(d.viaje_id)?.estado) && vById.get(d.viaje_id).tipo === "entrega")) {
    const salieron = vpus.filter((x) => x.detalle_pedido_id === d.id && x.fecha_enviado && ["enviado", "devuelto"].includes(x.estado)).length;
    if (!salieron) continue; // directo desde Gamarra: sin unidades
    const enRegreso = dets.filter((r) => r.devolucion_de === d.id && r.estado !== "oculto").reduce((a, r) => a + r.cantidad, 0);
    const quedan = d.estado === "activo" ? d.cantidad : 0;
    if (salieron !== quedan + enRegreso) E.push(`${d.imei}: salieron ${salieron}, pero quedan ${quedan} y hay ${enRegreso} en regresos`);
  }
  if (rapido) return [...new Set(E)];
  // Lo que MUESTRA el pedido es lo que muestra cada viaje
  for (const p of peds.filter((p) => !["borrador", "solicitado", "cancelado"].includes(p.estado))) {
    const a = await ver(`/api/pedidos/${p.id}`);
    for (const v of a.viajes ?? []) {
      if (v.estado === "cancelado") continue;
      const w = await ver(`/api/viajes/${v.id}`);
      const firma = (ls) => ls.filter((l) => l.estado !== "oculto").map((l) => `${l.imei}/${l.talla_vendida_nombre} x${Number(l.cantidad)} S/${n2(l.subtotal)}`).sort().join(", ");
      if (firma(v.lineas ?? []) !== firma(w.items ?? [])) E.push(`pantalla del pedido (${firma(v.lineas ?? [])}) ≠ pantalla del viaje ${v.tipo} (${firma(w.items ?? [])})`);
      if (n2(v.total) !== n2(w.viaje.total)) E.push("el total del viaje no es igual en las dos pantallas");
    }
  }
  // Listas y documentos: pedidos, almacén, cargos, cobros, productos únicos y stock
  if (peds.length) {
    const [lp, lv, lu, lc, lg] = await Promise.all([ver("/api/pedidos?borradores=1"), ver("/api/viajes"), ver("/api/productos-unicos"), ver("/api/pagos"), ver(`/api/cargos?desde=2000-01-01&hasta=2100-01-01`)]);
    for (const [n, r, k] of [["pedidos", lp, "pedidos"], ["almacén", lv, "viajes"], ["productos únicos", lu, "productos_unicos"], ["pagos", lc, "cobros"], ["cargos", lg, "cargos"]]) if (!r[k]) E.push(`la pantalla de ${n} no carga: ${r.s} ${r.error}`);
    for (const p of peds) {
      const f = lp.pedidos?.find((x) => x.id === p.id), a = await ver(`/api/pedidos/${p.id}`); if (!f) { E.push("pedido no sale en la lista"); continue; }
      for (const k of ["total_pagado", "deuda", "saldo_a_favor"]) if (n2(f[k] ?? 0) !== n2(a[k] ?? 0)) E.push(`${k}: la lista dice ${f[k]} y el detalle ${a[k]}`);
      if (f.estado !== a.pedido.estado) E.push("estado distinto en lista y detalle");
      const cobrado = (lc.cobros ?? []).filter((c) => c.pedido_id === p.id && c.estado === "pagado").reduce((s, c) => s + Number(c.monto), 0);
      if (n2(cobrado) !== n2(a.total_pagado)) E.push(`pagos: la pantalla de cobros suma ${cobrado} y el pedido ${a.total_pagado}`);
    }
    for (const v of vjs) {
      const f = lv.viajes?.find((x) => x.id === v.id); const n = vpus.filter((x) => x.viaje_id === v.id && x.estado !== "devuelto").length;
      if (f && f.unidades_alistadas !== n) E.push(`almacén: la lista dice ${f.unidades_alistadas} unidades en el viaje ${v.tipo}(${v.estado}) y son ${n}`);
      if (f && f.estado !== v.estado) E.push("almacén: estado distinto en la lista");
    }
    for (const c of lg.cargos ?? []) {
      const suma = c.detalles.reduce((s, d) => s + d.cantidad * Number(d.precio_unitario), 0) + Number(vById.get(c.viaje_id).costo_envio);
      if (n2(suma) !== n2(c.monto_total)) E.push(`cargo impreso: productos + envío = ${n2(suma)} pero el total dice ${n2(c.monto_total)}`);
    }
    for (const u of lu.productos_unicos ?? []) {
      if (u.estado === "en_almacen" && u.viaje) E.push(`productos únicos: ${u.codigo_qr} está en almacén pero muestra el viaje ${u.viaje}`);
      if (u.estado !== "en_almacen" && !u.viaje) E.push(`productos únicos: ${u.codigo_qr} (${u.estado}) no muestra su viaje`);
    }
  }
  // Nunca vender más de lo que hay
  for (const i of ["N1", "N2"]) for (const t of (await ver("/api/tallas?producto_id=" + cfg.p[i])).tallas) if (t.cantidad_ventas < 0) E.push(`stock de ventas negativo ${i}/${t.nombre}: ${t.cantidad_ventas}`);
  for (const i of incs.filter((i) => i.tipo === "viaje_exceso_alistado")) {
    const sobra = dets.some((d) => d.viaje_id === i.entidad_id && vpus.filter((x) => x.detalle_pedido_id === d.id && x.estado === "alistado").length > (d.estado === "activo" ? d.cantidad : 0));
    if (!sobra) E.push("aviso de exceso que ya no existe");
  }
  return [...new Set(E)];
}

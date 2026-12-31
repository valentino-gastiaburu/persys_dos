// Prueba las PANTALLAS en un navegador real contra la base local de qa/entorno.mjs.
// Uso: node qa/pantallas.mjs  (guarda capturas en %LOCALAPPDATA%\persys-qa\capturas)
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import * as B from "./base.mjs";
const DIR = path.join(process.env.LOCALAPPDATA, "persys-qa");
const puppeteer = createRequire(path.join(DIR, "package.json"))("puppeteer-core");
const CAP = path.join(DIR, "capturas");
fs.mkdirSync(CAP, { recursive: true });
const { L, q } = B;
const APP = "http://localhost:3100";

await B.preparar();
const nav = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, defaultViewport: { width: 1300, height: 1000 } });
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
let fallas = 0;
const ve = (que, bien, extra = "") => { if (!bien) fallas++; console.log(`${bien ? "✓" : "✗"} ${que}${bien ? "" : " " + extra}`); };

async function entrar(dni, password) {
  const ctx = await nav.createBrowserContext();
  const p = await ctx.newPage();
  p.avisos = []; p.responder = true;
  p.on("dialog", async (d) => { p.avisos.push(d.message()); await (p.responder ? d.accept() : d.dismiss()); });
  p.on("pageerror", (e) => ve("sin errores en la página", false, e.message));
  await p.goto(APP + "/login", { waitUntil: "networkidle2" });
  await p.evaluate((b) => fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }), { dni, password });
  return p;
}
const ir = async (p, url) => { await p.goto(APP + url, { waitUntil: "networkidle2", timeout: 90000 }); await p.waitForFunction(() => !document.querySelector(".animate-spin"), { timeout: 60000 }); await espera(500); };
const texto = (p) => p.evaluate(() => document.body.innerText);
// Toca el último botón visible con ese texto (los diálogos se dibujan al final).
const tocar = async (p, t, cual = -1) => {
  for (let i = 0; i < 40 && !(await hay(p, t)); i++) await espera(250);
  const ok = await p.evaluate((t, cual) => {
    const b = [...document.querySelectorAll("button")].filter((x) => x.innerText.trim().toLowerCase() === t.toLowerCase() && !x.disabled).at(cual);
    b?.click(); return !!b;
  }, t, cual);
  if (!ok) ve(`botón "${t}"`, false, "no está o está desactivado");
  await espera(400);
  await p.waitForNetworkIdle({ idleTime: 600, timeout: 60000 }).catch(() => {});
};
const hay = (p, t) => p.evaluate((t) => [...document.querySelectorAll("button")].some((x) => x.innerText.trim() === t && !x.disabled), t);
const foto = (p, n) => p.screenshot({ path: path.join(CAP, n + ".png") });
const pedido = async (id) => (await q("select * from pedidos where id=$1", [id]))[0];
const cuadra = async (que) => { const e = await B.revisar(); ve(que + ": todo cuadra", !e.length, e.join(" | ")); };

try {
  const v = await entrar("11111111", "qa");
  const a = await entrar("22222222", "qa");

  // 1. Editar productos: pasar un Gamarra de "directo" a "sede"
  await B.limpiar();
  let { pedido: p1 } = await B.crear([L("G1", "S", 1, 40, { gamarra_modo: "directo" }), L("N1", "S")]);
  await ir(v, `/pedidos/${p1.id}`);
  await tocar(v, "Editar productos"); await foto(v, "1-editar-productos");
  ve("muestra el stock de la sede", (await texto(v)).includes("Hay stock en sede (1)"));
  await tocar(v, "Sede (almacén)"); await tocar(v, "Listo");
  ve("quedó desde sede", (await q("select gamarra_modo m from detalles_pedido where pedido_id=$1 and gamarra_modo is not null and estado='activo'", [p1.id]))[0]?.m === "alistar");
  await cuadra("editar productos");
  // quitar hasta el último
  await tocar(v, "Editar productos"); await tocar(v, "Quitar", 0); await tocar(v, "Quitar", 0);
  ve("no deja quitar el último producto", (await texto(v)).includes("no puede quedar sin productos")); await foto(v, "2-ultimo-producto");
  await tocar(v, "Cancelar");

  // 2. Regresar a solicitado con unidades alistadas
  await B.limpiar();
  let x = await B.confirmado([L("N1", "S", 2)], { monto_primer_pago: 30 }); await B.alistarTodo(x.v);
  await ir(v, `/pedidos/${x.id}`); await foto(v, "3-alistado");
  v.avisos.length = 0; v.responder = false; await tocar(v, "Regresar a 'Solicitado'");
  ve("avisa al regresar", v.avisos.length === 1 && v.avisos[0].includes("vuelven al stock"), v.avisos.join());
  ve("si no acepta no cambia nada", (await pedido(x.id)).estado === "alistado");
  v.responder = true; await tocar(v, "Regresar a 'Solicitado'");
  ve("regresó", (await pedido(x.id)).estado === "solicitado"); await cuadra("regresar");
  v.avisos.length = 0; await tocar(v, "Cancelar pedido");
  ve("vendedora cancela y ve el dinero cobrado", (await pedido(x.id)).estado === "cancelado" && v.avisos.join().includes("30.00"), v.avisos.join());
  ve("muestra saldo a favor", (await texto(v)).includes("Saldo a favor")); await foto(v, "4-cancelado"); await cuadra("cancelar");

  // 3. Editar viaje alistado: subir cantidad y agregar
  await B.limpiar();
  x = await B.confirmado([L("N1", "S", 1), L("G1", "S", 1, 40, { gamarra_modo: "directo" })]); await B.alistarTodo(x.v);
  await ir(v, `/pedidos/${x.id}`); await tocar(v, "Editar"); await foto(v, "5-editar-viaje");
  ve("editar viaje deja elegir Gamarra/Sede", await hay(v, "Sede (almacén)"));
  v.avisos.length = 0; await tocar(v, "+", 1); await tocar(v, "Guardar cambios");
  ve("avisa que vuelve a Programado", v.avisos.join().includes("Programado"), v.avisos.join() + " / " + (await texto(v)).slice(-300));
  ve("subió a 2", (await q("select cantidad c from detalles_pedido where viaje_id=$1 and producto_id=$2", [x.v, B.C.p.N1]))[0].c == 2);
  await cuadra("editar viaje");

  // 4. Cancelar el único viaje
  await ir(v, `/pedidos/${x.id}`); await tocar(v, "Cancelar"); await foto(v, "6-cancelar-viaje");
  ve("dice que cancela el pedido entero", (await texto(v)).includes("Es el único viaje"));
  await tocar(v, "Sí, cancelar"); ve("cancelado", (await pedido(x.id)).estado === "cancelado"); await cuadra("cancelar viaje");

  // 5. Entregado: recojo con Gamarra sin QR y cierre por almacén
  await B.limpiar();
  x = await B.entregado([L("N1", "S", 2), L("G1", "M", 1, 40, { gamarra_modo: "directo" })]);
  await ir(v, `/pedidos/${x.id}`); await foto(v, "7-entregado");
  ve("entregado no ofrece cancelar pedido", !(await hay(v, "Cancelar pedido")));
  const ls = await B.lineasDe(x.v);
  const r = await B.recojo(x.id, ls.map((l) => ({ detalle_id: l.id, cantidad: 1 })));
  ve("crear recojo", r.s === 201, r.error);
  const rv = (await q("select id from viajes where tipo='recojo'"))[0].id;
  await ir(v, `/pedidos/${x.id}`); await tocar(v, "Editar"); await tocar(v, "+", -1); await foto(v, "8-editar-recojo");
  await tocar(v, "Guardar cambios"); await cuadra("editar recojo");
  await ir(a, `/almacen/${rv}`); await foto(a, "9-recojo-almacen");
  for (let i = 0; i < 3 && (await hay(a, "Recoger")); i++) await tocar(a, "Recoger", 0);
  await tocar(a, "Confirmar que llegó"); await foto(a, "10-recojo-cerrado");
  ve("recojo terminado", (await q("select estado e from viajes where id=$1", [rv]))[0].e === "terminado"); await cuadra("recojo");

  // 6. Nuevo viaje de entrega con Gamarra
  await ir(v, `/pedidos/${x.id}`); await tocar(v, "+ Nuevo viaje de entrega");
  await v.type('input[placeholder^="Escribe para buscar"]', "G1"); await espera(600); await foto(v, "11-nuevo-viaje");
  await v.evaluate(() => { const o = [...document.querySelectorAll("button,li,div")].filter((e) => e.children.length < 4 && /Gamarra uno/.test(e.innerText)).at(-1); (o.closest("button") ?? o).dispatchEvent(new MouseEvent("mousedown", { bubbles: true })); (o.closest("button") ?? o).click(); });
  await espera(1500);
  const sel = await v.evaluateHandle(() => [...document.querySelectorAll("select")].find((s) => [...s.options].some((o) => /sin límite/.test(o.text))));
  await sel.select(B.C.t.S); await espera(500); await foto(v, "12-nuevo-viaje-origen");
  await tocar(v, "Sede (almacén)");
  await v.evaluate(() => [...document.querySelectorAll("button")].find((b) => /Añadir este producto/.test(b.innerText)).click()); await espera(500);
  await tocar(v, "Crear viaje");
  ve("viaje nuevo guarda 'desde sede'", (await q("select count(*)::int n from detalles_pedido where gamarra_modo='alistar'"))[0].n === 1, (await texto(v)).slice(-200)); await cuadra("nuevo viaje");

  // 7. Flujo principal por pantalla: producto + stock → pedido → confirmar → alistar → enviar → entregar
  await B.limpiar();
  await q("delete from productos where imei='QA9'");
  const np = await B.C.admin.post("/api/productos", { imei: "QA9", nombre: "Producto recien creado", tipo_talla: "A", precio_referencial: 80 });
  ve("registrar producto", np.s === 201 || np.s === 200, np.error);
  const nid = (await q("select id from productos where imei='QA9'"))[0].id;
  const tanda = await B.C.alma.post("/api/tandas", { items: [{ producto_id: nid, talla_id: B.C.t.S, cantidad: 2 }] });
  ve("ingresar 2 unidades por tanda", tanda.s < 300 && (await q("select count(*)::int n from productos_unicos where producto_id=$1", [nid]))[0].n === 2, tanda.error);
  const marcar = (p, re) => p.evaluate((re) => { const b = [...document.querySelectorAll("button")].find((x) => new RegExp(re).test(x.innerText) && !x.disabled); if (!b) return false; b.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true })); b.click(); return true; }, re);
  const quieto = async (p) => { await espera(400); await p.waitForNetworkIdle({ idleTime: 500, timeout: 30000 }).catch(() => {}); };
  await ir(v, "/pedidos/nuevo");
  await v.type('input[placeholder^="Escribe el número"]', "999000111"); await quieto(v);
  ve("elegir cliente", await marcar(v, "Seleccionar"));
  await v.evaluate((f) => { const i = document.querySelector('input[type="date"]'); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, f); i.dispatchEvent(new Event("input", { bubbles: true })); i.dispatchEvent(new Event("change", { bubbles: true })); }, B.MANANA);
  await v.type('input[placeholder^="Escribe para buscar"]', "QA9"); await espera(400);
  ve("elegir producto", await marcar(v, "Producto recien creado")); await quieto(v);
  const st = await v.evaluateHandle(() => [...document.querySelectorAll("select")].find((s) => [...s.options].some((o) => /disp\./.test(o.text))));
  await st.select(B.C.t.S); await foto(v, "14-nuevo-pedido");
  await marcar(v, "Añadir este producto"); await espera(400);
  await tocar(v, "Guardar Pedido"); await quieto(v); await foto(v, "15-pedido-creado");
  const [np1] = await q("select * from pedidos");
  ve("pedido registrado en Solicitado", np1?.estado === "solicitado", (await texto(v)).slice(-300));
  await tocar(v, "Confirmar pedido"); ve("confirmado", (await pedido(np1.id)).estado === "confirmado");
  await cuadra("registrar y confirmar");
  const nv = (await B.viajesDe(np1.id))[0].id;
  await ir(a, "/almacen"); await foto(a, "16-almacen"); ve("almacén ve el viaje", (await texto(a)).includes((await B.viajesDe(np1.id))[0].codigo));
  await ir(a, `/almacen/${nv}`); await marcar(a, "Escribir"); await quieto(a); await foto(a, "17-buscar-unidad");
  ve("elige la unidad", await marcar(a, "QA9")); await espera(300);
  await tocar(a, "Alistar"); await foto(a, "18-alistado");
  ve("alistado", (await pedido(np1.id)).estado === "alistado"); await cuadra("alistar");
  await tocar(a, "Enviar"); ve("enviado", (await pedido(np1.id)).estado === "enviado"); await cuadra("enviar"); await foto(a, "19-enviado");
  await tocar(a, "Marcar entregado"); ve("entregado", (await pedido(np1.id)).estado === "entregado"); await cuadra("entregar");

  // 8. Recordatorios: viaje modificado tras alistar y devolución sin registrar
  await B.limpiar();
  x = await B.confirmado([L("N1", "S", 2)]); await B.C.alma.post(`/api/viajes/${x.v}/alistar`, { codigo_qr: "00000001" });
  await B.C.vende.patch(`/api/viajes/${x.v}`, { lineas: [L("N1", "S", 2), L("N2", "S")], confirmado: true });
  await ir(a, `/almacen/${x.v}`); ve("almacén ve que se modificó", /se modificó después/.test(await texto(a))); await foto(a, "20-modificado");
  const w = await B.entregado([L("N1", "M", 2)]); await B.recojo(w.id, [{ detalle_id: (await B.lineasDe(w.v))[0].id, cantidad: 1 }]);
  await q("update viajes set fecha='2026-01-01' where tipo='recojo'");
  await ir(v, `/pedidos/${w.id}`); ve("la vendedora ve la devolución sin registrar", /Falta registrar la devolución de 1 prenda/.test(await texto(v))); await v.screenshot({ path: path.join(CAP, "21-sin-registrar.png"), fullPage: true });
  await ir(a, "/almacen"); ve("almacén ve la devolución sin registrar", /Hay 1 devolución que falta registrar/.test(await texto(a))); await foto(a, "22-almacen-alertas");
  await cuadra("recordatorios");

  // 9. Directo desde Gamarra: envía ventas desde el pedido
  await B.limpiar();
  x = await B.confirmado([L("G1", "M", 1, 40, { gamarra_modo: "directo" })]);
  await ir(a, `/almacen/${x.v}`); ve("almacén no puede enviar lo directo", !(await hay(a, "Enviar")) && !(await hay(a, "Alistar")) && /No hay nada que alistar/.test(await texto(a))); await foto(a, "23-almacen-directo");
  await ir(v, `/pedidos/${x.id}`); ve("ventas ve Enviar", await hay(v, "Enviar")); await v.screenshot({ path: path.join(CAP, "24-pedido-directo.png"), fullPage: true });
  await tocar(v, "Enviar"); ve("ventas envió", (await pedido(x.id)).estado === "enviado", await texto(v));
  await tocar(v, "Marcar entregado"); ve("ventas entregó", (await pedido(x.id)).estado === "entregado"); await cuadra("directo");
  x = await B.confirmado([L("G1", "M", 1, 40, { gamarra_modo: "directo" }), L("N1", "S")]); await B.alistarTodo(x.v);
  await ir(v, `/pedidos/${x.id}`); ve("mezclado: ventas no ve Enviar", !(await hay(v, "Enviar")));
  await ir(a, `/almacen/${x.v}`); ve("mezclado: almacén ve Enviar", await hay(a, "Enviar"));

  // 10. Lista
  await ir(v, "/pedidos"); await foto(v, "13-lista");
} catch (e) { ve("la prueba terminó", false, e.stack); }
await nav.close(); await B.db.end();
console.log(fallas ? `${fallas} con fallas` : "Pantallas: todo bien");
process.exit(fallas ? 1 : 0);

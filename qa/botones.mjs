// Abre las pantallas en cada tipo de situación encontrada por qa/mapa.mjs y compara:
//  - lo que se LEE (total, deuda, estado) con la base, y
//  - los BOTONES que ofrece con lo que el servidor de verdad permite.
// Uso: node qa/mapa.mjs && node qa/botones.mjs
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import * as B from "./base.mjs";
const DIR = path.join(process.env.LOCALAPPDATA, "persys-qa"), CAP = path.join(DIR, "capturas", "situaciones");
fs.rmSync(CAP, { recursive: true, force: true }); fs.mkdirSync(CAP, { recursive: true });
const puppeteer = createRequire(path.join(DIR, "package.json"))("puppeteer-core");
const { q } = B, APP = "http://localhost:3100";
await B.preparar();
const filas = JSON.parse(fs.readFileSync(path.join(DIR, "mapa.json"))), sit = JSON.parse(fs.readFileSync(path.join(DIR, "situaciones.json")));
const TABLAS = Object.keys(Object.values(sit)[0].foto);
async function volverA(f) {
  await q("begin"); await q("set local session_replication_role = replica");
  await q(`truncate ${TABLAS.join(",")}, historial_pedidos, historial_producto_unicos, auditoria cascade`);
  for (const t of TABLAS) await q(`insert into ${t} select * from json_populate_recordset(null::${t}, $1::json)`, [f[t]]);
  await q("commit");
}
const nav = await puppeteer.launch({ executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, defaultViewport: { width: 1300, height: 1100 } });
async function entrar(dni, password) {
  const p = await (await nav.createBrowserContext()).newPage(); p.errores = []; p.on("pageerror", (e) => p.errores.push(e.message));
  await p.goto(APP + "/login", { waitUntil: "networkidle2" });
  await p.evaluate((b) => fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }), { dni, password });
  return p;
}
const abrir = async (p, url) => { await p.goto(APP + url, { waitUntil: "networkidle2", timeout: 60000 }); await p.waitForFunction(() => !document.querySelector(".animate-spin"), { timeout: 30000 }).catch(() => {}); return p.evaluate(() => ({ texto: document.body.innerText, botones: [...document.querySelectorAll("button")].filter((b) => !b.disabled && b.offsetParent).map((b) => b.innerText.trim()) })); };
const vende = await entrar("11111111", "qa"), jefe = await entrar("00000000", "admin123"), alma = await entrar("22222222", "qa");
// botón (texto) → acción del mapa
const PEDIDO = [["Confirmar pedido", /^confirmar$/], ["Regresar a 'Solicitado'", /^regresar a solicitado/], ["Editar productos", /^editar pedido/], ["+ Nuevo viaje de entrega", /^crear viaje/], ["+ Viaje de regreso", /^crear (devolución|cambio)/], ["Editar", /^(editar (viaje|devolución)|cambiar fecha)/], ["Cancelar", /^cancelar viaje/], ["Marcar entregado", /^marcar terminado(?!.*devolución)/]];
const ALMACEN = [["Enviar", /^marcar enviado/], ["Marcar entregado", /^marcar terminado(?!.*devolución)/]];
const FIN = Date.now() + Number(process.env.QA_MIN ?? 10) * 60000; let mal = 0, n = 0; const falla = (s, m) => { mal++; console.log(`✗ [${s}] ${m}`); };
for (const [nombre, x] of Object.entries(sit)) {
  if (Date.now() > FIN) { console.log("(se acabó el tiempo)"); break; }
  await volverA(x.foto); n++;
  const mias = filas.filter((f) => f.detalle === x.firma); const puede = (re) => mias.some((f) => re.test(f.accion) && ((f.s < 300 && (f.queda || /fecha/.test(f.accion))) || /No puedes devolver/.test(f.error ?? "")));
  const [p] = await q("select * from pedidos"); const vs = await q("select * from viajes where estado<>'cancelado'");
  const pagado = Number((await q("select coalesce(sum(monto),0) s from pagos where estado='pagado'"))[0].s);
  for (const [quien, pag] of [["vendedora", vende], ["admin", jefe]]) {
    const v = await abrir(pag, `/pedidos/${p.id}`);
    for (const [b, re] of [...PEDIDO, ["Cancelar pedido", quien === "admin" ? /^cancelar pedido \(admin/ : /^cancelar pedido \(vend/]]) {
      if (b === "Editar" && !vs.length) continue; // ahí "Editar" es el de los datos del pedido
      const hay = v.botones.includes(b), si = puede(re);
      if (hay && !si) falla(nombre, `${quien}: ofrece "${b}" pero el sistema lo rechaza: ${mias.find((f) => re.test(f.accion))?.error ?? "no aplica"}`);
      if (!hay && si) falla(nombre, `${quien}: se puede "${b}" pero la pantalla no lo ofrece`);
    }
    // "Enviar" en el pedido: solo si todo el viaje sale directo desde Gamarra (si no, lo envía almacén).
    const directos = (await q("select count(*)::int n from viajes v join (select viaje_id, bool_and(coalesce(gamarra_modo,'')='directo') d from detalles_pedido where estado='activo' group by 1) l on l.viaje_id=v.id where v.tipo='entrega' and v.estado in ('programado','alistado') and l.d"))[0].n > 0;
    const debeEnviar = directos && puede(/^ventas marca enviado/);
    if (v.botones.includes("Enviar") !== debeEnviar) falla(nombre, `${quien}: ${debeEnviar ? "debería ofrecer" : "no debería ofrecer"} "Enviar" en el pedido`);
    if (!v.texto.includes(`S/ ${Number(p.monto_total).toFixed(2)}`)) falla(nombre, `${quien}: no se lee el total S/ ${p.monto_total}`);
    const dif = (p.estado === "cancelado" ? 0 : Number(p.monto_total)) - pagado;
    if (dif > 0.001 && !v.texto.includes(`S/ ${dif.toFixed(2)}`)) falla(nombre, `${quien}: no se lee la deuda S/ ${dif.toFixed(2)}`);
    if (dif < -0.001 && !/a favor/i.test(v.texto)) falla(nombre, `${quien}: no avisa saldo a favor`);
    if (quien === "vendedora") await pag.screenshot({ path: path.join(CAP, `${String(n).padStart(3, "0")}-pedido.png`), fullPage: true });
  }
  for (const vj of vs) {
    const v = await abrir(alma, `/almacen/${vj.id}`); if (/no encontrado/i.test(v.texto)) continue; // solo Gamarra: no pasa por almacén
    if (vj.tipo === "entrega" && vs.filter((w) => w.tipo === "entrega").length === 1) for (const [b, re] of ALMACEN) {
      const hay = v.botones.includes(b), si = puede(re);
      if (hay && !si) falla(nombre, `almacén: ofrece "${b}" pero se rechaza: ${mias.find((f) => re.test(f.accion))?.error}`);
      if (!hay && si) falla(nombre, `almacén: se puede "${b}" pero la pantalla no lo ofrece`);
    }
    await alma.screenshot({ path: path.join(CAP, `${String(n).padStart(3, "0")}-almacen-${vj.tipo}.png`), fullPage: true });
  }
  console.log(`${String(n).padStart(3, "0")} ${nombre}`);
}
for (const p of [vende, jefe, alma]) for (const e of new Set(p.errores)) falla("página", e);
console.log(`\n${n} tipos de situación revisados en pantalla, ${mal} diferencias`);
await nav.close(); await B.db.end();
process.exitCode = mal ? 1 : 0;

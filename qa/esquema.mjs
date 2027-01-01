// ¿La base REAL ya tiene todo lo que el código espera? SOLO LECTURA: pide una fila por tabla y
// no muestra datos. Compara tablas, columnas y valores de enum de la base local de QA (creada
// con supabase/*.sql) contra la real. Correr antes de publicar si hubo una migración nueva.
// Uso: node qa/esquema.mjs   (con qa/entorno.mjs levantado)
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
const { Client } = createRequire(path.join(process.env.LOCALAPPDATA, "persys-qa", "package.json"))("pg");

const env = Object.fromEntries(
  fs.readFileSync(path.resolve(import.meta.dirname, "..", ".env.local"), "utf8").split(/\r?\n/)
    .map((l) => l.match(/^([A-Z_0-9]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2].replace(/^["']|["']$/g, "")])
);
const real = createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY);
const local = new Client({ host: "127.0.0.1", port: 55432, user: "postgres", password: "qa", database: "postgres" });
await local.connect();
const q = async (s) => (await local.query(s)).rows;

let mal = 0;
const falta = (m) => { mal++; console.log("✗ " + m); };
const columnas = await q("select table_name t, column_name c, udt_name u, data_type d from information_schema.columns where table_schema='public' order by 1, ordinal_position");
const tablas = [...new Set(columnas.map((x) => x.t))];
for (const t of tablas) {
  const cols = columnas.filter((x) => x.t === t);
  const { error } = await real.from(t).select(cols.map((x) => x.c).join(",")).limit(1);
  if (error) falta(`${t}: ${error.message}`);
}
// Un valor de enum que no existe hace fallar el filtro, así se comprueba sin escribir.
const valores = await q("select t.typname u, e.enumlabel v from pg_type t join pg_enum e on e.enumtypid=t.oid");
const vistos = new Set();
for (const c of columnas.filter((x) => x.d === "USER-DEFINED")) {
  if (vistos.has(c.u)) continue;
  vistos.add(c.u);
  for (const { v } of valores.filter((x) => x.u === c.u)) {
    const { error } = await real.from(c.t).select(c.c).eq(c.c, v).limit(1);
    if (error) falta(`enum ${c.u} "${v}": ${error.message}`);
  }
}
console.log(`${tablas.length} tablas y ${vistos.size} enums comparados, ${mal} diferencias`);
await local.end();
process.exitCode = mal ? 1 : 0;

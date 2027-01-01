// Entorno de QA AISLADO: Postgres + PostgREST locales con el esquema de supabase/*.sql y la
// app Next apuntando ahí. NUNCA usa la base real. Ver qa/README.md.
//   node qa/entorno.mjs          -> levanta todo (Ctrl+C para apagar)
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const RAIZ = path.resolve(import.meta.dirname, "..");
const BIN = path.join(process.env.LOCALAPPDATA, "persys-qa");
const req = createRequire(path.join(BIN, "package.json"));
const EmbeddedPostgres = (await import("file:///" + req.resolve("embedded-postgres").replaceAll("\\", "/"))).default;
export const P = { pg: 55432, pgrst: 55433, api: 55434, app: 3100 };

// Sin QA_DEV se prueba lo COMPILADO: con una compilación vieja se probaría código viejo.
if (process.env.QA_DEV !== "1") {
  const id = path.join(RAIZ, ".next", "BUILD_ID");
  const compilado = fs.existsSync(id) ? fs.statSync(id).mtimeMs : 0;
  const nuevo = fs.readdirSync(path.join(RAIZ, "src"), { recursive: true }).find((f) => {
    const s = fs.statSync(path.join(RAIZ, "src", f));
    return s.isFile() && s.mtimeMs > compilado;
  });
  if (nuevo) { console.error(`La compilación es anterior a src/${nuevo}. Corre antes: npx next build`); process.exit(1); }
}

const datos = path.join(BIN, "datos");
fs.rmSync(datos, { recursive: true, force: true });
const pg = new EmbeddedPostgres({
  databaseDir: datos, user: "postgres", password: "qa", port: P.pg, persistent: false,
  initdbFlags: ["--encoding=UTF8", "--locale=C"], onLog: () => {}, onError: () => {},
});
await pg.initialise();
await pg.start();
const c = pg.getPgClient();
await c.connect();
await c.query("create role anon nologin; create role authenticated nologin; create role service_role nologin; create function uuid_generate_v4() returns uuid language sql as $$ select gen_random_uuid() $$;");
const omitir = /^(01_|07_|20_)/; // reset, renombre ya incluido en 02 e importación de stock real
for (const f of fs.readdirSync(path.join(RAIZ, "supabase")).filter((x) => x.endsWith(".sql") && !omitir.test(x)).sort()) {
  const sql = fs.readFileSync(path.join(RAIZ, "supabase", f), "utf8");
  try {
    await c.query(sql);
  } catch (e) {
    // "unsafe use of new enum value": los ALTER TYPE deben confirmarse antes del resto.
    await c.query("rollback").catch(() => {});
    const alters = sql.match(/^\s*alter type[^;]+;/gim) ?? [];
    for (const a of alters) await c.query(a).catch(() => {});
    try {
      await c.query(sql.replace(/^\s*alter type[^;]+;/gim, ""));
    } catch (e2) {
      await c.query("rollback").catch(() => {});
      console.log(`AVISO esquema ${f}: ${e.message} / ${e2.message}`);
    }
  }
}
await c.query("grant usage on schema public to anon; grant all on all tables in schema public to anon; grant all on all sequences in schema public to anon; grant execute on all functions in schema public to anon;");

const conf = path.join(BIN, "pgrst.conf");
fs.writeFileSync(conf, `db-uri = "postgres://postgres:qa@127.0.0.1:${P.pg}/postgres"\ndb-schemas = "public"\ndb-anon-role = "anon"\nserver-host = "127.0.0.1"\nserver-port = ${P.pgrst}\ndb-max-rows = 1000\n`);
const pgrst = spawn(path.join(BIN, "pgrst", "postgrest.exe"), [conf], {
  stdio: ["ignore", "ignore", "ignore"],
  cwd: path.join(BIN, "pgrst"), // junto al .exe van libpq.dll y compañía
});
pgrst.on("exit", (x) => console.log("postgrest salió:", x));

// supabase-js llama a <url>/rest/v1/*: se quita el prefijo y la autorización (clave ficticia).
http.createServer((q, r) => {
  const h = { ...q.headers };
  delete h.authorization; delete h.apikey; delete h.host;
  const p = http.request({ host: "127.0.0.1", port: P.pgrst, method: q.method, path: q.url.replace(/^\/rest\/v1/, ""), headers: h }, (s) => {
    r.writeHead(s.statusCode, s.headers); s.pipe(r);
  });
  p.on("error", (e) => { r.writeHead(502); r.end(String(e)); });
  q.pipe(p);
}).listen(P.api, "127.0.0.1");

// Usa la versión compilada (`npx next build` antes): liviana y sin recompilar a cada rato.
// Con QA_DEV=1 corre en modo desarrollo; ahí se borra la caché de Turbopack, que queda corrupta
// (rutas 404) si un arranque anterior se cortó.
const dev = process.env.QA_DEV === "1";
if (dev) fs.rmSync(path.join(RAIZ, ".next", "dev"), { recursive: true, force: true });
const app = spawn(process.execPath, [path.join(RAIZ, "node_modules/next/dist/bin/next"), dev ? "dev" : "start", "-p", String(P.app)], {
  cwd: RAIZ, stdio: "inherit",
  env: {
    ...process.env, QA: "1", SUPABASE_URL: `http://127.0.0.1:${P.api}`, SUPABASE_ANON_KEY: "qa", AUTH_SECRET: "qa-secreto",
    GOOGLE_DRIVE_CLIENT_ID: "", GOOGLE_DRIVE_CLIENT_SECRET: "", GOOGLE_DRIVE_REFRESH_TOKEN: "", DRIVE_COMPROBANTES_FOLDER_ID: "",
  },
});
console.log("QA listo: http://localhost:" + P.app);
const fin = async () => {
  try { execFileSync("taskkill", ["/pid", String(app.pid), "/T", "/F"], { stdio: "ignore" }); } catch {}
  pgrst.kill();
  await c.end().catch(() => {});
  await pg.stop().catch(() => {});
  process.exit(0);
};
process.on("SIGINT", fin); process.on("SIGTERM", fin);

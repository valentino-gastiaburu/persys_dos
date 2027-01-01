# Pruebas QA de Persys: guía completa

Para cualquier persona o IA que cambie este proyecto, aunque no tenga contexto previo.
Si es tu primera vez, lee las secciones 1 a 5 antes de tocar código.

**Qué se busca:** que pedido, viajes, pagos, stock y pantallas digan siempre lo mismo, pase lo que pase.
Un pedido se edita, se alista a medias, se envía, se devuelve, se cancela, y cada paso lo hace una persona
distinta. Casi todos los errores graves que tuvo la app fueron de este tipo: una acción funcionaba, pero dejaba
otra parte desactualizada.

## 1. Reglas que no se negocian

1. **Nunca se prueba contra la base real.** `.env.local` apunta a producción y no hay RLS: cualquier escritura es
   real. Las pruebas solo corren con `qa/entorno.mjs`, que crea una base local vacía. La única excepción es
   `qa/esquema.mjs`, que solo lee.
2. **Una prueba que falla no se apaga.** No se borra, no se afloja una regla y no se cambia lo esperado para que
   pase, salvo que la regla de negocio haya cambiado de verdad (sección 7).
3. **Las reglas de negocio las decide el usuario.** Están en `DOCUMENTO_FUNCIONAL.md` (sobre todo §4 y §7). Si no está
   escrito qué debe pasar, se pregunta; no se inventa.
4. **Se reporta lo que pasó.** Si algo falló, no se corrió o no se puede probar, se dice.
5. **Un proceso a la vez y corridas cortas.** La compu del usuario se calienta. Cada caso vacía la base, así que dos
   pruebas a la vez se pisan. Al terminar se apaga el entorno.
6. **Probar no autoriza a publicar.** Commit y push solo cuando el usuario lo pide.

## 2. Cuándo correr qué

| Qué cambió | Qué correr |
|---|---|
| Solo documentación | Nada |
| Solo textos o estilos | `npx tsc --noEmit`, build, `pantallas.mjs` y mirar las capturas |
| Una pantalla: botones, avisos, qué ve cada rol | Lo anterior + `mapa.mjs` corto + `botones.mjs` |
| API o `src/lib` de pedidos, viajes, pagos, stock, alistado, regresos, Gamarra, escáner o cargos | `escenarios.mjs` **completo** + `pantallas.mjs` |
| Un estado, un tipo de viaje, una acción o una regla nueva | Todo: `escenarios`, `mapa`, `botones`, `pantallas`, **y casos nuevos** (sección 6) |
| Una migración SQL | Todo lo que toque + `esquema.mjs` antes de publicar |
| Actualizar Next, React o supabase-js | `escenarios.mjs` completo + `pantallas.mjs` |
| Algo que estas pruebas no cubren (sección 8) | Prueba aparte, y decir que fue aparte |

Mientras se programa basta con un filtro (`node qa/escenarios.mjs c2,g`). **Antes de publicar se corre completo**: un
cambio en viajes suele romper pagos o stock.

## 3. Cómo correrlas

```bash
# 1. Revisar tipos y compilar. Siempre: se prueba lo compilado, no el código fuente.
npx tsc --noEmit
npx next build

# 2. Levantar el entorno y dejarlo abierto (en segundo plano o en otra terminal).
node qa/entorno.mjs
#    Está listo cuando responde http://localhost:3100/login

# 3. En otra terminal, UNO a la vez:
node qa/escenarios.mjs              # todos los casos, 2 a 4 min
node qa/escenarios.mjs c2,g         # solo los que empiezan con C2 o con G
QA_AZAR=4 node qa/escenarios.mjs    # menos secuencias al azar (por defecto 12)
node qa/pantallas.mjs               # flujos en Chrome, 1 a 2 min
QA_MIN=3 node qa/mapa.mjs           # explora situación × acción durante 3 min (por defecto 15)
QA_MIN=3 node qa/botones.mjs        # después de mapa.mjs: botones contra servidor (por defecto 10)
node qa/esquema.mjs                 # solo lectura: ¿la base real tiene lo que el código espera?

# 4. Apagar el entorno (Ctrl+C o detener la tarea).
```

- Los ejemplos son para Git Bash. En PowerShell: `$env:QA_MIN=3; node qa/mapa.mjs`.
- Todos terminan con código 0 si está bien y 1 si hubo fallas. Ojo: al filtrar la salida con `| grep`, el código
  que se ve es el de `grep`. Lee siempre la línea final.
- **Si cambias código en `src/`:** apagar, compilar y levantar otra vez. `entorno.mjs` se niega a arrancar con una
  compilación vieja. Cambiar solo archivos de `qa/` no requiere compilar.
- `QA_DEV=1 node qa/entorno.mjs` corre sin compilar. Sirve para depurar; es más pesado y no reemplaza la corrida final.
- Si al arrancar sale `AVISO esquema …`, una migración no se pudo aplicar: resuélvelo antes de creer en los resultados.

Usuarios locales: admin `00000000` / `admin123`, vendedora `11111111` / `qa`, almacén `22222222` / `qa`. Los dos
últimos se crean al correr cualquier prueba.

## 4. Qué hace cada archivo

| Archivo | Para qué |
|---|---|
| `entorno.mjs` | Levanta Postgres (55432), PostgREST (55433), un intermediario (55434) y la app (3100). Arma la base con `supabase/*.sql`: **una migración nueva entra sola**. Deja vacías las claves de Google Drive. |
| `base.mjs` | Datos de ejemplo, sesiones por rol, atajos (`crear`, `confirmado`, `alistarTodo`, `entregado`…) y **`revisar()`**, las reglas que siempre deben cumplirse. |
| `escenarios.mjs` | Casos escritos a mano, con resultado esperado. Llama a la API como cada rol y ejecuta `revisar()` tras **cada paso**. Al final, secuencias al azar. |
| `mapa.mjs` | Desde cada situación prueba **todas** las acciones y sigue desde cada situación nueva. Encuentra combinaciones en las que nadie pensó. |
| `botones.mjs` | Abre en Chrome cada tipo de situación que halló el mapa y compara los botones visibles con lo que el servidor acepta. |
| `pantallas.mjs` | Flujos completos con clics reales y capturas. |
| `esquema.mjs` | Compara tablas, columnas y enums de la base local con la real. Solo lectura. |

El mapa casi nunca recorre todo: al final dice cuántas situaciones quedaron sin explorar. Con 3 minutos cubre las etapas
principales; tras un cambio grande, ofrécele al usuario una corrida más larga.

Por qué hacen falta todos: `escenarios` comprueba lo que ya sabemos, `mapa` busca lo que no sabemos, `botones`
comprueba que la pantalla no ofrezca algo imposible ni esconda algo permitido, y `pantallas` que una persona pueda
usarlo. Que pase uno no reemplaza a los otros.

Datos de ejemplo (`limpiar()` los repone antes de cada caso):

| Producto | Stock inicial | QR |
|---|---|---|
| N1 talla S / talla M (normal) | 3 / 2 | `00000001`–`00000003` / `00000004`–`00000005` |
| N2 talla S (normal) | 2 | `00000006`–`00000007` |
| G1 talla S (Gamarra) | 1 en la sede | `00000008` |
| G1 otras tallas (Gamarra) | 0: solo sale directo | ninguno |

Hay poco stock a propósito, para llegar rápido al límite. **Si cambias estas cantidades se rompen muchos casos**: para
algo distinto, agrega otro producto.

Capturas y resultados quedan en `%LOCALAPPDATA%\persys-qa\` (`capturas\`, `mapa.json`, `situaciones.json`).

## 5. Qué debe cumplirse siempre (`revisar()`)

- **Dinero:** subtotal = cantidad × precio. Total del viaje = líneas + envío. Total del pedido = suma de sus entregas.
  Sin deuda no hay cobro pendiente. El saldo a favor se avisa, también en un pedido cancelado que tenía pagos.
- **Estados:** el del pedido se deduce de sus viajes. Un cancelado no tiene viajes vivos ni cobros pendientes. Un viaje
  está `alistado` solo si no falta nada, y no se queda en `programado` si ya está todo.
- **Unidades:** cada prenda está en un solo lugar. Libre significa que no está en ningún viaje; apartada, en uno solo.
- **Kardex:** entradas − salidas = prendas que hay físicamente en la sede.
- **Devoluciones:** lo que salió = lo que tiene la clienta + lo que está en regresos.
- **Stock de ventas:** nunca negativo.
- **Pantallas:** el pedido y el viaje muestran las mismas prendas y totales. Coinciden las listas de pedidos, almacén,
  pagos, productos únicos y cargos.

Si agregas un dato que aparece en dos lugares, agrega aquí la regla que los compara. Es lo que más rinde, porque
desde ese momento la revisan todos los casos, el azar y el mapa.

## 6. Cuándo y cómo agregar pruebas

### Cuándo

- **Error corregido:** siempre, un caso que lo reproduzca. Escríbelo primero, mira que falle y luego corrige.
- **Regla nueva del usuario:** un caso de lo que se permite, uno de lo que se bloquea y uno por cada rol afectado.
- **Aviso o bloqueo nuevo:** que salga cuando toca **y que no salga cuando no toca**.
- **Acción nueva:** en `escenarios.mjs`, en `acciones()` de `mapa.mjs` y, si tiene botón, en `botones.mjs`.
- **Estado o columna nueva:** en `revisar()`; y en `leer()` y `etiqueta()` de `mapa.mjs` si distingue situaciones (si
  no, el mapa creerá que dos situaciones distintas son la misma).
- **Botón que depende de una situación:** confirma que `botones.mjs` de verdad pasa por ella (los nombres salen en su
  lista). El mapa guarda **un ejemplo por cada `etiqueta()`**: si la etiqueta no distingue tu caso, todo sale bien sin
  haberlo mirado. Ya pasó con los viajes directos de Gamarra.
- **Tabla nueva que cambia con los pedidos:** en `limpiar()` de `base.mjs` y en `TABLAS` de `mapa.mjs`.
- **Botón cuyo texto cambió:** buscar el texto en `pantallas.mjs` y `botones.mjs`, que lo usan tal cual.

### Qué preguntarse para encontrar los casos

Recorre esta lista con cada cambio. No hace falta un caso por pregunta, pero sí una respuesta para todas:

1. **Etapa:** ¿qué pasa en solicitado, programado, alistado a medias, alistado, enviado, entregado, devuelto y
   cancelado?
2. **Persona:** ¿qué puede vendedora, agendadora, almacén, controller y admin? ¿Lo bloquea el **servidor**, o solo se
   esconde el botón?
3. **Producto:** ¿normal, Gamarra directo, Gamarra desde la sede, Gamarra sin decidir, mezclado? ¿Con entalle?
4. **Cantidad:** ¿subir, bajar, quitar uno, quitar el último, pedir más de lo que hay?
5. **Dinero:** ¿sin pagar, pagado en parte, pagado, con saldo a favor?
6. **Varios viajes:** ¿otra entrega, un regreso a medias, dos regresos del mismo producto?
7. **Deshacer y repetir:** ¿cancelar, regresar a Solicitado y volver a confirmar? ¿Se duplica algo?
8. **Al mismo tiempo:** ¿doble clic? ¿Dos personas sobre la misma prenda?
9. **Datos antiguos:** ¿pedidos creados antes del cambio, con el dato nuevo vacío? En producción **siempre** hay.
   Se simulan con un `update` en la base local (ejemplo: G9).
10. **Dónde más se ve:** ¿pedido, viaje, listas, cargos, escáner, productos únicos, pagos, reporte?
11. **Si se niega:** ¿explica por qué y qué hacer? ¿Dejó todo intacto?

### Cómo se escribe un caso

```js
// La letra es el grupo: A solicitado · B confirmar, regresar, pagos · C editar viaje · D alistar, enviar
// E cancelar · F regresos · G Gamarra · H azar · I avisos y alertas. Usa el siguiente número libre.
esc("C10 qué se prueba, dicho como regla de negocio", async () => {
  const x = await B.confirmado([L("N1", "S", 2)]);                     // x.id = pedido, x.v = viaje
  await B.alistarTodo(x.v);
  await no("almacén no edita", patchV(x.v, { lineas: [] }, C.alma)({})); // debe negarse
  await avisa("bajar a 1", patchV(x.v, { lineas: [L("N1", "S", 1)] }), "sacar de este viaje"); // avisa, no cambia nada, y al confirmar lo hace
  await estado(x.id, "confirmado");                                    // estado final exacto
});
```

- `ok`, `no` y `avisa` ya ejecutan `revisar()`. Si haces algo sin ellos, llama a `cuadre("paso")`.
- `no` solo acepta errores 4xx: un 500 cuenta como falla, aunque "no haya dejado".
- Comprueba también el **resultado** (`estado`, `igual`), no solo que respondió bien.
- Usa el rol correcto: `C.vende`, `C.alma`, `C.admin`. Atención: `B.estadoViaje` usa **admin** si no le pasas otro, y
  así no se prueban permisos.
- **Comprueba que la prueba sirve:** debe fallar sin tu cambio. Una prueba que nunca falló no demuestra nada.

En `pantallas.mjs`: `ir` abre, `tocar` hace clic por el texto del botón, `hay` dice si el botón está activo, `ve`
comprueba, `foto` guarda la captura y `cuadra` ejecuta `revisar()`. Los mensajes de confirmación quedan en `v.avisos`.
**Las capturas hay que mirarlas**: ninguna prueba detecta un texto cortado, confuso o feo.

## 7. Si algo falla

1. Lee el **primer** ✗: los demás suelen ser consecuencia. En el azar y en el mapa, la línea muestra el camino completo
   para repetirlo. El azar usa semillas fijas, así que `node qa/escenarios.mjs h3` siempre hace lo mismo.
2. Decide cuál de estas es:
   - **La app está mal** (lo más común): corregirla y dejar un caso.
   - **La regla cambió** porque el usuario lo decidió: actualizar la prueba **y** `DOCUMENTO_FUNCIONAL.md`.
   - **La prueba está mal** (por ejemplo, busca un texto que se redactó de nuevo): corregirla, explicando por qué.
   - **No está claro qué debería pasar:** preguntar al usuario con un ejemplo concreto.
3. Corrige la causa, no el síntoma. Líneas, totales y estados solo se escriben desde `src/lib/lineas.ts`,
   `cancelar.ts`, `recojos.ts`, `alistar.ts` y `pedidos.ts` (`refrescarPedido`, `recalcularEstadoViaje`).
4. Compila y vuelve a correr **todo**, no solo el caso que falló.

Problemas del entorno, no de la app:

| Síntoma | Causa y solución |
|---|---|
| `ECONNREFUSED` en 55432 o 3100 | El entorno no está levantado o aún arranca. |
| "La compilación es anterior a…" | `npx next build`. |
| El cambio no se nota | El entorno seguía abierto con la versión anterior: reiniciarlo. |
| Puerto ocupado | Quedó abierto un entorno anterior. Cierra **solo** ese. Los `postgres.exe` que no usan el puerto 55432 son del usuario: no tocarlos. |
| `login 11111111 401` | Lo que responde en 3100 no es el entorno de QA. Detente y revisa qué es. |
| Muchas fallas raras a la vez | Dos pruebas corriendo juntas. |

## 8. Qué NO cubren

Que todo pase no dice nada sobre esto. Si lo cambias, pruébalo aparte y dilo:

- Google Drive: comprobantes y fotos de productos (las claves van vacías).
- Cámara, lectura real de QR, buscador por foto y celulares.
- Conteo de almacén. Su avance vive en el navegador de quien cuenta (`persys:conteo`): no cambiar esa clave, su
  versión ni el guardado sin avisar.
- Roles agendadora y controller: los casos usan vendedora, almacén y admin.
- Permisos individuales, solicitudes de eliminación, usuarios, clientes, proveedores, métricas y reporte.
- Impresión de cargos: se comprueban sus datos, no cómo sale el papel.
- Volumen: la base local tiene pocas filas. Supabase corta en 1000 por consulta.
- Los datos reales antiguos: la base local nace limpia.

## 9. Antes de publicar

- [ ] `npx tsc --noEmit` y `npx next build` sin errores
- [ ] `escenarios.mjs` completo: 0 con fallas
- [ ] Lo demás que pida la tabla de la sección 2
- [ ] Casos nuevos para lo que cambió, y comprobado que fallan sin el cambio
- [ ] Capturas miradas, si cambió una pantalla
- [ ] `esquema.mjs` sin diferencias, si hubo migración (el SQL lo corre el usuario en Supabase **antes** de publicar)
- [ ] Revisado qué pasa con los pedidos que ya existen; si hay que corregir datos reales, pedir permiso
- [ ] `DOCUMENTO_FUNCIONAL.md` (reglas), `NOTAS_PROYECTO.md` (decisiones) y esta guía al día
- [ ] Entorno apagado
- [ ] El usuario pidió publicar

Después de publicar: comprobar que el despliegue terminó y que no hay errores nuevos en Vercel.

**Cómo contarlo al usuario:** en español simple, qué cambió para cada persona, cuántos casos pasaron, qué no se probó y
qué falta decidir. Sin nombres de archivos ni de funciones.

## 10. Instalación desde cero (Windows, una sola vez)

Los programas no están en el repositorio: viven en `%LOCALAPPDATA%\persys-qa`. Hace falta Node 22 o superior, las
dependencias del proyecto (`npm install`) y Chrome en `C:\Program Files\Google\Chrome`. En Git Bash:

```bash
mkdir -p "$LOCALAPPDATA/persys-qa" && cd "$LOCALAPPDATA/persys-qa"
echo '{"name":"persys-qa-bin","private":true}' > package.json
npm install embedded-postgres@19.0.0-beta.20 pg@8.23.1 puppeteer-core@26.3.0
curl -fL --retry 3 --retry-all-errors -o pgrst.zip https://github.com/PostgREST/postgrest/releases/download/v14.18/postgrest-v14.18-windows-x86-64.zip
unzip -qo pgrst.zip -d pgrst
cp node_modules/@embedded-postgres/windows-x64/native/bin/*.dll pgrst/   # sin estas librerías PostgREST no abre
./pgrst/postgrest.exe --version                                          # debe decir 14.18
```

PostgREST 18.0 no abrió en esta compu por librerías faltantes; por eso se fijó la 14.18.

**No borres la carpeta `persys-qa` entera:** en `respaldos\` hay copias de datos reales eliminados. Son privadas; no van a
git ni se comparten.

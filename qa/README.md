# Pruebas QA

Levantan una copia de la app con una base **local y vacía**. Nunca tocan la base real.

1. `npx next build` y luego `node qa/entorno.mjs` (dejarlo abierto; app en http://localhost:3100, admin `00000000` / `admin123`)
2. En otra terminal:
   - `node qa/escenarios.mjs`: todos los casos (unos 5 min). Filtro: `node qa/escenarios.mjs b2,c1`
   - `QA_AZAR=30 node qa/escenarios.mjs h`: solo secuencias al azar.
   - `node qa/pantallas.mjs`: pantallas en Chrome, con capturas
   - `QA_MIN=3 node qa/mapa.mjs`: explora situación × acción durante esos minutos
   - `node qa/botones.mjs`: compara los botones visibles con lo que acepta el servidor (usa lo que dejó `mapa.mjs`)

Tras cambiar código hay que volver a compilar y reiniciar el entorno (o usar `QA_DEV=1`, más pesado).

No correr dos a la vez: cada caso vacía la base.

Letras: A solicitado, B confirmar/regresar/pagos, C editar viaje, D alistar/enviar, E cancelar, F regresos, G Gamarra, H azar, I avisos y alertas.
Tras cada paso `revisar()` (`qa/base.mjs`) comprueba que cuadren totales, estados, viajes, cobros, unidades y kardex.

Requiere `%LOCALAPPDATA%\persys-qa` (Postgres embebido, PostgREST, `pg`, `puppeteer-core`).

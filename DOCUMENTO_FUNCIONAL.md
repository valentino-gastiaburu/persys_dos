# Persys — Documento funcional (viaje del usuario, flujos y lógicas)

> Documento vivo: aquí vive **cómo funciona la app** según lo que el usuario va
> definiendo. Antes de implementar cualquier cambio, leer este documento +
> `NOTAS_PROYECTO.md`. Si algo del código contradice esto, es una **inconsistencia**
> y hay que plantearla, no ignorarla.
>
> Última actualización: 30/dic/2026

---

## 1. Acceso y roles

- **Login:** DNI + contraseña (tabla `usuarios`, sin Supabase Auth; password en texto
  plano por ahora — MVP). Admin de prueba: `00000000` / `admin123`.
- **Roles** (`usuario_rol`): `vendedora`, `agendadora`, `almacen`, `controller`, `admin`.
  El admin (la dueña) crea/deshabilita cuentas desde el panel Admin.

### Matriz de permisos (API)

| Módulo / ruta | Puede |
|---|---|
| Pedidos (crear/confirmar/estado/pagos/detalles) | vendedora, agendadora, controller, admin |
| Pedidos (ver) | + almacen |
| **Crear viajes (entrega extra / regreso)** | vendedora, agendadora, controller, admin |
| Viajes (ver, cambiar estado) | almacen, controller, admin, vendedora, agendadora |
| Alistar viaje (escanear QR) | almacen, controller, admin |
| Productos / tallas / productos únicos (ver) | todos |
| Stock / tandas / crear productos únicos | almacen, controller, admin |
| Usuarios y config | admin |

### Permisos individuales (sobre los roles)

- Cada rol trae permisos **predeterminados**; un **admin o controller** puede darle permisos **extra** a una persona (Admin → pestaña **Permisos**; el controller solo ve esa pestaña). Catálogo y defaults en `src/lib/permisos.ts`; extras en la tabla `permisos_usuario` (migración `28_permisos_usuario.sql`). `/api/auth/me` devuelve los permisos efectivos.
- Permisos actuales: **`productos.cambiar_imei`** (default admin, controller) y **`productos.eliminar`** (eliminar directo y aprobar solicitudes; default admin, controller). Quien no tiene `cambiar_imei` ve el IMEI en solo lectura. Cambiar el IMEI se confirma con una casilla (ya no con el DNI).

---

## 2. Viaje del usuario (journey de un pedido)

1. **Login** con DNI + contraseña.
2. **Vendedora** → **Nuevo pedido**:
   - Cliente (búsqueda en vivo por nombre/número o "Agregar nuevo número").
   - Fecha de entrega (pasada avisa en rojo pero no bloquea).
   - **Tipo de pedido** condiciona método y empresa de envío:
     - `envio` → método: a_domicilio | agencia · empresa: Olva | Shalom | Otros
     - `visita` → método: a_domicilio | local_peri · empresa: Motorizado
   - Canal de venta, costo de envío, dirección/ciudad/link Maps.
   - **Método de pago** + **Partes a pagar** (ver §4.1).
    - Productos: búsqueda por nombre/IMEI, talla (ver §4.4), cantidad (no puede exceder el
      stock disponible en la talla que se consume), precio, género. Opcionalmente se marca
      **"Entallar a"** para indicar la talla vendida (destino): la prenda se toma de la talla
      de stock y se modifica a la talla vendida (el consumo de stock es en la talla de stock;
      la talla vendida puede tener 0 stock porque el entalle la "produce").
    - **Equipo de vendedoras**: Vendedora, Vendedora que colaboró 1 y Vendedora que
      colaboró 2 (por defecto = quien crea el pedido; cambiable a cualquier vendedora
      activa). La **Agendadora** no se muestra al crear (por defecto = quien crea) y
      solo se ve en el **detalle del pedido**.
    - Guardar → **"Terminar después"** crea el pedido en **`borrador`** (no reserva
      stock; puede seguir editándose y confirmarse después). **"Guardar Pedido"** crea
      el pedido en **`solicitado`** (reserva stock) y calcula el resumen/total.
3. **Confirmación** (vendedora): botón **"Confirmar pedido"** — calcula total y
   resumen (si faltan), crea el **viaje de entrega** (programado) y registra el
   **primer pago** si aplica. El pedido pasa a `confirmado`.
4. **Almacén** → Almacén / Viajes: abre el viaje y **escanea QRs** para alistar
   cada unidad (valida talla; aplica *entalle* si la prenda lo requiere; controla
   cantidades por detalle). Con todas las unidades alistadas, marca el viaje
   **alistado** → el pedido pasa **automáticamente** a `alistado`.
5. **Envío**: viaje **enviado** → unidades salen de almacén (kardex de salida),
   pedido → `enviado`.
6. **Entrega**: viaje **terminado** → unidades `entregadas`, pedido → `entregado`,
   luego `cerrado`.
7. **Después de entregado** (ver §4.7), el pedido **solo se modifica con viajes**:
   - **Viaje de regreso (recojo)**: quita productos (devolución o cambio). Los productos
     desaparecen del viaje de entrega original y pasan a estar **pendientes de devolución**
     en el viaje de regreso. Al terminar el recojo las líneas quedan `devuelto` y las
     unidades vuelven a almacén con su talla actual (kardex de entrada). El pedido queda
     `esperando_devolucion`/`esperando_cambio` mientras el recojo esté pendiente.
   - **Viaje de entrega extra**: agrega productos con su propia fecha, dirección y costo de
     envío; un pedido entregado que recibe un viaje extra vuelve a `confirmado`.
8. **Cancelación**: manual desde `solicitado` o `confirmado` (ver §3).
9. **Pagos**: registrar pagos (monto + método); la deuda se calcula
   `monto_total − pagado`.
10. **Mobile**: la barra lateral desaparece; se navega con un **botón flotante ☰**
    (abajo a la derecha) que abre el menú de módulos con iconos.

---

## 3. Flujo de estados del pedido

```
   crear: "Terminar después" → BORRADOR (no reserva stock)
          "Guardar Pedido" → SOLICITADO (reserva stock, resumen/total)
        │
        ▼
   ┌────────────┐   Confirmar   ┌───────────────┐
   │ SOLICITADO │ ────────────► │  CONFIRMADO   │
   │            │               │               │
   │  ─ Confirmar (vía /confirmar, crea viaje + primer pago)
   │  ─ Cancelar (manual)         ─ Cancelar (manual)
   └────────────┘               │  ─ Volver a Solicitar (manual)
        ▲                       └───────┬───────┘
        │            (solo manual)      │  AUTOMÁTICO:
        └───────────────────────────────┘  cuando el viaje de entrega
           Confirmado ──► Solicitado        pasa a "alistado"
                                          │
                                          ▼
                                     ALISTADO  (viaje enviado)
                                          │
                                          ▼
                                     ENVIADO  (viaje terminado)
                                          │
                                          ▼
                                     ENTREGADO ──► CERRADO
```

**Manuales** (tabla de pedidos y detalle, `POST /api/pedidos/[id]/estado`):
- `borrador`/`solicitado` → `confirmado` (botón Confirmar, usa `/confirmar`), `cancelado`
- `confirmado`/`alistado` → `solicitado` (Regresar a Solicitado), `cancelado`
- Reglas completas de cancelar y regresar: ver **§7 Consistencia**.
- **`devuelto` (pedido):** lo asigna el escáner de almacén. Si se escanea (en **Escanear**
  o en **Conteo**) una unidad que figura como **enviada** (`en_viaje`), se muestra el
  pedido y la fecha del viaje y aparece **"Regresar al stock"** (también para unidades
  `almacen_espera`, que se liberan del viaje sin kardex, y `entregado`).
  En **Conteo** las prendas "fuera de lugar" van arriba de la lista; al tocar una se abre
  un cuadro con el **código del pedido, la fecha de entrega, quién lo vendió**, el cliente
  y el viaje, y ahí está el botón "Regresar al stock". Cada prenda cuenta una sola vez
  (`POST /api/escanear/[codigo]/retornar`, roles almacen/controller/admin): la unidad
  vuelve a `en_almacen` (kardex de entrada + historial), su VPU queda `devuelto` y el
  pedido pasa a `devuelto` (salvo que ya esté cancelado). Tras regresar sale un **aviso**
  (cuadro "Avisar a la vendedora"): según el pedido el cliente pidió esa prenda; si se
  acordó que ya no la querrá hay que modificar el pedido; indica el **nombre de la
  vendedora que hizo la venta** (`vendedora_1_id`) para que le avisen, la **fecha de
  envío** y el **código del pedido**. **Excepción:** si el pedido ya refleja la devolución
  (la unidad es de un viaje de recojo, o su línea ya fue modificada/ocultada o tiene menos
  cantidad que unidades asignadas) el regreso es lo esperado: no hay aviso y el pedido no
  se marca `devuelto`. Es un estado manual: el
  recálculo por viajes (`syncEstadoPedidoPorViajes`) no lo pisa. Las demás unidades del
  pedido siguen enviadas hasta que se escaneen igual. Los pagos no se tocan.
- `cerrado` existe en el enum pero **ningún flujo lo asigna aún** (pendiente de definir).

**Automáticas** (`syncEstadoPedidoPorViajes` en `lib/pedidos.ts`):
- **Regla de rank mínimo entre viajes de entrega:** el pedido sigue al viaje de
  entrega **menos avanzado** — `programado`→`confirmado`, `alistado`→`alistado`,
  `enviado`→`enviado`, todos `terminado`→`entregado`. Un pedido entregado que
  recibe un viaje de entrega extra vuelve a `confirmado` hasta que TODOS sus
  viajes avancen.
- Con un **recojo pendiente** → `esperando_devolucion` / `esperando_cambio`
  (por encima de todo).
- Sin viajes → `confirmado`.

---

## 4. Lógicas de negocio

### 4.1 Partes a pagar (formulario de nuevo pedido)

- `partes_a_pagar = 1` → en el form solo aparece el desplegable **"¿Pagó? Sí/No"**:
  - **Sí** → `monto_primer_pago = total` (al confirmar se registra el cobro completo) y se
    habilita un campo **"Comprobante de pago"** (link Drive) que queda registrado en Pagos.
  - **No** → `monto_primer_pago = null` (queda un cobro pendiente con fecha pactada = entrega).
- `partes_a_pagar > 1` → aparece **"Primer pago (S/)"** y **"Fecha de la parte 2"**
  (guarda en `fecha_siguiente_pago`).

### 4.2 Confirmación del pedido

- Calcula `monto_total` = suma de subtotales de detalles activos + `costo_envio`
  (también queda en el **`total` del viaje de entrega** que se crea).
- Genera `resumen_productos` con formato `IMEI (cant/talla/género)`.
- Crea el viaje de entrega `programado` (con `fecha`, `direccion`, `costo_envio`
  y `total`) y asigna los detalles al viaje.
- Genera **un cobro (`pagos`) siempre**: `estado='pendiente'` con `fecha_pactada = fecha_entrega`.
  - Si `monto_primer_pago > 0`, ese cobro se marca **pagado** (monto, método,
    fecha_pagada, `tipo='primer_pago'`, y el `comprobante` si se cargó).
  - Si no, queda pendiente (deuda por cobrar).
- Guarda `confirmado_el` y registra el cambio en `historial_pedidos`.

### 4.3 Deuda y cobros programados

- **Deuda = `monto_total − Σ cobros pagados`** (los cobros pendientes son deuda pendiente).
- Deuda `0` → **"Pagado"** (verde). Deuda `= total` → **"Todo"** (rojo). Parcial → monto en rojo.
- Un cobro `pendiente` es una "deuda" o cobro programado futuro (fecha pactada); al cobrarlo
  se marca `pagado` con su `fecha_pagada`, `monto`, `método` y `comprobante`.
- Puede haber **varias deudas** con fechas distintas. Se pueden agregar cobros pendientes
  nuevos y editar su fecha pactada desde el detalle del pedido.
- Al registrar un **pago parcial** (que no cubre la deuda), aparece el campo opcional
  **"Fecha del siguiente cobro"**; si se guarda sin llenarlo, un modal advierte
  "Te estás yendo sin registrar la fecha del siguiente cobro. ¿Seguro que deseas continuar?"
  con **Volver / Continuar**.

### 4.4 Stock: productos únicos y tallas

- Un producto se vende por **unidades** (`productos_unicos`), cada una con su QR.
- Estados de la unidad: `en_almacen` → `almacen_espera` (alistada) → `en_viaje`
  (enviada) → `entregado` / `devuelto`; también `eliminado`.
- **Tallas A/B/C**: un producto puede tener una o varias; los combos (AB/AC/BC/ABC)
  se agregan con la migración `04_tallas.sql` (ver pendientes).
- El **entalle** cambia la talla actual de la unidad; la original queda en
  `talla_original` y se registra en el historial. Cada detalle de pedido tiene dos tallas:
  **`talla_stock`** (origen: la talla que hay en almacén, la unidad que se toma) y
  **`talla_vendida`** (destino: la talla que pidió el cliente). Ambas **siempre se llenan**
  (son iguales cuando no hay entalle); `entalle` es un derivado
  (`talla_stock != talla_vendida`).
- **Regla de stock con entalle:** la unidad que se consume/reserva es la de la
  **talla_stock** (`talla_stock ?? talla_vendida`), no la destino.
- **Stock por talla** = unidades existentes (excepto `eliminado`), no solo las
  `en_almacen`. El stock se carga con **tandas** (Productos Únicos → Añadir stock).
- **Stock ventas (comercial)** = stock almacén por talla **menos** las unidades
  comprometidas en **pedidos realizados**. Reservan stock los estados activos
  (`solicitado`, `confirmado`, `alistado`, `enviado`, `entregado`, `cerrado`,
  `esperando_devolucion`, `esperando_cambio`); **NO reservan** los borradores ni los
  cancelados/devueltos. Se ve en Productos → Lista con el toggle "Stock almacén / Stock
  ventas". Número azul = disponible, gris = 0, rojo = negativo (vendido de más).
- **Regla de negocio:** TODAS las validaciones al crear/editar un pedido usan el
  **stock de ventas**, no el de almacén: el select de **"Talla"** (talla stock) solo
  ofrece tallas con disponible > 0, y el servidor valida contra
  `getStockVentasPorTalla` al agregar un producto o subir su cantidad (la talla que se
  valida es la **stock**; es la que consume). El checkbox **"Entallar a"** habilita el
  select de **"Talla a entallar"** (talla vendida), que muestra **todas** las tallas del
  producto: puede tener 0 stock porque la unidad se toma de la talla stock y se modifica.
- **Validación en el click al guardar (batch):** "Guardar Pedido" / "Terminar después"
  envían el pedido completo en **un solo request** (`POST /api/pedidos` con `lineas[]`).
  El servidor **relee la BD en ese momento**, valida todo el lote por resta contra el
  stock de ventas y, si alguna talla quedaría en **negativo**, **no crea nada** y
  responde los conflictos → modal con el producto/talla afectado y los pedidos que ya
  lo reservaron (código, estado, cliente, cantidad). Si pasa, crea el pedido `borrador`
  con todas sus líneas de una vez (y si `confirmar=true`, lo confirma en la misma
  llamada). Decisión: validación 100% en JS, sin función/vista SQL (se acepta una
  ventana mínima de carrera de milisegundos).
- **Modal "Editar productos" en lote:** agregar/editar/quitar productos es **local**
  (nada se inserta al instante). El disponible de cada talla se recalcula en cliente
  (`cantidad_ventas + liberadas pendientes − agregadas pendientes`; `cantidad_ventas`
  ya excluye las líneas del propio pedido). Al presionar **"Listo"** se aplica todo
  (DELETEs → PATCHs → POSTs); si algo falla, el modal queda abierto con el error.

### 4.5 Alistado de viajes (escanear QR)

- **Flujo:** la de almacén entra a **Almacén/Viajes**, ve la lista con los viajes de
  **hoy resaltados** (fondo azul + badge "Hoy", ordenados primero). Abre un viaje y
  ve dos tablas:
  - **Productos a alistar:** columnas IMEI, TALLA (talla stock = original), CANTIDAD
    (progreso alistadas/total) y **ENTALLAR A:** (talla vendida destino, solo si hay
    entalle).
  - **Unidades alistadas:** columnas IMEI, TALLA (original), ENTALLAR A: (destino si
    se entalló) e ID PRODUCTO ÚNICO (QR), con badge "pendiente" para las no guardadas.
- **Selección:** click en una fila de la tabla de productos → se resalta visualmente
  (sin llamada a BD). Se habilita el área de alistado para ese producto.
- **Alistado local:** las unidades se agregan a una lista local (pendientes) mediante el
  **buscador con autocompletado** (desplegable que filtra en vivo por QR/IMEI) o el
  botón **"📷 Escanear con cámara"** (librería `html5-qrcode`). **Nada toca la BD hasta
  presionar "Marcar como alistado"**.
- **"Marcar como alistado":** envía todas las pendientes en **un solo request**
  (`POST /api/viajes/[id]/alistar/batch`). Si quedan unidades sin completar, solo
  guarda las pendientes; si TODAS las unidades del viaje están alistadas, además pasa
  el viaje a `alistado` automáticamente.
- **Entrega:** el producto debe estar `en_almacen` y pertenecer al listado del viaje.
  Coincide talla exacta: la unidad escaneada debe tener `talla_id == talla_stock`
  (la talla que hay en almacén). Si el detalle tiene **entalle**
  (`talla_stock != talla_vendida`), entonces se entalla a la **talla vendida** (destino).
- **Recojo:** el producto debe estar **`entregado`** y pertenecer al listado del
  regreso; la talla que coincide es la que tiene la unidad entregada (`talla_vendida`).
- No puede exceder la `cantidad` del detalle. No se puede alistar en un viaje ya
  `enviado`/`terminado` ni con la unidad ya alistada en el viaje.
- Endpoints: `POST /api/viajes/[id]/alistar/batch` (alistado en lote),
  `GET /api/viajes/[id]/stock?detalle_id=&q=` (búsqueda en el desplegable).

### 4.6 Envío / término de viajes

- Orden de estados: `programado` → `alistado` → `enviado` → `terminado`. **No se
  puede retroceder, ni repetir el mismo estado, ni saltar pasos (no se envía sin
  alistar ni se termina sin enviar), ni reabrir un viaje cancelado.**
- `enviado`: unidades pasan a `en_viaje` + kardex `salida`.
- `terminado` (entrega): unidades `entregado`.
- `terminado` (recojo): las líneas del regreso pasan de `pendiente_devolucion` a
  **`devuelto`** y las unidades vuelven a `en_almacen` + kardex `entrada`.

#### 4.6.1 Cancelación de viajes

- Solo se pueden cancelar viajes `programado` o `alistado`.
- **Viaje de entrega:** si es el único, cancelarlo **es** cancelar el pedido (se avisa). Si hay otros, sus
  productos salen del pedido (baja el total) pero **quedan escritos en el viaje cancelado**: es la foto de lo
  que iba. Las unidades alistadas quedan en "Pendientes a regresar al stock" hasta que almacén las guarde.
- **Viaje de recojo:** las prendas vuelven a contar como entregadas y el total sube otra vez. No se puede
  cancelar si almacén ya recibió alguna.

#### 4.6.2 Retorno de stock manual

- `POST /api/viajes/[id]/retorno-stock` regresa al almacén unidades de un viaje de entrega cancelado o
  todavía sin enviar. Solo acepta unidades **de ese viaje**. Roles: `almacen`, `controller`, `admin`.
- Acepta escaneo QR (`codigo_qr`) o búsqueda manual (`producto_id + talla_id`).
- Flujo: marca la VPU como `devuelto`, restaura el `productos_unico` a `en_almacen`,
  crea historial y, solo si la unidad había salido, kardex de entrada.
- En Almacén/Viajes, la sección **"Pendientes a regresar al stock"** (tabla amber)
  muestra viajes con `pendientes_retorno > 0`. Solo muestra viajes **cancelados** o
  de **recojo activo**. Incluye panel inline con escaneo y búsqueda manual.

#### 4.6.3 Edición de viaje alistado (VPU-aware)

- **Viajes programados** se editan igual que antes (agregar/quitar productos libremente).
- **Viajes alistados** se editan con reglas VPU-aware:
  - **Reducir cantidad** con VPU asignado: la diferencia se marca en rojo ("exceso: N")
    y pasa a "Pendientes de devolver". Almacén debe retirar esas unidades.
  - **Eliminar (✕) con VPU**: pone cantidad a 0. Sin VPU → desaparece del listado.
    Con VPU → todos quedan como pendientes de devolver.
  - **Repetidos**: el mismo producto, talla, origen y precio se suma; con distinto precio queda en otra línea.
  - **Restaurar**: en la sección "Pendientes de devolver", el botón Restaurar devuelve
    la cantidad a `vpu_count` (normaliza el exceso).
  - Con unidades por retirar **no se puede enviar** el viaje. Se muestra badge rojo
    "Pendiente de retiro de productos (N u.)".
  - Backend: todo pasa por `guardarLineas` (`src/lib/lineas.ts`).

### 4.7 Pedido = colección de viajes (viajes extra y devoluciones)

- Cuando un pedido está **`entregado`** (o `esperando_*`/`cerrado`), la única forma
  de modificarlo es **mediante viajes** (`POST /api/viajes`). Quién: vendedora,
  agendadora, controller y admin. El detalle del pedido muestra una **tarjeta por
  viaje** con sus productos; la tabla de productos del pedido se oculta (cada viaje
  lleva los suyos).
- **Viaje de regreso (recojo):** `{ tipo: "recojo", motivo, fecha, lineas: [{detalle_id,
  cantidad, precio_devolucion}] }`. Solo en pedidos entregados. Al crearlo:
  - Se pide la **fecha programada** para la devolución (campo `fecha` del viaje).
  - Se crean líneas espejo con estado `pendiente_devolucion` y `devolucion_de`
    apuntando a la línea original.
  - La línea original **reduce su cantidad**; si se devuelve todo, pasa a `oculto`
    (sale del viaje de entrega y de todos los listados). Soporta **devolución
    parcial** (2 unidades → devuelven 1 → la original queda con 1).
  - Cada prenda tiene un **costo a devolver** editable (default = precio original;
    **0 permitido**). El `total` del regreso = Σ subtotales de sus líneas.
  - El `costo_envio` de un regreso es **informativo** (no se descuenta del pedido).
  - Al terminar el recojo, la unidad vuelve al almacén **con su talla actual** (no
    se restaura la talla original; por eso el entalle se mantiene) y se registra la
    **fecha efectiva de devolución** (`viajes.fecha_devolucion` = cuando almacén
    escaneó el QR y la prenda volvió al stock).
- **Viaje de entrega extra:** `{ tipo: "entrega", fecha, direccion?, costo_envio,
  lineas[] }`. Valida stock como un pedido nuevo (`validarStockLineas`). Prohibido
  en `borrador`/`solicitado`/`cancelado`/`devuelto` (el primer viaje lo crea la
  confirmación). El `costo_envio` del viaje extra **sí suma** al total del pedido.
- **Totales:** cada viaje tiene su propio `total` (`Σ subtotales + costo_envio` en
  entregas). `monto_total` del pedido = Σ totales de **entregas**. Al crear un recojo,
  el valor devuelto ya se resta del viaje de entrega (la línea original reduce su
  cantidad o pasa a `oculto`), por lo que los `total` de los regresos son
  **informativos** y NO se restan (restarlos duplicaba la resta). Recalculado con
  `calcularTotalPedido` al crear/editar viajes.
- En el detalle, tras cada operación se regeneran `resumen_productos`, `monto_total`
  y el estado (regla de rank mínimo, ver §3).

### 4.8 Códigos

- Pedido: 8 caracteres aleatorios únicos. Viaje: `V` + 7 caracteres.

### 4.9 Lista de pedidos

- Filtros por estado (incluye **Borrador**) y búsqueda (código o resumen). Por defecto
  no muestra borradores ni pedidos ocultos. El controller ve todos.
- Columnas: fecha de entrega, código, cliente, N°, resumen, vendedora, total,
  deuda, partes, estado (con acciones de cambio de estado).

### 4.10 Cargos (impresión de documentos por viaje de entrega)

Propósito: imprimir los documentos físicos que acompañan a un viaje de entrega.
La **unidad es el viaje de entrega** (los de recojo no tienen cargo; los cancelados se
excluyen). Cada viaje imprime dos documentos A4: **Cargo de Despacho** y **Cargo de Agencia**.

- **Varios cargos se imprimen en una misma hoja** (no es una página por viaje). En el modal
  de impresión cada viaje usa `break-inside-avoid` para no partirse a la mitad, pero los
  viajes fluyen juntos.
- **Cómo llegar:** módulo `/cargos` (filtros desde/hasta, tipo envio/visita, código de viaje,
  con auto-aplicación y "Quitar filtros"). El botón **"Cargos de hoy"** en la lista de Pedidos
  lleva al módulo de Cargos con el filtro **desde=hasta=hoy** ya aplicado (la fecha de hoy se
  resuelve en el servidor; no abre el modal de impresión automáticamente).
- **Contenido del Cargo de Despacho:** Interno (Cód. Envío = código del viaje, Código del
  pedido, Ej. Comercial, E. despacho) + Cliente (nombre/DNI/celular) + Información del Pedido
  (fecha envío, monto, banco, ciudad/distrito, dirección, y regalo/observación) + Productos
  del pedido (solo los del viaje).
- **Variante por tipo de pedido:**
  - **ENVÍO:** "Tipo de Envío: X Menor", muestra Fecha de pago y Empresa, "Ciudad".
  - **VISITA:** "Mediante: MOTORIZADO", sin Fecha de pago ni Empresa, "Distrito", agrega
    Regalo y Observación en la información, y en productos `[Entallar a: <talla>]` si hay
    entalle.
- **Contenido del Cargo de Agencia:**
  - **ENVÍO:** Remitente (datos de la dueña desde configuración) + Destinatario (cliente:
    nombre/DNI/celular/ciudad/dirección/empresa) + productos resumidos + regalo.
  - **VISITA:** Remitente (igual que en envío, desde el 30/dic/2026) + Destinatario
    (nombre/celular/ciudad/dirección) + Fecha Envío + Productos + Regalo + Obs.
- **Formato compacto:** ficha de casillas alineadas (etiqueta arriba, dato debajo) para que cada cargo sea bajo y entren
  más por hoja. Un texto largo baja de línea dentro de su casilla (`CargoPartes.tsx`).

---

## 5. Responsive / UI

- Desktop: sidebar fijo. Móvil: sidebar oculto + **botón flotante ☰** abajo a la
  derecha que despliega el menú de módulos con iconos; el menú tiene **scroll
  propio** y **bloquea el scroll del fondo** mientras está abierto.
- Tablas con `overflow-x-auto` (scroll horizontal en pantallas chicas).
- Formularios con grillas responsivas.

---

## 6. Inconsistencias / puntos a proponer (discutir con el usuario)

1. ~~Revertir confirmado → solicitado~~ y 2. ~~Cancelar un pedido confirmado~~: **RESUELTO**, ver §7.
3. **Password en texto plano** (riesgo; MVP). ¿Migrar a hash?
4. **Pendientes SQL**: `03_tandas`, `04_tallas`, `05_pedidos_equipo`,
   `07_talla_stock_vendida` y `08_viajes_extras` ya están en Supabase
   (07 corrida el 16/ago/2026; `detalles_pedido` usa `talla_stock`/`talla_vendida`;
   08 agrega `viajes.total/costo_envio/direccion`, `detalles_pedido.devolucion_de`
   y los estados `pendiente_devolucion`/`devuelto`).
5. **Datos de prueba "SMOKE"** quedaron en la BD. ¿Limpiarlos?
6. El enum `tipo_talla` del `02_schema.sql` no incluye `AB`/`ABC` (solo los agrega
   `04_tallas.sql`). Al reconstruir la BD hay que correr ambos.

## Productos Gamarra (antes "dropshipping")

- Un solo formulario para crear productos. En **Tipo de producto**: Talla A (letras), B (números grandes),
  C (números pequeños) o **GAMARRA** (tallas varias).
- Un producto Gamarra se guarda con `es_dropship = true` y `tipo_talla = 'ABC'` (todas las tallas) y empieza con
  **stock 0** en todas sus tallas. Sale en las tablas A, B y C de la lista (en 0) y también en la pestaña "Gamarra".
- Al agendar un pedido con un Gamarra se **elige la talla** (cualquiera) para dejar registrado lo que compró la
  clienta. **No valida ni reserva stock** (se muestra "sin límite").
- El stock de un Gamarra solo sube si se agrega a mano en una **tanda** o si vuelve en un **viaje de retorno**.
- Las líneas Gamarra siguen sin exigir escaneo para alistar el viaje.
- El IMEI **no es la clave** del producto (la clave es un id interno): se puede editar.

## Productos Gamarra dentro de un viaje (decisión de almacén)

- **Solo si en almacén HAY unidades** (`en_almacen`) de ese producto y talla, la encargada de almacén decide por línea:
  - **"Se envía directo desde Gamarra"**: sin escaneo; la línea cuenta como completa y no entra en el total "Alistadas".
  - **"Alistar (lo tengo en almacén)"**: se escanea una unidad real como cualquier producto (típico cuando una devolución dejó stock Gamarra en almacén).
- **Si no hay stock en almacén** de esa línea: sale directo desde Gamarra sin preguntar. Un viaje que solo tiene líneas así (sin decisión previa ni unidades alistadas) **no se muestra a la encargada de almacén** (rol `almacen`); admin/controller/vendedoras lo siguen viendo. Los viajes mixtos sí se muestran.
- Mientras una línea con stock esté **sin decidir**, el viaje no se puede marcar como alistado. Se puede cambiar mientras el viaje no se haya enviado; no se puede pasar a "directo" si ya hay unidades alistadas.
- Se guarda en `detalles_pedido.gamarra_modo` (`directo` | `alistar` | NULL), migración `supabase/26_gamarra_modo.sql`. Viajes ya alistados/enviados con NULL se tratan como directo (o alistar si tienen unidades).
- Editar las líneas de un viaje **conserva** la decisión de cada línea.

## Eliminar productos: solicitud y aprobación

- Un producto solo se elimina (se oculta: `estado = eliminado`, con historial y bitácora) con aprobación de **admin o controller**, y solo si **no tiene pedidos activos**.
- Vendedora/agendadora/almacén: en Editar producto aparece **"Solicitar eliminación"** (motivo obligatorio). Mientras esté pendiente se avisa "esperando aprobación" y no se puede duplicar.
- Admin/controller: ven arriba en Productos el cuadro **"Solicitudes de eliminación pendientes"** con el producto, quién lo pidió y el motivo, y botones **Rechazar** / **Aprobar y eliminar** (al aprobar se elimina en el acto). También pueden eliminar directo (con su DNI).
- Tabla `solicitudes_eliminar_producto` (migración `supabase/27_solicitudes_eliminar_producto.sql`).

## Gamarra: la vendedora elige "Gamarra" o "Sede" por línea (30/dic/2026)
- Al agregar un producto Gamarra (Nuevo pedido, Editar productos, Editar viaje, Nuevo viaje de entrega) se elige **por línea** de dónde sale: **Gamarra** (directo,
  por defecto) o **Sede** (almacén). "Sede" solo se puede elegir si hay stock libre de esa talla en almacén
  (verde + nota "Hay stock en sede"); si no, el botón sale gris y bloqueado.
- Si al guardar hay líneas pedidas a Gamarra y la sede tiene esa talla, sale el aviso "Hay N (producto) talla X en
  almacén, ¿seguro que quieres pedirlo de Gamarra?" con "Pedir de Gamarra igual" / "Usar el de la sede".
- La decisión se guarda en `detalles_pedido.gamarra_modo` (`directo` / `alistar`). Las líneas "alistar" **reservan
  stock** de la sede; las "directo" no.
- En el viaje: las líneas `directo` se consideran **ya alistadas** (nada que escanear). Si todas las líneas del viaje
  son Gamarra directo, el viaje pasa solo a **alistado** (ventas lo envía desde el pedido); en la lista de viajes se ve
  celeste con la etiqueta "Directo Gamarra". En el pedido la línea dice "Directo Gamarra" en vez de "Por alistar".
- A una línea "directo" no se le puede alistar una unidad: primero se cambia a "alistar".
- Almacén puede seguir cambiando "directo" ↔ "alistar" mientras el viaje no se haya enviado.

## 7. Consistencia: qué arrastra cada acción (30/dic/2026)

**Principios.** Un viaje es la foto de lo que pasó. La suma de los viajes de entrega (menos lo devuelto) es el
pedido. Toda acción que cambia otras partes **avisa qué conlleva y pide confirmación**, o dice que **no se puede**
y qué hacer en su lugar. Nada se guarda a medias.

| Acción | Qué pasa |
|---|---|
| Quitar el último producto (pedido o viaje) | **No se puede**: agregar otro antes, o cancelar. |
| Pedido que ya estaba sin productos | Aviso rojo para agregar productos o cancelarlo. No se puede confirmar. |
| Editar productos | Revisa stock antes de guardar y recalcula total, resumen, estado y deuda. Avisa si la clienta queda con saldo a favor, si vuelve a deber, si hay unidades por retirar o si el viaje vuelve a Programado. |
| Regresar a Solicitado | Desde confirmado o alistado. Anula el viaje, lo alistado vuelve al stock, los pagos se conservan. **No se puede** si algo ya salió de almacén. |
| Confirmar otra vez | Crea un viaje nuevo con los datos actuales. No repite el primer pago ni los cobros. |
| Cancelar pedido | Antes de que salga: vendedora, agendadora, controller, admin. En la calle o `devuelto`: solo controller y admin. Avisa del viaje, las unidades y el dinero cobrado. **No se puede** con productos entregados: se registra un viaje de regreso. |
| Enviar viaje | **No se puede** si faltan o sobran unidades alistadas, o hay un Gamarra sin decidir. |
| Crear / editar regreso | Solo de lo que la clienta tiene. Si ya se recibió algo, no se edita ni se cancela. |
| La clienta devuelve otra unidad igual | Se acepta si es de la misma línea entregada. |
| Regreso con Gamarra sin QR | Almacén lo cierra con "Confirmar que llegó" (primero escanea lo que sí tiene QR). |
| Registrar pago | **No se puede** más que la deuda, ni en un pedido cancelado, ni dos veces por doble clic. |

**Saldo a favor** = pagado − total cuando es positivo; en un pedido cancelado es todo lo pagado. Se muestra en el
pedido y en la lista. La app **no registra** la devolución del dinero (pendiente de definir).

### Avisos y alertas (31/dic/2026)

- **Un viaje de entrega se puede modificar sin límite hasta que se registra su salida.** Después, la pantalla explica
  por qué no se puede y qué hacer (nuevo viaje de entrega o viaje de regreso).
- **Modificado tras alistar:** si ya hay prendas alistadas y cambian los productos o la fecha, la vendedora ve un aviso
  para que se lo diga a almacén. Almacén ve la etiqueta "Modificado" en la lista y, dentro del viaje, el antes y el ahora.
- **Devolución sin registrar:** si pasó la fecha del regreso y faltan prendas por recibir, se alerta en el pedido, en la
  lista de almacén y en el viaje. Puede ser que almacén olvidó registrarla o que la clienta no devolvió.
- **Quién envía:** si todo el viaje sale directo desde Gamarra, lo envía **ventas** con "Enviar" en el pedido; almacén no
  puede (la API responde 403 al rol `almacen`) y en su pantalla solo ve que no hay nada que alistar. Si el viaje lleva
  al menos una prenda de almacén, lo envía almacén, incluido lo de Gamarra.
- **"Marcar entregado"** está en el pedido y en almacén, en cada viaje enviado (no si el pedido está `devuelto`).
- **Pendiente de decidir:** monto acordado distinto al precio en una devolución (hoy se descuenta el precio completo),
  avisos de pagos al crear un regreso u otra entrega, y cómo cerrar un regreso cuya prenda nunca llega.

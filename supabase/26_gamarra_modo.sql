-- Líneas de productos Gamarra: la encargada de almacén decide por línea si el producto
-- "se envía directo desde Gamarra" (sin escaneo) o si se "alista" desde el stock de almacén.
-- NULL = aún sin decidir. Aditiva e idempotente.
alter table detalles_pedido add column if not exists gamarra_modo text;
alter table detalles_pedido drop constraint if exists detalles_pedido_gamarra_modo_check;
alter table detalles_pedido add constraint detalles_pedido_gamarra_modo_check
  check (gamarra_modo is null or gamarra_modo in ('directo', 'alistar'));

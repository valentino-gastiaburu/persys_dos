-- Solicitudes para eliminar un producto: cualquier usuario la pide; un admin o controller
-- la aprueba (el producto se elimina al instante) o la rechaza. Aditiva e idempotente.
create table if not exists solicitudes_eliminar_producto (
  id            uuid primary key default gen_random_uuid(),
  producto_id   uuid not null references productos(id) on delete cascade,
  solicitado_por uuid not null references usuarios(id),
  motivo        text,
  estado        text not null default 'pendiente' check (estado in ('pendiente', 'aprobada', 'rechazada')),
  resuelto_por  uuid references usuarios(id),
  resuelto_el   timestamptz,
  nota_resolucion text,
  creado_el     timestamptz not null default now()
);
create index if not exists solicitudes_eliminar_producto_estado_idx
  on solicitudes_eliminar_producto (estado, creado_el desc);
alter table solicitudes_eliminar_producto disable row level security;

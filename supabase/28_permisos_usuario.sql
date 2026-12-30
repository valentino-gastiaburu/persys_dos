-- Permisos individuales: cada rol tiene permisos predeterminados (definidos en el código,
-- src/lib/permisos.ts) y un admin o controller puede darle permisos EXTRA a un usuario.
-- Aditiva e idempotente.
create table if not exists permisos_usuario (
  usuario_id    uuid not null references usuarios(id) on delete cascade,
  permiso       text not null,
  concedido_por uuid references usuarios(id),
  creado_el     timestamptz not null default now(),
  primary key (usuario_id, permiso)
);
alter table permisos_usuario disable row level security;

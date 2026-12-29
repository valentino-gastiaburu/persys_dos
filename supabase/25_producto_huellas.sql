-- Huellas de imagen (embeddings CLIP) para el buscador de productos por foto.
-- Aditiva e idempotente. Guarda 512 números (JSON) por producto: ~8 KB c/u.
create table if not exists producto_huellas (
  producto_id  uuid primary key references productos(id) on delete cascade,
  vector       jsonb not null,
  foto_url     text,                       -- foto con la que se calculó (para detectar cambios)
  modelo       text not null default 'clip-vit-base-patch32',
  actualizado_el timestamptz not null default now()
);
alter table producto_huellas disable row level security;

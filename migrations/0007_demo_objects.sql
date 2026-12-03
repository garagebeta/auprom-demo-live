-- DEMO ONLY (auprom-demo-live): app files (garage.json, backups, locks, history, side files) live in this table
-- instead of any external object storage. Synthetic data only.
create table if not exists demo_objects (
  path         text primary key,
  body         text not null,
  content_type text not null default 'application/json',
  etag         text not null,
  updated_at   timestamptz not null default now()
);

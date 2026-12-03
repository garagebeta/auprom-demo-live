-- Editable advisor / mechanic name lists per shop (cloud-shared).
alter table shops add column if not exists advisors jsonb not null default '[]'::jsonb;
alter table shops add column if not exists mechanics jsonb not null default '[]'::jsonb;

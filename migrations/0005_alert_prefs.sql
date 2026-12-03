-- Per-shop queue alert preferences (lead time, browser notify, dismissed keys).
alter table shops add column if not exists alert_prefs jsonb not null default '{}'::jsonb;

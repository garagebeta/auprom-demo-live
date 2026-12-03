-- Multiple insurance claim sheets per job (car), with payment status and payout date.
alter table jobs add column if not exists claims jsonb not null default '[]'::jsonb;

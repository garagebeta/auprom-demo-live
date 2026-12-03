-- Appointment slot for queued arrivals and pickup times.
alter table jobs add column if not exists appointment_at text not null default '';

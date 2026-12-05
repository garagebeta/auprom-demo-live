#!/usr/bin/env python3
"""สร้าง supabase/tests/remote_smoke_auprom_mt_test.sql: ชุดทดสอบสั้นสำหรับ schema auprom_mt_test บนฐานทดสอบที่เจ้าของอนุมัติ
ใช้ข้อมูลสมมติจาก supabase/tests/fixtures เท่านั้น และลบข้อมูลทดสอบทั้งหมดก่อนจบ (undo_import + ลบ app_users สมมติ)
ผลลัพธ์: ตาราง (name, ok, detail) หนึ่งชุด — ไม่แตะ schema อื่น"""
import json, pathlib, secrets
root = pathlib.Path(__file__).resolve().parent.parent
fx = root / "supabase/tests/fixtures"
S = "auprom_mt_test"
def dq(s):
    tag = "j" + secrets.token_hex(6)
    return f"${tag}${s}${tag}$"
a = json.dumps(json.load(open(fx / "garage-a.json")), ensure_ascii=False)
b = json.dumps(json.load(open(fx / "garage-b.json")), ensure_ascii=False)
side = json.dumps(json.load(open(fx / "side-a.json")), ensure_ascii=False)
OA = "00000000-0000-4000-8000-0000000000a1"; OB = "00000000-0000-4000-8000-0000000000b1"
MULTI = "00000000-0000-4000-8000-0000000000c1"; VIEW = "00000000-0000-4000-8000-0000000000e1"; MECH = "00000000-0000-4000-8000-0000000000d1"
CRE = "00000000-0000-4000-8000-0000000000f1"; ACC = "00000000-0000-4000-8000-0000000000a2"; QC = "00000000-0000-4000-8000-0000000000b2"
def as_user(sub, garage_expr):
    return (f"set role authenticated; select set_config('request.jwt.claims', '{{\"sub\":\"{sub}\",\"role\":\"authenticated\"}}', false); "
            f"select set_config('app.garage_id', coalesce(({garage_expr})::text, ''), false);")
def back():
    return "reset role; select set_config('request.jwt.claims', '', false); select set_config('app.garage_id', '', false); select set_config('request.headers', '', false);"
GA = f"(select garage_id from {S}.garages where slug='mt-smoke-a')"
GB = f"(select garage_id from {S}.garages where slug='mt-smoke-b')"
sql = f"""-- สร้างโดย scripts/gen-remote-test-mt.py — ทดสอบ {S} ด้วยข้อมูลสมมติ แล้วลบทิ้งทั้งหมด
create temp table r (n serial, name text, ok boolean, detail text);
grant all on r to authenticated; grant all on sequence r_n_seq to authenticated;
create temp table ids (k text primary key, v uuid);
insert into r (name, ok, detail) select 'tables with garage_id = 36', count(*) = 36, count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace join pg_attribute a on a.attrelid = c.oid and a.attname = 'garage_id' where n.nspname = '{S}' and c.relkind = 'r';
insert into r (name, ok, detail) select 'all tables RLS on', count(*) = 0, count(*)::text from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = '{S}' and c.relkind = 'r' and not c.relrowsecurity;
insert into r (name, ok, detail) select 'anon has no usage', not has_schema_privilege('anon', '{S}', 'usage'), '';
insert into ids values ('batch_a', {S}.import_garage_json({dq(a)}::jsonb, 'mt-smoke-a', 'owner-a@example.test', {dq(side)}::jsonb));
insert into ids values ('batch_b', {S}.import_garage_json({dq(b)}::jsonb, 'mt-smoke-b', 'owner-b@example.test'));
insert into r (name, ok, detail) select 'import A jobs=3 dup=1', count(*) = 3 and count(*) filter (where duplicate_flag) = 1, count(*)::text from {S}.jobs where garage_id = {GA};
insert into r (name, ok, detail) select 'import B jobs=2', count(*) = 2, count(*)::text from {S}.jobs where garage_id = {GB};
insert into r (name, ok, detail) select 'reconcile A: every check matches (skips accepted)', count(*) = 0, coalesce(string_agg(check_name, '; '), '') from {S}.reconcile_garage_json({dq(a)}::jsonb, {GA}, {dq(side)}::jsonb, true) where not ok;
insert into r (name, ok, detail) select 'reconcile B: every check matches (skips accepted)', count(*) = 0, coalesce(string_agg(check_name, '; '), '') from {S}.reconcile_garage_json({dq(b)}::jsonb, {GB}, '{{}}'::jsonb, true) where not ok;
insert into r (name, ok, detail) select 'platform_admins table exists and is empty', count(*) = 0, count(*)::text from {S}.platform_admins;
update {S}.app_users set auth_user_id = '{OA}' where email = 'owner-a@example.test';
update {S}.app_users set auth_user_id = '{OB}' where email = 'owner-b@example.test';
select {S}.ensure_app_user('{MULTI}', 'multi@example.test'), {S}.ensure_app_user('{VIEW}', 'viewer@example.test'), {S}.ensure_app_user('{MECH}', 'mech@example.test'),
       {S}.ensure_app_user('{CRE}', 'creator@example.test'), {S}.ensure_app_user('{ACC}', 'acct@example.test'), {S}.ensure_app_user('{QC}', 'qc@example.test');
insert into {S}.memberships (garage_id, user_id, role) select {GA}, user_id, 'advisor' from {S}.app_users where email = 'multi@example.test';
insert into {S}.memberships (garage_id, user_id, role) select {GB}, user_id, 'manager' from {S}.app_users where email = 'multi@example.test';
insert into {S}.memberships (garage_id, user_id, role) select {GA}, user_id, 'viewer' from {S}.app_users where email = 'viewer@example.test';
insert into {S}.memberships (garage_id, user_id, role) select {GA}, user_id, 'mechanic' from {S}.app_users where email = 'mech@example.test';
insert into {S}.memberships (garage_id, user_id, role) select {GA}, user_id, 'creator' from {S}.app_users where email = 'creator@example.test';
insert into {S}.memberships (garage_id, user_id, role) select {GA}, user_id, 'accountant' from {S}.app_users where email = 'acct@example.test';
insert into {S}.memberships (garage_id, user_id, role) select {GA}, user_id, 'qc_inspector' from {S}.app_users where email = 'qc@example.test';
update {S}.staff set user_id = (select user_id from {S}.app_users where email = 'mech@example.test') where garage_id = {GA} and display_name = 'ช่างเอ';
insert into ids select 'ga', {GA}; insert into ids select 'gb', {GB};
grant select on ids to authenticated;
create temp table jx (id text primary key, j jsonb);
grant all on jx to authenticated;
{as_user(OA, "select v from ids where k='ga'")}
insert into jx select e ->> 'id', e from jsonb_array_elements({S}.app_export_garage() -> 'jobs') e;
insert into r (name, ok, detail) select 'owner A sees A jobs (3)', count(*) = 3, count(*)::text from {S}.jobs;
insert into r (name, ok, detail) select 'owner A sees 0 rows of B', count(*) = 0, count(*)::text from {S}.customers where garage_id = (select v from ids where k='gb');
{back()}
{as_user(OA, "select v from ids where k='gb'")}
insert into r (name, ok, detail) select 'owner A selecting B (not member) sees 0', count(*) = 0, count(*)::text from {S}.jobs;
{back()}
{as_user(OA, "null")}
insert into r (name, ok, detail) select 'no active garage sees 0 jobs', count(*) = 0, count(*)::text from {S}.jobs;
insert into r (name, ok, detail) select 'no active garage still lists own garage', count(*) = 1, count(*)::text from {S}.garages;
{back()}
{as_user(MULTI, "select v from ids where k='ga'")}
insert into r (name, ok, detail) select 'multi user on A sees only A', count(distinct garage_id) = 1 and min(garage_id::text) = (select v::text from ids where k='ga'), count(*)::text from {S}.customers;
{back()}
{as_user(MULTI, "select v from ids where k='gb'")}
insert into r (name, ok, detail) select 'multi user on B sees only B', count(distinct garage_id) = 1 and min(garage_id::text) = (select v::text from ids where k='gb'), count(*)::text from {S}.customers;
do $x$ begin
  insert into {S}.customers (garage_id, name) values ((select v from ids where k='ga'), 'cross write');
  insert into r (name, ok, detail) values ('write into A while on B is refused', false, 'insert succeeded');
exception when insufficient_privilege then
  insert into r (name, ok, detail) values ('write into A while on B is refused', true, sqlerrm);
end $x$;
{back()}
set role authenticated; select set_config('request.jwt.claims', '{{"sub":"{OA}"}}', false);
select set_config('request.headers', json_build_object('x-garage-id', (select v from ids where k='ga'))::text, false);
insert into r (name, ok, detail) select 'active garage via x-garage-id header', count(*) = 3, count(*)::text from {S}.jobs;
{back()}
{as_user(VIEW, "select v from ids where k='ga'")}
insert into r (name, ok, detail) select 'viewer reads', count(*) = 3, count(*)::text from {S}.jobs;
do $x$ begin
  insert into {S}.customers (garage_id, name) values ((select v from ids where k='ga'), 'viewer write');
  insert into r (name, ok, detail) values ('viewer cannot insert', false, 'insert succeeded');
exception when insufficient_privilege then
  insert into r (name, ok, detail) values ('viewer cannot insert', true, sqlerrm);
end $x$;
with u as (update {S}.jobs set notes = 'viewer edit' returning 1) insert into r (name, ok, detail) select 'viewer cannot update', count(*) = 0, count(*)::text from u;
{back()}
{as_user(MECH, "select v from ids where k='ga'")}
insert into r (name, ok, detail) select 'mechanic sees only assigned job j1', string_agg(legacy_id, ',') = 'j1', string_agg(legacy_id, ',') from {S}.jobs;
insert into r (name, ok, detail) select 'mechanic reads 0 stock items', count(*) = 0, count(*)::text from {S}.stock_items;
insert into r (name, ok, detail) select 'mechanic reads 0 stock moves', count(*) = 0, count(*)::text from {S}.stock_moves;
do $x$ begin
  insert into {S}.stock_items (garage_id, branch_id, name) values ((select v from ids where k='ga'), (select branch_id from {S}.branches where garage_id = (select v from ids where k='ga')), 'mechanic stock');
  insert into r (name, ok, detail) values ('mechanic cannot insert stock', false, 'insert succeeded');
exception when insufficient_privilege then
  insert into r (name, ok, detail) values ('mechanic cannot insert stock', true, sqlerrm);
end $x$;
with u as (update {S}.stock_items set qty = qty + 1 returning 1) insert into r (name, ok, detail) select 'mechanic cannot update stock', count(*) = 0, count(*)::text from u;
with d as (delete from {S}.stock_items returning 1) insert into r (name, ok, detail) select 'mechanic cannot delete stock', count(*) = 0, count(*)::text from d;
{back()}
{as_user(MULTI, "select v from ids where k='ga'")}
insert into r (name, ok, detail) select 'advisor (clerk) reads stock', count(*) > 0, count(*)::text from {S}.stock_items;
{back()}
{as_user(VIEW, "select v from ids where k='ga'")}
insert into r (name, ok, detail) select 'viewer reads stock', count(*) > 0, count(*)::text from {S}.stock_items;
with u as (update {S}.stock_items set qty = qty + 1 returning 1) insert into r (name, ok, detail) select 'viewer cannot update stock', count(*) = 0, count(*)::text from u;
do $x$ begin
  perform {S}.app_save_garage('{{"shop":{{}},"jobs":[]}}'::jsonb);
  insert into r (name, ok, detail) values ('viewer cannot app_save_garage', false, 'save succeeded');
exception when insufficient_privilege then
  insert into r (name, ok, detail) values ('viewer cannot app_save_garage', true, sqlerrm);
end $x$;
{back()}
{as_user(MECH, "select v from ids where k='ga'")}
do $x$ begin
  perform {S}.app_save_garage('{{"shop":{{}},"jobs":[]}}'::jsonb);
  insert into r (name, ok, detail) values ('mechanic cannot app_save_garage', false, 'save succeeded');
exception when insufficient_privilege then
  insert into r (name, ok, detail) values ('mechanic cannot app_save_garage', true, sqlerrm);
end $x$;
create temp table mine on commit preserve rows as select e ->> 'id' as id, e as j from jsonb_array_elements({S}.app_export_garage() -> 'jobs') e;
insert into r (name, ok, detail) select 'mechanic sees only assigned jobs (1..2 of 3)', count(*) between 1 and 2, count(*)::text from mine;
select {S}.app_save_job((select j from mine order by id limit 1) || '{{"notes":"mech remote save"}}'::jsonb);
insert into r (name, ok, detail) select 'mechanic app_save_job on assigned job', count(*) = 1, count(*)::text from {S}.jobs where notes = 'mech remote save';
insert into r (name, ok, detail) select 'mechanic still sees the job after save', count(*) = 1, count(*)::text from {S}.jobs where legacy_id = (select id from mine order by id limit 1);
insert into r (name, ok, detail) select 'mechanic still reads 0 stock after job save', count(*) = 0, count(*)::text from {S}.stock_items;
do $x$ begin
  perform {S}.app_save_job((select j from jx where id not in (select id from mine) order by id limit 1) || '{{"notes":"mech sneaky"}}'::jsonb);
  insert into r (name, ok, detail) values ('mechanic cannot app_save_job on unassigned job', false, 'save succeeded');
exception when insufficient_privilege then
  insert into r (name, ok, detail) values ('mechanic cannot app_save_job on unassigned job', true, sqlerrm);
end $x$;
do $x$ begin
  perform {S}.app_save_job('{{"id":"mech-new","jobNumber":"MECH-1"}}'::jsonb);
  insert into r (name, ok, detail) values ('mechanic cannot create a job', false, 'save succeeded');
exception when insufficient_privilege then
  insert into r (name, ok, detail) values ('mechanic cannot create a job', true, sqlerrm);
end $x$;
select {S}.app_append_history(jsonb_build_object('id', 'smoke-h-mech', 'jobId', (select id from mine order by id limit 1), 'jobNumber', 'SMK-1', 'action', 'update',
  'actor', jsonb_build_object('email', 'forged@evil.test', 'staffName', 'ช่างทดสอบ'), 'changes', jsonb_build_array(jsonb_build_object('field','notes','label','หมายเหตุ','from','','to','x','kind','other'))));
insert into r (name, ok, detail) select 'history: mechanic appends for assigned job, email forced from login', count(*) = 1 and min(e -> 'actor' ->> 'email') = 'mech@example.test', count(*)::text from jsonb_array_elements({S}.app_read_history('2000-01-01', '2100-01-01')) e where e ->> 'id' = 'smoke-h-mech';
do $x$ begin
  perform {S}.app_append_history(jsonb_build_object('id', 'smoke-h-bad', 'jobId', (select id from jx where id not in (select id from mine) order by id limit 1), 'action', 'update'));
  insert into r (name, ok, detail) values ('history: mechanic cannot append for unassigned job', false, 'append succeeded');
exception when insufficient_privilege then
  insert into r (name, ok, detail) values ('history: mechanic cannot append for unassigned job', true, sqlerrm);
end $x$;
insert into r (name, ok, detail) select 'history: mechanic reads only own-job entries', count(*) >= 1 and bool_and(e ->> 'jobId' in (select id from mine)), count(*)::text from jsonb_array_elements({S}.app_read_history('2000-01-01', '2100-01-01')) e;
{back()}
{as_user(OA, "select v from ids where k='ga'")}
insert into r (name, ok, detail) select 'history: owner A reads imported (h1) + mechanic entry', count(*) filter (where e ->> 'id' = 'h1') = 1 and count(*) filter (where e ->> 'id' = 'smoke-h-mech') = 1, count(*)::text from jsonb_array_elements({S}.app_read_history('2000-01-01', '2100-01-01')) e;
{back()}
{as_user(OB, "select v from ids where k='gb'")}
insert into r (name, ok, detail) select 'history: owner B sees no history of A', count(*) = 0, count(*)::text from jsonb_array_elements({S}.app_read_history('2000-01-01', '2100-01-01')) e;
do $x$ begin
  perform {S}.app_read_history('2000-01-01', '2100-01-01');
  perform set_config('app.garage_id', (select v::text from ids where k='ga'), false);
  perform {S}.app_read_history('2000-01-01', '2100-01-01');
  insert into r (name, ok, detail) values ('history: owner B cannot read A by switching garage', false, 'read succeeded');
exception when insufficient_privilege then
  insert into r (name, ok, detail) values ('history: owner B cannot read A by switching garage', true, sqlerrm);
end $x$;
{back()}
insert into r (name, ok, detail) select 'all 3 A jobs still exist after mechanic save', count(*) = 3, count(*)::text from {S}.jobs where garage_id = (select v from ids where k='ga');
insert into r (name, ok, detail) select 'unassigned job untouched', count(*) = 0, count(*)::text from {S}.jobs where notes = 'mech sneaky';
{as_user(VIEW, "select v from ids where k='ga'")}
do $x$ begin
  perform {S}.app_save_job((select j from jx order by id limit 1));
  insert into r (name, ok, detail) values ('viewer cannot app_save_job', false, 'save succeeded');
exception when insufficient_privilege then
  insert into r (name, ok, detail) values ('viewer cannot app_save_job', true, sqlerrm);
end $x$;
{back()}
{as_user(CRE, "select v from ids where k='ga'")}
insert into r (name, ok, detail) select 'creator reads stock', count(*) > 0, count(*)::text from {S}.stock_items;
with u as (update {S}.stock_items set qty = qty + 1 returning 1) insert into r (name, ok, detail) select 'creator cannot update stock', count(*) = 0, count(*)::text from u;
{back()}
{as_user(ACC, "select v from ids where k='ga'")}
insert into r (name, ok, detail) select 'accountant reads stock', count(*) > 0, count(*)::text from {S}.stock_items;
with u as (update {S}.stock_items set qty = qty + 1 returning 1) insert into r (name, ok, detail) select 'accountant cannot update stock', count(*) = 0, count(*)::text from u;
{back()}
{as_user(QC, "select v from ids where k='ga'")}
insert into r (name, ok, detail) select 'qc_inspector reads stock', count(*) > 0, count(*)::text from {S}.stock_items;
with u as (update {S}.stock_items set qty = qty + 1 returning 1) insert into r (name, ok, detail) select 'qc_inspector cannot update stock', count(*) = 0, count(*)::text from u;
{back()}
{as_user(OA, "select v from ids where k='ga'")}
do $x$ begin
  perform {S}.create_garage('mt-smoke-c', 'smoke c');
  insert into r (name, ok, detail) values ('garage owner (not platform admin) cannot create a garage', false, 'create succeeded');
exception when insufficient_privilege then
  insert into r (name, ok, detail) values ('garage owner (not platform admin) cannot create a garage', true, sqlerrm);
end $x$;
insert into r (name, ok, detail) select 'owner A can read own stock', count(*) > 0, count(*)::text from {S}.stock_items;
{back()}
do $x$ begin
  insert into {S}.jobs (garage_id, branch_id, job_no, customer_id)
  values ((select v from ids where k='ga'), (select branch_id from {S}.branches where garage_id = (select v from ids where k='ga')),
          'X-1', (select customer_id from {S}.customers where garage_id = (select v from ids where k='gb') limit 1));
  insert into r (name, ok, detail) values ('cross-garage FK refused', false, 'insert succeeded');
exception when foreign_key_violation then
  insert into r (name, ok, detail) values ('cross-garage FK refused', true, sqlerrm);
end $x$;
do $x$ begin
  insert into {S}.jobs (garage_id, branch_id, job_no) values ((select v from ids where k='ga'), (select branch_id from {S}.branches where garage_id = (select v from ids where k='ga')), 'OP-2612-001');
  insert into r (name, ok, detail) values ('duplicate job no per branch refused', false, 'insert succeeded');
exception when unique_violation then
  insert into r (name, ok, detail) values ('duplicate job no per branch refused', true, sqlerrm);
end $x$;
-- ล้างข้อมูลทดสอบทั้งหมด
select {S}.undo_import((select v from ids where k='batch_a')), {S}.undo_import((select v from ids where k='batch_b'));
delete from {S}.app_users where email in ('owner-a@example.test','owner-b@example.test','multi@example.test','viewer@example.test','mech@example.test','creator@example.test','acct@example.test','qc@example.test');
insert into r (name, ok, detail) select 'cleanup: no garages/users left', (select count(*) from {S}.garages) = 0 and (select count(*) from {S}.app_users) = 0,
  (select count(*) from {S}.garages)::text || '/' || (select count(*) from {S}.app_users)::text;
select name, ok, detail from r order by n;
"""
out = root / "supabase/tests/remote_smoke_auprom_mt_test.sql"
out.write_text(sql)
print(out)

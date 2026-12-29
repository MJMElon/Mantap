-- CMMS 2 project (qcvbzzdbbqmnrljfnxjp). Already run by Claude on 2026-12-28; safe to run again.
-- Diesel Usage Record and Machine Service & Maintenance saved with no signal are sent later from the
-- phone's outbox. Each saved form carries a client_uid made on the phone, so a send that is retried
-- after a cut-off (the row was written, the phone never heard back) is recognised and never makes a
-- second record.

-- 1. Diesel: one row per client_uid
alter table public.machinery_fuel_records add column if not exists client_uid uuid;
create unique index if not exists machinery_fuel_records_client_uid_key
  on public.machinery_fuel_records (client_uid) where client_uid is not null;

-- 2. Service / repair cases: one case per client_uid
alter table public.machinery_cases add column if not exists client_uid uuid;
create unique index if not exists machinery_cases_client_uid_key
  on public.machinery_cases (client_uid) where client_uid is not null;

-- 3. machinery_submit_case: p_data.client_uid → the case already made with it is returned (no second
--    case); a new case stores it. Patched in place so the rest of the function stays exactly as it is.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.machinery_submit_case(uuid,text,jsonb)'::regprocedure);
  if position('v_uid' in d) > 0 then return; end if; -- already done
  d := replace(d,
    E'  r public.machinery_cases;\nbegin',
    E'  r public.machinery_cases;\n  v_uid uuid := nullif(p_data ->> ''client_uid'', '''')::uuid;\nbegin');
  d := replace(d,
    E'  if p_type not in (',
    E'  if v_uid is not null then\n    select * into c from public.machinery_cases where client_uid = v_uid;\n    if c.id is not null then return c; end if; -- sent before: the same case\n  end if;\n  if p_type not in (');
  d := replace(d,
    E'urgent, request_id, solved_at, solved_by, solved_by_email)',
    E'urgent, request_id, solved_at, solved_by, solved_by_email, client_uid)');
  d := replace(d,
    E'case when v_done then now() end, case when v_done then auth.uid() end, case when v_done then me_email end)',
    E'case when v_done then now() end, case when v_done then auth.uid() end, case when v_done then me_email end, v_uid)');
  if position('v_uid)' in d) = 0 or position('client_uid = v_uid' in d) = 0 then
    raise exception 'machinery_submit_case changed: patch not applied, check the function by hand';
  end if;
  execute d;
end $$;

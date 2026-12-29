-- PORT project (pxzvayptwpvuvlenmdwp). Run once in the SQL editor. Safe to run again.
--
-- The Mantap Stock page now sends only the records changed on that phone, each with updated_at =
-- when it was changed there. This makes the database keep the newer of two edits: a row sent with
-- an OLDER updated_at than the one already saved (a phone that was offline sends a change made
-- before somebody else's) is skipped instead of overwriting the newer one.
--
-- Writers that do not send updated_at (Plantation Operation on the computer, other screens) are not
-- affected: their save is stamped with now() and always goes through, as before.
--
-- Until this is run the phone still works: it notices the column is missing and sends without it
-- (then the last send wins, as before — but only for rows that phone changed).

create or replace function public.port_keep_newer_row()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.updated_at is null then new.updated_at := now(); end if;
    return new;
  end if;
  -- UPDATE (also the update half of an upsert)
  if new.updated_at is null or new.updated_at = old.updated_at then
    new.updated_at := now();            -- a writer that did not say when: now
  elsif old.updated_at is not null and new.updated_at < old.updated_at then
    return null;                        -- older than what is saved: keep the saved row
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['port_items','port_locations','port_transactions','port_manuring_rounds',
                           'port_fieldmaint_rounds','port_maint_claims','port_chem_ingredients','port_rainfall_txns']
  loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('alter table public.%I add column if not exists updated_at timestamptz', t);
    execute format('update public.%I set updated_at = now() where updated_at is null', t);
    execute format('alter table public.%I alter column updated_at set default now()', t);
    execute format('drop trigger if exists port_keep_newer_row on public.%I', t);
    execute format('create trigger port_keep_newer_row before insert or update on public.%I
                    for each row execute function public.port_keep_newer_row()', t);
  end loop;
end $$;

-- Check: every table listed should show updated_at = yes and the trigger.
select c.relname as table_name,
       exists (select 1 from information_schema.columns i where i.table_schema = 'public' and i.table_name = c.relname and i.column_name = 'updated_at') as updated_at,
       exists (select 1 from pg_trigger g where g.tgrelid = c.oid and g.tgname = 'port_keep_newer_row') as trigger_on
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and c.relname like 'port\_%' escape '\'
   and c.relname in ('port_items','port_locations','port_transactions','port_manuring_rounds','port_fieldmaint_rounds','port_maint_claims','port_chem_ingredients','port_rainfall_txns')
 order by 1;

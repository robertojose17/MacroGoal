-- New clients persist unknown fiber as NULL. Keep legacy numeric defaults
-- and existing data untouched. Preserve explicit zero and copy NULL unchanged.
do $optional_fiber$
declare
  target oid := 'public.copy_diary_items_v1(uuid,date,date,uuid[])'::regprocedure;
  original text := pg_catalog.pg_get_functiondef(target);
  old_expression constant text := 'r.protein,r.carbs,r.fats,coalesce(r.fiber,0),r.grams';
  new_expression constant text := 'r.protein,r.carbs,r.fats,case when scan #> ''{portion,fiber}'' = ''null''::jsonb then null else r.fiber end,r.grams';
begin
  perform pg_catalog.set_config('lock_timeout','5s',true);
  if pg_catalog.md5(original) <> '62f3ea19c3fa20a7f2000f6d4eb8f42f' or
     position(old_expression in original)=0 or
     (select p.prosecdef from pg_catalog.pg_proc p where p.oid=target) then
    raise exception 'Diary copy baseline changed; no changes applied';
  end if;
  alter table public.meal_items alter column fiber drop not null;
  alter table public.favorites alter column per100_fiber drop not null;
  execute replace(original,old_expression,new_expression);
end
$optional_fiber$;

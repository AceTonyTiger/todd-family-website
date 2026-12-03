-- Tighten inherited execution privileges on the legacy public-schema RLS
-- event-trigger function. The trigger remains enabled and owned by postgres;
-- callers do not need EXECUTE rights to use an event trigger.
do $migration$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke all on function public.rls_auto_enable() from public, anon, authenticated, service_role;
  end if;
end
$migration$;

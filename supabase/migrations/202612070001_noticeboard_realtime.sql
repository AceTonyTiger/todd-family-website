-- Realtime refresh signals for the authenticated Family Noticeboard.
-- Row visibility continues to be enforced by table RLS policies.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='family_notice_posts'
  ) then
    alter publication supabase_realtime add table public.family_notice_posts;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='family_notice_replies'
  ) then
    alter publication supabase_realtime add table public.family_notice_replies;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname='supabase_realtime' and schemaname='public' and tablename='family_notice_likes'
  ) then
    alter publication supabase_realtime add table public.family_notice_likes;
  end if;
end
$$;

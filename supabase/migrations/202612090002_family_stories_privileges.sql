-- Apply explicit grants after the initial story tables are installed.
revoke all on public.family_stories, public.family_story_photos, public.family_story_people from public,anon,authenticated;
grant select,insert,update,delete on public.family_stories, public.family_story_photos, public.family_story_people to authenticated;

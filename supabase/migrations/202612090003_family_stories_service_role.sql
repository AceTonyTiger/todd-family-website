-- These user-owned records do not use service-role access; caller RLS governs all operations.
revoke all on public.family_stories, public.family_story_photos, public.family_story_people from service_role;

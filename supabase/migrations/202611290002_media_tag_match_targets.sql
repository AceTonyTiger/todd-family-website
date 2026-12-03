-- Add event/location tag review targets where they are not already present.
-- Some deployed/local 202611290001 revisions already included these fields,
-- so this follow-up must be safe on either supported baseline.
alter table public.family_media_tag_reviews
  add column if not exists candidate_event_ids uuid[] not null default '{}',
  add column if not exists matched_event_id uuid,
  add column if not exists candidate_location_ids uuid[] not null default '{}',
  add column if not exists matched_location_id uuid;

do $migration$
begin
  if not exists (
    select 1 from pg_constraint c
    where c.conrelid = 'public.family_media_tag_reviews'::regclass
      and c.contype = 'f'
      and pg_get_constraintdef(c.oid) like 'FOREIGN KEY (family_id, matched_event_id)%'
  ) then
    alter table public.family_media_tag_reviews
      add constraint media_tag_review_event_same_family_fk
      foreign key (family_id, matched_event_id)
      references public.family_events(family_id, id) on delete restrict;
  end if;

  if not exists (
    select 1 from pg_constraint c
    where c.conrelid = 'public.family_media_tag_reviews'::regclass
      and c.contype = 'f'
      and pg_get_constraintdef(c.oid) like 'FOREIGN KEY (family_id, matched_location_id)%'
  ) then
    alter table public.family_media_tag_reviews
      add constraint media_tag_review_location_same_family_fk
      foreign key (family_id, matched_location_id)
      references public.family_locations(family_id, id) on delete restrict;
  end if;
end
$migration$;

-- Explicit residence data is separate from GEDCOM birth and death places.
alter table public.family_locations
  add column region text,
  add column country text,
  add column location_kind text not null default 'other'
    check (location_kind in ('residence','birth','death','event','education','work','other'));

alter table public.family_members add column residence_location_id uuid;
alter table public.family_members
  add constraint family_members_residence_location_fk
  foreign key (family_id,residence_location_id)
  references public.family_locations(family_id,id) on delete restrict;

create index family_members_residence_location_idx
  on public.family_members(family_id,residence_location_id)
  where residence_location_id is not null;

comment on column public.family_members.residence_location_id is
  'Current residence for a living person or last known residence for a deceased person. Never infer from birth/death place.';
comment on column public.family_locations.location_kind is
  'Separates residence locations from historical birth, death, event, education and work places.';

-- Existing family_members/family_locations RLS and grants are intentionally retained.
-- Default sensitive location policy and existing profile privacy rules protect residence data.

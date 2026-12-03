-- Keep precise residence details administrator-only. Family-visible rows contain
-- only an approximate point and, only when explicitly selected, a display address.
alter table public.family_locations
  add column address_display_mode text not null default 'town_country'
    check (address_display_mode in ('town_country', 'full_address')),
  add column display_address text,
  add constraint family_locations_full_address_display_check
    check ((address_display_mode = 'town_country' and display_address is null) or
           (address_display_mode = 'full_address' and nullif(btrim(display_address), '') is not null));

create table public.family_location_private_details (
  family_id uuid not null,
  location_id uuid not null,
  formatted_address text not null,
  address_line1 text,
  address_line2 text,
  street text,
  house_number text,
  postcode text,
  exact_latitude double precision not null check (exact_latitude between -90 and 90),
  exact_longitude double precision not null check (exact_longitude between -180 and 180),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  primary key (family_id, location_id),
  foreign key (family_id, location_id)
    references public.family_locations(family_id, id) on delete cascade,
  check (exact_latitude <> 0 or exact_longitude <> 0)
);

alter table public.family_location_private_details enable row level security;
revoke all on table public.family_location_private_details from public, anon, authenticated;
grant select, insert, update, delete on table public.family_location_private_details to authenticated;

create policy residence_private_admin_select on public.family_location_private_details
  for select to authenticated
  using ((select private.is_family_administrator(family_id)));
create policy residence_private_admin_insert on public.family_location_private_details
  for insert to authenticated
  with check ((select private.is_family_administrator(family_id)));
create policy residence_private_admin_update on public.family_location_private_details
  for update to authenticated
  using ((select private.is_family_administrator(family_id)))
  with check ((select private.is_family_administrator(family_id)));
create policy residence_private_admin_delete on public.family_location_private_details
  for delete to authenticated
  using ((select private.is_family_administrator(family_id)));

comment on table public.family_location_private_details is
  'Precise residence address and coordinates. Read/write access is administrator-only; family map rows retain city-level coordinates unless an administrator opts to display the full address.';
comment on column public.family_locations.display_address is
  'Optional family-visible formatted address. Populated only when an administrator explicitly chooses full_address; otherwise null.';
comment on column public.family_locations.address_display_mode is
  'Defaults to town_country; full_address must be explicitly selected by an administrator.';

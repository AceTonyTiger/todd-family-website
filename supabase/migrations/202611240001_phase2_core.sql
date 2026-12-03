-- The Todd Family: Phase 2 core schema. Review before applying to any remote project.
-- This migration is additive. It contains no DROP/TRUNCATE statements.

create schema if not exists private;

create table public.families (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text not null unique,
  subtitle text not null default 'Our Story, Through the Generations',
  created_at timestamptz not null default now()
);

create table public.family_user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text not null default '',
  avatar_path text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.family_memberships (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('administrator', 'family_member', 'read_only')),
  status text not null default 'invited' check (status in ('invited', 'active', 'suspended', 'revoked')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (family_id, user_id),
  unique (family_id, id)
);

create table public.family_invitations (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  email text not null,
  role text not null default 'family_member' check (role in ('administrator', 'family_member', 'read_only')),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'expired', 'revoked')),
  auth_user_id uuid references auth.users(id) on delete set null,
  invited_by uuid not null references auth.users(id) on delete restrict,
  expires_at timestamptz not null default (now() + interval '7 days'),
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index family_invitations_one_pending_email
  on public.family_invitations (family_id, lower(email)) where status = 'pending';

create table public.family_settings (
  family_id uuid primary key references public.families(id) on delete cascade,
  site_title text not null default 'The Todd Family',
  site_subtitle text not null default 'Our Story, Through the Generations',
  hero_image_path text not null default '/images/highlands-dawn.jpg',
  appearance jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

create table public.family_feature_settings (
  family_id uuid not null references public.families(id) on delete cascade,
  feature_key text not null,
  enabled boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  primary key (family_id, feature_key)
);

create table public.family_locations (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  label text not null,
  place_text text,
  latitude double precision,
  longitude double precision,
  sensitivity text not null default 'sensitive' check (sensitivity in ('general', 'sensitive', 'child')),
  moderation_status text not null default 'approved' check (moderation_status in ('pending', 'approved')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (family_id, id),
  check ((latitude is null and longitude is null) or (latitude between -90 and 90 and longitude between -180 and 180))
);

-- Archive people are deliberately separate from Auth users and website profiles.
create table public.family_members (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  given_names text not null default '',
  surname text not null default '',
  maiden_or_previous_names text[] not null default '{}',
  biography text not null default '',
  birth_date date,
  birth_date_end date,
  birth_date_text text,
  birth_date_precision text not null default 'unknown' check (birth_date_precision in ('exact', 'approximate', 'before', 'after', 'between', 'year', 'month', 'unknown')),
  death_date date,
  death_date_end date,
  death_date_text text,
  death_date_precision text not null default 'unknown' check (death_date_precision in ('exact', 'approximate', 'before', 'after', 'between', 'year', 'month', 'unknown')),
  birth_location_id uuid,
  death_location_id uuid,
  living_status text not null default 'unknown' check (living_status in ('living', 'deceased', 'unknown')),
  sensitivity text not null default 'sensitive' check (sensitivity in ('general', 'sensitive', 'child')),
  moderation_status text not null default 'pending' check (moderation_status in ('pending', 'approved')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (family_id, id),
  foreign key (family_id, birth_location_id) references public.family_locations(family_id, id) on delete restrict,
  foreign key (family_id, death_location_id) references public.family_locations(family_id, id) on delete restrict,
  check (birth_date_end is null or birth_date is null or birth_date_end >= birth_date),
  check (death_date_end is null or death_date is null or death_date_end >= death_date)
);

create table public.family_relationships (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  person_1_id uuid,
  person_2_id uuid not null,
  relationship_type text not null check (relationship_type in ('parent', 'spouse', 'partner', 'step_parent', 'adoptive_parent', 'guardian', 'sibling', 'other')),
  sensitivity text not null default 'sensitive' check (sensitivity in ('general', 'sensitive', 'child')),
  confidence text not null default 'known' check (confidence in ('known', 'probable', 'possible', 'unknown')),
  start_date date,
  end_date date,
  start_date_text text,
  end_date_text text,
  notes text not null default '',
  moderation_status text not null default 'pending' check (moderation_status in ('pending', 'approved')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (family_id, id),
  foreign key (family_id, person_1_id) references public.family_members(family_id, id) on delete cascade,
  foreign key (family_id, person_2_id) references public.family_members(family_id, id) on delete cascade,
  check (person_1_id is not null or relationship_type in ('parent', 'step_parent', 'adoptive_parent', 'guardian')),
  check (person_1_id is not null or confidence = 'unknown'),
  check (person_1_id is null or person_1_id <> person_2_id),
  check (end_date is null or start_date is null or end_date >= start_date)
);

create table public.family_events (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  event_type text not null check (event_type in ('birth', 'marriage', 'partnership', 'divorce', 'death', 'residence', 'education', 'occupation', 'military_service', 'migration', 'achievement', 'tradition', 'other')),
  title text not null,
  description text not null default '',
  event_date date,
  event_date_end date,
  event_date_text text,
  event_date_precision text not null default 'unknown' check (event_date_precision in ('exact', 'approximate', 'before', 'after', 'between', 'year', 'month', 'unknown')),
  place_text text,
  location_id uuid,
  sensitivity text not null default 'sensitive' check (sensitivity in ('general', 'sensitive', 'child')),
  moderation_status text not null default 'pending' check (moderation_status in ('pending', 'approved')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (family_id, id),
  foreign key (family_id, location_id) references public.family_locations(family_id, id) on delete restrict,
  check (event_date_end is null or event_date is null or event_date_end >= event_date)
);

create table public.family_event_people (
  family_id uuid not null,
  event_id uuid not null,
  family_member_id uuid not null,
  role text not null default 'participant',
  primary key (event_id, family_member_id),
  foreign key (family_id, event_id) references public.family_events(family_id, id) on delete cascade,
  foreign key (family_id, family_member_id) references public.family_members(family_id, id) on delete cascade
);

create table public.family_sources (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  title text not null,
  citation text not null default '',
  repository text,
  url text,
  source_date_text text,
  sensitivity text not null default 'sensitive' check (sensitivity in ('general', 'sensitive', 'child')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (family_id, id)
);

create table public.family_source_citations (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null,
  source_id uuid not null,
  family_member_id uuid,
  relationship_id uuid,
  event_id uuid,
  citation_detail text not null default '',
  foreign key (family_id, source_id) references public.family_sources(family_id, id) on delete cascade,
  foreign key (family_id, family_member_id) references public.family_members(family_id, id) on delete cascade,
  foreign key (family_id, relationship_id) references public.family_relationships(family_id, id) on delete cascade,
  foreign key (family_id, event_id) references public.family_events(family_id, id) on delete cascade,
  check (num_nonnulls(family_member_id, relationship_id, event_id) = 1)
);

create table public.family_media_references (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  bucket_id text not null default 'family-archive-private',
  object_path text not null,
  media_kind text not null check (media_kind in ('photo', 'video', 'audio', 'document', 'other')),
  title text not null default '',
  description text not null default '',
  file_size_bytes bigint check (file_size_bytes is null or file_size_bytes >= 0),
  captured_date date,
  captured_date_text text,
  captured_date_precision text not null default 'unknown' check (captured_date_precision in ('exact', 'approximate', 'before', 'after', 'between', 'year', 'month', 'unknown')),
  sensitivity text not null default 'sensitive' check (sensitivity in ('general', 'sensitive', 'child')),
  checksum_sha256 text,
  original_media_id uuid,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (family_id, id),
  unique (bucket_id, object_path),
  check (split_part(object_path, '/', 1) = family_id::text),
  foreign key (family_id, original_media_id) references public.family_media_references(family_id, id) on delete restrict
);

create table public.family_media_people (
  family_id uuid not null,
  media_id uuid not null,
  family_member_id uuid not null,
  role text not null default 'depicted',
  primary key (media_id, family_member_id),
  foreign key (family_id, media_id) references public.family_media_references(family_id, id) on delete cascade,
  foreign key (family_id, family_member_id) references public.family_members(family_id, id) on delete cascade
);

create table public.family_activity_logs (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  actor_user_id uuid references auth.users(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  created_at timestamptz not null default now()
);

-- GEDCOM staging is separate from committed family records. Raw parsed records are private.
create table public.family_imports (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null references public.families(id) on delete cascade,
  format text not null check (format in ('gedcom', 'csv', 'other')),
  source_filename text not null,
  file_sha256 text,
  storage_object_path text,
  status text not null default 'uploaded' check (status in ('uploaded', 'preview', 'validated', 'committed', 'rolled_back', 'failed')),
  total_records integer not null default 0,
  valid_records integer not null default 0,
  error_count integer not null default 0,
  duplicate_count integer not null default 0,
  initiated_by uuid not null references auth.users(id) on delete restrict,
  previewed_at timestamptz,
  committed_at timestamptz,
  rolled_back_at timestamptz,
  summary jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (family_id, id)
);

create table public.family_import_records (
  id uuid primary key default gen_random_uuid(),
  family_id uuid not null,
  import_id uuid not null,
  record_type text not null check (record_type in ('INDI', 'FAM', 'NOTE', 'SOUR', 'OBJE', 'EVEN', 'other')),
  original_xref text not null,
  raw_record jsonb not null default '{}'::jsonb,
  duplicate_fingerprint text,
  duplicate_candidate_member_id uuid,
  validation_state text not null default 'unreviewed' check (validation_state in ('unreviewed', 'valid', 'warning', 'error', 'duplicate')),
  validation_errors jsonb not null default '[]'::jsonb,
  mapped_entity_type text,
  mapped_entity_id uuid,
  created_at timestamptz not null default now(),
  unique (import_id, original_xref),
  foreign key (family_id, import_id) references public.family_imports(family_id, id) on delete cascade,
  foreign key (family_id, duplicate_candidate_member_id) references public.family_members(family_id, id) on delete restrict
);

create index family_members_family_status on public.family_members(family_id, moderation_status);
create index family_relationships_family_people on public.family_relationships(family_id, person_1_id, person_2_id);
create index family_events_family_date on public.family_events(family_id, event_date);
create index family_memberships_user_status on public.family_memberships(user_id, status);
create index family_invitations_family_status on public.family_invitations(family_id, status, expires_at);
create index family_media_family_sensitivity on public.family_media_references(family_id, sensitivity);
create index family_import_records_fingerprint on public.family_import_records(family_id, duplicate_fingerprint);

create function private.is_active_family_member(target_family_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.family_memberships m
    where m.family_id = target_family_id and m.user_id = (select auth.uid()) and m.status = 'active'
  );
$$;

create function private.is_family_administrator(target_family_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.family_memberships m
    where m.family_id = target_family_id and m.user_id = (select auth.uid())
      and m.status = 'active' and m.role = 'administrator'
  );
$$;

create function private.can_contribute_family(target_family_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.family_memberships m
    where m.family_id = target_family_id and m.user_id = (select auth.uid())
      and m.status = 'active' and m.role in ('administrator', 'family_member')
  );
$$;

create function private.can_view_family_member(target_family_id uuid, target_member_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_family_administrator(target_family_id)) or (
    (select private.is_active_family_member(target_family_id)) and exists (
      select 1 from public.family_members p
      where p.family_id = target_family_id and p.id = target_member_id
        and p.moderation_status = 'approved' and p.sensitivity = 'general'
        and p.living_status = 'deceased'
    )
  );
$$;

create function private.can_view_family_event(target_family_id uuid, target_event_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_family_administrator(target_family_id)) or (
    (select private.is_active_family_member(target_family_id)) and exists (
      select 1 from public.family_events e
      where e.family_id = target_family_id and e.id = target_event_id
        and e.moderation_status = 'approved' and e.sensitivity = 'general'
        and not exists (
          select 1 from public.family_event_people ep
          where ep.family_id = e.family_id and ep.event_id = e.id
            and not (select private.can_view_family_member(ep.family_id, ep.family_member_id))
        )
    )
  );
$$;

create function private.can_view_family_relationship(target_family_id uuid, target_relationship_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_family_administrator(target_family_id)) or (
    (select private.is_active_family_member(target_family_id)) and exists (
      select 1 from public.family_relationships r
      where r.family_id = target_family_id and r.id = target_relationship_id
        and r.moderation_status = 'approved' and r.sensitivity = 'general'
        and (r.person_1_id is null or (select private.can_view_family_member(r.family_id, r.person_1_id)))
        and (select private.can_view_family_member(r.family_id, r.person_2_id))
    )
  );
$$;

create function private.can_view_family_source(target_family_id uuid, target_source_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_family_administrator(target_family_id)) or (
    (select private.is_active_family_member(target_family_id)) and exists (
      select 1 from public.family_sources s
      where s.family_id = target_family_id and s.id = target_source_id and s.sensitivity = 'general'
    )
  );
$$;

create function private.can_view_family_media(target_family_id uuid, target_media_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_family_administrator(target_family_id)) or (
    (select private.is_active_family_member(target_family_id)) and exists (
      select 1 from public.family_media_references mr
      where mr.family_id = target_family_id and mr.id = target_media_id
        and mr.sensitivity = 'general'
        and not exists (
          select 1 from public.family_media_people mp
          where mp.family_id = mr.family_id and mp.media_id = mr.id
            and not (select private.can_view_family_member(mp.family_id, mp.family_member_id))
        )
    )
  );
$$;

create function private.can_view_family_profile(target_user_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.family_memberships viewer
    join public.family_memberships subject on subject.family_id = viewer.family_id
    where viewer.user_id = (select auth.uid()) and viewer.status = 'active'
      and viewer.role = 'administrator' and subject.user_id = target_user_id
  );
$$;

create function private.can_write_family_object(object_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.family_memberships m
    where m.family_id::text = (storage.foldername(object_name))[1]
      and m.user_id = (select auth.uid()) and m.status = 'active'
      and m.role in ('administrator', 'family_member')
  );
$$;

create function private.is_family_object_admin(object_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.family_memberships m
    where m.family_id::text = (storage.foldername(object_name))[1]
      and m.user_id = (select auth.uid()) and m.status = 'active'
      and m.role = 'administrator'
  );
$$;

create function public.accept_family_invitation(invitation_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare invite public.family_invitations%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select * into invite from public.family_invitations i
  where i.id = invitation_id
    and i.auth_user_id = (select auth.uid())
    and lower(i.email) = lower(coalesce((select auth.jwt() ->> 'email'), ''))
    and i.status = 'pending' and i.expires_at > now()
  for update;

  if not found then raise exception 'Invitation is invalid or expired' using errcode = '42501'; end if;

  update public.family_memberships m set status = 'active', updated_at = now()
  where m.family_id = invite.family_id and m.user_id = (select auth.uid())
    and m.role = invite.role and m.status = 'invited';
  if not found then raise exception 'No matching pending membership' using errcode = '42501'; end if;

  update public.family_invitations set status = 'accepted', accepted_at = now()
  where id = invite.id;
  insert into public.family_activity_logs(family_id, actor_user_id, action, entity_type, entity_id)
  values (invite.family_id, (select auth.uid()), 'accepted_invitation', 'family_invitations', invite.id);
  return true;
end;
$$;

create function public.provision_family_invitation(
  target_invitation_id uuid,
  target_family_id uuid,
  target_user_id uuid,
  target_email text,
  target_role text,
  target_inviter_id uuid
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare resulting_invitation_id uuid; affected integer; current_status text;
begin
  if target_role not in ('administrator', 'family_member', 'read_only')
    or lower(btrim(target_email)) = '' then
    raise exception 'Invalid invitation details' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.family_memberships m
    where m.family_id = target_family_id and m.user_id = target_inviter_id
      and m.role = 'administrator' and m.status = 'active'
  ) then
    raise exception 'Administrator access required' using errcode = '42501';
  end if;

  select m.status into current_status from public.family_memberships m
  where m.family_id = target_family_id and m.user_id = target_user_id for update;
  if current_status = 'active' then
    raise exception 'Account already has active family access' using errcode = '23505';
  end if;

  insert into public.family_invitations (id, family_id, email, role, status, auth_user_id, invited_by)
  values (target_invitation_id, target_family_id, lower(btrim(target_email)), target_role, 'pending', target_user_id, target_inviter_id)
  on conflict (family_id, lower(email)) where status = 'pending'
  do update set id = excluded.id, role = excluded.role, auth_user_id = excluded.auth_user_id,
    invited_by = excluded.invited_by, expires_at = now() + interval '7 days'
  returning id into resulting_invitation_id;

  insert into public.family_memberships (family_id, user_id, role, status, invited_by, updated_at)
  values (target_family_id, target_user_id, target_role, 'invited', target_inviter_id, now())
  on conflict (family_id, user_id) do update set role = excluded.role, status = 'invited',
    invited_by = excluded.invited_by, updated_at = now()
  where public.family_memberships.status in ('invited', 'revoked', 'suspended');
  get diagnostics affected = row_count;
  if affected <> 1 then raise exception 'Membership could not be provisioned' using errcode = '23505'; end if;

  insert into public.family_activity_logs(family_id, actor_user_id, action, entity_type, entity_id)
  values (target_family_id, target_inviter_id, 'invited', 'family_memberships', null);
  return resulting_invitation_id;
end;
$$;

-- Persist an invitation identifier before Auth sends its email. If email
-- delivery succeeds but subsequent provisioning fails, an administrator retry
-- can recover the same pending row and link instead of orphaning the invite.
create function public.prepare_family_invitation(
  target_invitation_id uuid,
  target_family_id uuid,
  target_email text,
  target_role text,
  target_inviter_id uuid
)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare resulting_invitation_id uuid;
begin
  if target_role not in ('administrator', 'family_member', 'read_only')
    or lower(btrim(target_email)) = '' then
    raise exception 'Invalid invitation details' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.family_memberships m
    where m.family_id = target_family_id and m.user_id = target_inviter_id
      and m.role = 'administrator' and m.status = 'active'
  ) then raise exception 'Administrator access required' using errcode = '42501'; end if;

  insert into public.family_invitations (id, family_id, email, role, status, auth_user_id, invited_by)
  values (target_invitation_id, target_family_id, lower(btrim(target_email)), target_role, 'pending', null, target_inviter_id)
  on conflict (family_id, lower(email)) where status = 'pending'
  do update set role = excluded.role, invited_by = excluded.invited_by,
    expires_at = now() + interval '7 days'
  returning id into resulting_invitation_id;
  return resulting_invitation_id;
end;
$$;

create function public.revoke_family_membership(target_family_id uuid, target_membership_id uuid, actor_user_id uuid)
returns boolean language plpgsql security definer set search_path = ''
as $$
declare target public.family_memberships%rowtype; active_admin_count integer;
begin
  -- Serialize membership revocations for one family so two administrators cannot
  -- concurrently pass the final-admin check and remove each other.
  perform 1 from public.families f where f.id = target_family_id for update;
  if not found then raise exception 'Family not found' using errcode = 'P0002'; end if;
  if not exists (
    select 1 from public.family_memberships m
    where m.family_id = target_family_id and m.user_id = actor_user_id
      and m.role = 'administrator' and m.status = 'active'
  ) then raise exception 'Administrator access required' using errcode = '42501'; end if;

  select * into target from public.family_memberships m
  where m.family_id = target_family_id and m.id = target_membership_id for update;
  if not found then raise exception 'Membership not found' using errcode = 'P0002'; end if;
  if target.user_id = actor_user_id then raise exception 'Administrators cannot revoke themselves' using errcode = '23514'; end if;
  if target.role = 'administrator' and target.status = 'active' then
    select count(*) into active_admin_count from public.family_memberships m
    where m.family_id = target_family_id and m.role = 'administrator' and m.status = 'active';
    if active_admin_count <= 1 then raise exception 'Cannot revoke the last active administrator' using errcode = '23514'; end if;
  end if;

  update public.family_memberships set status = 'revoked', updated_at = now()
  where id = target.id and family_id = target_family_id;
  update public.family_invitations set status = 'revoked', revoked_at = now()
  where family_id = target_family_id and auth_user_id = target.user_id and status = 'pending';
  insert into public.family_activity_logs(family_id, actor_user_id, action, entity_type, entity_id)
  values (target_family_id, actor_user_id, 'revoked', 'family_memberships', target.id);
  return true;
end;
$$;

create function private.create_profile_for_auth_user()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.family_user_profiles(user_id, email, display_name)
  values (new.id, coalesce(new.email, ''), coalesce(new.raw_user_meta_data ->> 'full_name', ''))
  on conflict (user_id) do update set email = excluded.email;
  return new;
end;
$$;
create trigger on_auth_user_created_profile
  after insert on auth.users for each row execute function private.create_profile_for_auth_user();
create trigger on_auth_user_email_updated_profile
  after update of email on auth.users for each row execute function private.create_profile_for_auth_user();

create function private.log_family_entity_change()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare row_family_id uuid; row_id uuid;
begin
  if tg_op = 'DELETE' then row_family_id := old.family_id; row_id := old.id;
  else row_family_id := new.family_id; row_id := new.id;
  end if;
  insert into public.family_activity_logs(family_id, actor_user_id, action, entity_type, entity_id)
  values (row_family_id, (select auth.uid()), lower(tg_op), tg_table_name, row_id);
  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;

create trigger family_members_activity after insert or update or delete on public.family_members
  for each row execute function private.log_family_entity_change();
create trigger family_relationships_activity after insert or update or delete on public.family_relationships
  for each row execute function private.log_family_entity_change();
create trigger family_events_activity after insert or update or delete on public.family_events
  for each row execute function private.log_family_entity_change();
create trigger family_locations_activity after insert or update or delete on public.family_locations
  for each row execute function private.log_family_entity_change();

revoke all on function private.create_profile_for_auth_user() from public, anon, authenticated;
revoke all on function private.log_family_entity_change() from public, anon, authenticated;

alter table public.families enable row level security;
alter table public.family_user_profiles enable row level security;
alter table public.family_memberships enable row level security;
alter table public.family_invitations enable row level security;
alter table public.family_settings enable row level security;
alter table public.family_feature_settings enable row level security;
alter table public.family_locations enable row level security;
alter table public.family_members enable row level security;
alter table public.family_relationships enable row level security;
alter table public.family_events enable row level security;
alter table public.family_event_people enable row level security;
alter table public.family_sources enable row level security;
alter table public.family_source_citations enable row level security;
alter table public.family_media_references enable row level security;
alter table public.family_media_people enable row level security;
alter table public.family_activity_logs enable row level security;
alter table public.family_imports enable row level security;
alter table public.family_import_records enable row level security;

create policy families_member_read on public.families for select to authenticated
  using ((select private.is_active_family_member(id)));
create policy families_admin_update on public.families for update to authenticated
  using ((select private.is_family_administrator(id))) with check ((select private.is_family_administrator(id)));

create policy profile_self_read on public.family_user_profiles for select to authenticated
  using (user_id = (select auth.uid()) or (select private.can_view_family_profile(user_id)));
create policy profile_self_update on public.family_user_profiles for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy membership_self_or_admin_read on public.family_memberships for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_family_administrator(family_id)));
-- Deliberately no authenticated INSERT/UPDATE/DELETE policies for memberships.

create policy invitation_admin_read on public.family_invitations for select to authenticated
  using ((select private.is_family_administrator(family_id)));
create policy invitation_invitee_read on public.family_invitations for select to authenticated
  using (auth_user_id = (select auth.uid()) and status = 'pending' and expires_at > now());
-- Invitation writes are reserved for verified Edge Functions using server-side credentials.

create policy family_settings_member_read on public.family_settings for select to authenticated
  using ((select private.is_active_family_member(family_id)));
create policy family_settings_admin_update on public.family_settings for update to authenticated
  using ((select private.is_family_administrator(family_id))) with check ((select private.is_family_administrator(family_id)));

create policy feature_settings_member_read on public.family_feature_settings for select to authenticated
  using ((select private.is_active_family_member(family_id)));
create policy feature_settings_admin_insert on public.family_feature_settings for insert to authenticated
  with check ((select private.is_family_administrator(family_id)) and (feature_key not in ('time-capsule', 'future-ai') or enabled = false));
create policy feature_settings_admin_update on public.family_feature_settings for update to authenticated
  using ((select private.is_family_administrator(family_id)))
  with check ((select private.is_family_administrator(family_id)) and (feature_key not in ('time-capsule', 'future-ai') or enabled = false));
create policy feature_settings_admin_delete on public.family_feature_settings for delete to authenticated
  using ((select private.is_family_administrator(family_id)));

create policy locations_member_read on public.family_locations for select to authenticated
  using ((select private.is_family_administrator(family_id)) or (
    (select private.is_active_family_member(family_id)) and moderation_status = 'approved' and sensitivity = 'general'
  ));
create policy locations_contribute_pending on public.family_locations for insert to authenticated
  with check ((select private.can_contribute_family(family_id)) and moderation_status = 'pending' and created_by = (select auth.uid()));
create policy locations_admin_manage on public.family_locations for all to authenticated
  using ((select private.is_family_administrator(family_id))) with check ((select private.is_family_administrator(family_id)));

create policy family_members_member_read on public.family_members for select to authenticated
  using ((select private.can_view_family_member(family_id, id)));
create policy family_members_contribute_pending on public.family_members for insert to authenticated
  with check ((select private.can_contribute_family(family_id)) and moderation_status = 'pending' and created_by = (select auth.uid()));
create policy family_members_admin_manage on public.family_members for all to authenticated
  using ((select private.is_family_administrator(family_id))) with check ((select private.is_family_administrator(family_id)));

create policy relationships_member_read on public.family_relationships for select to authenticated
  using ((select private.can_view_family_relationship(family_id, id)));
create policy relationships_contribute_pending on public.family_relationships for insert to authenticated
  with check ((select private.can_contribute_family(family_id)) and moderation_status = 'pending' and created_by = (select auth.uid()));
create policy relationships_admin_manage on public.family_relationships for all to authenticated
  using ((select private.is_family_administrator(family_id))) with check ((select private.is_family_administrator(family_id)));

create policy events_member_read on public.family_events for select to authenticated
  using ((select private.can_view_family_event(family_id, id)));
create policy events_contribute_pending on public.family_events for insert to authenticated
  with check ((select private.can_contribute_family(family_id)) and moderation_status = 'pending' and created_by = (select auth.uid()));
create policy events_admin_manage on public.family_events for all to authenticated
  using ((select private.is_family_administrator(family_id))) with check ((select private.is_family_administrator(family_id)));

create policy event_people_member_read on public.family_event_people for select to authenticated
  using ((select private.can_view_family_event(family_id, event_id))
    and (select private.can_view_family_member(family_id, family_member_id)));
create policy event_people_admin_manage on public.family_event_people for all to authenticated
  using ((select private.is_family_administrator(family_id))) with check ((select private.is_family_administrator(family_id)));

create policy sources_member_read on public.family_sources for select to authenticated
  using ((select private.can_view_family_source(family_id, id)));
create policy sources_admin_manage on public.family_sources for all to authenticated
  using ((select private.is_family_administrator(family_id))) with check ((select private.is_family_administrator(family_id)));

create policy citations_member_read on public.family_source_citations for select to authenticated
  using ((select private.can_view_family_source(family_id, source_id))
    and (family_member_id is null or (select private.can_view_family_member(family_id, family_member_id)))
    and (relationship_id is null or (select private.can_view_family_relationship(family_id, relationship_id)))
    and (event_id is null or (select private.can_view_family_event(family_id, event_id))));
create policy citations_admin_manage on public.family_source_citations for all to authenticated
  using ((select private.is_family_administrator(family_id))) with check ((select private.is_family_administrator(family_id)));

create policy media_member_read on public.family_media_references for select to authenticated
  using ((select private.can_view_family_media(family_id, id)));
create policy media_admin_manage on public.family_media_references for all to authenticated
  using ((select private.is_family_administrator(family_id))) with check ((select private.is_family_administrator(family_id)));

create policy media_people_member_read on public.family_media_people for select to authenticated
  using ((select private.can_view_family_media(family_id, media_id))
    and (select private.can_view_family_member(family_id, family_member_id)));
create policy media_people_admin_manage on public.family_media_people for all to authenticated
  using ((select private.is_family_administrator(family_id))) with check ((select private.is_family_administrator(family_id)));

create policy activity_admin_read on public.family_activity_logs for select to authenticated
  using ((select private.is_family_administrator(family_id)));
-- Activity log insert/update/delete are not granted to browser roles.

create policy imports_admin_read on public.family_imports for select to authenticated
  using ((select private.is_family_administrator(family_id)));
create policy import_records_admin_read on public.family_import_records for select to authenticated
  using ((select private.is_family_administrator(family_id)));
-- Import staging writes are reserved for a later server-side importer.

-- Restrict only the private helper schema here. Do not change project-wide public
-- schema grants; each archive relation below receives table-scoped grants.
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to authenticated;
revoke all on function private.is_active_family_member(uuid) from public, anon;
revoke all on function private.is_family_administrator(uuid) from public, anon;
revoke all on function private.can_contribute_family(uuid) from public, anon;
revoke all on function private.can_view_family_member(uuid, uuid) from public, anon;
revoke all on function private.can_view_family_event(uuid, uuid) from public, anon;
revoke all on function private.can_view_family_relationship(uuid, uuid) from public, anon;
revoke all on function private.can_view_family_source(uuid, uuid) from public, anon;
revoke all on function private.can_view_family_media(uuid, uuid) from public, anon;
revoke all on function private.can_view_family_profile(uuid) from public, anon;
revoke all on function private.can_write_family_object(text) from public, anon;
revoke all on function private.is_family_object_admin(text) from public, anon;
grant execute on function private.is_active_family_member(uuid) to authenticated;
grant execute on function private.is_family_administrator(uuid) to authenticated;
grant execute on function private.can_contribute_family(uuid) to authenticated;
grant execute on function private.can_view_family_member(uuid, uuid) to authenticated;
grant execute on function private.can_view_family_event(uuid, uuid) to authenticated;
grant execute on function private.can_view_family_relationship(uuid, uuid) to authenticated;
grant execute on function private.can_view_family_source(uuid, uuid) to authenticated;
grant execute on function private.can_view_family_media(uuid, uuid) to authenticated;
grant execute on function private.can_view_family_profile(uuid) to authenticated;
grant execute on function private.can_write_family_object(text) to authenticated;
grant execute on function private.is_family_object_admin(text) to authenticated;
revoke all on function public.accept_family_invitation(uuid) from public, anon;
grant execute on function public.accept_family_invitation(uuid) to authenticated;
revoke all on function public.provision_family_invitation(uuid, uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.provision_family_invitation(uuid, uuid, uuid, text, text, uuid) to service_role;
revoke all on function public.prepare_family_invitation(uuid, uuid, text, text, uuid) from public, anon, authenticated;
grant execute on function public.prepare_family_invitation(uuid, uuid, text, text, uuid) to service_role;
revoke all on function public.revoke_family_membership(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.revoke_family_membership(uuid, uuid, uuid) to service_role;

revoke all on public.families, public.family_user_profiles, public.family_memberships,
  public.family_invitations, public.family_settings, public.family_feature_settings,
  public.family_locations, public.family_members, public.family_relationships,
  public.family_events, public.family_event_people, public.family_sources,
  public.family_source_citations, public.family_media_references,
  public.family_media_people, public.family_activity_logs, public.family_imports, public.family_import_records
  from public, anon, authenticated, service_role;

grant select on public.families, public.family_user_profiles, public.family_memberships,
  public.family_invitations, public.family_settings, public.family_feature_settings,
  public.family_locations, public.family_members, public.family_relationships,
  public.family_events, public.family_event_people, public.family_sources,
  public.family_source_citations, public.family_media_references,
  public.family_media_people, public.family_activity_logs, public.family_imports, public.family_import_records to authenticated;
-- The Edge Functions use the server-only service role for these lookups after
-- verifying the caller's JWT and active family membership. Hosted postgres
-- defaults retain MAINTAIN/REFERENCES/TRIGGER/TRUNCATE for service_role, so
-- revoke every default table privilege above and restore only this narrow set.
grant select on public.families, public.family_user_profiles,
  public.family_memberships, public.family_invitations to service_role;
-- Invitation failure recovery records an audit event through the server-only
-- client; it does not need read or mutation access to the rest of the archive.
grant insert on public.family_activity_logs to service_role;
grant update (display_name, avatar_path) on public.family_user_profiles to authenticated;
grant update (name, subtitle) on public.families to authenticated;
grant update (site_title, site_subtitle, hero_image_path, appearance, updated_by) on public.family_settings to authenticated;
grant insert, update, delete on public.family_feature_settings to authenticated;
grant insert, update, delete on public.family_locations, public.family_members, public.family_relationships, public.family_events to authenticated;
grant insert, update, delete on public.family_event_people to authenticated;
grant insert, update, delete on public.family_sources, public.family_source_citations, public.family_media_references to authenticated;
grant insert, update, delete on public.family_media_people to authenticated;

-- Keep REST schema usage available to the authenticated API role without
-- letting API roles create arbitrary objects in the shared public schema.
revoke create on schema public from public, anon, authenticated;

-- Private bucket: one family UUID is the first path segment. Existing buckets
-- are explicitly hardened on conflict.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('family-archive-private', 'family-archive-private', false, 15728640,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'audio/mpeg', 'audio/mp4', 'video/mp4'])
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Browser roles cannot read or mint Storage URLs directly for this bucket.
-- The JWT-checked create-family-media-url function first queries media metadata
-- with the caller's RLS token, then signs the exact path for at most 60 seconds.
create policy family_private_storage_read on storage.objects for select to authenticated
  using (bucket_id = 'family-archive-private' and false);
create policy family_private_storage_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'family-archive-private' and (select private.can_write_family_object(name)));
create policy family_private_storage_update on storage.objects for update to authenticated
  using (bucket_id = 'family-archive-private' and (select private.is_family_object_admin(name)))
  with check (bucket_id = 'family-archive-private' and (select private.is_family_object_admin(name)));
create policy family_private_storage_delete on storage.objects for delete to authenticated
  using (bucket_id = 'family-archive-private' and (select private.is_family_object_admin(name)));

-- Restrictive guards ensure an older permissive Storage policy cannot reopen this bucket.
create policy family_archive_anon_guard on storage.objects as restrictive for all to anon
  using (bucket_id <> 'family-archive-private')
  with check (bucket_id <> 'family-archive-private');
create policy family_archive_authenticated_select_guard on storage.objects as restrictive for select to authenticated
  using (bucket_id <> 'family-archive-private');
create policy family_archive_authenticated_insert_guard on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'family-archive-private' or (select private.can_write_family_object(name)));
create policy family_archive_authenticated_update_guard on storage.objects as restrictive for update to authenticated
  using (bucket_id <> 'family-archive-private' or (select private.is_family_object_admin(name)))
  with check (bucket_id <> 'family-archive-private' or (select private.is_family_object_admin(name)));
create policy family_archive_authenticated_delete_guard on storage.objects as restrictive for delete to authenticated
  using (bucket_id <> 'family-archive-private' or (select private.is_family_object_admin(name)));

insert into public.families (name, slug, subtitle)
values ('The Todd Family', 'todd-family', 'Our Story, Through the Generations')
on conflict (slug) do nothing;

insert into public.family_settings (family_id)
select id from public.families where slug = 'todd-family'
on conflict (family_id) do nothing;

insert into public.family_feature_settings (family_id, feature_key, enabled)
select f.id, v.feature_key, (v.feature_key not in ('time-capsule', 'future-ai'))
from public.families f
cross join (values
  ('home'), ('family-tree'), ('family-members'), ('photo-albums'), ('home-movies'),
  ('family-stories'), ('timeline'), ('historical-archive'), ('family-map'), ('remembering'),
  ('family-recipes'), ('family-events'), ('time-capsule'), ('noticeboard'), ('family-statistics'),
  ('personal-scrapbooks'), ('administration'), ('privacy-security'), ('future-ai')
) as v(feature_key)
where f.slug = 'todd-family'
on conflict (family_id, feature_key) do update set
  enabled = case when excluded.feature_key in ('time-capsule', 'future-ai') then false else public.family_feature_settings.enabled end;

comment on table public.family_members is 'Family archive people. Never the same entity as an Auth account.';
comment on table public.family_import_records is 'Restricted GEDCOM staging, original xrefs, validation and duplicate review.';
comment on table public.family_activity_logs is 'Append-only metadata log. No before/after content snapshots.';

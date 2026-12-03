-- Let an authenticated administrator mark duplicate candidates during preview
-- without broadening browser table UPDATE grants on the private import tables.
create or replace function public.set_gedcom_import_duplicate_candidates(
  p_family_id uuid,
  p_import_id uuid,
  p_original_xref text,
  p_candidate_ids uuid[]
) returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not (select private.is_family_administrator(p_family_id)) then
    raise exception 'active administrator required';
  end if;
  if coalesce(array_length(p_candidate_ids, 1), 0) = 0 then
    raise exception 'at least one same-family candidate is required';
  end if;
  if exists (
    select 1
    from unnest(p_candidate_ids) as candidate(id)
    where not exists (
      select 1 from public.family_members member
      where member.family_id = p_family_id and member.id = candidate.id
    )
  ) then
    raise exception 'candidate is outside the family';
  end if;
  update public.family_import_records record
  set duplicate_candidate_member_id = p_candidate_ids[1],
      duplicate_candidate_member_ids = p_candidate_ids,
      validation_state = 'duplicate'
  where record.family_id = p_family_id
    and record.import_id = p_import_id
    and record.record_type = 'INDI'
    and record.original_xref = p_original_xref
    and exists (
      select 1 from public.family_imports import
      where import.family_id = p_family_id and import.id = p_import_id and import.status = 'preview'
    );
  if not found then raise exception 'preview individual record was not found'; end if;
end;
$$;

revoke all on function public.set_gedcom_import_duplicate_candidates(uuid, uuid, text, uuid[]) from public, anon;
grant execute on function public.set_gedcom_import_duplicate_candidates(uuid, uuid, text, uuid[]) to authenticated;

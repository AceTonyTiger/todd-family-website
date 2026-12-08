-- Allow the existing moderated memory contribution workflow to publish planned events.
-- No tables, historical records, or family tree rows are changed by this migration.
create or replace function public.review_family_notice_post(p_family_id uuid,p_post_id uuid,p_decision text,p_note text default '',p_apply jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path=''
as $$
declare
  v_post public.family_notice_posts%rowtype;
  v_attachment public.family_notice_attachments%rowtype;
  v_person_id uuid;
  v_second_id uuid;
  v_new_person uuid;
  v_relationship uuid;
  v_media uuid;
  v_story uuid;
  v_field text;
  v_value text;
  v_people uuid[];
  v_album uuid;
  v_event uuid;
  v_actor uuid:=auth.uid();
begin
  if v_actor is null or not private.is_family_administrator(p_family_id) then raise exception 'administrator access required' using errcode='42501'; end if;
  if p_decision not in ('approved','rejected','needs_info') then raise exception 'invalid review decision'; end if;
  select * into v_post from public.family_notice_posts where family_id=p_family_id and id=p_post_id for update;
  if not found or v_post.post_type<>'contribution' or v_post.deleted_at is not null then raise exception 'contribution is unavailable'; end if;
  if p_decision='approved' and v_post.moderation_status<>'approved' then
    if v_post.category='amendment' then
      v_person_id:=nullif(p_apply->>'target_member_id','')::uuid; v_field:=p_apply->>'field'; v_value:=p_apply->>'value';
      if v_field not in ('given_names','surname','biography','birth_date','death_date','birth_date_text','death_date_text') or v_person_id is null then raise exception 'valid amendment target and field required'; end if;
      if not exists(select 1 from public.family_members where family_id=p_family_id and id=v_person_id) then raise exception 'amendment profile is outside this family'; end if;
      if v_field in ('birth_date','death_date') then execute format('update public.family_members set %I=nullif($1,'''')::date,updated_at=now() where family_id=$2 and id=$3',v_field) using v_value,p_family_id,v_person_id;
      else execute format('update public.family_members set %I=$1,updated_at=now() where family_id=$2 and id=$3',v_field) using coalesce(v_value,''),p_family_id,v_person_id; end if;
    elsif v_post.category='missing_relative' then
      if length(btrim(coalesce(p_apply->>'given_names','')))=0 or length(btrim(coalesce(p_apply->>'surname','')))=0 then raise exception 'new relative name is required'; end if;
      insert into public.family_members(family_id,given_names,surname,birth_date,birth_date_precision,living_status,sensitivity,moderation_status,created_by)
      values(p_family_id,btrim(p_apply->>'given_names'),btrim(p_apply->>'surname'),nullif(p_apply->>'birth_date','')::date,case when nullif(p_apply->>'birth_date','') is null then 'unknown' else 'exact' end,'unknown','general','approved',v_post.author_user_id) returning id into v_new_person;
      v_person_id:=nullif(p_apply->>'related_member_id','')::uuid;
      if v_person_id is not null then
        if not exists(select 1 from public.family_members where family_id=p_family_id and id=v_person_id) then raise exception 'related person is outside this family'; end if;
        v_field:=p_apply->>'relationship_type';
        if v_field not in ('parent','spouse','partner','step_parent','adoptive_parent','guardian','sibling','other') then raise exception 'invalid relationship type'; end if;
        insert into public.family_relationships(family_id,person_1_id,person_2_id,relationship_type,confidence,sensitivity,moderation_status,created_by,notes)
        values(p_family_id,case when v_field in ('parent','step_parent','adoptive_parent','guardian') then v_new_person else v_person_id end,
          case when v_field in ('parent','step_parent','adoptive_parent','guardian') then v_person_id else v_new_person end,v_field,'known','general','approved',v_post.author_user_id,'Approved from a Family Noticeboard contribution') returning id into v_relationship;
      end if;
    elsif v_post.category='relationship' then
      v_person_id:=nullif(p_apply->>'person_1_id','')::uuid; v_second_id:=nullif(p_apply->>'person_2_id','')::uuid; v_field:=p_apply->>'relationship_type';
      if v_person_id is null or v_second_id is null or v_person_id=v_second_id or v_field not in ('parent','spouse','partner','step_parent','adoptive_parent','guardian','sibling','other') then raise exception 'valid relationship details required'; end if;
      if not exists(select 1 from public.family_members where family_id=p_family_id and id=v_person_id) or not exists(select 1 from public.family_members where family_id=p_family_id and id=v_second_id) then raise exception 'relationship profiles are outside this family'; end if;
      insert into public.family_relationships(family_id,person_1_id,person_2_id,relationship_type,confidence,sensitivity,moderation_status,created_by,notes)
      values(p_family_id,v_person_id,v_second_id,v_field,'known','general','approved',v_post.author_user_id,'Approved from a Family Noticeboard contribution') returning id into v_relationship;
    elsif v_post.category='photo' then
      if not exists(select 1 from public.family_notice_attachments where family_id=p_family_id and post_id=p_post_id and media_kind='photo') then raise exception 'photo attachment required'; end if;
      v_album:=nullif(p_apply->>'album_id','')::uuid;
      if v_album is not null and not exists(select 1 from public.family_media_albums where family_id=p_family_id and id=v_album) then raise exception 'album is outside this family'; end if;
      v_people:=array(select jsonb_array_elements_text(coalesce(p_apply->'person_ids','[]'::jsonb))::uuid);
      if exists(select 1 from unnest(v_people) x where not exists(select 1 from public.family_members p where p.family_id=p_family_id and p.id=x)) then raise exception 'photo profile is outside this family'; end if;
      for v_attachment in select * from public.family_notice_attachments where family_id=p_family_id and post_id=p_post_id and media_kind='photo' order by created_at loop
        insert into public.family_media_references(family_id,bucket_id,object_path,media_kind,title,description,file_size_bytes,captured_date,captured_date_text,captured_date_precision,sensitivity,checksum_sha256,created_by,original_filename,thumbnail_object_path,album_id)
        values(p_family_id,'family-noticeboard-private',v_attachment.object_path,'photo',v_post.title,v_post.body,v_attachment.file_size_bytes,nullif(p_apply->>'captured_date','')::date,
          nullif(p_apply->>'captured_date_text',''),case when nullif(p_apply->>'captured_date','') is null then 'unknown' else 'exact' end,'general',v_attachment.checksum_sha256,v_post.author_user_id,v_attachment.original_filename,v_attachment.object_path,v_album) returning id into v_media;
        foreach v_person_id in array v_people loop insert into public.family_media_people(family_id,media_id,family_member_id,role) values(p_family_id,v_media,v_person_id,'depicted') on conflict do nothing; end loop;
      end loop;
    elsif v_post.category='memory' and v_post.suggestion->>'kind'='upcoming_event' then
      insert into public.family_site_content(family_id,feature_key,title,description,body,event_date,event_date_text,event_date_precision,place_text,sensitivity,moderation_status,created_by,updated_by)
      values(p_family_id,'family-events',v_post.title,v_post.body,'',nullif(p_apply->>'event_date','')::date,nullif(p_apply->>'event_date_text',''),
        case when nullif(p_apply->>'event_date','') is null then 'unknown' else 'exact' end,nullif(p_apply->>'place_text',''),'general','approved',v_post.author_user_id,v_actor) returning id into v_story;
    elsif v_post.category='memory' then
      insert into public.family_site_content(family_id,feature_key,title,description,body,event_date,event_date_text,event_date_precision,sensitivity,moderation_status,created_by,updated_by)
      values(p_family_id,'family-stories',v_post.title,'',v_post.body,nullif(p_apply->>'event_date','')::date,nullif(p_apply->>'event_date_text',''),
        case when nullif(p_apply->>'event_date','') is null then 'unknown' else 'exact' end,'general','approved',v_post.author_user_id,v_actor) returning id into v_story;
      v_people:=array(select jsonb_array_elements_text(coalesce(p_apply->'person_ids','[]'::jsonb))::uuid);
      foreach v_person_id in array v_people loop
        if not exists(select 1 from public.family_members where family_id=p_family_id and id=v_person_id) then raise exception 'memory profile is outside this family'; end if;
        insert into public.family_site_content_people(family_id,content_id,family_member_id) values(p_family_id,v_story,v_person_id) on conflict do nothing;
      end loop;
    elsif v_post.category='document' then
      if not exists(select 1 from public.family_notice_attachments where family_id=p_family_id and post_id=p_post_id and media_kind='document') then raise exception 'document attachment required'; end if;
      v_people:=array(select jsonb_array_elements_text(coalesce(p_apply->'person_ids','[]'::jsonb))::uuid);
      foreach v_person_id in array v_people loop
        if not exists(select 1 from public.family_members where family_id=p_family_id and id=v_person_id) then raise exception 'document profile is outside this family'; end if;
        insert into public.family_notice_post_people(family_id,post_id,family_member_id) values(p_family_id,p_post_id,v_person_id) on conflict do nothing;
      end loop;
      for v_attachment in select * from public.family_notice_attachments where family_id=p_family_id and post_id=p_post_id and media_kind='document' loop
        insert into public.family_media_references(family_id,bucket_id,object_path,media_kind,title,description,file_size_bytes,sensitivity,checksum_sha256,created_by,original_filename)
        values(p_family_id,'family-noticeboard-private',v_attachment.object_path,'document',v_post.title,v_post.body,v_attachment.file_size_bytes,'general',v_attachment.checksum_sha256,v_post.author_user_id,v_attachment.original_filename)
        returning id into v_media;
        foreach v_person_id in array v_people loop
          insert into public.family_media_people(family_id,media_id,family_member_id,role) values(p_family_id,v_media,v_person_id,'document_subject') on conflict do nothing;
        end loop;
      end loop;
      v_event:=nullif(p_apply->>'event_id','')::uuid;
      if v_event is not null then
        if not exists(select 1 from public.family_events where family_id=p_family_id and id=v_event) then raise exception 'document event is outside this family'; end if;
        insert into public.family_notice_post_events(family_id,post_id,event_id) values(p_family_id,p_post_id,v_event) on conflict do nothing;
        insert into public.family_media_events(family_id,media_id,event_id)
        select p_family_id,m.id,v_event from public.family_media_references m
        join public.family_notice_attachments a on a.family_id=m.family_id and a.object_path=m.object_path
        where a.family_id=p_family_id and a.post_id=p_post_id and a.media_kind='document'
        on conflict do nothing;
      end if;
    end if;
  end if;
  update public.family_notice_posts set moderation_status=p_decision,moderation_note=coalesce(p_note,''),updated_at=now() where family_id=p_family_id and id=p_post_id;
  insert into public.family_notice_decision_history(family_id,post_id,administrator_user_id,decision,note) values(p_family_id,p_post_id,v_actor,p_decision,coalesce(p_note,''));
  return jsonb_build_object('status',p_decision,'new_person_id',v_new_person,'relationship_id',v_relationship,'media_id',v_media,'story_id',v_story);
end; $$;

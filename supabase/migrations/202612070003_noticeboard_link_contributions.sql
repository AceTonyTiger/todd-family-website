-- Allow useful website links to enter the same administrator review queue as other archive contributions.
-- A useful-link contribution can be reviewed separately from an immediately
-- visible chat link. Approval records the review decision but does not alter tree data.
alter table public.family_notice_posts drop constraint family_notice_posts_check;
alter table public.family_notice_posts add constraint family_notice_posts_workflow_check check (
  (post_type='discussion' and category in ('message','story','link','notice') and moderation_status='approved')
  or (post_type='contribution' and category in ('photo','document','amendment','missing_relative','relationship','memory','link') and moderation_status in ('pending','approved','rejected','needs_info'))
);
drop policy family_notice_posts_insert on public.family_notice_posts;
create policy family_notice_posts_insert on public.family_notice_posts for insert to authenticated with check (
  author_user_id=auth.uid() and private.can_contribute_family(family_id)
  and ((post_type='discussion' and moderation_status='approved' and category in ('message','story','link','notice'))
    or (post_type='contribution' and moderation_status='pending' and category in ('photo','document','amendment','missing_relative','relationship','memory','link')))
);

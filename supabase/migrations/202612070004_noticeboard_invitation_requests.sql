-- Store family website invitation requests in the existing administrator review queue.
-- Approval records the decision; an administrator still creates the actual invitation in User Access.
alter table public.family_notice_posts drop constraint family_notice_posts_workflow_check;
alter table public.family_notice_posts add constraint family_notice_posts_workflow_check check (
  (post_type='discussion' and category in ('message','story','link','notice') and moderation_status='approved')
  or (post_type='contribution' and category in ('photo','document','amendment','missing_relative','relationship','memory','link','invitation_request') and moderation_status in ('pending','approved','rejected','needs_info'))
);
drop policy family_notice_posts_insert on public.family_notice_posts;
create policy family_notice_posts_insert on public.family_notice_posts for insert to authenticated with check (
  author_user_id=auth.uid() and private.can_contribute_family(family_id)
  and ((post_type='discussion' and moderation_status='approved' and category in ('message','story','link','notice'))
    or (post_type='contribution' and moderation_status='pending' and category in ('photo','document','amendment','missing_relative','relationship','memory','link','invitation_request')))
);

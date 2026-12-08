-- Add the invitation request category to the existing post category constraint.
-- The category remains a pending contribution under the workflow and RLS checks.
alter table public.family_notice_posts drop constraint family_notice_posts_category_check;
alter table public.family_notice_posts add constraint family_notice_posts_category_check check (
  category in ('message','story','link','notice','photo','document','amendment','missing_relative','relationship','memory','invitation_request')
);

-- This administrator-only table is never used by service-role browser calls.
revoke all on table public.family_location_private_details from public, anon, service_role;
revoke all on table public.family_location_private_details from authenticated;
grant select, insert, update, delete on table public.family_location_private_details to authenticated;

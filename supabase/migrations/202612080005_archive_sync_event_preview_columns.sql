-- Additional non-sensitive columns needed for the synchronizer's read-only event/location preview.
grant select (description,event_date_end,event_date_precision,place_text)
  on public.family_events to service_role;
grant select (place_text) on public.family_locations to service_role;

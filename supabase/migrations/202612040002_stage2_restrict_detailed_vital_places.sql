-- Do not share place strings that may contain a street number or other
-- address detail. Keep the original event value unchanged for administrators.
update public.family_events set sensitivity='sensitive'
where sensitivity='general' and coalesce(place_text,'') ~ '[0-9]';

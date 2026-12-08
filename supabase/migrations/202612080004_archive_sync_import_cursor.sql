-- Stable pagination for read-only source import record scans in the archive preview.
grant select (id) on public.family_import_records to service_role;

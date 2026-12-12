-- The Rules page's notes on how the app applies the constitution (ruleCatalog.ts) describe one group: Premium Village
-- Banking. Groups made in the app see only their own numbers from cycle_rules. The flag is not granted for update, so
-- only a migration or the SQL editor can turn it on.
alter table public.groups add column constitution_notes boolean not null default false;
update public.groups set constitution_notes = true where name = 'Premium Village Banking';

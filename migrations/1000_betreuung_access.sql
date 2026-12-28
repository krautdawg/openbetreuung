-- Roles, organisation settings, new file purposes and job kinds.
create table betreuung_settings (
  organization_id uuid primary key references organization(id),
  agents_enabled_at timestamptz,                         -- null = no agent token and no API key reaches the product
  agents_enabled_by uuid references app_user(id),
  reminder_mail boolean not null default true,
  reminder_days smallint[] not null default '{28,7,0}' check (cardinality(reminder_days) <= 5),
  updated_at timestamptz not null default now()
);
create trigger zz_bump_updated_at before update on betreuung_settings for each row execute function ov_bump_updated_at();

alter table job drop constraint job_kind_check;
alter table job add constraint job_kind_check check (kind in ('full_export', 'filing_pack', 'guardianship_export'));

-- The chassis rights stay as they are; the three product modules come on top and the names say what the roles are here.
create or replace function ov_seed_builtin_roles(org uuid) returns void language sql as $$
  insert into role (organization_id, builtin_key, name, permissions, restricted_fields) values
  (org, 'admin', 'Betreuer:in',
    '{"guardianships":"write","ledger":"write","filings":"write","persons":"write","communication":"write","documents":"write","settings":"write","audit":"read","exports":"write","api":"write"}', '{}'),
  (org, 'staff', 'Mithilfe',
    '{"guardianships":"write","ledger":"write","filings":"read","persons":"write","communication":"write","documents":"write","settings":"none","audit":"none","exports":"none","api":"none"}', '{}'),
  (org, 'reader', 'Lesezugriff',
    '{"guardianships":"read","ledger":"read","filings":"none","persons":"read","communication":"none","documents":"read","settings":"none","audit":"none","exports":"none","api":"none"}', '{note,birth_date}')
  on conflict (organization_id, builtin_key) do nothing;
$$;
alter table role disable trigger role_builtin_immutable;
update role set name = 'Betreuer:in', permissions = permissions || '{"guardianships":"write","ledger":"write","filings":"write"}' where builtin_key = 'admin';
update role set name = 'Mithilfe', permissions = permissions || '{"guardianships":"write","ledger":"write","filings":"read"}' where builtin_key = 'staff';
update role set permissions = permissions || '{"guardianships":"read","ledger":"read","filings":"none"}' where builtin_key = 'reader';
alter table role enable trigger role_builtin_immutable;

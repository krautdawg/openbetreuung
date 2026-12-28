create table guardianship (
  id uuid primary key default uuidv7(),
  organization_id uuid not null references organization(id),
  person_id uuid not null references person(id),          -- the Betreuter; name, birth date and address live there
  status text not null default 'setup' check (status in ('setup', 'active', 'ended', 'closed')),
  -- court
  court_name text check (length(court_name) between 2 and 120),
  court_street text, court_postal_code text, court_city text,
  file_number text check (length(file_number) between 1 and 60),
  land text check (land in ('BW','BY','BE','BB','HB','HH','HE','MV','NI','NW','RP','SL','SN','ST','SH','TH')),
  ordered_on date,
  effective_on date,                                       -- reference date of the inventory (§ 1835 BGB, § 287 FamFG)
  books_from date,                                         -- first day kept in this app; later than effective_on when taken over mid-way
  review_on date,                                          -- date by which the court reviews the guardianship
  -- duties
  includes_assets boolean,                                 -- Vermögenssorge
  task_areas text[] not null default '{}',
  consent_reservation text check (length(consent_reservation) <= 500),
  relationship text check (relationship in ('parent','child','grandparent','grandchild','sibling','spouse','registered_partner','other_family','personal_bond','none')),
  court_exempt_on date,                                    -- § 1859 (2)
  exemption_lifted_on date,                                -- § 1859 (3)
  initial_report_requested_on date,                        -- § 1864 (1)
  overview_interval_years smallint not null default 1 check (overview_interval_years between 1 and 5),
  receipts_waived_on date,                                 -- § 1865 (3) S. 3
  balance_scope text not null default 'all_assets' check (balance_scope in ('all_assets', 'money_only')),
  pocket_money_cents bigint check (pocket_money_cents > 0),
  pocket_money_agreed_on date,                             -- lump sum agreed with the court on
  allowance_mode text not null default 'undecided' check (allowance_mode in ('undecided', 'flat', 'itemised', 'waived')),
  allowance_payer text not null default 'unknown' check (allowance_payer in ('unknown', 'person', 'state')),
  allowance_first_claimed_on date,
  -- guardian as printed on the papers
  guardian_name text check (length(guardian_name) between 2 and 160),
  guardian_street text, guardian_postal_code text, guardian_city text, guardian_phone text, guardian_email text,
  -- notice to the person about this data (Art. 14 GDPR)
  informed_on date,
  informed_not_reason text check (length(informed_not_reason) between 3 and 500),
  -- locks, written only by the trigger filing_locks (1003)
  inventory_locked boolean not null default false,
  locked_through date,                                     -- last day covered by a final or submitted account or overview
  correcting_from date,                                    -- the one period opened again by a correction; everything else stays locked
  correcting_to date,
  -- end
  end_reason text check (end_reason in ('death', 'lifted', 'guardian_change')),
  end_on date,
  end_known_on date,
  certificate_returned_on date,
  delete_after date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, organization_id),
  check (books_from is null or effective_on is null or books_from >= effective_on),
  check ((status in ('ended', 'closed')) = (end_on is not null)),
  check ((end_on is null) = (end_reason is null)),
  check (status = 'setup' or (effective_on is not null and books_from is not null and relationship is not null and includes_assets is not null)),
  check (locked_through is null or status <> 'setup'),
  check ((correcting_from is null) = (correcting_to is null)),
  check (pocket_money_agreed_on is null or pocket_money_cents is not null)
);
create unique index guardianship_person_live on guardianship (person_id) where status <> 'closed';
create index guardianship_org_idx on guardianship (organization_id, status);
create trigger zz_bump_updated_at before update on guardianship for each row execute function ov_bump_updated_at();
create trigger guardianship_person_not_archived before insert on guardianship for each row execute function ov_person_not_archived('person_id');

-- Files of a guardianship: never served by /files, always by the routes that check the guardianship.
alter table file add column guardianship_id uuid,
  add constraint file_guardianship_fk foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade,
  add constraint file_guardianship_key unique (id, guardianship_id);
alter table file drop constraint file_purpose_check;
alter table file add constraint file_purpose_check check (purpose in ('document','export','signature','receipt','statement','evidence','filing','import'));
alter table file add constraint file_guardianship_purpose check ((purpose in ('receipt','statement','evidence','filing','import')) <= (guardianship_id is not null));
create index file_guardianship_idx on file (guardianship_id) where guardianship_id is not null;

-- Is this day closed for changes? "for share" waits for a running finalisation, which holds the row "for update".
-- opening = true: what stood at the start belongs to the inventory filed here; without one, to the first account.
create function ob_is_locked(gid uuid, d date, opening boolean default false) returns boolean language plpgsql as $$
declare g guardianship;
begin
  select * into g from guardianship where id = gid for share;
  if opening and d <= g.books_from and exists (select from filing where guardianship_id = gid and kind = 'inventory' and covers_to = g.books_from and status <> 'draft') then
    return g.inventory_locked;
  end if;
  return coalesce(d <= g.locked_through, false) and not coalesce(d between g.correcting_from and g.correcting_to, false);
end $$;

-- A closed guardianship is read-only; only the deletion (ov.scrub) gets past.
create function ob_not_closed() returns trigger language plpgsql as $$
declare gid uuid := case when tg_op = 'DELETE' then old.guardianship_id else new.guardianship_id end; s text;
begin
  if current_setting('ov.scrub', true) = 'on' then return case when tg_op = 'DELETE' then old else new end; end if;
  select status into s from guardianship where id = gid for share;
  if s = 'closed' then
    raise exception 'guardianship is closed' using errcode = 'check_violation', constraint = 'guardianship_closed';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

create table asset (                                       -- everything that is not a money account, and every debt
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  guardianship_id uuid not null,
  side text not null check (side in ('asset', 'debt')),
  kind text not null check (kind in ('securities','life_insurance','coop_share','deposit','funeral_provision','claim','real_estate','business','household','valuables','vehicle','equipment','estate_share','inheritance_claim','foreign','other','secured_debt','other_debt')),
  label text not null check (length(label) between 2 and 200),
  details text check (length(details) <= 2000),            -- land register, policy number, use of the property
  share_num smallint not null default 1 check (share_num >= 1),
  share_den smallint not null default 1,
  held_from date not null,                                 -- on books_from for the opening list
  found_on date,                                           -- known only later: counts from this day on
  held_until date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade,
  unique (id, guardianship_id),
  check (share_den >= share_num),
  check (held_until is null or held_until >= held_from),
  check (found_on is null or found_on >= held_from),
  check ((side = 'debt') = (kind in ('secured_debt', 'other_debt')))
);
create index asset_guardianship_idx on asset (guardianship_id);
create trigger zz_bump_updated_at before update on asset for each row execute function ov_bump_updated_at();

create table asset_value (                                 -- full value, the share is applied in sums
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  guardianship_id uuid not null,
  asset_id uuid not null,
  valued_on date not null,
  value_cents bigint not null check (value_cents >= 0),
  basis text not null check (basis in ('statement', 'estimate')),
  evidence_note text check (length(evidence_note) <= 300),
  file_id uuid,
  created_at timestamptz not null default now(),
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade,
  foreign key (asset_id, guardianship_id) references asset (id, guardianship_id) on delete cascade,
  foreign key (file_id, guardianship_id) references file (id, guardianship_id) on delete cascade,
  unique (asset_id, valued_on)
);

create table regular_item (                                -- regular income and expenses of the inventory
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  guardianship_id uuid not null,
  direction text not null check (direction in ('income', 'expense')),
  category text not null,
  label text not null check (length(label) between 2 and 200),
  counterparty text check (length(counterparty) <= 200),   -- who pays, or who is paid; the inventory forms ask for it
  amount_cents bigint not null check (amount_cents > 0),
  interval_months smallint not null check (interval_months in (1, 2, 3, 6, 12)),
  valid_from date not null,
  valid_until date check (valid_until >= valid_from),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade
);
create index regular_item_guardianship_idx on regular_item (guardianship_id);
create trigger zz_bump_updated_at before update on regular_item for each row execute function ov_bump_updated_at();

create table contact_note (                                -- § 1863 (3) Nr. 1 BGB: kind, extent and occasion of personal contact
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  guardianship_id uuid not null,
  happened_on date not null,
  kind text not null check (kind in ('visit', 'outing', 'phone', 'video', 'letter', 'other')),
  place text check (length(place) <= 120),
  minutes smallint check (minutes between 1 and 1440),
  note text check (length(note) <= 4000),
  status text not null default 'confirmed' check (status in ('proposed', 'confirmed')),
  via_agent boolean not null default false,
  created_by uuid references app_user(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade
);
create index contact_note_idx on contact_note (guardianship_id, happened_on);
create trigger zz_bump_updated_at before update on contact_note for each row execute function ov_bump_updated_at();

create table duty_mark (                                   -- what a person adds to a computed duty, and own dates
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  guardianship_id uuid not null,
  rule_key text not null,                                  -- key from src/server/betreuung/duties.ts, or 'own'
  occurrence text not null check (length(occurrence) between 1 and 40),  -- '2026-11-30', 'once', or an id for 'own'
  title text check (length(title) between 2 and 160),
  court_due_on date,
  court_letter_on date,
  note text check (length(note) <= 500),
  done_on date,
  not_needed_reason text check (length(not_needed_reason) between 3 and 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade,
  unique (guardianship_id, rule_key, occurrence),
  check ((rule_key = 'own') = (title is not null)),
  check (rule_key <> 'own' or court_due_on is not null)
);
create trigger zz_bump_updated_at before update on duty_mark for each row execute function ov_bump_updated_at();

create table duty_reminder (                               -- one mail per duty, step and recipient
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  guardianship_id uuid not null,
  user_id uuid not null references app_user(id) on delete cascade,
  rule_key text not null,
  occurrence text not null,
  due_on date not null,
  days_before smallint not null,
  sent_at timestamptz not null default now(),
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade,
  unique (guardianship_id, user_id, rule_key, occurrence, due_on, days_before)
);

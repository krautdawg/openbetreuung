# Design: betreuung-core

## Context

The chassis (Fastify 5 + zod, Kysely on PostgreSQL 18, React 19) gives tenancy, module permissions, an append-only audit
log in the writing transaction, persons with Art. 15 export and anonymisation, a content-addressed file store, a pdfkit
letter renderer, jobs, an hourly housekeeping loop, MCP access generated from OpenAPI, demo mode and two languages. This
change turns it into OpenBetreuung.

Sources: `legal.md` (statutes and 64 court forms; wins on wording),
`product.md` (must list, bank formats, categories), `competition/`. Looks come from `DESIGN.md`, `PRODUCT.md` (both at the
root of this repository) and the prototypes in `docs/design/prototypes/`; this document fixes behaviour and data only. Suite rules:
`docs/BUILDING-A-PRODUCT.md`.

The user is a relative or friend, often older, tired, with one guardianship. The reader of the result is a
Rechtspfleger:in who writes back when a balance does not match.

Terms: *guardianship* = one Betreuung; *the person* = the Betreuter; *paper* = a document for the court (`filing`);
*account* = a money account including the cash box; *cut-off* = the last day of a reporting period.

## Goals / Non-Goals

**Goals**

- From bank export and receipts to papers whose opening balance plus income minus expenses equals the closing balance,
  to the cent, per account and in total.
- Exempt guardians get a short path: balances with proof, no bookkeeping.
- A filed account cannot change by accident; a correction is a new version.
- Five lanes can build at the same time without touching the same file.

**Non-Goals**

- Everything listed under "Nicht in dieser Änderung" in the proposal.
- Any verdict on a single case. The app computes dates from facts, names the paragraph and points to the court (§ 2 (1) RDG).
- Appearance. See `DESIGN.md`.

## Decisions

- **D1 Organisation = the guardian's own area.** One organisation holds one or more guardianships. Separation between
  guardianships is enforced by composite foreign keys `(id, guardianship_id)`, not only by queries: a booking of one
  person cannot point at an account of another. *Alternative:* one organisation per guardianship; rejected, a guardian
  with two parents would need two sign-ins.
- **D2 The person is a chassis `person` row.** Art. 15 export, anonymisation and the replay of erasures after a restore
  then work for the guardianship too. Name, birth date and address live only there.
- **D3 Signed whole cents, one row per account.** `amount_cents` is positive for income and negative for expenses,
  always the full amount as the bank books it. A transfer is two rows tied by a `transfer` row. *Alternative:* double
  entry with contra accounts; rejected, the court wants one sheet per account and a lay person thinks in one.
- **D4 Joint accounts are kept at full amounts and counted by share.** Only then can the bank's closing balance be
  compared. The share is applied per booking so that rounding never breaks the equation (§3.3).
- **D5 Only cut-offs are stored.** `starts_on` of a period is the day after the previous cut-off, or `books_from`. Gaps
  and overlaps cannot be expressed. Moving a cut-off regroups bookings and never touches one.
- **D6 One table for all papers, one lock date, one window.** `filing` holds every version of every paper.
  `guardianship.locked_through` is the last day covered by a final or submitted account or overview. A correction opens
  exactly the period of its paper (`correcting_from … correcting_to`); later periods stay locked, and only one correction is
  open at a time. Triggers derive both from `filing` and compare dates with them, so every write path is covered, including
  future ones. The lock starts at `final`, not at `submitted`: what was printed equals what is stored. *Alternative:* moving
  the lock date back; rejected, correcting year 1 would open the handed-in year 2 as well.
- **D7 The balance check has two independent sides.** The computed balance comes from bookings, the other side from
  `account_statement` (typed from paper, read from the import file, or counted cash). The app never fills one from the
  other.
- **D8 Bank rows are fixed.** Date, amount, counterparty and purpose of an imported row never change; the person adds an
  explanation, a category and receipts. A manual booking is corrected by voiding it and writing a new one.
- **D9 Law as data with a source.** Duty rules, allowance amounts and exemption groups live in
  `src/shared/betreuung/law.ts`, each with paragraph, URL, "as of" date and origin `law`, `court` or `suggestion`.
  The date set by the court always wins.
- **D10 Agents: closed by default, then a short allowlist.** Off per organisation until the guardian switches it on. Then
  reads plus seven writes (§5); every other write needs a person. *Alternative:* a deny list; rejected, a new route would
  be open by accident.
- **D11 IBANs are stored in plain text columns.** Every bank row contains IBANs anyway, so encrypting one column would
  protect nothing. Files are encrypted at rest by the app; the database relies on volume encryption, and
  `docs/operations.md` says so plainly.
- **D12 Taking over a running guardianship is normal.** `books_from` may lie after `effective_on`; the opening balances are
  then the closing balances of the last account filed outside the app. Setup asks whether the inventory was handed in. Only a
  "yes" with its date (stored as `duty_mark.done_on`) settles that duty; with a "no" the books begin on `effective_on`.
- **D13 A second factor is strongly recommended, never required** (Tim, 2026-12-27). `MFA_MODULES` is empty: no module and
  no role is closed for lack of one, admins included. The app recommends it where it matters (notice on the start pages, a
  row in "Jetzt dran", both can be put off for 30 days; Settings, Security; stronger before agent access). Critical actions
  stay behind a fresh confirmation, at most ten minutes old, checked on the server: with the second factor for accounts that
  have one, never with the password there; with the password for accounts without one; with a fresh sign-in at the provider
  for accounts that have neither. Signing in does not count as a confirmation. An operator who wants the factor mandatory
  lists the modules in `MFA_MODULES`. The demo is exempt, as in the chassis.
- **D14 Papers are German in both interface languages.** The English interface explains the German terms and keeps the
  German word next to them.
- **D15 A ledger per account starts on a day** (`ledger_from`), not by a switch. Before it, or without it, the account has
  balances only. An exempt guardian whose exemption is lifted starts the ledger the day after the last filed overview, and
  the declared balance of the day before is its opening. Filed papers do not change.

## 1. Database schema

Conventions as in `migrations/0001_baseline.sql`. Money is `bigint` cents, legally relevant days are `date`, every table
has `organization_id`; child tables carry the composite key `(guardianship_id, organization_id)`. App migrations start at
1000. Kysely types go into `src/server/db.ts` (L0).

The SQL below was applied after the chassis migrations to PostgreSQL 18 on 2026-12-27, together with the worked two years of
§8: the sums match the ones calculated by hand, and the refusals of the triggers were provoked. L0 copies it unchanged.

Trigger refusals raise `check_violation` with a constraint name; L0 maps them to problems in
`src/server/betreuung/refusals.ts`:

| Constraint | Problem (409) |
|---|---|
| `period_locked`, `opening_locked` | same code with hyphen; detail names the paper and offers "Korrektur beginnen" |
| `correction_open` | same code with hyphen; names the paper whose correction is open |
| `later_paper` | same code with hyphen; "Öffne zuerst das spätere Papier wieder" |
| `filing_fixed` | `paper-fixed` |
| `entry_fixed`, `entry_confirmed`, `entry_status` | `entry-fixed` |
| `entry_outside_account`, `account_before_books` | same code with hyphen; the first offers to start the ledger of the account |
| `transfer_halves`, `transfer_fixed` | `transfer-mismatch` |
| `guardianship_closed`, `guardianship_delete` | `guardianship-closed`, `use-deletion` |

### 1000_betreuung_access.sql

```sql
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
```

### 1001_guardianship.sql

```sql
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
```

### 1002_ledger.sql

```sql
create table money_account (
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  guardianship_id uuid not null,
  kind text not null check (kind in ('current', 'savings', 'fixed_deposit', 'cash', 'care_home', 'other')),
  label text not null check (length(label) between 1 and 80),
  bank_name text check (length(bank_name) <= 120),
  iban text check (iban ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{10,30}$'),
  number text check (length(number) <= 40),                -- savings book number
  holder text check (length(holder) <= 160),
  share_num smallint not null default 1 check (share_num >= 1),
  share_den smallint not null default 1,
  blocked text not null default 'unknown' check (blocked in ('yes', 'no', 'unknown')),   -- Sperrvermerk, § 1845 BGB
  self_managed boolean not null default false,            -- the person manages this account alone (§ 1865 (3) S. 4): listed, not counted
  tracked_from date not null,
  opening_cents bigint not null,                           -- full balance at the start of tracked_from, before its bookings
  ledger_from date,                                        -- bookings from this day on; null = balances only. Later than tracked_from: opens with the declared balance of the day before
  opening_evidence text check (length(opening_evidence) <= 300),
  found_on date,                                           -- account that became known only later
  closed_on date,
  position smallint not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade,
  unique (id, guardianship_id),
  check (share_den >= share_num),
  check (closed_on is null or closed_on >= tracked_from),
  check (kind <> 'cash' or (iban is null and opening_cents >= 0)),
  check (ledger_from >= tracked_from),
  check (ledger_from is null or (kind <> 'care_home' and not self_managed))
);
create unique index money_account_iban on money_account (guardianship_id, iban) where iban is not null and closed_on is null;
create trigger zz_bump_updated_at before update on money_account for each row execute function ov_bump_updated_at();

create table account_statement (                           -- what the bank (or a cash count) says; the other side of the balance check
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  guardianship_id uuid not null,
  account_id uuid not null,
  source text not null check (source in ('statement', 'import', 'typed', 'count')),
  covers_from date,                                        -- null: a balance only, no coverage
  covers_to date not null,
  opening_cents bigint,
  closing_cents bigint not null,
  file_id uuid,
  import_run_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade,
  foreign key (account_id, guardianship_id) references money_account (id, guardianship_id) on delete cascade,
  foreign key (file_id, guardianship_id) references file (id, guardianship_id) on delete cascade,
  check (covers_from is null or covers_from <= covers_to),
  check ((source = 'statement') <= (file_id is not null and covers_from is not null))
);
create index account_statement_idx on account_statement (account_id, covers_to);
create trigger zz_bump_updated_at before update on account_statement for each row execute function ov_bump_updated_at();

create table import_mapping (                              -- "which column is what", remembered per header row
  id uuid primary key default uuidv7(),
  organization_id uuid not null references organization(id),
  header_hash text not null check (header_hash ~ '^[0-9a-f]{64}$'),
  name text not null check (length(name) between 1 and 80),
  mapping jsonb not null,
  created_at timestamptz not null default now(),
  unique (organization_id, header_hash)
);

create table import_run (
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  guardianship_id uuid not null,
  account_id uuid not null,
  file_id uuid not null,                                   -- the bank's file, kept as received
  format text not null,                                    -- importer key, or 'mapping'
  status text not null default 'preview' check (status in ('preview', 'committed', 'undone')),
  covers_from date, covers_to date,
  opening_cents bigint, closing_cents bigint,              -- as printed in the file, null when it has none
  counts jsonb not null default '{}',                      -- {new, known, similar, pending, zero}
  rows jsonb,                                              -- parsed rows of the preview, cleared on commit and after 24 hours
  created_by uuid references app_user(id),
  created_at timestamptz not null default now(),
  committed_at timestamptz,
  undone_at timestamptz,
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade,
  foreign key (account_id, guardianship_id) references money_account (id, guardianship_id) on delete cascade,
  foreign key (file_id, guardianship_id) references file (id, guardianship_id) on delete cascade,
  unique (id, account_id),
  check (status = 'preview' or rows is null)
);
create unique index import_run_one_preview on import_run (account_id) where status = 'preview';
alter table account_statement add foreign key (import_run_id, account_id) references import_run (id, account_id) on delete cascade;

create table ledger_entry (
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  guardianship_id uuid not null,
  account_id uuid not null,
  position bigint generated always as identity,            -- order within a day
  booked_on date not null,
  value_on date,
  amount_cents bigint not null check (amount_cents <> 0),  -- full amount as the bank books it: + income, - expense
  counterparty text check (length(counterparty) <= 300),
  counterparty_iban text,
  purpose text check (length(purpose) <= 2000),            -- the bank's words, or the person's for a manual entry
  explanation text check (length(explanation) <= 500),     -- what it was for, printed when set
  category text,
  status text not null default 'confirmed' check (status in ('proposed', 'confirmed', 'voided')),
  source text not null default 'manual' check (source in ('manual', 'import')),
  via_agent boolean not null default false,
  import_run_id uuid,
  raw jsonb,                                               -- the original row
  bank_ref text,
  fingerprint text,                                        -- sha256 over reference, or date|amount|IBAN|cleaned purpose
  occurrence smallint,                                     -- 1, 2 … for identical rows inside one file
  receipt_mode text not null default 'open' check (receipt_mode in ('open', 'statement', 'none')),
  no_receipt_reason text check (length(no_receipt_reason) between 3 and 300),
  self_withdrawn boolean not null default false,           -- the person withdrew this personally
  replaces_id uuid,
  void_reason text check (length(void_reason) between 3 and 300),
  voided_at timestamptz,
  confirmed_by uuid references app_user(id),
  confirmed_at timestamptz,
  created_by uuid references app_user(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade,
  foreign key (account_id, guardianship_id) references money_account (id, guardianship_id) on delete cascade,
  foreign key (import_run_id, account_id) references import_run (id, account_id) on delete cascade,
  unique (id, guardianship_id),
  foreign key (replaces_id, guardianship_id) references ledger_entry (id, guardianship_id) on delete cascade,
  check ((source = 'import') = (import_run_id is not null)),
  check ((source = 'import') = (raw is not null)),
  check ((fingerprint is null) = (occurrence is null)),
  check ((receipt_mode = 'none') = (no_receipt_reason is not null)),
  check ((status = 'voided') = (void_reason is not null and voided_at is not null))
);
create index ledger_entry_account_idx on ledger_entry (account_id, booked_on, position) where status <> 'voided';
create index ledger_entry_guardianship_idx on ledger_entry (guardianship_id, booked_on);
create unique index ledger_entry_once on ledger_entry (account_id, fingerprint, occurrence) where fingerprint is not null;
create unique index ledger_entry_replaced_once on ledger_entry (replaces_id) where replaces_id is not null;
create trigger zz_bump_updated_at before update on ledger_entry for each row execute function ov_bump_updated_at();

create table transfer (                                    -- own-account transfer: one expense and one income, each in one pair only
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  guardianship_id uuid not null,
  out_entry_id uuid not null unique,
  in_entry_id uuid not null unique,
  date_note text check (length(date_note) between 3 and 300),  -- why the two dates differ
  created_at timestamptz not null default now(),
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade,
  foreign key (out_entry_id, guardianship_id) references ledger_entry (id, guardianship_id) on delete cascade,
  foreign key (in_entry_id, guardianship_id) references ledger_entry (id, guardianship_id) on delete cascade,
  check (out_entry_id <> in_entry_id)
);

create table receipt (
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  guardianship_id uuid not null,
  file_id uuid not null,
  label text not null check (length(label) between 1 and 200),
  dated_on date,
  amount_cents bigint check (amount_cents > 0),
  whole_year boolean not null default false,               -- one contract or notice for many bookings
  created_by uuid references app_user(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade,
  foreign key (file_id, guardianship_id) references file (id, guardianship_id) on delete cascade,
  unique (id, guardianship_id)
);
create index receipt_guardianship_idx on receipt (guardianship_id);
create trigger zz_bump_updated_at before update on receipt for each row execute function ov_bump_updated_at();

create table entry_receipt (
  entry_id uuid not null,
  receipt_id uuid not null,
  organization_id uuid not null,
  guardianship_id uuid not null,
  created_at timestamptz not null default now(),
  primary key (entry_id, receipt_id),
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade,
  foreign key (entry_id, guardianship_id) references ledger_entry (id, guardianship_id) on delete cascade,
  foreign key (receipt_id, guardianship_id) references receipt (id, guardianship_id) on delete cascade
);
create index entry_receipt_receipt_idx on entry_receipt (receipt_id);

-- The lock and the rules of a booking.
create function ob_ledger_guard() returns trigger language plpgsql as $$
declare a money_account; gid uuid := case when tg_op = 'DELETE' then old.guardianship_id else new.guardianship_id end;
begin
  if current_setting('ov.scrub', true) = 'on' then return case when tg_op = 'DELETE' then old else new end; end if;
  if (tg_op <> 'INSERT' and ob_is_locked(gid, old.booked_on)) or (tg_op <> 'DELETE' and ob_is_locked(gid, new.booked_on)) then
    raise exception 'the period is locked' using errcode = 'check_violation', constraint = 'period_locked';
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'confirmed' and old.source = 'manual' then
      raise exception 'a confirmed entry is voided, not deleted' using errcode = 'check_violation', constraint = 'entry_confirmed';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if old.status = 'voided' or (old.status = 'confirmed' and new.status = 'proposed') then
      raise exception 'entry status cannot go back' using errcode = 'check_violation', constraint = 'entry_status';
    end if;
    if new.account_id <> old.account_id or ((old.status = 'confirmed' or old.source = 'import') and
       (new.booked_on, new.value_on, new.amount_cents, new.counterparty, new.counterparty_iban, new.purpose, new.raw, new.bank_ref, new.fingerprint, new.occurrence)
       is distinct from
       (old.booked_on, old.value_on, old.amount_cents, old.counterparty, old.counterparty_iban, old.purpose, old.raw, old.bank_ref, old.fingerprint, old.occurrence)) then
      raise exception 'the booking itself is fixed' using errcode = 'check_violation', constraint = 'entry_fixed';
    end if;
  end if;
  select * into a from money_account where id = new.account_id for share;
  if a.ledger_from is null or new.booked_on < a.ledger_from or new.booked_on > a.closed_on then
    raise exception 'the account has no ledger on that day' using errcode = 'check_violation', constraint = 'entry_outside_account';
  end if;
  return new;
end $$;
create trigger ledger_entry_guard before insert or update or delete on ledger_entry for each row execute function ob_ledger_guard();

-- Money may be on its way over a cut-off: a pair is refused only when both halves are locked.
create function ob_transfer_guard() returns trigger language plpgsql as $$
declare o ledger_entry; i ledger_entry; gid uuid := case when tg_op = 'DELETE' then old.guardianship_id else new.guardianship_id end;
begin
  if current_setting('ov.scrub', true) = 'on' then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'UPDATE' and (new.out_entry_id, new.in_entry_id) is distinct from (old.out_entry_id, old.in_entry_id) then
    raise exception 'unlink and link again' using errcode = 'check_violation', constraint = 'transfer_fixed';
  end if;
  select * into o from ledger_entry where id = case when tg_op = 'DELETE' then old.out_entry_id else new.out_entry_id end;
  select * into i from ledger_entry where id = case when tg_op = 'DELETE' then old.in_entry_id else new.in_entry_id end;
  if ob_is_locked(gid, o.booked_on) and ob_is_locked(gid, i.booked_on) then
    raise exception 'the period is locked' using errcode = 'check_violation', constraint = 'period_locked';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if o.account_id = i.account_id or o.amount_cents >= 0 or i.amount_cents <> -o.amount_cents or 'voided' in (o.status, i.status) then
    raise exception 'not the two halves of one transfer' using errcode = 'check_violation', constraint = 'transfer_halves';
  end if;
  return new;
end $$;
create trigger transfer_guard before insert or update or delete on transfer for each row execute function ob_transfer_guard();

create function ob_entry_receipt_guard() returns trigger language plpgsql as $$
declare gid uuid := case when tg_op = 'DELETE' then old.guardianship_id else new.guardianship_id end;
begin
  if current_setting('ov.scrub', true) = 'on' then return case when tg_op = 'DELETE' then old else new end; end if;
  if (tg_op <> 'INSERT' and ob_is_locked(gid, (select booked_on from ledger_entry where id = old.entry_id))) or
     (tg_op <> 'DELETE' and ob_is_locked(gid, (select booked_on from ledger_entry where id = new.entry_id))) then
    raise exception 'the period is locked' using errcode = 'check_violation', constraint = 'period_locked';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger entry_receipt_guard before insert or update or delete on entry_receipt for each row execute function ob_entry_receipt_guard();

-- Statements, asset values and cut-offs: the day in column argv[0] must be open. argv[1]: 'day', 'opening' (see
-- ob_is_locked) or 'strict' (a cut-off with a filed paper never moves, not even during a correction).
create function ob_dated_guard() returns trigger language plpgsql as $$
declare d date; r jsonb; gid uuid := case when tg_op = 'DELETE' then old.guardianship_id else new.guardianship_id end;
begin
  if current_setting('ov.scrub', true) = 'on' then return case when tg_op = 'DELETE' then old else new end; end if;
  foreach r in array array[case when tg_op <> 'INSERT' then to_jsonb(old) end, case when tg_op <> 'DELETE' then to_jsonb(new) end] loop
    d := (r ->> tg_argv[0])::date;
    if d is not null and (ob_is_locked(gid, d, tg_argv[1] = 'opening') or
       (tg_argv[1] = 'strict' and d <= (select locked_through from guardianship where id = gid))) then
      raise exception 'the period is locked' using errcode = 'check_violation', constraint = 'period_locked';
    end if;
  end loop;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger account_statement_guard before insert or update or delete on account_statement for each row execute function ob_dated_guard('covers_to', 'day');
create trigger asset_value_guard before insert or update or delete on asset_value for each row execute function ob_dated_guard('valued_on', 'opening');

-- Opening balances and shares carry the inventory and every later account.
create function ob_account_guard() returns trigger language plpgsql as $$
declare gid uuid := case when tg_op = 'DELETE' then old.guardianship_id else new.guardianship_id end;
begin
  if current_setting('ov.scrub', true) = 'on' then return case when tg_op = 'DELETE' then old else new end; end if;
  if (tg_op <> 'UPDATE' or (new.tracked_from, new.opening_cents, new.share_num, new.share_den, new.self_managed) is distinct from
                           (old.tracked_from, old.opening_cents, old.share_num, old.share_den, old.self_managed)) and
     ((tg_op <> 'INSERT' and ob_is_locked(gid, old.tracked_from, true)) or (tg_op <> 'DELETE' and ob_is_locked(gid, new.tracked_from, true))) then
    raise exception 'the opening is locked' using errcode = 'check_violation', constraint = 'opening_locked';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if new.tracked_from < (select books_from from guardianship where id = gid) then
    raise exception 'before the books begin' using errcode = 'check_violation', constraint = 'account_before_books';
  end if;
  if tg_op = 'UPDATE' and (new.ledger_from, new.closed_on) is distinct from (old.ledger_from, old.closed_on) then
    if (new.ledger_from is distinct from old.ledger_from and (ob_is_locked(gid, old.ledger_from) or ob_is_locked(gid, new.ledger_from))) or
       (new.closed_on is distinct from old.closed_on and (ob_is_locked(gid, old.closed_on) or ob_is_locked(gid, new.closed_on))) then
      raise exception 'the period is locked' using errcode = 'check_violation', constraint = 'period_locked';
    end if;
    if exists (select from ledger_entry where account_id = new.id and status <> 'voided' and
               (new.ledger_from is null or booked_on < new.ledger_from or booked_on > new.closed_on)) then
      raise exception 'entries lie outside' using errcode = 'check_violation', constraint = 'entry_outside_account';
    end if;
  end if;
  return new;
end $$;
create trigger money_account_guard before insert or update or delete on money_account for each row execute function ob_account_guard();

create function ob_asset_guard() returns trigger language plpgsql as $$
declare gid uuid := case when tg_op = 'DELETE' then old.guardianship_id else new.guardianship_id end;
begin
  if current_setting('ov.scrub', true) = 'on' then return case when tg_op = 'DELETE' then old else new end; end if;
  if (tg_op <> 'UPDATE' or (new.side, new.share_num, new.share_den, coalesce(new.found_on, new.held_from)) is distinct from
                           (old.side, old.share_num, old.share_den, coalesce(old.found_on, old.held_from))) and
     ((tg_op <> 'INSERT' and ob_is_locked(gid, coalesce(old.found_on, old.held_from), true)) or
      (tg_op <> 'DELETE' and ob_is_locked(gid, coalesce(new.found_on, new.held_from), true))) then
    raise exception 'the opening is locked' using errcode = 'check_violation', constraint = 'opening_locked';
  end if;
  if tg_op = 'DELETE' then return old; end if;
  if (tg_op = 'INSERT' and ob_is_locked(gid, new.held_until)) or
     (tg_op = 'UPDATE' and new.held_until is distinct from old.held_until and (ob_is_locked(gid, old.held_until) or ob_is_locked(gid, new.held_until))) then
    raise exception 'the period is locked' using errcode = 'check_violation', constraint = 'period_locked';
  end if;
  return new;
end $$;
create trigger asset_guard before insert or update or delete on asset for each row execute function ob_asset_guard();

create function ob_guardianship_guard() returns trigger language plpgsql as $$
begin
  if (new.books_from is distinct from old.books_from and (old.inventory_locked or old.locked_through is not null)) or
     (new.effective_on is distinct from old.effective_on and old.inventory_locked) then
    raise exception 'the opening is locked' using errcode = 'check_violation', constraint = 'opening_locked';
  end if;
  return new;
end $$;
create trigger guardianship_guard before update of books_from, effective_on on guardianship for each row execute function ob_guardianship_guard();
```

### 1003_filings.sql

```sql
create table reporting_period (                            -- only the cut-off is stored: no gap and no overlap is possible
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  guardianship_id uuid not null,
  ends_on date not null,
  set_by text not null default 'suggestion' check (set_by in ('court', 'suggestion', 'end')),
  court_letter_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade,
  unique (guardianship_id, ends_on),
  unique (id, guardianship_id)
);
create trigger zz_bump_updated_at before update on reporting_period for each row execute function ov_bump_updated_at();
create trigger reporting_period_guard before insert or update or delete on reporting_period for each row execute function ob_dated_guard('ends_on', 'strict');

create view reporting_period_range as
  select p.*, coalesce(lag(p.ends_on) over (partition by p.guardianship_id order by p.ends_on) + 1, g.books_from) as starts_on
  from reporting_period p join guardianship g on g.id = p.guardianship_id;

create table filing (                                      -- every paper for the court, one row per version
  id uuid primary key default uuidv7(),
  organization_id uuid not null,
  guardianship_id uuid not null,
  kind text not null check (kind in ('inventory','initial_report','annual_report','account','overview','final_report','final_account','end_notice')),
  covers_from date not null,
  covers_to date not null,
  version smallint not null default 1 check (version >= 1),
  correction_reason text check (length(correction_reason) between 3 and 500),
  status text not null default 'draft' check (status in ('draft', 'final', 'submitted')),
  content jsonb not null default '{}',                     -- the person's answers and texts
  snapshot jsonb,                                          -- every figure and line as printed
  pdf_file_id uuid,
  pdf_sha256 text check (pdf_sha256 ~ '^[0-9a-f]{64}$'),
  finalised_at timestamptz,
  finalised_by uuid references app_user(id),
  submitted_on date,
  submitted_via text check (submitted_via in ('post', 'in_person', 'fax', 'portal', 'other')),
  proof_file_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (guardianship_id, organization_id) references guardianship (id, organization_id) on delete cascade,
  foreign key (pdf_file_id, guardianship_id) references file (id, guardianship_id) on delete cascade,
  foreign key (proof_file_id, guardianship_id) references file (id, guardianship_id) on delete cascade,
  unique (guardianship_id, kind, covers_to, version),
  check (covers_from <= covers_to),
  check ((version = 1) = (correction_reason is null)),
  check ((status = 'draft') = (snapshot is null)),
  check ((status = 'draft') = (pdf_file_id is null)),
  check ((status = 'draft') = (finalised_at is null)),
  check ((status = 'submitted') = (submitted_on is not null and submitted_via is not null))
);
create unique index filing_one_open on filing (guardianship_id, kind, covers_to) where status <> 'submitted';
create trigger zz_bump_updated_at before update on filing for each row execute function ov_bump_updated_at();

create function ob_filing_guard() returns trigger language plpgsql as $$
declare money text[] := array['account', 'overview', 'final_account'];
begin
  if current_setting('ov.scrub', true) = 'on' then return case when tg_op = 'DELETE' then old else new end; end if;
  if tg_op = 'DELETE' then
    if old.status = 'draft' then return old; end if;
  elsif old.status = 'draft' then
    if new.status in ('draft', 'final') then return new; end if;
  elsif old.status = 'final' and new.status = 'draft' then -- reopened before it was sent; the last one goes first
    if old.version = 1 and exists (select from filing where guardianship_id = old.guardianship_id and kind = any (money) and status <> 'draft' and
         ((old.kind = any (money) and covers_to > old.covers_to) or (old.kind = 'inventory' and covers_to >= old.covers_to and
           old.covers_to = (select books_from from guardianship where id = old.guardianship_id)))) then
      raise exception 'a later paper builds on this one' using errcode = 'check_violation', constraint = 'later_paper';
    end if;
    return new;
  elsif new.status in (old.status, 'submitted') and        -- hand-in, its date and its proof may follow, the paper itself stays
    (new.kind, new.covers_from, new.covers_to, new.version, new.correction_reason, new.content, new.snapshot, new.pdf_file_id, new.pdf_sha256, new.finalised_at) is not distinct from
    (old.kind, old.covers_from, old.covers_to, old.version, old.correction_reason, old.content, old.snapshot, old.pdf_file_id, old.pdf_sha256, old.finalised_at) then
    return new;
  end if;
  raise exception 'a % paper is fixed', old.status using errcode = 'check_violation', constraint = 'filing_fixed';
end $$;
create trigger filing_guard before update or delete on filing for each row execute function ob_filing_guard();

-- The locks follow from the papers alone, whatever route wrote them.
create function ob_filing_locks() returns trigger language plpgsql as $$
declare gid uuid := case when tg_op = 'DELETE' then old.guardianship_id else new.guardianship_id end; lim date; n int; c_from date; c_to date; inv boolean;
begin
  if current_setting('ov.scrub', true) = 'on' then return null; end if;
  select max(covers_to) into lim from filing where guardianship_id = gid and kind in ('account', 'overview', 'final_account') and status <> 'draft';
  select count(*), min(covers_from), max(covers_to) into n, c_from, c_to from filing
    where guardianship_id = gid and kind in ('account', 'overview', 'final_account') and status = 'draft' and version > 1;
  if n > 1 then
    raise exception 'finish the open correction first' using errcode = 'check_violation', constraint = 'correction_open';
  end if;
  select f.status <> 'draft' into inv from filing f join guardianship g on g.id = f.guardianship_id
    where f.guardianship_id = gid and f.kind = 'inventory' and f.covers_to = g.books_from order by f.version desc limit 1;
  update guardianship set locked_through = lim, correcting_from = c_from, correcting_to = c_to, inventory_locked = coalesce(inv, false)
    where id = gid and (locked_through, correcting_from, correcting_to, inventory_locked) is distinct from (lim, c_from, c_to, coalesce(inv, false));
  return null;
end $$;
create trigger filing_locks after insert or update or delete on filing for each row execute function ob_filing_locks();

-- Read-only after the guardianship is closed, on every table with a guardianship_id.
do $$ declare t text; begin
  foreach t in array array['asset','asset_value','regular_item','contact_note','duty_mark','money_account','account_statement','import_run','ledger_entry','transfer','receipt','entry_receipt','reporting_period','filing'] loop
    execute format('create trigger aa_not_closed before insert or update or delete on %I for each row execute function ob_not_closed()', t);
  end loop;
end $$;

-- A guardianship past its setup goes only through the deletion (ov.scrub).
create function ob_guardianship_delete() returns trigger language plpgsql as $$
begin
  if old.status <> 'setup' and current_setting('ov.scrub', true) is distinct from 'on' then
    raise exception 'use the deletion of a guardianship' using errcode = 'check_violation', constraint = 'guardianship_delete';
  end if;
  return old;
end $$;
create trigger guardianship_delete_guard before delete on guardianship for each row execute function ob_guardianship_delete();
```

### Rules the database does not hold

Kept in `src/server/betreuung/` and tested there:

- **Cash never below zero.** The end-of-day balance of a cash account must be ≥ 0 on every day from the changed date on.
  Checked under `select … for update` on the account in confirm, create, void and correct. The answer names the day and
  the missing amount and offers to record the withdrawal.
- **The chain of papers** (`src/server/betreuung/lock.ts`). The trigger `filing_locks` keeps `locked_through`, the correction
  window and `inventory_locked`; no route writes them. `paperChain(tx, guardianshipId)` returns the newest version of each
  money paper (`account`, `overview`, `final_account`) in order of `covers_to`, with `outdated` = its printed opening differs
  from the closing of the newest version before it, or, for the first one, from the inventory. An outdated paper stays
  locked and handed in; it needs its own correction, the oldest first.
- **`covers_from` of a new paper.** Account: its period. Overview and final account: the day after the last *submitted* money
  paper, else `books_from` (§ 1872 (3) BGB: "seit der letzten beim Betreuungsgericht eingereichten Rechnungslegung"). Final
  report: the day after the last submitted Jahresbericht (§ 1863 (4)), else `effective_on`. Inventory: `books_from`; a
  supplement (§3.2) carries the day of the acquisition in both columns.
- **Deleting the draft of a correction** is refused with 409 `correction-changed` while the figures of its period differ
  from the submitted version: otherwise the books would no longer match the paper. Undo the changes, or finish.
- **Next cut-off** (`ensureNextCutoff`, `src/server/betreuung/cutoffs.ts`, L0; called on activation and in the hourly
  housekeeping): an active guardianship always has a cut-off on or after today. The first proposal is `books_from` + 1 year
  − 1 day, then one year after the last, `set_by = 'suggestion'`. A period longer than twelve months gets a warning unless
  the court set it (§ 1863 (3), § 1865 (2) BGB: yearly).
- **Shares and self-management never change on a row.** When a joint account becomes the person's alone, the old row is
  closed (`closed_on`) and a successor with the same IBAN begins the next day. The papers show *weggefallen* and *neu
  hinzugekommen*. Imports look for the IBAN among open accounts only.
- **Moving `books_from`** (before the first lock) moves `tracked_from` and `ledger_from` of the accounts and `held_from` of
  the assets that stood on the old day, in one transaction.

### GDPR wiring (L0)

- **Art. 15 export** (`ART15_TABLES`, `PERSON_EXPORT` in `src/server/routes/privacy.ts`): all tables of this change, by way
  of the person's guardianships, plus all files.
- **Deletion:** `POST /guardianships/:id/delete` is the only way to delete a case. `anonymise()` in `src/server/gdpr/service.ts`
  calls `purgeGuardianships(tx, organizationId, personId)` first: delete the guardianship under `ov.scrub` (cascades to every
  child row and file row), clear `diff` of its audit events. Each audit event carries `guardianship_id` and `person_id`
  (migration 1004), so values of rows deleted long before go too. Bytes go in the file sweep. Because `anonymise()` is the one that the
  erasure log replays, a restored backup cannot bring a deleted guardianship back.
- **`anonymiseBlockers()`** refuses the route of the person while there is any guardianship: that one asks for the name and
  for the role Betreuer:in, the person's page does not. Only the deletion of the case may anonymise the person along with it.
- **Full export** takes the tables automatically; `entry_receipt` and the view need no entry in `CHILDREN`.
- **Logs:** routes log method and pattern as in the chassis. Import errors log format key and line number, never content.

## 2. API

`/g/:id` stands for `/guardianships/:id`; all paths are under `/api/v1`. **Right** is the level on the lane's module.
**Marks:** P = person in the browser only (`requirePerson`), S = fresh confirmation (`requireStepUp`, D13), H = never an agent
tool (`AGENT_HIDDEN_PATHS`), A = agent may write (as a proposal or draft), I = accepts an idempotency key
(`IDEMPOTENT_ROUTES`). Every route starts with `openGuardianship(tx, actor, id, level)` from
`src/server/betreuung/access.ts` (L0): module right, agent switch, tenant, 404 for foreign ids. PATCH needs `If-Match`.
Every write is audited in its transaction. The operationIds are the chassis default and were computed with its function.

### `guardianships.ts` (L1, module `guardianships`, tag `guardianships`)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| `GET /guardianships` | `getGuardianships` | read | – | – → `guardianshipList` (name, status, relation to deadlines: next duty, balance state) |
| `POST /guardianships` | `postGuardianships` | write | P I | `guardianshipCreate` (person: name, birth date, address; everything else optional) → `guardianship`, status `setup` |
| `GET /g/:id` | `getGuardianshipsId` | read | – | – → `guardianship` with `owed: OwedPapers` (§3.1) and `setupSteps` |
| `PATCH /g/:id` | `patchGuardianshipsId` | write | P | `guardianshipPatch` (If-Match) → `guardianship`; also the person's name, birth date, address |
| `POST /g/:id/activate` | `postGuardianshipsIdActivate` | write | P | – → `guardianship`; 409 `setup-incomplete` with the missing fields |
| `GET /g/:id/overview` | `getGuardianshipsIdOverview` | read | – | – → `guardianshipOverview` (current period sums, one line per account with its check, next duties, papers, waiting work) |
| `POST /g/:id/end` | `postGuardianshipsIdEnd` | write | P | `endInput` (reason, endOn, knownOn) → `guardianship`; adds the closing cut-off and duties (§3.9) |
| `POST /g/:id/undo-end` | `postGuardianshipsIdUndoEnd` | write | P | – → `guardianship`; 409 once a closing paper is final |
| `POST /g/:id/close` | `postGuardianshipsIdClose` | write | P S | `closeInput` (certificateReturnedOn, deleteAfter; default end + 10 years) → `guardianship`, read-only from then on; 409 `papers-open` while a closing paper is neither submitted nor marked as not needed |
| `POST /g/:id/reopen` | `postGuardianshipsIdReopen` | write | P S | `{ reason }` → `guardianship`, back to `ended`: heirs may ask for an account later (§ 1872 (1) BGB) |

### `duties.ts` (L1, module `guardianships`, tag `duties`)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| `GET /g/:id/duties` | `getGuardianshipsIdDuties` | read | – | `?from&to` → `dutyList` (§3.2) |
| `PUT /g/:id/duties/:ruleKey/:occurrence` | `putGuardianshipsIdDutiesRuleKeyOccurrence` | write | P | `dutyMarkInput` (courtDueOn, courtLetterOn, note, doneOn, notNeededReason) → `duty` |
| `POST /g/:id/duties` | `postGuardianshipsIdDuties` | write | P | `ownDutyInput` (title, dueOn, note) → `duty` |
| `DELETE /g/:id/duties/:dutyId` | `deleteGuardianshipsIdDutiesDutyId` | write | P | own duties only → 204 |
| `GET /g/:id/calendar.ics` | `getGuardianshipsIdCalendarIcs` | read | H | – → `text/calendar`, neutral titles, stable UIDs |
| `GET /betreuung-settings` | `getBetreuungSettings` | read | – | – → `betreuungSettings` (agents on/off, reminder mail, reminder days) |
| `PATCH /betreuung-settings` | `patchBetreuungSettings` | settings:write | P S | `betreuungSettingsPatch` (If-Match) → `betreuungSettings` |

### `contacts.ts` (L1, module `guardianships`, tag `contacts`)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| `GET /g/:id/contacts` | `getGuardianshipsIdContacts` | read | – | `?from&to&status` → `contactList` |
| `POST /g/:id/contacts` | `postGuardianshipsIdContacts` | write | A I | `contactInput` → `contact`; `proposed` when an agent writes |
| `PATCH /g/:id/contacts/:contactId` | `patchGuardianshipsIdContactsContactId` | write | A | `contactPatch` (If-Match) → `contact`; an agent only while `proposed` |
| `DELETE /g/:id/contacts/:contactId` | `deleteGuardianshipsIdContactsContactId` | write | P | – → 204 |
| `POST /g/:id/contacts/confirm` | `postGuardianshipsIdContactsConfirm` | write | P | `{ ids }` → `{ confirmed }` |

### `accounts.ts` (L2, module `ledger`, tag `accounts`)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| `GET /g/:id/accounts` | `getGuardianshipsIdAccounts` | read | – | `?on` → `accountList` with computed balance and share |
| `POST /g/:id/accounts` | `postGuardianshipsIdAccounts` | write | P I | `accountInput` → `account` |
| `GET /g/:id/accounts/:accountId` | `getGuardianshipsIdAccountsAccountId` | read | – | – → `account` |
| `PATCH /g/:id/accounts/:accountId` | `patchGuardianshipsIdAccountsAccountId` | write | P | `accountPatch` (If-Match; also ledgerFrom, closedOn) → `account`; 409 `opening-locked`, `entry-outside-account` |
| `DELETE /g/:id/accounts/:accountId` | `deleteGuardianshipsIdAccountsAccountId` | write | P | only without entries, statements and lock → 204 |
| `GET /g/:id/balance-check` | `getGuardianshipsIdBalanceCheck` | read | – | `?periodId` or `?on` → `balanceCheck` (§3.4) |

### `entries.ts` (L2, module `ledger`, tag `entries`)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| `GET /g/:id/entries` | `getGuardianshipsIdEntries` | read | – | `?accountId&from&to&status&q&open=receipt,purpose,transfer&cursor` → `entryPage` with running balance |
| `POST /g/:id/entries` | `postGuardianshipsIdEntries` | write | A I | `entryInput` (accountId, bookedOn, amountCents, counterparty, purpose, category, …) → `entry`; `proposed` when an agent writes |
| `GET /g/:id/entries/:entryId` | `getGuardianshipsIdEntriesEntryId` | read | – | – → `entry` with original bank row, transfer, receipts, history |
| `PATCH /g/:id/entries/:entryId` | `patchGuardianshipsIdEntriesEntryId` | write | A | `entryPatch` (If-Match): explanation, category, receiptMode, selfWithdrawn, and date/amount/text only while a manual entry is `proposed`; an agent only its proposals → `entry` |
| `DELETE /g/:id/entries/:entryId` | `deleteGuardianshipsIdEntriesEntryId` | write | A | `proposed` manual entries only → 204 |
| `POST /g/:id/entries/confirm` | `postGuardianshipsIdEntriesConfirm` | write | P | `{ ids }` → `{ confirmed }`; 409 `cash-below-zero` |
| `POST /g/:id/entries/:entryId/void` | `postGuardianshipsIdEntriesEntryIdVoid` | write | P | `{ reason }` → `entry`; removes its transfer link |
| `POST /g/:id/entries/:entryId/correct` | `postGuardianshipsIdEntriesEntryIdCorrect` | write | P I | `entryCorrection` (new values, reason) → the new `entry`; voids the old one, copies its receipt links and names a transfer link that is now gone; 409 `bank-entry` for imported rows |
| `GET /g/:id/transfers/suggestions` | `getGuardianshipsIdTransfersSuggestions` | read | – | – → `transferSuggestions` (pairs with equal amounts within 10 days; single halves) |
| `POST /g/:id/transfers` | `postGuardianshipsIdTransfers` | write | P I | `transferInput`: `{ outEntryId, inEntryId, dateNote? }`, or `{ entryId, otherAccountId }` to create the missing half → `transfer` |
| `DELETE /g/:id/transfers/:transferId` | `deleteGuardianshipsIdTransfersTransferId` | write | P | – → 204 |
| `GET /g/:id/entries/:entryId/cash-receipt.pdf` | `getGuardianshipsIdEntriesEntryIdCashReceiptPdf` | read | H | – → German receipt with empty signature line |
| `GET /g/:id/self-withdrawals.pdf` | `getGuardianshipsIdSelfWithdrawalsPdf` | read | H | `?from&to` → German declaration for money the person withdrew personally |

### `periods.ts` (L2, module `ledger`, tag `periods`)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| `GET /g/:id/periods` | `getGuardianshipsIdPeriods` | read | – | – → `periodList` (startsOn, endsOn, setBy, locked, sums) |
| `POST /g/:id/periods` | `postGuardianshipsIdPeriods` | write | P | `periodInput` (endsOn, setBy, courtLetterOn) → `period` |
| `PATCH /g/:id/periods/:periodId` | `patchGuardianshipsIdPeriodsPeriodId` | write | P | `periodPatch` (If-Match) → `period` with moved entry count |
| `DELETE /g/:id/periods/:periodId` | `deleteGuardianshipsIdPeriodsPeriodId` | write | P | not locked, no paper → 204 |

### `imports.ts` (L3, module `ledger`, tag `imports`)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| `POST /g/:id/accounts/:accountId/imports` | `postGuardianshipsIdAccountsAccountIdImports` | write | P H | raw bytes, `X-File-Name` → 201 `importPreview`; an unknown layout gives `needsMapping: true` with the first rows and no classification |
| `GET /g/:id/imports` | `getGuardianshipsIdImports` | read | – | `?accountId` → `importList` |
| `GET /g/:id/imports/:importId` | `getGuardianshipsIdImportsImportId` | read | – | – → `importPreview` or the committed run |
| `POST /g/:id/imports/:importId/mapping` | `postGuardianshipsIdImportsImportIdMapping` | write | P | `importMapping` (column per meaning, date and number format, `remember`) → `importPreview` |
| `POST /g/:id/imports/:importId/commit` | `postGuardianshipsIdImportsImportIdCommit` | write | P I | `importCommit` (decision per similar row, last day and printed closing balance if the file has none) → `importRun` |
| `POST /g/:id/imports/:importId/undo` | `postGuardianshipsIdImportsImportIdUndo` | write | P | – → `importRun`; 409 `period-locked` |
| `DELETE /g/:id/imports/:importId` | `deleteGuardianshipsIdImportsImportId` | write | P | previews only → 204 |

### `data.ts` (L3, module `exports`, tag `data`)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| `POST /g/:id/export` | `postGuardianshipsIdExport` | write | P S H | – → 202 `job` (`guardianship_export`) |
| `GET /g/:id/export/:fileId` | `getGuardianshipsIdExportFileId` | write | P S H | – → the finished ZIP, up to 7 days old; each download is audited |
| `GET /g/:id/deletion-check` | `getGuardianshipsIdDeletionCheck` | read | H | – → `deletionCheck` (blockers, what will go, last export) |
| `POST /g/:id/delete` | `postGuardianshipsIdDelete` | write | P S H | `{ confirmName }` → 204; admin only |

### `receipts.ts` (L4, module `ledger`, tag `receipts`)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| `GET /g/:id/receipts` | `getGuardianshipsIdReceipts` | read | – | `?unlinked&from&to` → `receiptList` |
| `POST /g/:id/receipts` | `postGuardianshipsIdReceipts` | write | P H | raw bytes (PDF, JPEG, PNG, WebP), `X-File-Name`, `?entryId` → `receipt` |
| `PATCH /g/:id/receipts/:receiptId` | `patchGuardianshipsIdReceiptsReceiptId` | write | P | `receiptPatch` (label, datedOn, amountCents, wholeYear) → `receipt` |
| `DELETE /g/:id/receipts/:receiptId` | `deleteGuardianshipsIdReceiptsReceiptId` | write | P | 409 `period-locked` when linked in a locked period → 204 |
| `GET /g/:id/receipts/:receiptId/file` | `getGuardianshipsIdReceiptsReceiptIdFile` | read | H | – → the original bytes |
| `PUT /g/:id/entries/:entryId/receipts` | `putGuardianshipsIdEntriesEntryIdReceipts` | write | P | `{ receiptIds }` → `receiptList` |

### `statements.ts` (L4, module `ledger`, tag `statements`)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| `GET /g/:id/statements` | `getGuardianshipsIdStatements` | read | – | `?accountId` → `statementList` |
| `POST /g/:id/statements` | `postGuardianshipsIdStatements` | write | P | `statementInput` (balance typed from the paper, or a cash count) → `statement` |
| `POST /g/:id/accounts/:accountId/statements` | `postGuardianshipsIdAccountsAccountIdStatements` | write | P H | raw PDF, `X-File-Name`, `?coversFrom&coversTo&closingCents` → `statement` |
| `PATCH /g/:id/statements/:statementId` | `patchGuardianshipsIdStatementsStatementId` | write | P | `statementPatch` (If-Match) → `statement` |
| `DELETE /g/:id/statements/:statementId` | `deleteGuardianshipsIdStatementsStatementId` | write | P | – → 204 |
| `GET /g/:id/statements/:statementId/file` | `getGuardianshipsIdStatementsStatementIdFile` | read | H | – → the bank's PDF byte for byte |
| `GET /g/:id/statements/coverage` | `getGuardianshipsIdStatementsCoverage` | read | – | `?periodId` → `coverage` (missing days per account) |

### `assets.ts` (L4, module `guardianships`, tag `assets`)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| `GET /g/:id/assets` | `getGuardianshipsIdAssets` | read | – | `?on` → `assetList` in inventory order with share and total |
| `POST /g/:id/assets` | `postGuardianshipsIdAssets` | write | P I | `assetInput` with first value → `asset` |
| `PATCH /g/:id/assets/:assetId` | `patchGuardianshipsIdAssetsAssetId` | write | P | `assetPatch` (If-Match) → `asset` |
| `DELETE /g/:id/assets/:assetId` | `deleteGuardianshipsIdAssetsAssetId` | write | P | only while no value is locked → 204 |
| `POST /g/:id/assets/:assetId/values` | `postGuardianshipsIdAssetsAssetIdValues` | write | P | `assetValueInput` (valuedOn, valueCents, basis, evidence) → `asset` |
| `DELETE /g/:id/assets/:assetId/values/:valueId` | `deleteGuardianshipsIdAssetsAssetIdValuesValueId` | write | P | – → 204 |
| `GET /g/:id/regular-items` | `getGuardianshipsIdRegularItems` | read | – | `?on` → `regularItemList` with monthly sums |
| `POST /g/:id/regular-items` | `postGuardianshipsIdRegularItems` | write | P I | `regularItemInput` → `regularItem` |
| `PATCH /g/:id/regular-items/:itemId` | `patchGuardianshipsIdRegularItemsItemId` | write | P | `regularItemPatch` (If-Match) → `regularItem` |
| `DELETE /g/:id/regular-items/:itemId` | `deleteGuardianshipsIdRegularItemsItemId` | write | P | – → 204 |

### `filings.ts` (L5, module `filings`, tag `filings`)

| Method and path | operationId | Right | Marks | Request → response |
|---|---|---|---|---|
| `GET /g/:id/filings` | `getGuardianshipsIdFilings` | read | – | – → `filingList` (newest version per paper, older ones folded, `outdated` flag) |
| `POST /g/:id/filings` | `postGuardianshipsIdFilings` | write | A I | `filingCreate` (kind, periodId) → `filing` draft; 409 `not-owed` unless `anyway: true` |
| `GET /g/:id/filings/:filingId` | `getGuardianshipsIdFilingsFilingId` | read | – | – → `filing` with content, live figures (draft) or snapshot, and `checks` (§3.5) |
| `PATCH /g/:id/filings/:filingId` | `patchGuardianshipsIdFilingsFilingId` | write | A | `filingPatch` (If-Match, content by kind) → `filing`; drafts only |
| `DELETE /g/:id/filings/:filingId` | `deleteGuardianshipsIdFilingsFilingId` | write | P | drafts only → 204 |
| `GET /g/:id/filings/:filingId/draft.pdf` | `getGuardianshipsIdFilingsFilingIdDraftPdf` | read | H | – → PDF with „ENTWURF“ on every page |
| `POST /g/:id/filings/:filingId/finalise` | `postGuardianshipsIdFilingsFilingIdFinalise` | write | P I | `{ confirmedChecks }` → `filing` `final`; 409 `paper-blocked` with the blockers |
| `POST /g/:id/filings/:filingId/reopen` | `postGuardianshipsIdFilingsFilingIdReopen` | write | P | `final` → `draft`, unlocks → `filing`; 409 `later-paper` when a later one is already final |
| `POST /g/:id/filings/:filingId/submit` | `postGuardianshipsIdFilingsFilingIdSubmit` | write | P | `{ submittedOn, via }` → `filing` `submitted`; again on a submitted paper corrects day and way |
| `POST /g/:id/filings/:filingId/correct` | `postGuardianshipsIdFilingsFilingIdCorrect` | write | P I | `{ reason }` → new draft version, opens only the period of this paper → `filing`; 409 `correction-open` |
| `GET /g/:id/filings/:filingId/file` | `getGuardianshipsIdFilingsFilingIdFile` | read | H | – → the final PDF |
| `GET /g/:id/filings/:filingId/table.xlsx` | `getGuardianshipsIdFilingsFilingIdTableXlsx` | read | H | – → one sheet per account |
| `POST /g/:id/filings/:filingId/pack` | `postGuardianshipsIdFilingsFilingIdPack` | write | P H | – → 202 `job` (`filing_pack`), `resultPath` leads back to the paper |
| `GET /g/:id/filings/:filingId/pack` | `getGuardianshipsIdFilingsFilingIdPack` | read | H | – → the newest finished folder of this version; 404 when there is none |
| `POST /g/:id/filings/:filingId/proof` | `postGuardianshipsIdFilingsFilingIdProof` | write | P H | raw bytes: post receipt or court stamp → `filing`; also after the hand-in |

### Changed chassis routes (L0)

`GET /overview/counts` takes `?guardianshipId` and adds `dueSoon` (duties within 28 days), `openEntries` (without receipt
or explanation), `proposals` and `openPapers`, each `null` without the module right. `/persons/:id/export` and `/persons/:id/anonymise` cover the new tables.
Raw uploads: the CSRF rule in `src/server/app.ts` allows `application/octet-stream` also for
`/guardianships/<id>/(receipts|accounts/<id>/(imports|statements)|filings/<id>/proof)`. `GET /files…` never serves the new
purposes. `GET /exports/full…` lists and serves only files without `guardianship_id`: folder and single export share the
purpose `export`. `RESULT_PATH` in `src/server/routes/jobs.ts` gets the two new job kinds. `DEMO_LOCKED` in `app.ts` gets
export, delete, close and reopen of a guardianship and the settings of the agents.

### Audit events

`guardianship.created|updated|activated|ended|end_undone|closed|reopened|deleted`, `duty.updated|created|deleted`,
`contact.created|updated|confirmed|deleted`, `account.created|updated|deleted`,
`entry.created|updated|confirmed|voided|corrected|deleted`, `transfer.created|deleted`, `period.created|updated|deleted`,
`import.previewed|committed|undone`, `receipt.created|updated|linked|deleted`, `statement.created|updated|deleted`,
`asset.created|updated|valued|deleted`, `regular_item.created|updated|deleted`,
`filing.created|updated|finalised|reopened|submitted|corrected|deleted`, `export.guardianship`, `export.guardianship_downloaded`, `export.filing_pack`,
`betreuung_settings.updated`. A committed import writes one event with counts, not one per row.

## 3. Rules and engines

### 3.1 Which papers are owed (`owedPapers`, `src/shared/betreuung/owed.ts`, L0; pure, used by the wizard and the server)

| Paper | Owed when | Source |
|---|---|---|
| Vermögensverzeichnis | asset administration | [§ 1835 BGB](https://www.gesetze-im-internet.de/bgb/__1835.html) |
| Anfangsbericht | relationship `none`, or `initial_report_requested_on` is set | [§ 1863 (1), (2)](https://www.gesetze-im-internet.de/bgb/__1863.html), [§ 1864 (1)](https://www.gesetze-im-internet.de/bgb/__1864.html) |
| Jahresbericht | always | [§ 1863 (3)](https://www.gesetze-im-internet.de/bgb/__1863.html) |
| Rechnungslegung | asset administration and not exempt | [§ 1865](https://www.gesetze-im-internet.de/bgb/__1865.html) |
| Vermögensübersicht | asset administration and exempt, every `overview_interval_years` | [§ 1859 (1)](https://www.gesetze-im-internet.de/bgb/__1859.html) |
| Schlussmitteilung | ended by death or lifting | [§ 1873 (1)](https://www.gesetze-im-internet.de/bgb/__1873.html) |
| Vermögensübersicht zum Ende | ended by death or lifting, asset administration (exempt or not) | [§ 1872 (2)](https://www.gesetze-im-internet.de/bgb/__1872.html) |
| Schlussbericht | change of guardian | [§ 1863 (4)](https://www.gesetze-im-internet.de/bgb/__1863.html) |
| Schlussrechnung | change of guardian, asset administration, not exempt; exempt: Vermögensübersicht | [§ 1872 (3), (4)](https://www.gesetze-im-internet.de/bgb/__1872.html) |

Exempt on a day = (relationship is `parent`, `child`, `grandparent`, `grandchild`, `sibling`, `spouse` or
`registered_partner`, or `court_exempt_on` ≤ day) and not `exemption_lifted_on` ≤ day. "Direct line" has no limit of
degrees; the wizard's wording covers great-grandparents. Niece, nephew, in-laws, step-children and unmarried partners are
`other_family` or `personal_bond`: no Anfangsbericht, but a Rechnungslegung. The result page says "Nach Deinen Angaben" and
always shows the switch "Das Gericht hat etwas anderes geschrieben".

### 3.2 Duties and dates (`dutiesOf(facts, marks, today)`, `src/server/betreuung/duties.ts`, L1)

A pure function returns `{ ruleKey, occurrence, title, dueOn, origin, source: { law, url, asOf }, doneOn, daysLeft, filingId }`.
Order of precedence for `dueOn`: `duty_mark.court_due_on` (`court`), a date from the statute (`law`), our own proposal
(`suggestion`). A suggestion is always shown as "Vorschlag, bitte Datum aus dem Schreiben des Gerichts eintragen".

| ruleKey | Occurrence | Date without a court date | Origin | Source |
|---|---|---|---|---|
| `inventory` | `once` | `effective_on` + 4 weeks | suggestion | § 1835 (1) BGB sets no number of days ("zum Zeitpunkt seiner Bestellung"); four weeks as in the [Lower Saxony handbook](https://mj.niedersachsen.de/download/105565), p. 58. When an Anfangsbericht is owed the line adds "spätestens mit dem Anfangsbericht" (§ 1863 (1) S. 3) |
| `supplement` | account or asset id | at once: day it was entered | law, without a number of days | assets acquired or found after the inventory: § 1835 (1) S. 3, at once by § 1864 (2); a newly opened account also § 1846 BGB |
| `initial_report` | `once` | `effective_on` + 3 months ("soll"); requested later: the date in the letter | law | § 1863 (1) S. 4, § 1864 (1) BGB |
| `annual_report` | each cut-off except the closing one | cut-off + 1 month | suggestion | § 1863 (3) BGB: once a year, no day named |
| `account` | each cut-off except the closing one | cut-off + 1 month | suggestion | § 1865 (1), (2) BGB: yearly, the court sets the year |
| `overview` | every n-th cut-off (n = `overview_interval_years`), counted from the first and anew after each account or overview; a short first period counts; not the closing one | cut-off + 1 month | suggestion | § 1859 (1) BGB |
| `allowance` (`undecided`, `flat`) | each anniversary of `effective_on`, and `end_on` | claim opens on that day; last day 30 June of the next calendar year, received by the court | law | [§ 1878 (3), (4)](https://www.gesetze-im-internet.de/bgb/__1878.html); same reading in [NRW BS 5c](https://www.justiz.nrw/sites/default/files/2026-06/bs_005c.pdf) and the Lower Saxony handbook, p. 30 |
| `expenses` (`itemised`) | each anniversary of `effective_on`, and `end_on` | anniversary + 3 months, that is 15 months after the first day of that year; at the end: 15 months after the first day of the running year | law | [§ 1877 (4)](https://www.gesetze-im-internet.de/bgb/__1877.html); the court may set another period, § 1877 (5) |
| `review` | `once` | `review_on` | court | the order names it, [§ 286 (3) FamFG](https://www.gesetze-im-internet.de/famfg/__286.html); longest periods [§ 294 (3)](https://www.gesetze-im-internet.de/famfg/__294.html), [§ 295 (2)](https://www.gesetze-im-internet.de/famfg/__295.html) |
| `bank_export` | each quarter | 3 months after the last import | suggestion | own advice, no paragraph; exports reach back a limited time |
| `final_overview`, what counts as done | `once` | | | an overview from `end_on` on whose printed copy names the end, so one handed in earlier needs a correction (hint `correct_overview`) |
| `end_notice`, `final_overview`, `final_report`, `final_account` | `once` | `end_known_on` + 1 month | suggestion | §§ 1863 (4), 1872, 1873 BGB name no period |
| `deletion_review` | `once` | `delete_after` | suggestion | own assessment, no statutory period found |
| `own` | id | entered | court | entered by the person |

Month arithmetic clamps to the end of the month. Dates are never moved because of a weekend or holiday; the list shows the
weekday, and the last safe day is the printed one. A duty is done when its paper is submitted or `done_on` is set.

**Allowance.** Amounts are a table with valid-from dates: 425.00 €, from 2026-01-01 450.00 € (18 × 25 €). The occurrence at
`end_on` is pro rata: started months of the running year × 37.50 €; the first day does not count itself, so a year begun on 1 December has seven months on 1 July and eight on 2 July (§§ 187 (1), 188 (2) BGB). A claim that is not made in time is lost and cannot be
revived, so the duty of a year is done only by a submitted Jahresbericht that carries the claim, handed in on or after the
anniversary, or by `done_on`. That holds also after the first express claim: § 1878 (4) S. 3 makes the *hand-in* of the
Jahresbericht the claim, not the first claim itself. Without such a report the line says "eigener Antrag nötig". Occurrences
whose last day lies before the guardianship was set up here are not shown. `waived` removes the duty.

**After the end,** duties of cut-offs before `end_on` stay due. On a change of guardian the unsubmitted yearly account can be
taken into the Schlussrechnung with one step, which marks its duty as not needed with that reason.

**What to report at once** is a fixed list on the deadlines page, without dates and without a verdict: change of the
personal situation (§ 1864 (2)), new accounts and acquired assets (§§ 1846, 1835 (1) S. 3 with § 1864 (2)), and the acts that need the
court beforehand, with a link to `legal.md`'s paragraphs. It is text, not a rule.

**Reminders** (`reminders.ts`, hourly housekeeping): to every active user with write access to `guardianships`, at the steps
in `reminder_days`; after a pause only the nearest step. The duties `allowance` and `expenses` send one more mail on the day the
claim opens, and never go silent before the last day. The `duty_reminder` row is inserted in the transaction that queues
the mail, its unique key prevents a second one. Subject and text name only the kind of duty and the days left, for example
"Erinnerung: Jahresbericht in 7 Tagen fällig", with a link; never the person, the court or the file number. The calendar
file follows the same rule.

### 3.3 Balances and shares (`src/server/betreuung/balance.ts`, L0)

- Only `confirmed` entries count, ordered by `booked_on`, `position`.
- Opening is the balance before the first booking of `tracked_from`.
- `share(c) = floor((2·c·num + den) / (2·den))`, in integers. The share of a booking is
  `share(running balance after) − share(running balance before)`. The shares add up to the share of the closing balance
  exactly, and a booking never changes its sign.
- Per account and in total: **opening + income − expenses = closing**. Both halves of a transfer count, as the leaflets ask;
  the totals line also states "darin Umbuchungen zwischen eigenen Konten: x €".
- A transfer between accounts with different shares changes the person's wealth. The totals show that difference in a line
  of its own instead of hiding it.
- The asset side has its own lines so that the total still closes: *neu hinzugekommen* (accounts and assets first held or
  found within the period), *Wertänderung ohne Buchung* (assets, debts, accounts without ledger), *weggefallen*.
  Total closing = opening + income − expenses + these lines.
- Debts are subtracted.
- An account counts from `tracked_from` to `closed_on`. Its balance on a day without ledger is the declared one of exactly
  that day; from `ledger_from` on it is the declared balance of the day before (or `opening_cents`) plus bookings.
- `self_managed` accounts are listed with holder and declaration, but stand outside every sum.
- With `money_only` the assets and debts stay in the paper as "Weiteres Vermögen und Schulden, nicht in der Summe", with
  both values: § 1865 (3) BGB asks for additions and disposals, and the forms of BW, BY and BB ask for them.
- When the halves of a transfer lie in two periods, the title sheet of both says "Umbuchung unterwegs: x € vom … bis …".
  The equation is not touched: each account follows its bank.
- Integer division must round down for negative balances as well; `BigInt` in JavaScript cuts toward zero.

### 3.4 Balance check (`balance.ts` L0, causes in `causes.ts` L2)

For each account and cut-off: `{ computedCents, declaredCents | null, differenceCents, state: 'match' | 'differs' | 'missing' | 'declared', causes[] }`.
`declaredCents` is the closing balance of a statement, import, typed balance or cash count for **exactly** that day. Several
for one day: the bank's PDF goes before a typed balance or count, that before an import; if they disagree the state is
`differs` and names both. A balance from another day gives `missing` and names the day that exists. An account without
ledger has no computed side: `declared` as soon as the balance is there, which satisfies the paper but never earns the double
stroke of `DESIGN.md` (nothing was calculated). The double stroke needs `match` and a period without missing days. `balanceCheck` also returns `months`, the state at each
month end of the period. Causes, each with a link to the place where it is
settled: a booking with exactly this amount entered twice or skipped as pending; half this amount booked with the wrong
sign; a transfer with only one half; days without import coverage; proposals not yet confirmed; difference divisible by
nine (swapped digits); difference equal to the opening gap. No cause found: the app says so.

### 3.5 Paper checks (`src/server/betreuung/papers/checks.ts`, L5)

`checks: { key, severity: 'blocker' | 'warning', accountId?, entryIds?, text }[]`. Blockers keep a paper a draft.

| Blocker | Applies to |
|---|---|
| `balance-differs`, `balance-missing`, per account that counts | account, overview, final account |
| `ledger-missing`: an account has no bookings from the first day on (except `care_home`) | account, final account |
| `proposed-entries` in the period | account, final account |
| `previous-open`: an owed money paper of an earlier cut-off is neither final nor done nor marked as not needed | account, overview, final account |
| `previous-open`, second case: an earlier money paper or the inventory has an open correction | account, overview, final account |
| `opening-differs`: the opening is not the printed closing of the paper that ends the day before (or of the inventory), both counted in this paper's `balance_scope` | account, final account |
| `inventory-open`: the inventory is owed, not final and not recorded as handed in outside | the first money paper |
| `period-running`: `covers_to` is not over | all periodic papers |
| `answers-missing`: a required heading (§3.8) is empty | reports, end notice |
| `not-discussed`: neither "besprochen am" nor one of the two reasons of § 1863 (3) S. 2 | annual report |
| `group-unanswered`: a group has neither an entry nor "nicht vorhanden" | inventory |
| `value-missing`: an asset has no value on or before the day | inventory, overview, account, final account |
| `self-managed-proof`: neither the person's declaration nor the guardian's own assurance (§ 1865 (3) S. 5) | account, final account |

Warnings: bank statements do not cover the period; vague purpose (empty, or only words such as "Überweisung", "Lastschrift",
"Sonstiges"); no receipt and no reason; transfer halves with different dates and no note; looks like an own transfer but is
not linked; personal withdrawals without declaration; lump sum without the date agreed with the court; no contact note in
the period; duplicate-looking bookings; a transfer on its way over the cut-off; an account closed with money left on it; a
period of more than twelve months not set by the court; the overview at the end without regular income or expenses; texts an agent wrote last. The person ticks the open warnings when finalising; the ticked keys go into the
snapshot. Missing bank statements never block: courts differ, and a waiver under § 1865 (3) S. 3 is possible.

### 3.6 Bank import (`src/server/betreuung/import/`, L3)

```ts
export interface BankRow { line: number; bookedOn: string; valueOn: string | null; amountCents: number; counterparty: string; counterpartyIban: string | null; purpose: string; bankRef: string | null; balanceAfterCents: number | null; raw: Record<string, string> }
export interface ParsedFile { format: string; ownIban: string | null; coversFrom: string | null; coversTo: string | null; openingCents: number | null; closingCents: number | null; rows: BankRow[]; skipped: { line: number; reason: 'pending' | 'zero' }[] }
export interface Importer { key: string; label: string; detect(file: { text: string; header: string[][] }): boolean; parse(file: { text: string }): ParsedFile }
```

One file per format: `sparkasse`, `volksbank`, `dkb`, `ing`, `postbank`, `commerzbank`, `comdirect`, `tomorrow`, `camt053` (.02 and .08),
and `mapping`. Steps:

0. XLSX and ODS (`sheet.ts`): read with Node's zlib and the XML reader of CAMT, one sheet written as the CSV text a German bank
   would write (days `dd.mm.yyyy`, amounts with a comma, one line per row), then the same steps. Bounds: 10 MB unpacked, 1,000
   entries, 20,000 rows, 200 columns. No other spreadsheet library.
1. Decode UTF-8 (with or without BOM); if invalid, Windows-1252. Detect by header names. No match: the run is
   kept with format `mapping` and no rows, and the mapping screen opens. Nothing is guessed.
2. Parse amounts in integer arithmetic (missing decimals, optional thousands dots). One unreadable row refuses the file
   and names the line. XML: no DTD, no entities.
3. Refuse a file whose own IBAN belongs to another account (`wrong-account`).
4. Check the file: opening + rows = closing, or the running balance after each row. A mismatch refuses the file.
5. Fingerprint: `ref:` + bank reference, day and amount for CAMT `AcctSvcrRef` and comdirect `Ref.` (`NONREF`, `NOTPROVIDED`
   and empty are no reference); otherwise SHA-256 over date, amount,
   counterparty IBAN and purpose (upper case, letters and digits only). `occurrence` counts equal fingerprints in the file.
6. Classify against the account: `known` (fingerprint and occurrence exist, voided rows included), `similar` (same amount
   within 3 days, other text, or a manual entry), `new`. `similar` rows are shown side by side and need a decision.
7. Preview: nothing is booked. It shows counts, skipped rows, the days missing since the last import, and the computed
   closing balance. If the file has no balance, it asks for the last day it covers and the balance printed
   on the statement for that day.
8. Commit in one transaction with the account locked `for update`; classification is repeated, and a changed result returns
   409 `preview-outdated`. Rows become `confirmed`. The balance on each month end and cut-off inside the
   range of the file becomes an `account_statement`, computed from the file's own balance and rows and never from the ledger:
   an export of January to December must also answer for 31 October. An account without ledger is asked first whether the
   ledger should start.
9. Undo removes the rows of the run while none is locked.

Previews lose their rows after 24 hours. The invented samples in `research/openbetreuung/bank-samples/` are the
fixtures; **each importer needs one real export before release** (the layouts are not documented by the banks). Tomorrow (XLSX) had
one on 28 December 2026; the others are still open.

### 3.7 Receipt numbers and statement coverage

The running number of a booking within its account and period is its receipt number, prefixed with the account's position
("1-07") on papers and in the folder; inside one account the screen shows "Beleg 7". It is computed from date order, provisional until the paper is final and then fixed in the snapshot. A
whole-year receipt is filed under its first number and referred to from the others. Coverage is the union of
`covers_from…covers_to` of the bank PDFs per account against the period; missing days are named.

### 3.8 PDFs (`src/server/pdf/papers/`, L5; table helper by L0)

| Paper | Content beyond the common head |
|---|---|
| Rechnungslegung, Schlussrechnung | title sheet with opening, income, expenses, closing in total and per account, check line, declaration, place, date, signature line; asset overview at start and end; accounts the person manages alone with their proof; one sheet per account and cash with number, date, payer or payee, what for, income, expense, carry-over per page, on joint accounts the bank's full amount and the share in two columns; receipt index; list of attachments |
| Vermögensverzeichnis | groups of `legal.md` 4.2, each with entries or "nicht vorhanden", evidence note, value basis and share; debts; regular income and expenses with payer or payee; declaration; list of attachments. As a supplement: only the new item, its day and origin (acquired, inherited, found) |
| Vermögensübersicht | the same groups at the day, "unverändert seit der letzten Übersicht" together with the sum of the group; at the end of a guardianship with regular income and expenses |
| Anfangsbericht (§ 1863 (1) Nr. 1 to 3) | required: personal situation; goals, measures taken and planned; wishes. Offered: first contact, relatives, own resources. The Vermögensverzeichnis goes with it when owed |
| Jahresbericht (§ 1863 (3) Nr. 1, 2, 3, 5) | required: contacts and personal impression; goals and measures, those against the person's will; why the guardianship and a consent reservation are still needed (continue, lift, restrict or extend, with reason); the person's view; discussed on, or: considerable harm to health / evidently unable to take note |
| Schlussbericht (§ 1863 (4)) | required: Nr. 1, 2 and 5 since the last Jahresbericht, changes since then, handover of assets and documents (to whom, when). Not Nr. 3 |
| Schlussmitteilung (§ 1873 (1)) | required: handover of assets and documents (to whom with address, when, or why not yet). When it happened: business after the end (§ 1874). Offered: possible heirs, Betreuerausweis |

Every report offers these fields the collected forms ask for beyond the statute, all optional, stored in `filing.content`:
where the person lives (own home, open or closed ward) and who cares for them, doctor, health and its changes, communication
and orientation, measures that restrict freedom, rhythm and day of the last contact, supervision and pocket money, acts that
needed the court's approval. With asset administration also: income, expenses and stock in short, assets acquired or
inherited. The allowance box: claim, keep, state pays, waive, account for the payment (typed for this paper only).

Common head: court, file number, person with birth date, guardian with address, period. Every page: page x of y, creation
date, version. Fixed sentences: the assurance, on accounts "Ich versichere die Richtigkeit und Vollständigkeit der
vorstehenden Angaben und der nachstehenden Aufstellung über die Einnahmen und Ausgaben.", on inventory and overview "Ich
versichere die Richtigkeit und Vollständigkeit der Angaben zum Vermögen." (§§ 1835 (1), 1872 (2) BGB); on every account "Geordnete Zusammenstellung nach
§ 1865 Abs. 3 BGB. Kein Beleg. Kontoauszüge der Bank und Belege sind beizufügen." (reason:
[LG Freiburg 4 T 221/25](https://de.openlegaldata.io/case/lg-freiburg-2026-02-17-4-t-22125)). The person signs on paper.
Drafts carry "ENTWURF" across every page. The app never writes "gerichtsfest", "vom Gericht anerkannt" or "amtliches Formular".

Font: Source Sans 3 from the chassis (`FONT`, `FONT_BOLD` in `src/server/pdf/letter.ts`), which covers Latin Extended;
the web fonts do not work in pdfkit at weight 600 (tried on 2026-12-27).

The PDF is rendered from the snapshot only, so the final file can be reproduced; its SHA-256 is stored.

**Folder for the court** (`filing_pack` job, ZIP): `01_<Papier>.pdf`, `02_Belege.pdf` (index, then each receipt on A4 with its
number in a strip above it), `03_Kontoauszuege/` (the bank's files byte for byte, never merged or re-rendered),
`04_Kontenblaetter.xlsx`. A receipt that cannot be placed (protected PDF) gets a page that names the file, which then lies
in `02_Belege/`. The XLSX writer is taken over from OpenHACCP (`src/server/haccp-export/xlsx.ts`, own code).

### 3.9 Export, end, deletion

- **Export of one guardianship** (`guardianship_export` job, ZIP): all papers, all files, `daten.json`, one XLSX per
  account, `LIESMICH.txt`. Stored encrypted, expires after 7 days like the full export.
- **End:** the end day becomes the last cut-off (`set_by = 'end'`); an existing cut-off on that day is converted, later
  proposals go. If the day lies in a period that is already filed: a `final` paper is reopened first (409 `period-locked`);
  after a hand-in no cut-off is added, the closing papers use the filed cut-off and name the end day.
- `ended` keeps everything editable (closing papers, urgent business after a death under § 1874). `closed` is
  read-only and starts the deletion reminder, 10 years after the end by default. That is our assessment, not a statutory
  period, and the screen says so.
- **Deletion** runs only by hand: admin, fresh confirmation (D13), typed name of the person, summary of what goes, reminder to
  export first. Nothing is deleted automatically.

## 4. Files at rest (L0, generic chassis commit)

`putBlob` writes `OVENC1` + `encryptBytes(bytes)`; `getBlob` decrypts when the prefix is present and reads older files as
they are. The path stays the SHA-256 of the plain bytes, so deduplication, integrity check and sweep do not change. The
encryption of full exports, done one layer up today, moves here. No domain code in this commit, so it can go back to the
chassis.

## 5. Agents (MCP)

- **Switch:** `betreuung_settings.agents_enabled_at`. Null: every product route answers agent tokens and API keys with 403
  `agents-disabled`. The guardian switches it on after a notice in plain words (which data an agent sees, that it reaches the
  provider of the agent, that this is their responsibility; without a second factor also `AgentFactorHint`) and a fresh confirmation (D13). The demo has it on.
- **Allowed writes** (`AGENT_WRITES` in `src/server/policy.ts`, checked in `openGuardianship` and used to filter the tool
  list):
  `postGuardianshipsIdContacts`, `patchGuardianshipsIdContactsContactId`, `postGuardianshipsIdEntries`,
  `patchGuardianshipsIdEntriesEntryId`, `deleteGuardianshipsIdEntriesEntryId`, `postGuardianshipsIdFilings`,
  `patchGuardianshipsIdFilingsFilingId`. What they create is a proposal or a draft and marked `via_agent`.
- **Never without the person** (403 `person-required`): confirm, void or correct a booking; commit or undo an import; link
  transfers; type a bank balance; change assets, shares, opening balances, cut-offs, court dates or the exemption; finalise,
  reopen, submit or correct a paper; end, close, export or delete a guardianship; change the switch itself.
- **Never as a tool:** file bytes, uploads, PDFs, ZIP, calendar file.
- Text from bank rows, receipts and notes is data. `agents.mcp.productGuide` says so, forbids advice on the single case and
  names the working order: read `overview`, then `balance-check`, then propose.
- With more than 60 operations the server shows the three meta tools of the chassis.

Plugin `plugins/openbetreuung/` (L6) with three skills: `monat-abschliessen` (find what is missing, propose bookings),
`jahresbericht-entwerfen` (draft from contact notes, the person's own view stays empty until the guardian supplies it),
`stand-erklaeren` (explain the balance check in plain words).

## 6. Onboarding, demo, languages

**Setup** (L1, one question per screen, each answer saved at once, can be left at any time): (1) for whom, (2) relationship,
(3) is asset administration in the order, (4) has the court written anything different, (5) court, file number, effective
date, since when kept here, (6) result: which papers are owed and when, with paragraph, (7) accounts with opening balance.
Exempt guardians get accounts without ledger by default, cash included, and can start one for any account. After the chassis setup
the first sign-in leads straight here.

**Demo** (L6, through the public API): *Helga Brinkmann*, guardian is her niece, not exempt, current account, cash box and
savings book, one finished year with a filed account, a running year with a difference of 12.50 € to find and an import
waiting in preview; *Werner Albrecht*, guardian is his son, exempt, short path. All names invented, dates relative to the
day of the reset. Uploads stay blocked, therefore the prepared preview.

**Languages:** texts per lane in `src/web/lang/catalog/betreuung/<lane>.ts` and
`src/server/lang/catalog/betreuung/<lane>.ts`, German and English, merged by L0. English texts explain German law ("the
yearly account, *Rechnungslegung*, § 1865 BGB") and never replace the German term. No German literal in JSX. Standing footer
in the app: "OpenBetreuung ordnet Deine Angaben und erinnert an Fristen. Es berät nicht im Einzelfall und ersetzt keine
Auskunft Deines Betreuungsgerichts. Beratung bekommst Du kostenlos beim Betreuungsgericht, bei der Betreuungsbehörde und bei
Betreuungsvereinen."

**Navigation:** Übersicht, Buchungen, Belege, Vermögen, Fristen, Kontakte, Papiere, Einstellungen, all inside one
guardianship (`/b/:id/…`), its name always visible with a switcher. Up to 1080 px wide a bottom bar replaces the rail (`DESIGN.md`):
Übersicht, Buchungen, Belege, Papiere, Mehr.
`/` leads to the guardianship when there is one, else to the list `/betreuungen`. Aufgaben, Personen, Kommunikation and
Dokumente leave the navigation; their code stays.

## 7. Lanes

L0 runs alone first, L1 to L5 in parallel in their own worktrees, L6 alone at the end.

| Lane | Owns (nobody else edits these) | Web routes under /app |
|---|---|---|
| **L1 Case, deadlines, contacts** | `src/server/routes/betreuung/{guardianships,duties,contacts}.ts`, `src/server/betreuung/{duties,reminders,calendar}.ts`, `src/shared/betreuung/{guardianships,duties,contacts,law}.ts`, `src/web/pages/betreuung/{setup,overview,duties,contacts,case}/**`, `src/web/lang/catalog/betreuung/case.ts`, `src/server/lang/catalog/betreuung/case.ts`, `tests/betreuung/case/**`, `e2e/30-case.spec.ts` | `/betreuungen`, `/betreuungen/neu`, `/b/:id`, `/b/:id/fristen`, `/b/:id/kontakte`, `/b/:id/angaben` |
| **L2 Accounts and ledger** | `src/server/routes/betreuung/{accounts,entries,periods}.ts`, `src/server/betreuung/{transfers,causes}.ts`, `src/server/pdf/{cashReceipt,selfWithdrawal}.ts`, `src/shared/betreuung/{accounts,entries,periods}.ts`, `src/web/pages/betreuung/ledger/**`, `src/web/lang/catalog/betreuung/ledger.ts`, `src/server/lang/catalog/betreuung/ledger.ts`, `tests/betreuung/ledger/**`, `e2e/31-ledger.spec.ts` | `/b/:id/buchungen/:accountId?`, `/b/:id/zeitraeume` |
| **L3 Data in and out** | `src/server/routes/betreuung/{imports,data}.ts`, `src/server/betreuung/import/**`, `src/server/betreuung/{exportJob,deletion}.ts`, `src/shared/betreuung/{imports,data}.ts`, `src/web/pages/betreuung/{import,data}/**`, `src/web/lang/catalog/betreuung/data.ts`, `src/server/lang/catalog/betreuung/data.ts`, `tests/betreuung/data/**`, `tests/betreuung/bank-samples/**`, `e2e/32-import.spec.ts`, `e2e/33-data.spec.ts` | `/b/:id/import/:accountId`, `/b/:id/daten` |
| **L4 Evidence and assets** | `src/server/routes/betreuung/{receipts,statements,assets}.ts`, `src/server/betreuung/{coverage,images}.ts`, `src/shared/betreuung/{receipts,statements,assets}.ts`, `src/web/pages/betreuung/{receipts,assets}/**`, `src/web/lang/catalog/betreuung/evidence.ts`, `src/server/lang/catalog/betreuung/evidence.ts`, `tests/betreuung/evidence/**`, `e2e/34-evidence.spec.ts` | `/b/:id/belege`, `/b/:id/vermoegen` |
| **L5 Papers for the court** | `src/server/routes/betreuung/filings.ts`, `src/server/betreuung/papers/**`, `src/server/pdf/papers/**`, `src/shared/betreuung/filings.ts`, `src/web/pages/betreuung/papers/**`, `src/web/lang/catalog/betreuung/papers.ts`, `src/server/lang/catalog/betreuung/papers.ts`, `tests/betreuung/papers/**`, `e2e/35-papers.spec.ts` | `/b/:id/papiere/:filingId?` |

**L0 Foundation** owns everything else during its run: `migrations/1000_*.sql` to `1003_*.sql`, `src/server/db.ts`,
`src/server/policy.ts`, `src/shared/access.ts`, `src/server/app.ts`, `src/server/index.ts`, `src/server/jobs/worker.ts`,
`src/server/files/store.ts`, `src/server/gdpr/service.ts`, `src/server/routes/{privacy,access,jobs,system,fullExport,documents}.ts`,
`src/server/{http/idempotency,agents/mcp}.ts`, `src/server/exports/{full,fullJob,xlsx}.ts`, `src/shared/auth.ts`, `src/server/pdf/table.ts`, `src/server/betreuung/{access,balance,lock,cutoffs,refusals}.ts`,
`src/shared/betreuung/{owed,categories,common}.ts`, `src/web/App.tsx`, `src/web/lib/{nav,waiting}.ts`,
`src/web/components/Shell.tsx`, `src/web/pages/betreuung/shared/**`, `src/web/lang/**` and `src/server/lang/**` outside
the lane files, `src/shared/brand.ts`, `src/web/{styles,public}/**`, `package.json` with its lockfile, CI and Playwright
configuration, every chassis test and e2e spec that the new navigation, roles or modules break, except the ones of L6,
`tests/betreuung/fixtures.ts`, `tests/betreuung/{foundation,balance,lock,owed}.test.ts`. It creates **every file
and one `index.tsx` per web folder named in the table** as a working stub, and inside the folders named only by `**`:
`src/server/betreuung/papers/{figures,checks,packJob}.ts`, `src/server/pdf/papers/index.ts`,
`src/server/betreuung/import/{index,cleanup}.ts`, `src/web/pages/betreuung/ledger/AccountSetup.tsx`,
`src/web/pages/betreuung/receipts/EntryReceipts.tsx`: route files answer 501 `not-built` with their final
schemas, functions have their final signature, pages show their title. A lane only fills in its own files and never
registers anything.

**L6 Integration** owns `src/landing/**`, `plugins/**`, `.claude-plugin/**`, `src/server/demo/**`, `README.md`, `docs/**`,
`src/server/lang/catalog/agents.ts` (`productGuide`), `e2e/{20-a11y,60-demo-start,61-landing-lang,80-landing}.spec.ts`,
`tests/{demo,landing,plugin}.test.ts`, `tests/betreuung/acceptance.test.ts`, `e2e/39-year.spec.ts`, and applies the `HANDOFF-*.md` files.

**Read-only for L1 to L5:** all files of L0 and L6, the chassis components, `tests/helpers.ts`. A lane that needs a change
there writes it to `HANDOFF-<lane>.md` in its worktree (not committed to main); L6 applies it.

**Calls between lanes** go only through signatures that L0 fixes: `balance.ts`, `lock.ts`, `owed.ts` (built by L0);
`dutiesOf` (L1), `causesOf` (L2), `coverageOf` (L4) and `figuresOf` (L5) return typed empty results until built. Two screens contain a part of another lane, through a component whose props L0
fixes: the last step of the setup (L1) shows `AccountSetup` (L2), the entry sheet (L2) shows `EntryReceipts` (L4). The e2e
spec of a lane stops where the part of another lane begins; `e2e/39-year.spec.ts` walks the whole way. Tests of a
lane use `tests/betreuung/fixtures.ts`, which writes rows directly, never the routes of another lane.

A script expanded the owned paths of L1 to L5 and compared them pairwise: no overlap. L0 repeats that in task 1.12.

## 8. Tests

- **Acceptance** (`tests/betreuung/acceptance.test.ts`, L6; the numbers already sit in `fixtures.ts` for L0's balance test):
  the worked example "Frieda Mustermann" of the
  [Lower Saxony handbook](https://mj.niedersachsen.de/download/105565), pp. 57 to 96, period 2023-11-01 to 2024-10-31,
  guardian is the nephew. Expected: opening 113,975.00, income 4,009.00, expenses 3,573.00, closing 114,411.00.
  Current account 1,102.00 (the handbook prints 1,002.00 on p. 90), savings B 9,323.00, savings C 661.00 as half of
  1,322.00, cash 25.00. The app must flag the withdrawal dated 2024-07-01 on the account and 2024-05-20 in the cash book.
- **Two worked years** (L0, `tests/betreuung/balance.test.ts` and `lock.test.ts`), calculated by hand and run against the SQL
  above on 2026-12-27. Books from 2025-11-01, full amounts in €:

  | | Current account | Savings, share 1/2 | Cash | Fund | Debt | Total for the person |
  |---|---|---|---|---|---|---|
  | Opening 2025-11-01 | 1,240.50 | 5,000.01 (2,500.01) | 35.00 | 3,000.00 | −600.00 | 6,175.51 |
  | Income | 17,489.90 | 320.01 (160.00) | 200.00 | | | 17,849.90 |
  | Expenses | 12,894.90 | 0.00 | 35.10 | | | 12,930.00 |
  | Change in value | | | | +180.00 | +120.00 | +300.00 |
  | Closing 2026-10-31 | 5,835.50 | 5,320.02 (2,660.01) | 199.90 | 3,180.00 | −480.00 | 11,395.41 |

  Current account: 12 × +1,450.00 on the 28th; 12 × −980.00 on the 5th; to cash 200.00 on 2026-03-15; to savings 300.00 on
  2026-06-10; shoes −89.90 on 2026-05-02 and their refund +89.90 on 2026-05-09; pharmacy −45.00 on 2026-07-20; to savings
  500.00 on 2026-10-30, which arrives there on 2026-11-02 and is linked after year 1 is locked. Savings: interest 20.01 on
  2025-12-31. Cash: −25.00 on 2026-04-01, −10.10 on 2026-05-05. Correction after both years are handed in: the pharmacy was
  54.00, so version 2 of year 1 has expenses 12,939.00 and closing 11,386.41. Year 2 has income 1,450.00 + 250.00 and
  expenses 980.00: from 11,386.41 to 12,106.41, and its version 1 (opening 11,395.41) is outdated.
- **Attack suite** walks every route with foreign ids, restricted roles, API keys and agent tokens, with the switch on and off.
- **e2e** at 390, 768 and 1280 px in both themes; axe on every route.
- vitest with `--maxWorkers=2`, one suite at a time per machine. The app uses its own databases `openbetreuung_test` and
  `openbetreuung_e2e` on port 55440; parallel lanes add their lane key to the name.

## Risks / Trade-offs

- [Bank layouts change without notice] → detection by header, arithmetic check, refusal instead of guessing, mapping screen,
  one real export per bank before release.
- [Courts differ on form, originals and lump sums] → settings per guardianship; the start screen lists the questions for the
  Rechtspfleger:in; no promise of acceptance.
- [Second factor puts older people off] → passkey first, recovery codes printed, and not mandatory (D13).
- [An account without a second factor is only as safe as its password: whoever has the password reads health and money data
  and can confirm critical actions] → accepted by the owner (D13). A stolen session alone still confirms nothing, wrong
  passwords count towards the sign-in lock and end the session, every confirmation is audited, the recommendation returns.
- [An account with neither password nor factor whose provider sends no `auth_time` cannot confirm] → an admin sends a new
  invitation, it sets a password.
- [Exempt relatives find it too much] → short path with balances only; the ledger is optional.
- [Lost `DATA_KEY` makes files unreadable] → the server refuses to start with a wrong key (chassis);
  `docs/operations.md` puts the key next to the backup instructions.
- [Final papers and later corrections cascade] → a correction opens its own period only; later papers show "überholt" until
  their new version is final. Receipts or statements the court asks for later also need a new version.
- [Allowance deadline: the statute gives the rule, two Länder the same worked date] → source shown at the date; reminders start on the anniversary, long
  before 30 June.
- [94 operations] → generated tools stay behind the meta tools; the allowlist keeps the write surface at seven.

## Migration Plan

New app, no data to migrate. Migrations run at start. Rollback before the first release: restore the backup. The chassis
remote stays `chassis`; generic commits (file encryption, table PDF, XLSX writer) are kept free of domain code for
cherry-picking.

## Open Questions

1. **Name and domain.** `openbetreuung.de` is registered to an unknown owner. Buy, choose another domain, or take
   "Betreuungsheft"? The name sits only in `src/shared/brand.ts`, the landing page and the plugin folder.
2. **Who runs it for lay people: decided** (Tim, 2026-12-27). A hosted edition follows later in the private fork
   `openbetreuung-cloud`. The landing page offers it through `HOSTED_SIGNUP_URL`; while that is empty it shows a contact link only.
3. **Second factor: decided** (Tim, 2026-12-27). Strongly recommended, not mandatory; see D13.
4. **Ten years** as the default for the deletion reminder: accept?
5. **Contact notes** were a "should" in the product research. They are in, because the Jahresbericht needs them. Agreed?
6. **Real bank exports:** who can supply one export per bank for testing?

## Additions made while building

Where the contract was silent, the lanes took the simplest option:

- `duty.subject` and `duty.hint`; `guardianshipPatch.courtOrdersAnswered` (kept as a `duty_mark` with `rule_key` `setup`); overview
  fields `months` and `periodEndsOn`.
- Closing (`POST …/close`) waits for every open duty except `bank_export`, `review`, `own` and `deletion_review`: a closed case
  reminds of nothing, so an open claim for the allowance would be lost.
- A cut-off that moves takes its `duty_mark` rows along (`movedMarks`).
- An exemption lifted inside a period: the page sets a cut-off on the day before, so an overview covers the time until then.
- `filing.agent_fields`: an agent's PATCH merges, changes only empty fields and its own (409 `field-taken`); a person's PATCH
  still replaces the content.
- An account whose predecessor counted the other `balance_scope` prints one sentence with both sums.
- The guardian's own proof for an account the person manages alone is an affidavit with a signature line of its own
  (§ 1865 (3) S. 5 BGB).
- PNG receipts are limited to 50 megapixels, animated ones are refused; JPEG goes into the folder without being unpacked.
- A table cell of a PDF prints at most 30 lines.
- Values in the audit log need the reading right of the module they come from; health fields are masked for everyone.
- 409 codes `not-active`, `not-ended`, `not-closed`, `closing-paper-final`, `books-from-conflict`.
- `src/server/betreuung/ledger.ts` holds what the three ledger route files share; the list of assets carries `booksFrom`.
- A guardianship that is still running can be deleted as long as none of its papers is finished.
- An uploaded proof of handing in can be replaced but not opened again; there is no route for it.
- A signature that falls on a page of its own repeats title, person and file number above the assurance.
- Mails share one frame (`src/server/mail/html.ts`) and follow the reader's theme; print and PDF stay light.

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

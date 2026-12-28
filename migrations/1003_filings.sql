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

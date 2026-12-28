-- Whom an audit entry is about, kept on the entry itself: a deletion has to find the entries of rows that were deleted
-- long before (whom of the persons: 0006). No foreign keys: the entry outlives the guardianship, without its values.
alter table audit_event add column guardianship_id uuid;

alter table audit_event disable trigger audit_event_append_only;
update audit_event set guardianship_id = entity_id::uuid where entity_type = 'guardianship' and entity_id is not null;
do $$ declare t text; begin
  foreach t in array array['reporting_period','money_account','ledger_entry','transfer','receipt','account_statement','import_run','asset','regular_item','contact_note','filing','file'] loop
    execute format('update audit_event e set guardianship_id = r.guardianship_id from %I r where e.entity_type = %L and e.entity_id = r.id::text and r.guardianship_id is not null', t, t);
  end loop;
end $$;
-- Whose row is gone already cannot be told any more, so these entries keep what happened and when, not the values.
update audit_event set diff = null where diff is not null and guardianship_id is null
  and entity_type in ('reporting_period','money_account','ledger_entry','transfer','receipt','account_statement','import_run','asset','regular_item','contact_note','filing');
update audit_event e set diff = null where diff is not null and guardianship_id is null and person_id is null
  and ((entity_type = 'task' and not exists (select from task where id::text = e.entity_id)) or (entity_type = 'file' and not exists (select from file where id::text = e.entity_id)));
alter table audit_event enable trigger audit_event_append_only;

-- A route that forgets the guardianship fails at once, not at the deletion years later.
alter table audit_event add constraint audit_event_guardianship check (guardianship_id is not null or entity_type not in
  ('guardianship','reporting_period','money_account','ledger_entry','transfer','receipt','account_statement','import_run','asset','regular_item','contact_note','filing')) not valid;
create index audit_event_guardianship_idx on audit_event (guardianship_id) where guardianship_id is not null;

-- Fields of a draft an agent wrote last. They may not overwrite a person's text, and a person reads them before finishing.
alter table filing add column agent_fields text[] not null default '{}';

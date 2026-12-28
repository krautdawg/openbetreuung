import { Kysely, PostgresDialect, type Generated, type GeneratedAlways, type ColumnType, type Selectable } from 'kysely';
import type { AccountKind, AllowanceMode, AllowancePayer, AssetKind, BalanceScope, ContactKind, EndReason, EntryStatus, FilingKind, FilingStatus, GuardianshipStatus, Land, PeriodSetBy, ReceiptMode, Relationship, StatementSource, SubmittedVia } from '../shared/betreuung/common.ts';
import type { SystemTemplateKey } from '../shared/mail.ts';
import pg from 'pg';

// DATE columns stay strings ("2026-03-01"): legal dates must never shift with time zones.
pg.types.setTypeParser(1082, (v) => v);
// TIMESTAMP WITHOUT TIME ZONE (wall-clock times) stays a string too.
pg.types.setTypeParser(1114, (v) => v);
// DATE[] as string arrays.
pg.types.setTypeParser(1182 as never, (v: string) => (v === '{}' ? [] : v.slice(1, -1).split(',')));
// BIGINT (money in cents, counts) fits a JS number for every realistic amount.
pg.types.setTypeParser(20, (v) => Number(v));

type Timestamp = ColumnType<Date, Date | string | undefined, Date | string>;

export type Level = 'none' | 'read' | 'write';
export type RetentionClass = 'document' | 'voucher' | 'temporary';
export type JobKind = 'full_export' | 'filing_pack' | 'guardianship_export';
export type CustomFieldType = 'text' | 'multiline' | 'number' | 'date' | 'checkbox' | 'select' | 'multiselect';
export type ConsentPurpose = 'newsletter' | 'photos' | 'phone_list' | 'other';
export type ConsentSource = 'form' | 'portal' | 'paper' | 'admin';

export type GuardianshipFilePurpose = 'receipt' | 'statement' | 'evidence' | 'filing' | 'import';

export interface OrganizationTable {
  id: Generated<string>;
  name: string;
  time_zone: Generated<string>;
  is_demo: Generated<boolean>;
  street: string | null;
  postal_code: string | null;
  city: string | null;
  email: string | null;
  mail_from_name: string | null;
  mail_from_address: string | null;
  mail_reply_to: string | null;
  mail_per_minute: Generated<number>;
  mail_paused_reason: string | null;
  erase_after_months: Generated<number>;
  hostname: string | null;
  oidc_enabled: Generated<boolean>;
  oidc_issuer: string | null;
  oidc_client_id: string | null;
  oidc_client_secret_encrypted: string | null;
  oidc_label: string | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface AppUserTable {
  id: Generated<string>;
  organization_id: string;
  email: string;
  name: string;
  password_hash: string | null;
  status: Generated<'active' | 'disabled'>;
  failed_logins: Generated<number>;
  locked_until: Date | null;
  last_login_at: Date | null;
  invite_token_hash: string | null;
  invite_expires_at: Date | null;
  reset_token_hash: string | null;
  reset_expires_at: Date | null;
  password_changed_at: Date | null;
  created_at: Timestamp;
  updated_at: Timestamp;
  totp_secret_encrypted: string | null;
  totp_pending_secret_encrypted: string | null;
  totp_enabled_at: Date | null;
  totp_last_step: number | null;
  passkey_count: Generated<number>;
  overview_layout: Generated<unknown>;
  /** Chosen interface language, null = none (the request decides). */
  ui_language: Generated<'de' | 'en' | null>;
  /** The reminder to set up a second factor was put off until then (null = never). */
  mfa_remind_after: Date | null;
}

export interface WebauthnCredentialTable {
  id: Generated<string>;
  user_id: string;
  /** base64url, as the browser sends it */
  credential_id: string;
  public_key: Buffer;
  counter: Generated<number>;
  transports: string[] | null;
  device_label: string | null;
  backed_up: Generated<boolean>;
  created_at: Timestamp;
  last_used_at: Date | null;
}

/** An open WebAuthn exchange (auth/webauthn.ts); user_id null = passwordless sign-in, the user is not known yet. */
export interface WebauthnChallengeTable {
  id: Generated<string>;
  user_id: string | null;
  purpose: 'register' | 'login' | 'step_up';
  challenge: string;
  created_at: Timestamp;
  expires_at: Date;
}

export interface SessionTable {
  token_hash: string;
  user_id: string;
  created_at: Timestamp;
  last_seen_at: Timestamp;
  expires_at: Date;
  user_agent: string | null;
  mfa_at: Date | null;
  mfa_oidc: Generated<boolean>;
}

export interface TotpRecoveryCodeTable {
  id: Generated<string>;
  user_id: string;
  code_hash: string;
  used_at: Date | null;
}

export interface OidcIdentityTable {
  id: Generated<string>;
  organization_id: string;
  issuer: string;
  subject: string;
  user_id: string;
  created_at: Generated<Date>;
}

export interface AuditEventTable {
  id: Generated<number>;
  organization_id: string;
  actor_user_id: string | null;
  actor_label: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  diff: unknown;
  at: Timestamp;
  /** Whom the entry is about: the deletion empties it by these, also when its row is long gone (migration 1004). */
  guardianship_id: Opt<string>;
  person_id: Opt<string>;
}

export interface NumberSequenceTable {
  organization_id: string;
  kind: string;
  year: number;
  next_value: number;
}

export interface RoleTable {
  id: Generated<string>;
  organization_id: string;
  builtin_key: string | null;
  name: string;
  permissions: Record<string, Level>;
  restricted_fields: Generated<string[]>;
  created_at: Timestamp;
}

export interface RoleGrantTable {
  id: Generated<string>;
  organization_id: string;
  user_id: string;
  role_id: string;
  created_at: Timestamp;
}

export interface ApiTokenTable {
  id: Generated<string>;
  organization_id: string;
  name: string;
  prefix: string;
  token_hash: string;
  role_id: string;
  created_by: string | null;
  expires_at: Date;
  last_used_at: Date | null;
  revoked_at: Date | null;
  created_at: Timestamp;
}

export interface PersonTable {
  id: Generated<string>;
  organization_id: string;
  kind: Generated<'natural' | 'organisation'>;
  first_name: string | null;
  last_name: string | null;
  company_name: string | null;
  birth_date: string | null;
  email: string | null;
  phone: string | null;
  street: string | null;
  postal_code: string | null;
  city: string | null;
  country: Generated<string>;
  note: string | null;
  custom: Generated<Record<string, unknown>>;
  status: Generated<'active' | 'archived'>;
  legal_hold_reason: string | null;
  anonymised_at: Date | null;
  created_at: Timestamp;
  updated_at: Timestamp;
}

export interface ConsentTable {
  id: Generated<string>;
  organization_id: string;
  person_id: string;
  purpose: ConsentPurpose;
  label: string | null;
  source: ConsentSource;
  text_version: string | null;
  granted_at: Generated<Date>;
  withdrawn_at: Date | null;
  withdrawn_source: ConsentSource | null;
  created_by: string | null;
}

export interface ErasureLogTable {
  id: Generated<string>;
  organization_id: string;
  person_id: string;
  at: Generated<Date>;
}

export interface CustomFieldTable {
  id: Generated<string>;
  organization_id: string;
  key: string;
  label: string;
  type: CustomFieldType;
  options: Generated<string[]>;
  required: Generated<boolean>;
  position: Generated<number>;
  sensitive: Generated<boolean>;
  gdpr_relevant: Generated<boolean>;
  archived_at: Date | null;
  created_at: Generated<Date>;
}

export interface FolderTable {
  id: Generated<string>;
  organization_id: string;
  parent_id: string | null;
  name: string;
  created_at: Generated<Date>;
}

export interface FileTable {
  id: Generated<string>;
  organization_id: string;
  folder_id: string | null;
  person_id: string | null;
  sha256: string;
  size_bytes: number;
  mime_type: string;
  name: string;
  purpose: Generated<'document' | 'export' | 'signature' | GuardianshipFilePurpose>;
  /** Set for every file of a guardianship: such files are only served by the routes that check the guardianship. */
  guardianship_id: Generated<string | null>;
  retention_class: Generated<RetentionClass>;
  retain_until: string | null;
  legal_hold: Generated<boolean>;
  previous_id: string | null;
  superseded_at: Date | null;
  temporary_since: Generated<Date | null>;
  uploaded_by: string | null;
  created_at: Generated<Date>;
}

export interface MailTemplateTable {
  id: Generated<string>;
  organization_id: string;
  key: SystemTemplateKey | null;
  name: string;
  subject: string;
  body: string;
  category: Generated<'notice' | 'newsletter'>;
  updated_at: Generated<Date>;
}

export interface MessageTable {
  id: Generated<string>;
  organization_id: string;
  kind: Generated<'free'>;
  category: Generated<'notice' | 'newsletter'>;
  subject: string;
  body: string;
  recipient_filter: unknown;
  status: Generated<'sending' | 'sent'>;
  created_by: string | null;
  created_by_label: string;
  created_at: Timestamp;
  finished_at: Date | null;
}

export interface DeliveryTable {
  id: Generated<string>;
  organization_id: string;
  message_id: string;
  person_id: string;
  email: string;
  status: Generated<'queued' | 'sending' | 'sent' | 'failed' | 'bounced' | 'skipped'>;
  attempts: Generated<number>;
  claimed_at: Date | null;
  next_attempt_at: Generated<Date>;
  error: string | null;
  provider_id: string | null;
  sent_at: Date | null;
  created_at: Timestamp;
}

export interface SuppressionTable {
  id: Generated<string>;
  organization_id: string;
  email_hash: string;
  reason: 'unsubscribe' | 'bounce' | 'manual';
  created_at: Timestamp;
}

export interface TaskTable {
  id: Generated<string>;
  organization_id: string;
  title: string;
  note: string | null;
  due_on: string | null;
  assignee_user_id: string | null;
  person_id: string | null;
  done_at: Date | null;
  done_by: string | null;
  created_by: string;
  created_at: Generated<Date>;
}

export interface SavedViewTable {
  id: Generated<string>;
  organization_id: string;
  owner_id: string;
  name: string;
  params: string;
  shared_role_id: string | null;
  created_at: Generated<Date>;
}

export interface JobTable {
  id: Generated<string>;
  organization_id: string;
  kind: JobKind;
  status: Generated<'queued' | 'running' | 'done' | 'failed'>;
  progress: Generated<number>;
  detail: string | null;
  error: string | null;
  params: Generated<unknown>;
  result: unknown;
  result_file_id: string | null;
  attempts: Generated<number>;
  created_by: string | null;
  created_at: Generated<Date>;
  claimed_at: Date | null;
  finished_at: Date | null;
}

export interface WebhookTable {
  id: Generated<string>;
  organization_id: string;
  url: string;
  secret_encrypted: string;
  topics: string[];
  active: Generated<boolean>;
  created_at: Generated<Date>;
}

export interface WebhookDeliveryTable {
  id: Generated<string>;
  organization_id: string;
  webhook_id: string;
  event: string;
  entity_type: string;
  entity_id: string | null;
  occurred_at: Date;
  status: Generated<'queued' | 'sending' | 'sent' | 'failed'>;
  attempts: Generated<number>;
  next_attempt_at: Generated<Date>;
  claimed_at: Date | null;
  response_status: number | null;
  error: string | null;
  sent_at: Date | null;
}

export interface IdempotencyKeyTable {
  organization_id: string;
  actor: string;
  key: string;
  route: string;
  request_hash: string;
  grants_hash: string | null;
  status_code: number | null;
  response: string | null;
  content_type: string | null;
  created_at: Generated<Date>;
}

export interface InstanceSettingTable {
  key: string;
  value: string;
  updated_at: Generated<Date>;
}

export interface OperatorEventTable {
  id: Generated<string>;
  at: Generated<Date>;
  action: 'tenant.exported' | 'tenant.purged';
  organization_id: string;
  hostname: string | null;
  detail: unknown;
}

// Tables of the guardianship (migrations 1000 to 1003). Generated<…> also marks columns that may be left out on insert.
type Opt<T> = Generated<T | null>;
/** Columns every row below a guardianship carries. */
interface GuardianshipChild {
  id: Generated<string>;
  organization_id: string;
  guardianship_id: string;
  created_at: Generated<Date>;
}

export interface BetreuungSettingsTable {
  organization_id: string;
  agents_enabled_at: Opt<Date>;
  agents_enabled_by: Opt<string>;
  reminder_mail: Generated<boolean>;
  reminder_days: Generated<number[]>;
  updated_at: Generated<Date>;
}

export interface GuardianshipTable {
  id: Generated<string>;
  organization_id: string;
  person_id: string;
  status: Generated<GuardianshipStatus>;
  court_name: Opt<string>;
  court_street: Opt<string>;
  court_postal_code: Opt<string>;
  court_city: Opt<string>;
  file_number: Opt<string>;
  land: Opt<Land>;
  ordered_on: Opt<string>;
  effective_on: Opt<string>;
  books_from: Opt<string>;
  review_on: Opt<string>;
  includes_assets: Opt<boolean>;
  task_areas: Generated<string[]>;
  consent_reservation: Opt<string>;
  relationship: Opt<Relationship>;
  court_exempt_on: Opt<string>;
  exemption_lifted_on: Opt<string>;
  initial_report_requested_on: Opt<string>;
  overview_interval_years: Generated<number>;
  receipts_waived_on: Opt<string>;
  balance_scope: Generated<BalanceScope>;
  pocket_money_cents: Opt<number>;
  pocket_money_agreed_on: Opt<string>;
  allowance_mode: Generated<AllowanceMode>;
  allowance_payer: Generated<AllowancePayer>;
  allowance_first_claimed_on: Opt<string>;
  guardian_name: Opt<string>;
  guardian_street: Opt<string>;
  guardian_postal_code: Opt<string>;
  guardian_city: Opt<string>;
  guardian_phone: Opt<string>;
  guardian_email: Opt<string>;
  informed_on: Opt<string>;
  informed_not_reason: Opt<string>;
  /** The four lock columns are written by the trigger filing_locks only. */
  inventory_locked: Generated<boolean>;
  locked_through: Opt<string>;
  correcting_from: Opt<string>;
  correcting_to: Opt<string>;
  end_reason: Opt<EndReason>;
  end_on: Opt<string>;
  end_known_on: Opt<string>;
  certificate_returned_on: Opt<string>;
  delete_after: Opt<string>;
  created_at: Generated<Date>;
  updated_at: Generated<Date>;
}

export interface AssetTable extends GuardianshipChild {
  side: 'asset' | 'debt';
  kind: AssetKind;
  label: string;
  details: Opt<string>;
  share_num: Generated<number>;
  share_den: Generated<number>;
  held_from: string;
  found_on: Opt<string>;
  held_until: Opt<string>;
  updated_at: Generated<Date>;
}

export interface AssetValueTable extends GuardianshipChild {
  asset_id: string;
  valued_on: string;
  value_cents: number;
  basis: 'statement' | 'estimate';
  evidence_note: Opt<string>;
  file_id: Opt<string>;
}

export interface RegularItemTable extends GuardianshipChild {
  direction: 'income' | 'expense';
  category: string;
  label: string;
  counterparty: Opt<string>;
  amount_cents: number;
  interval_months: number;
  valid_from: string;
  valid_until: Opt<string>;
  updated_at: Generated<Date>;
}

export interface ContactNoteTable extends GuardianshipChild {
  happened_on: string;
  kind: ContactKind;
  place: Opt<string>;
  minutes: Opt<number>;
  note: Opt<string>;
  status: Generated<'proposed' | 'confirmed'>;
  via_agent: Generated<boolean>;
  created_by: Opt<string>;
  updated_at: Generated<Date>;
}

export interface DutyMarkTable extends GuardianshipChild {
  rule_key: string;
  occurrence: string;
  title: Opt<string>;
  court_due_on: Opt<string>;
  court_letter_on: Opt<string>;
  note: Opt<string>;
  done_on: Opt<string>;
  not_needed_reason: Opt<string>;
  updated_at: Generated<Date>;
}

export interface DutyReminderTable extends Omit<GuardianshipChild, 'created_at'> {
  user_id: string;
  rule_key: string;
  occurrence: string;
  due_on: string;
  days_before: number;
  sent_at: Generated<Date>;
}

export interface MoneyAccountTable extends GuardianshipChild {
  kind: AccountKind;
  label: string;
  bank_name: Opt<string>;
  iban: Opt<string>;
  number: Opt<string>;
  holder: Opt<string>;
  share_num: Generated<number>;
  share_den: Generated<number>;
  blocked: Generated<'yes' | 'no' | 'unknown'>;
  self_managed: Generated<boolean>;
  tracked_from: string;
  opening_cents: number;
  ledger_from: Opt<string>;
  opening_evidence: Opt<string>;
  found_on: Opt<string>;
  closed_on: Opt<string>;
  position: Generated<number>;
  updated_at: Generated<Date>;
}

export interface AccountStatementTable extends GuardianshipChild {
  account_id: string;
  source: StatementSource;
  covers_from: Opt<string>;
  covers_to: string;
  opening_cents: Opt<number>;
  closing_cents: number;
  file_id: Opt<string>;
  import_run_id: Opt<string>;
  updated_at: Generated<Date>;
}

export interface ImportMappingTable {
  id: Generated<string>;
  organization_id: string;
  header_hash: string;
  name: string;
  mapping: unknown;
  created_at: Generated<Date>;
}

export interface ImportRunTable extends GuardianshipChild {
  account_id: string;
  file_id: string;
  format: string;
  status: Generated<'preview' | 'committed' | 'undone'>;
  covers_from: Opt<string>;
  covers_to: Opt<string>;
  opening_cents: Opt<number>;
  closing_cents: Opt<number>;
  counts: Generated<unknown>;
  rows: Generated<unknown>;
  created_by: Opt<string>;
  committed_at: Opt<Date>;
  undone_at: Opt<Date>;
}

export interface LedgerEntryTable extends GuardianshipChild {
  account_id: string;
  position: GeneratedAlways<number>;
  booked_on: string;
  value_on: Opt<string>;
  amount_cents: number;
  counterparty: Opt<string>;
  counterparty_iban: Opt<string>;
  purpose: Opt<string>;
  explanation: Opt<string>;
  category: Opt<string>;
  status: Generated<EntryStatus>;
  source: Generated<'manual' | 'import'>;
  via_agent: Generated<boolean>;
  import_run_id: Opt<string>;
  raw: Generated<unknown>;
  bank_ref: Opt<string>;
  fingerprint: Opt<string>;
  occurrence: Opt<number>;
  receipt_mode: Generated<ReceiptMode>;
  no_receipt_reason: Opt<string>;
  self_withdrawn: Generated<boolean>;
  replaces_id: Opt<string>;
  void_reason: Opt<string>;
  voided_at: Opt<Date>;
  confirmed_by: Opt<string>;
  confirmed_at: Opt<Date>;
  created_by: Opt<string>;
  updated_at: Generated<Date>;
}

export interface TransferTable extends GuardianshipChild {
  out_entry_id: string;
  in_entry_id: string;
  date_note: Opt<string>;
}

export interface ReceiptTable extends GuardianshipChild {
  file_id: string;
  label: string;
  dated_on: Opt<string>;
  amount_cents: Opt<number>;
  whole_year: Generated<boolean>;
  created_by: Opt<string>;
  updated_at: Generated<Date>;
}

export interface EntryReceiptTable extends Omit<GuardianshipChild, 'id'> {
  entry_id: string;
  receipt_id: string;
}

export interface ReportingPeriodTable extends GuardianshipChild {
  ends_on: string;
  set_by: Generated<PeriodSetBy>;
  court_letter_on: Opt<string>;
  updated_at: Generated<Date>;
}

/** View: every period with its first day (the day after the cut-off before, or books_from). */
export interface ReportingPeriodRangeView extends ReportingPeriodTable {
  starts_on: string;
}

export interface FilingTable extends GuardianshipChild {
  kind: FilingKind;
  covers_from: string;
  covers_to: string;
  version: Generated<number>;
  correction_reason: Opt<string>;
  status: Generated<FilingStatus>;
  content: Generated<unknown>;
  snapshot: Generated<unknown>;
  pdf_file_id: Opt<string>;
  pdf_sha256: Opt<string>;
  finalised_at: Opt<Date>;
  finalised_by: Opt<string>;
  submitted_on: Opt<string>;
  submitted_via: Opt<SubmittedVia>;
  proof_file_id: Opt<string>;
  /** Content fields an agent wrote last (migration 1004). */
  agent_fields: Generated<string[]>;
  updated_at: Generated<Date>;
}

export interface Database {
  organization: OrganizationTable;
  app_user: AppUserTable;
  session: SessionTable;
  totp_recovery_code: TotpRecoveryCodeTable;
  webauthn_credential: WebauthnCredentialTable;
  webauthn_challenge: WebauthnChallengeTable;
  oidc_identity: OidcIdentityTable;
  audit_event: AuditEventTable;
  number_sequence: NumberSequenceTable;
  role: RoleTable;
  role_grant: RoleGrantTable;
  api_token: ApiTokenTable;
  person: PersonTable;
  consent: ConsentTable;
  erasure_log: ErasureLogTable;
  custom_field: CustomFieldTable;
  folder: FolderTable;
  file: FileTable;
  mail_template: MailTemplateTable;
  message: MessageTable;
  delivery: DeliveryTable;
  suppression: SuppressionTable;
  task: TaskTable;
  saved_view: SavedViewTable;
  job: JobTable;
  webhook: WebhookTable;
  webhook_delivery: WebhookDeliveryTable;
  idempotency_key: IdempotencyKeyTable;
  instance_setting: InstanceSettingTable;
  operator_event: OperatorEventTable;
  betreuung_settings: BetreuungSettingsTable;
  guardianship: GuardianshipTable;
  asset: AssetTable;
  asset_value: AssetValueTable;
  regular_item: RegularItemTable;
  contact_note: ContactNoteTable;
  duty_mark: DutyMarkTable;
  duty_reminder: DutyReminderTable;
  money_account: MoneyAccountTable;
  account_statement: AccountStatementTable;
  import_mapping: ImportMappingTable;
  import_run: ImportRunTable;
  ledger_entry: LedgerEntryTable;
  transfer: TransferTable;
  receipt: ReceiptTable;
  entry_receipt: EntryReceiptTable;
  reporting_period: ReportingPeriodTable;
  reporting_period_range: ReportingPeriodRangeView;
  filing: FilingTable;
}

export type AppUser = Selectable<AppUserTable>;

export function createDb(connectionString: string) {
  return new Kysely<Database>({
    dialect: new PostgresDialect({ pool: new pg.Pool({ connectionString, max: 10 }) }),
  });
}

export type Db = Kysely<Database>;

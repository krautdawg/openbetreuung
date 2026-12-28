import { z } from 'zod';
import { day } from './common.ts';
import { patchOf } from '../patch.ts';

export const RULE_KEYS = ['inventory', 'supplement', 'initial_report', 'annual_report', 'account', 'overview', 'allowance', 'expenses', 'review', 'bank_export', 'end_notice', 'final_overview', 'final_report', 'final_account', 'deletion_review', 'own'] as const;
export type RuleKey = (typeof RULE_KEYS)[number];
export const ORIGINS = ['court', 'law', 'suggestion'] as const;

/** Name of each deadline. Mails and calendar entries show nothing else about it. */
export const DUTY_LABEL: Record<'de' | 'en', Record<RuleKey, string>> = {
  de: { inventory: 'Vermögensverzeichnis', supplement: 'Vermögensverzeichnis ergänzen', initial_report: 'Anfangsbericht', annual_report: 'Jahresbericht', account: 'Rechnungslegung', overview: 'Vermögensübersicht', allowance: 'Antrag auf Aufwandspauschale', expenses: 'Antrag auf Auslagenersatz', review: 'Überprüfung der Betreuung', bank_export: 'Umsätze der Bank herunterladen', end_notice: 'Schlussmitteilung', final_overview: 'Vermögensübersicht zum Ende', final_report: 'Schlussbericht', final_account: 'Schlussrechnung', deletion_review: 'Löschung der Daten prüfen', own: 'Eigene Frist' },
  en: { inventory: 'List of assets (Vermögensverzeichnis)', supplement: 'Supplement to the list of assets (Vermögensverzeichnis)', initial_report: 'First report (Anfangsbericht)', annual_report: 'Yearly report (Jahresbericht)', account: 'Yearly account (Rechnungslegung)', overview: 'Overview of assets (Vermögensübersicht)', allowance: 'Claim for the flat allowance (Aufwandspauschale)', expenses: 'Claim for expenses (Auslagenersatz)', review: 'Review of the guardianship', bank_export: 'Download of the bank transactions', end_notice: 'Closing notice (Schlussmitteilung)', final_overview: 'Closing overview of assets (Vermögensübersicht)', final_report: 'Final report (Schlussbericht)', final_account: 'Final account (Schlussrechnung)', deletion_review: 'Check whether to delete the data', own: 'Own deadline' },
};
/** What a line says on top of its date. */
export const DUTY_HINTS = ['with_initial_report', 'own_application', 'correct_overview'] as const;
/** Stored as the reason when a yearly account goes into the Schlussrechnung; taking back the end removes these marks again. */
export const IN_FINAL_ACCOUNT = 'In die Schlussrechnung übernommen';

export const duty = z.object({
  /** Row of an own duty or of a mark; null for a computed one nobody touched. */
  id: z.uuid().nullable(),
  ruleKey: z.enum(RULE_KEYS),
  occurrence: z.string(),
  /** German name; the app writes its own text from `ruleKey` except for own duties. */
  title: z.string(),
  /** Supplement: the account or asset it is about. */
  subject: z.string().nullable(),
  hint: z.enum(DUTY_HINTS).nullable(),
  dueOn: z.string(),
  origin: z.enum(ORIGINS),
  /** null: our own advice, no paragraph. */
  source: z.object({ law: z.string(), url: z.string(), asOf: z.string() }).nullable(),
  courtLetterOn: z.string().nullable(),
  note: z.string().nullable(),
  /** For the allowance: what may be claimed. */
  amountCents: z.number().int().nullable(),
  doneOn: z.string().nullable(),
  notNeededReason: z.string().nullable(),
  daysLeft: z.number().int(),
  filingId: z.uuid().nullable(),
});
export type Duty = z.infer<typeof duty>;
export const dutyList = z.array(duty);

export const dutyParams = z.object({ id: z.uuid(), ruleKey: z.enum(RULE_KEYS), occurrence: z.string().min(1).max(40) });
export const dutyMarkInput = z.object({
  courtDueOn: day.nullable(),
  courtLetterOn: day.nullable(),
  note: z.string().trim().max(500).nullable(),
  doneOn: day.nullable(),
  notNeededReason: z.string().trim().min(3).max(300).nullable(),
});
export const ownDutyInput = z.object({ title: z.string().trim().min(2).max(160), dueOn: day, note: z.string().trim().max(500).nullish() });

export const betreuungSettings = z.object({
  version: z.string(),
  agentsEnabled: z.boolean(),
  agentsEnabledAt: z.string().nullable(),
  reminderMail: z.boolean(),
  /** Days before a deadline, at most five. */
  reminderDays: z.array(z.number().int().min(0).max(365)).max(5),
});
export type BetreuungSettings = z.infer<typeof betreuungSettings>;
export const betreuungSettingsPatch = patchOf(betreuungSettings.pick({ agentsEnabled: true, reminderMail: true, reminderDays: true })).strict();

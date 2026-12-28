import { z } from 'zod';

export const CONSENT_PURPOSES = ['newsletter', 'photos', 'phone_list', 'other'] as const;
export const CONSENT_PURPOSE_LABEL = { newsletter: 'Newsletter per E-Mail', photos: 'Fotos auf Website und in sozialen Medien', phone_list: 'Kontaktdaten in einer Telefonliste', other: 'Sonstiges' } as const;
export const CONSENT_SOURCES = ['form', 'portal', 'paper', 'admin'] as const;
export const CONSENT_SOURCE_LABEL = { form: 'Online-Antrag', portal: 'Selbst online erteilt', paper: 'Auf Papier', admin: 'Mündlich, von der Verwaltung erfasst' } as const;

/**
 * Retention shown in the settings. The records of a guardianship have no statutory period: § 147 AO binds those who must
 * keep books for tax, not a volunteer guardian. Only the document class "Beleg" borrows its eight years from there.
 */
export const RETENTION_CLASSES = [
  { name: 'Betreuungen: Buchungen, Belege, Kontoauszüge und Papiere', period: 'Bis Du die Betreuung löschst. Die App erinnert zehn Jahre nach dem Ende daran.', basis: 'Keine gesetzliche Frist, eigene Einschätzung' },
  { name: 'Dokumente der Klasse „Beleg“', period: '8 Jahre ab dem Ende des Kalenderjahres', basis: 'Deine Wahl beim Hochladen; die Dauer folgt § 147 Abs. 1 Nr. 4, Abs. 3 AO' },
  { name: 'Daten archivierter Personen', period: 'Einstellbar (Standard 24 Monate)', basis: 'Art. 5 Abs. 1 lit. e, Art. 17 DSGVO: nur so lange wie erforderlich' },
] as const;

export const consentInput = z.object({
  purpose: z.enum(CONSENT_PURPOSES),
  label: z.string().trim().min(1).max(200).nullable().optional(),
  source: z.enum(CONSENT_SOURCES),
  textVersion: z.string().trim().max(100).nullable().optional(),
});

export const consent = z.object({
  id: z.uuid(),
  purpose: z.enum(CONSENT_PURPOSES),
  label: z.string().nullable(),
  source: z.enum(CONSENT_SOURCES),
  textVersion: z.string().nullable(),
  grantedAt: z.string(),
  withdrawnAt: z.string().nullable(),
  withdrawnSource: z.enum(CONSENT_SOURCES).nullable(),
});
export type Consent = z.infer<typeof consent>;

export const privacyState = z.object({ consents: z.array(consent), legalHoldReason: z.string().nullable(), anonymisedAt: z.string().nullable(), blockers: z.array(z.string()) });
export type PrivacyState = z.infer<typeof privacyState>;

/** `since`: the day the person was last changed (archived). */
export const reviewItem = z.object({ personId: z.uuid(), name: z.string(), since: z.string(), blockers: z.array(z.string()) });
export type ReviewItem = z.infer<typeof reviewItem>;

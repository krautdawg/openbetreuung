import { describe, expect, it } from 'vitest';
import { RELATIONSHIPS, type Relationship } from '../../src/shared/betreuung/common.ts';
import { isExempt, owedPapers, type OwedFacts } from '../../src/shared/betreuung/owed.ts';
import { RETENTION_CLASSES } from '../../src/shared/privacy.ts';

const ON = '2026-12-27';
const facts = (f: Partial<OwedFacts>): OwedFacts => ({ includesAssets: true, relationship: 'other_family', courtExemptOn: null, exemptionLiftedOn: null, initialReportRequestedOn: null, endReason: null, endOn: null, ...f });
const keys = (f: Partial<OwedFacts>, on = ON) => owedPapers(facts(f), on).map((p) => p.key);
// Written out by hand, not taken from the code: § 1859 (2) BGB names direct line, siblings and spouses; § 21 LPartG adds registered partners.
const EXEMPT_BY_LAW: Record<Relationship, boolean> = { parent: true, child: true, grandparent: true, grandchild: true, sibling: true, spouse: true, registered_partner: true, other_family: false, personal_bond: false, none: false };

describe('papers owed', () => {
  it.each(RELATIONSHIPS)('%s with asset administration', (relationship) => {
    const yearly = EXEMPT_BY_LAW[relationship] ? 'overview' : 'account';
    expect(keys({ relationship })).toEqual(relationship === 'none' ? ['inventory', 'initial_report', 'annual_report', yearly] : ['inventory', 'annual_report', yearly]);
  });

  it.each(RELATIONSHIPS)('%s without asset administration', (relationship) => {
    expect(keys({ relationship, includesAssets: false })).toEqual(relationship === 'none' ? ['initial_report', 'annual_report'] : ['annual_report']);
  });

  it('asks for the first report when the court or the person requested it', () => {
    expect(keys({ relationship: 'child', initialReportRequestedOn: '2026-03-01' })).toContain('initial_report');
  });

  it('follows the exemption by the court from its day on, and its lifting', () => {
    const niece = { relationship: 'other_family', courtExemptOn: '2026-06-01', exemptionLiftedOn: null } as const;
    expect(isExempt(niece, '2026-05-31')).toBe(false);
    expect(isExempt(niece, '2026-06-01')).toBe(true);
    const son = { relationship: 'parent', courtExemptOn: null, exemptionLiftedOn: '2026-06-01' } as const;
    expect(isExempt(son, '2026-05-31')).toBe(true);
    expect(isExempt(son, '2026-06-01')).toBe(false);
    expect(keys({ ...niece })).toContain('overview');
    expect(keys({ ...son })).toContain('account');
  });

  it.each(['death', 'lifted'] as const)('end by %s: closing notice, and an overview for exempt and other guardians alike', (endReason) => {
    for (const relationship of ['other_family', 'child'] as const) {
      expect(keys({ relationship, endReason, endOn: ON }).slice(-2)).toEqual(['end_notice', 'final_overview']);
      expect(keys({ relationship, endReason, endOn: ON, includesAssets: false }).slice(-1)).toEqual(['end_notice']);
    }
  });

  it('change of guardian: final report, and the account or, when exempt, the overview', () => {
    expect(keys({ endReason: 'guardian_change', endOn: ON }).slice(-2)).toEqual(['final_report', 'final_account']);
    expect(keys({ relationship: 'child', endReason: 'guardian_change', endOn: ON }).slice(-2)).toEqual(['final_report', 'final_overview']);
    // Lifted after the last day of the office: the guardian was exempt when it ended (§ 1872 (4)).
    expect(keys({ relationship: 'child', endReason: 'guardian_change', endOn: '2026-05-31', exemptionLiftedOn: '2026-06-01' })).toContain('final_overview');
    expect(keys({ includesAssets: false, endReason: 'guardian_change', endOn: ON }).slice(-1)).toEqual(['final_report']);
  });

  it('names paragraph and link for every paper', () => {
    for (const p of owedPapers(facts({ relationship: 'none', endReason: 'guardian_change', endOn: ON }), ON)) {
      expect(p.law).toMatch(/^§ .* BGB$/);
      expect(p.url).toMatch(/^https:\/\/www\.gesetze-im-internet\.de\/bgb\/__18\d\d\.html$/);
    }
  });
});

it('names no tax period for the records of a guardianship: § 147 AO binds those who keep books for tax, not a volunteer guardian', () => {
  expect(RETENTION_CLASSES[0]).toMatchObject({ name: expect.stringContaining('Betreuungen'), basis: 'Keine gesetzliche Frist, eigene Einschätzung' });
  expect(RETENTION_CLASSES.map((r) => `${r.name} ${r.period}`).join(' ')).not.toMatch(/Bücher|Journal|Jahresabschl|10 Jahre|6 Jahre/);
});

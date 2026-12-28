import { CATEGORY_LABEL } from '../../../shared/betreuung/labels.ts';
import { writeXlsx } from '../../exports/xlsx.ts';
import type { Snapshot } from './snapshot.ts';

/** The account sheets as a table, one per account, with the numbers of the paper. */
export const accountTable = (s: Pick<Snapshot, 'accounts'>) =>
  writeXlsx(s.accounts.filter((a) => a.hasLedger && !a.selfManaged).map((a) => {
    const joint = a.figures.shareNum !== a.figures.shareDen;
    return {
      name: a.label,
      header: ['Nr.', 'Tag', 'Von oder an', 'Wofür', 'Kategorie', 'Einnahme', 'Ausgabe', 'Bestand danach', ...(joint ? [`Anteil ${a.figures.shareNum}/${a.figures.shareDen}`] : []), 'Beleg'],
      rows: a.rows.map((r) => [
        r.no, { date: r.day }, r.party, r.what, r.category ? (CATEGORY_LABEL.de[r.category as keyof typeof CATEGORY_LABEL.de] ?? r.category) : null,
        r.cents > 0 ? { cents: r.cents } : null, r.cents < 0 ? { cents: -r.cents } : null, r.balanceCents === null ? null : { cents: r.balanceCents },
        ...(joint ? [r.shareCents === null ? null : { cents: r.shareCents }] : []), r.receiptNo ?? r.reason,
      ]),
    };
  }));

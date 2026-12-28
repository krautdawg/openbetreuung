import type { FilingKind } from '../../../shared/betreuung/common.ts';
import { isReport } from '../../../shared/betreuung/filings.ts';
import { FILING_LABEL } from '../../../shared/betreuung/labels.ts';
import type { Snapshot } from '../../betreuung/papers/snapshot.ts';
import { accountPaper } from './accounts.ts';
import { assetPaper } from './assets.ts';
import { reportPaper } from './reports.ts';
import { ACCOUNT_SENTENCE, newSheet } from './sheet.ts';

/** What a paper is printed from: the stored snapshot, or for a draft one built the same way. `draft` prints "ENTWURF" across every page. */
export interface PaperInput { kind: FilingKind; snapshot: unknown; draft: boolean; demo: boolean }

/** The paper as PDF, in German (design.md §3.8). Nothing but the snapshot goes in, so a finished paper can be printed again. */
export async function renderPaper({ kind, snapshot, draft, demo }: PaperInput): Promise<Buffer> {
  const s = snapshot as Snapshot;
  const sheet = newSheet(s, s.supplement ? `${FILING_LABEL.de[kind]}, Ergänzung` : FILING_LABEL.de[kind], kind === 'account' || kind === 'final_account' ? ACCOUNT_SENTENCE : undefined);
  if (isReport(kind)) reportPaper(sheet, s);
  else if (kind === 'inventory' || kind === 'overview') assetPaper(sheet, s);
  else accountPaper(sheet, s);
  return sheet.finish({ draft, demo });
}

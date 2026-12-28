import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { OverviewCounts } from '../../shared/auth.ts';
import { PageHead } from '../components/PageHead.tsx';
import { RemindLater } from '../components/SecondFactor.tsx';
import { api } from '../lib/api.ts';
import { useTitle } from '../lib/useTitle.ts';
import { useText, useUiLang } from '../lang/index.ts';
import { waitingRows, type WaitingRow } from '../lib/waiting.ts';

/** The start page for a role without guardianships, and while a mandatory second factor (MFA_MODULES) is missing. Everyone else starts in a guardianship (App.tsx). */
export function Overview() {
  const tx = useText();
  const { lang } = useUiLang();
  const { data: counts } = useQuery({ queryKey: ['overview-counts'], queryFn: () => api<OverviewCounts>('/overview/counts') });
  const rows = waitingRows(counts, lang);
  const title = tx(rows.length ? 'overview.setup.title' : 'overview.title');
  useTitle(title);
  return (
    <div className="page">
      <PageHead title={title} />
      {counts && <Waiting rows={rows} />}
    </div>
  );
}

/** "Jetzt dran" as a list: what waits, why, and one way to settle it. */
export function Waiting({ rows }: { rows: WaitingRow[] }) {
  const tx = useText();
  return (
    <section aria-labelledby="now">
      <div className="section-line"><h2 id="now">{tx('overview.section.steps')}</h2></div>
      {rows.length === 0 ? (
        <p className="waiting-empty">{tx('overview.empty')}</p>
      ) : (
        <ol className="waiting" aria-labelledby="now">
          {rows.map((r) => (
            <li key={r.key}>
              <span className="what">{r.what}</span>
              <span className="why">{r.why}</span>
              <Link className="btn" to={r.to} aria-label={`${r.action}: ${r.what}`}><span>{r.action}</span><ChevronRight size={18} aria-hidden /></Link>
              {r.later && <RemindLater />}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

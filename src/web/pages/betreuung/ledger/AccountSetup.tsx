import { useState } from 'react';
import { useFormat } from '../../../lib/format.ts';
import { useText } from '../../../lang/index.ts';
import { AccountForm } from './AccountForm.tsx';
import { Failed, useAccounts } from './data.tsx';
import './ledger.css';

/** Accounts with their opening balance: the last step of the setup (L1) shows it. Props fixed by L0. */
export function AccountSetup({ guardianshipId, onDone }: { guardianshipId: string; onDone: () => void }) {
  const tx = useText();
  const f = useFormat();
  const accounts = useAccounts(guardianshipId);
  const [adding, setAdding] = useState(false);
  const list = accounts.data ?? [];
  // Without an account there is nothing to finish: the form is open at once.
  const open = adding || (accounts.isSuccess && !list.length);
  return (
    <section className="account-setup">
      <Failed error={accounts.error} />
      <p>{tx('ledger.setup.intro')}</p>
      {list.length > 0 && (
        <ul className="rows">
          {list.map((a) => (
            <li key={a.id} className="split">
              <div><b>{a.label}</b><small>{tx(`bt.account.${a.kind}`)}{a.shareNum !== a.shareDen && `, ${tx('ledger.shareOf', { share: `${a.shareNum}/${a.shareDen}` })}`}{a.selfManaged && `, ${tx('ledger.selfManaged')}`}</small></div>
              <div className="n"><b>{f.money(a.openingCents)}</b><small>{tx('ledger.onDay', { day: f.day(a.trackedFrom) })}</small></div>
            </li>
          ))}
        </ul>
      )}
      {open
        ? <div className="review"><h3>{tx('ledger.account.new')}</h3><AccountForm key={list.length} guardianshipId={guardianshipId} onDone={() => setAdding(false)} /></div>
        : <div className="actions-row"><button className="btn btn-primary" onClick={onDone}>{tx('ledger.setup.done')}</button><button className="btn" onClick={() => setAdding(true)}>{tx('ledger.setup.more')}</button></div>}
    </section>
  );
}

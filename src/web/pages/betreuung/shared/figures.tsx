import { Check, Clock, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import type { AccountCheck, CheckState } from '../../../../shared/betreuung/figures.ts';
import { useFormat } from '../../../lib/format.ts';
import { useText } from '../../../lang/index.ts';

/**
 * The signature (DESIGN.md): one stroke under an amount means calculated, two strokes mean it matches the bank statement
 * or the counted cash. Only `match` earns the second stroke, and a <CheckWord> always stands beside it.
 */
export function Stroke({ cents, state, draw }: { cents: number | null; state: CheckState; /** Draw the strokes once, when a balance has just been settled. */ draw?: boolean }) {
  const f = useFormat();
  const tx = useText();
  if (cents === null) return <span className="unknown">{tx('bt.unknown')}</span>;
  return <span className={draw ? 'ds draw' : 'ds'} data-state={state === 'match' ? 'geprueft' : 'offen'}>{f.money(cents)}</span>;
}

/** What the strokes say, in words. `cash`: the balance was counted, not printed by a bank. */
export function CheckWord({ check, cash }: { check: Pick<AccountCheck, 'state' | 'differenceCents'>; cash?: boolean }) {
  const f = useFormat();
  const tx = useText();
  switch (check.state) {
    case 'match': return <State tone="ok">{tx(cash ? 'bt.check.counted' : 'bt.check.match')}</State>;
    // Two different balances for one day differ without an amount of their own.
    case 'differs': return <State tone="warn">{check.differenceCents ? tx('bt.check.differs', { amount: f.money(Math.abs(check.differenceCents)) }) : tx('bt.check.contradiction')}</State>;
    case 'missing': return <State tone="todo">{tx('bt.check.missing')}</State>;
    case 'declared': return <State tone="todo">{tx('bt.check.declared')}</State>;
  }
}

const ICON = { ok: Check, warn: TriangleAlert, todo: Clock };
/** A state as icon plus word, never colour alone. */
export function State({ tone, children }: { tone: keyof typeof ICON; children: ReactNode }) {
  const Icon = ICON[tone];
  return <span className={`state state--${tone}`}><Icon size={20} aria-hidden />{children}</span>;
}

/** An addition as on paper: opening, plus, minus, a rule, the result with its strokes. `lines` amounts carry their own sign. */
export function Addition({ lines, total, word }: { lines: { label: string; cents: number | null; /** The first line is a balance, the others are movements with a sign. */ balance?: boolean }[]; total: { label: string; cents: number | null; state: CheckState }; word?: ReactNode }) {
  const f = useFormat();
  const tx = useText();
  return (
    <dl className="add">
      {lines.map((l) => <div key={l.label}><dt>{l.label}</dt><dd>{l.cents === null ? tx('bt.unknown') : f.money(l.cents, !l.balance)}</dd></div>)}
      <div className="total"><dt>{total.label}</dt><dd><Stroke cents={total.cents} state={total.state} /></dd>{word && <dd className="word">{word}</dd>}</div>
    </dl>
  );
}

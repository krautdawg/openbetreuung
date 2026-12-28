import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { ApiError } from '../../../lib/api.ts';
import { useFormat } from '../../../lib/format.ts';
import { useText } from '../../../lang/index.ts';
import type { Filing } from '../../../../shared/betreuung/filings.ts';
import { State } from '../shared/figures.tsx';
import './papers.css';

/** One write at a time: busy, the error of the server, and fresh data afterwards. */
export function useWrite() {
  const qc = useQueryClient();
  const tx = useText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ApiError>();
  async function run<T>(work: () => Promise<T>, then?: (result: T) => void) {
    setBusy(true);
    setError(undefined);
    try {
      then?.(await work());
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError({ type: 'network', title: tx('shell.failed'), status: 0 }));
    } finally {
      setBusy(false);
      // Also after a refusal: the open points of the paper may have changed meanwhile.
      void qc.invalidateQueries({ queryKey: ['guardianships'] });
      void qc.invalidateQueries({ queryKey: ['overview-counts'] });
    }
  }
  return { busy, error, run, clear: () => setError(undefined) };
}
export const isProblem = (e: ApiError | undefined, type: string) => !!e && e.problem.type.endsWith(`/${type}`);

export function ErrorNote({ error }: { error?: ApiError }) {
  if (!error) return null;
  const messages = error.problem.errors?.map((e) => e.message) ?? (error.problem.detail ? [error.problem.detail] : []);
  return <div className="alert alert-error paper-alert" role="alert"><p><b>{error.problem.title}</b></p>{messages.map((m) => <p key={m}>{m}</p>)}</div>;
}

/** Where a paper stands, as icon and words. */
export function PaperState({ f }: { f?: Filing }) {
  const tx = useText();
  const fmt = useFormat();
  if (!f) return <State tone="todo">{tx('papers.state.none')}</State>;
  if (f.outdated) return <State tone="todo">{tx('papers.state.outdated')}</State>;
  if (f.status === 'submitted') return <State tone="ok">{tx('papers.state.submitted', { day: fmt.day(f.submittedOn) })}</State>;
  return <State tone="todo">{tx(f.status === 'final' ? 'papers.state.final' : 'papers.state.draft')}</State>;
}

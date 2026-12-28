import { useState } from 'react';
import { ApiError } from '../../../lib/api.ts';
import { useText } from '../../../lang/index.ts';

/** One write at a time, with what went wrong in the words of the server. */
export function useAction() {
  const tx = useText();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ title: string; detail?: string; field: (name: string) => string | undefined }>();
  async function run(work: () => Promise<unknown>) {
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (e) {
      const p = e instanceof ApiError ? e : undefined;
      setError({ title: p?.problem.title ?? tx('shell.failed'), detail: p?.problem.detail, field: (name) => p?.fieldError(name) });
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, run };
}

import { bankDay } from './text.ts';

/** "01.11.2026 - 30.11.2026" somewhere in a cell; without one the bookings themselves give the range. */
export function rangeOf(cell: string | undefined): { coversFrom?: string; coversTo?: string } {
  const m = /(\d{1,2}\.\d{1,2}\.\d{2,4})\s*-\s*(\d{1,2}\.\d{1,2}\.\d{2,4})/.exec(cell ?? '');
  const [from, to] = [bankDay(m?.[1] ?? ''), bankDay(m?.[2] ?? '')];
  return from && to && from <= to ? { coversFrom: from, coversTo: to } : {};
}

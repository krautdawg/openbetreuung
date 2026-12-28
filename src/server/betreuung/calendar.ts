import type { UiLang } from '../../shared/lang.ts';
import { DUTY_LABEL, type Duty } from '../../shared/betreuung/duties.ts';
import { addDays, formatDate } from '../../shared/dates.ts';
import { msg } from '../lang/index.ts';
import { isOpen } from './duties.ts';

const escape = (s: string) => s.replace(/[\\;,]/g, (c) => `\\${c}`).replace(/\n/g, '\\n');
/** RFC 5545: a line holds at most 75 octets; the next one goes on after a space. */
function fold(line: string) {
  const out = [''];
  let size = 0;
  for (const c of line) {
    const n = Buffer.byteLength(c);
    if (size + n > 74) {
      out.push(' ');
      size = 1;
    }
    out[out.length - 1] += c;
    size += n;
  }
  return out.join('\r\n');
}

/** "Vom Gericht gesetzt, Schreiben vom 04.12.2026", "Gesetz: § 1863 BGB" or "Vorschlag …": the same words in mail and calendar. */
export function originText(d: Duty, lang: UiLang) {
  if (d.ruleKey === 'own') return msg(lang, 'case.origin.own');
  if (d.origin === 'court') return d.courtLetterOn ? msg(lang, 'case.origin.courtLetter', { day: formatDate(d.courtLetterOn) }) : msg(lang, 'case.origin.court');
  if (d.origin === 'law') return msg(lang, 'case.origin.law', { law: d.source?.law ?? '' });
  return msg(lang, d.source ? 'case.origin.suggestion' : 'case.origin.advice');
}

/**
 * The open deadlines as an iCalendar file; titles name the kind of duty, never the person, the court or the file number.
 * The UID stays the same for a deadline, and SEQUENCE grows with time, so a calendar moves the entry instead of adding one.
 */
export function calendarOf(guardianshipId: string, duties: Duty[], lang: UiLang, now = new Date()): string {
  const compact = (day: string) => day.replaceAll('-', '');
  const stamp = now.toISOString().replace(/[-:]|\.\d+/g, '');
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//OpenBetreuung//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const d of duties.filter(isOpen)) {
    lines.push(
      'BEGIN:VEVENT', `UID:${d.ruleKey}-${d.occurrence}-${guardianshipId}@openbetreuung`, `DTSTAMP:${stamp}`, `SEQUENCE:${Math.floor(now.getTime() / 1000)}`,
      `DTSTART;VALUE=DATE:${compact(d.dueOn)}`, `DTEND;VALUE=DATE:${compact(addDays(d.dueOn, 1))}`,
      `SUMMARY:${escape(msg(lang, 'case.calendar.title', { duty: DUTY_LABEL[lang][d.ruleKey] }))}`, `DESCRIPTION:${escape(originText(d, lang))}`, 'TRANSP:TRANSPARENT', 'END:VEVENT',
    );
  }
  return [...lines, 'END:VCALENDAR', ''].map(fold).join('\r\n');
}

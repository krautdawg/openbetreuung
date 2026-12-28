import { addDays } from '../../../shared/dates.ts';
import type { BankRow, Importer, ParsedFile } from './index.ts';
import { centsOr, doesNotAddUp, finish, requireEuro, severalAccounts } from './table.ts';
import { badLine, ibanOf, parseAmount, parseDay } from './text.ts';
import { all, readXml, textAt, type XmlNode } from './xml.ts';

/** CAMT.053, versions 02 and 08. Between them only the names (`Pty`) and the status (`Sts/Cd`) sit in another place. */
function dayAt(n: XmlNode, path: string) {
  // Day, or a time whose first ten characters are the bank's day.
  const day = parseDay(textAt(n, `${path}/Dt`, `${path}/DtTm`).slice(0, 10), 'yyyy-mm-dd');
  if (!day) throw badLine(n.line, 'Dort fehlt ein lesbares Datum.');
  return day;
}

function amountAt(n: XmlNode) {
  const amt = all(n, 'Amt')[0];
  const cents = centsOr(n.line, amt?.text.trim() ?? '', '.');
  requireEuro(n.line, amt!.attrs.Ccy ?? '');
  const side = textAt(n, 'CdtDbtInd');
  if (side !== 'CRDT' && side !== 'DBIT') throw badLine(n.line, 'Dort steht nicht, ob Geld kommt oder geht.');
  return side === 'DBIT' && cents ? -cents : cents;
}

/** Every filled element of a booking under its path: the original row. */
function leaves(n: XmlNode, path = '', out: Record<string, string> = {}) {
  for (const c of n.children) {
    const key = path + c.name;
    if (c.children.length) leaves(c, `${key}/`, out);
    else if (c.text.trim()) out[key] = out[key] ? `${out[key]} ${c.text.trim()}` : c.text.trim();
  }
  return out;
}

function readEntry(n: XmlNode): BankRow {
  const amountCents = amountAt(n);
  const details = all(n, 'NtryDtls/TxDtls');
  const [other, account] = amountCents > 0 ? ['Dbtr', 'DbtrAcct'] : ['Cdtr', 'CdtrAcct'];
  // A collective booking has several parties: it stays one booking without a name.
  const one = details.length === 1 ? details[0]! : null;
  return {
    line: n.line, bookedOn: dayAt(n, 'BookgDt'), valueOn: textAt(n, 'ValDt/Dt', 'ValDt/DtTm').slice(0, 10) || null, amountCents,
    counterparty: one ? textAt(one, `RltdPties/${other}/Pty/Nm`, `RltdPties/${other}/Nm`) : '',
    counterpartyIban: one ? ibanOf(textAt(one, `RltdPties/${account}/Id/IBAN`)) : null,
    purpose: details.flatMap((d) => all(d, 'RmtInf/Ustrd').map((u) => u.text.trim())).join(' ') || textAt(n, 'AddtlNtryInf'),
    bankRef: textAt(n, 'AcctSvcrRef') || null, balanceAfterCents: null, raw: leaves(n),
  };
}

/** A pending entry often has no booking day yet, and must not stop the file. */
function pendingRow(n: XmlNode) {
  const cents = parseAmount(all(n, 'Amt')[0]?.text.trim() ?? '', '.');
  return { bookedOn: parseDay(textAt(n, 'BookgDt/Dt', 'ValDt/Dt'), 'yyyy-mm-dd') ?? undefined, amountCents: cents === null ? undefined : textAt(n, 'CdtDbtInd') === 'DBIT' ? -cents : cents };
}

function readStatement(s: XmlNode): ParsedFile {
  const balance = (...codes: string[]) => all(s, 'Bal').find((b) => codes.includes(textAt(b, 'Tp/CdOrPrtry/Cd')));
  const [previous, opening, closing] = [balance('PRCD'), balance('OPBD'), balance('CLBD')];
  const rows: BankRow[] = [];
  const skipped: ParsedFile['skipped'] = [];
  for (const n of all(s, 'Ntry')) {
    if (textAt(n, 'Sts/Cd', 'Sts') !== 'BOOK') { skipped.push({ line: n.line, reason: 'pending', ...pendingRow(n) }); continue; }
    const row = readEntry(n);
    if (row.amountCents === 0) skipped.push({ line: n.line, reason: 'zero' });
    else rows.push(row);
  }
  const start = opening ?? previous;
  return finish({
    format: 'camt053', ownIban: ibanOf(textAt(s, 'Acct/Id/IBAN')), rows, skipped,
    openingCents: start ? amountAt(start) : null, closingCents: closing ? amountAt(closing) : null,
    coversFrom: opening ? dayAt(opening, 'Dt') : previous ? addDays(dayAt(previous, 'Dt'), 1) : null, coversTo: closing ? dayAt(closing, 'Dt') : null,
  });
}

export const camt053: Importer = {
  key: 'camt053',
  label: 'CAMT.053',
  detect: ({ text }) => /<(?:[\w.-]+:)?BkToCstmrStmt[\s>]/.test(text),
  parse({ text }) {
    // Banks deliver one statement per day in one file: each must add up, and each must begin where the one before ended.
    const parts = all(readXml(text), 'BkToCstmrStmt/Stmt').map(readStatement).sort((a, b) => ((a.coversFrom ?? '') < (b.coversFrom ?? '') ? -1 : 1));
    if (!parts.length) throw badLine(1, 'Dort steht kein Kontoauszug.');
    if (new Set(parts.map((p) => p.ownIban)).size > 1) throw severalAccounts();
    parts.forEach((p, i) => { if (i > 0 && p.openingCents !== parts[i - 1]!.closingCents) throw doesNotAddUp(); });
    const [first, last] = [parts[0]!, parts.at(-1)!];
    return finish({ ...first, coversTo: last.coversTo, closingCents: last.closingCents, rows: parts.flatMap((p) => p.rows), skipped: parts.flatMap((p) => p.skipped) });
  },
};

import { LANDS, type Land } from '../../../../shared/betreuung/common.ts';
import { LAND_LABEL } from '../../../../shared/betreuung/labels.ts';
import type { FieldDef } from './parts.tsx';

/** The fields of a guardianship as the setup and the details show them; labels are `case.f.<name>`. */
export const WARD_FIELDS: FieldDef[] = [
  { name: 'person.firstName', required: true, half: true }, { name: 'person.lastName', required: true, half: true },
  { name: 'person.birthDate', kind: 'date', hint: 'case.h.birthDate' },
  { name: 'person.street' }, { name: 'person.postalCode', half: true }, { name: 'person.city', half: true },
];
export const COURT_FIELDS: FieldDef[] = [
  { name: 'courtName', hint: 'case.h.courtName' }, { name: 'fileNumber', hint: 'case.h.fileNumber' },
  { name: 'land', kind: 'select', options: [{ value: '', label: '–' }, ...LANDS.map((l: Land) => ({ value: l, label: LAND_LABEL[l] }))] },
  { name: 'courtStreet' }, { name: 'courtPostalCode', half: true }, { name: 'courtCity', half: true },
  { name: 'orderedOn', kind: 'date' }, { name: 'effectiveOn', kind: 'date', hint: 'case.h.effectiveOn' }, { name: 'booksFrom', kind: 'date', hint: 'case.h.booksFrom' },
  { name: 'reviewOn', kind: 'date', hint: 'case.h.reviewOn' },
];
export const ORDER_FIELDS: FieldDef[] = [
  { name: 'courtExemptOn', kind: 'date', hint: 'case.h.courtExemptOn' }, { name: 'exemptionLiftedOn', kind: 'date', hint: 'case.h.exemptionLiftedOn' },
  { name: 'initialReportRequestedOn', kind: 'date', hint: 'case.h.initialReportRequestedOn' },
  { name: 'overviewIntervalYears', kind: 'select', options: [1, 2, 3, 4, 5].map((n) => ({ value: String(n), label: String(n) })), hint: 'case.h.overviewIntervalYears' },
  { name: 'receiptsWaivedOn', kind: 'date', hint: 'case.h.receiptsWaivedOn' },
];
export const GUARDIAN_FIELDS: FieldDef[] = [
  { name: 'guardianName' }, { name: 'guardianStreet' }, { name: 'guardianPostalCode', half: true }, { name: 'guardianCity', half: true },
  { name: 'guardianPhone', kind: 'tel', half: true }, { name: 'guardianEmail', kind: 'email', half: true },
];
export const INFORMED_FIELDS: FieldDef[] = [{ name: 'informedOn', kind: 'date' }, { name: 'informedNotReason', kind: 'area', hint: 'case.h.informedNotReason' }];

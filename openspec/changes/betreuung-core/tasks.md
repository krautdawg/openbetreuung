Lanes follow design.md §7. L0 runs alone and leaves the suite green; L1 to L5 run in parallel, each in its own git worktree,
and edit only the files their lane owns; L6 runs alone last. Before hand-off every lane runs `npm run typecheck`,
`npm run lint`, its vitest folder with `--maxWorkers=2` and its own e2e specs, one after another. A lane that needs a change
outside its files writes it into `HANDOFF-<lane>.md` at the worktree root for L6 (not committed to main). Appearance comes from
`DESIGN.md`. Small commits, no push.

## 1. L0 Foundation (alone, first)

- [x] 1.1 Generic commits without domain code: file bytes encrypted in `putBlob`/`getBlob` with `OVENC1` prefix (design §4, full export and its download stop encrypting and decrypting themselves; exports stored before stay readable), `src/server/pdf/table.ts`, `src/server/exports/xlsx.ts` taken over from OpenHACCP; tests: old plain file still readable, bytes on disk unreadable, same hash stored once, full export still opens
- [x] 1.2 Databases `openbetreuung_test`, `openbetreuung_e2e` and `openbetreuung_migrate_test` in `tests/`, `e2e/`, `playwright.config.ts` and CI; package name, `src/shared/brand.ts`, `MAIL_FROM`, (name, theme colours); `DESIGN.md`, `PRODUCT.md`, tokens, fonts, logo, favicon and the prototypes in `docs/design/` are already in the repository, adjust `src/web/styles/app.css` to them (light rail, bottom bar up to 1080 px instead of 860); plugin folder renamed to `plugins/openbetreuung/`
- [x] 1.3 Migrations `1000` to `1003` exactly as design.md §1; Kysely types in `src/server/db.ts`; `tests/betreuung/foundation.test.ts` provokes every named constraint once, including `correction_open`, `later_paper`, `entry_outside_account`, a proof after the hand-in, and deletes a full guardianship under `ov.scrub`
- [x] 1.4 `policy.ts`: three modules, `MFA_MODULES` empty (D13: recommended, not mandatory; if an operator lists a module, `mfaRequired` counts read access too), `AGENT_WRITES`, `AGENT_HIDDEN_PATHS`; tool list filtered by the allowlist; `MODULE_LABEL`, `ACTION_LABEL`, catalog keys; role names adjusted in existing tests; `IDEMPOTENT_ROUTES` for every route marked I
- [x] 1.5 `src/server/betreuung/access.ts` (`openGuardianship`: right, agent switch, allowlist, tenant, optional `for update`) and `refusals.ts` (constraint to problem, German and English)
- [x] 1.6 `src/shared/betreuung/{common,categories,owed}.ts`; `owed.test.ts` covers every relationship with and without asset administration, court exemption, lifted exemption and both endings
- [x] 1.7 `balance.ts` (running balance, share, sums, lines without booking, declared balance and its precedence, accounts without ledger), `lock.ts` (`paperChain`) and `cutoffs.ts` (`ensureNextCutoff`); `balance.test.ts` with the numbers of the Lower Saxony example, 1/3 shares, negative balance with a share, one-cent rounding, transfer between different shares, and the two worked years of design §8; `lock.test.ts` with two periods, correction of the first while the second stays locked, outdated second, transfer over the cut-off linked after the lock, booking during finalisation
- [x] 1.8 Every lane file as a stub: route files with final schemas answering 501, engine functions with final signatures, one `index.tsx` per web folder, catalog files merged in both `lang/index.ts`; raw upload rule and `DEMO_LOCKED` in `app.ts`; routes registered
- [x] 1.9 Shell: `/b/:id/…` routes, name and switcher, navigation and phone bar, footer sentence, start redirect, `waiting.ts` and `GET /overview/counts`
- [x] 1.10 Jobs `filing_pack` and `guardianship_export` registered with the stub handlers of L5 and L3, `RESULT_PATH` in `routes/jobs.ts`, `/exports/full` without files of a guardianship; reminders, `ensureNextCutoff` and preview clean-up called from the hourly housekeeping
- [x] 1.11 GDPR: `purgeGuardianships` inside `anonymise()`, blockers, Art. 15 tables; tests: erasure replay after a restored row, blocker names the guardianship, audit values gone, files swept
- [x] 1.12 `tests/betreuung/fixtures.ts` (guardianship, accounts, bookings, filed year, users per role, agent token, the example of the handbook); attack suite passes with the switch on and off; lane paths checked for overlap by script; full vitest and e2e suite, `openspec validate --all --strict` green

## 2. L1 Case, deadlines, contacts

- [x] 2.1 `guardianships.ts`: list, create with person, read, patch, activate, overview
- [x] 2.2 End, undo, close (409 `papers-open`), reopen; closing cut-off, also on an existing or filed cut-off; deletion date default
- [x] 2.3 `tests/betreuung/case/guardianships.test.ts`: setup incomplete, nephew and daughter, lifted exemption, taken over mid-way with and without a filed inventory, end by death and by change, closed is read-only, staff and reader rights
- [x] 2.4 `law.ts` (rules, sources, as-of dates, allowance table) and `duties.ts` with marks, own duties, settings
- [x] 2.5 `reminders.ts` and `calendar.ts`
- [x] 2.6 `duties.test.ts`: every rule of design §3.2, month end, court date wins, 30 June, amounts by due date, pro rata at the end, second year without a report, 15 months for single expenses, supplement of the inventory, no yearly duty for the closing cut-off; `reminders.test.ts`: one mail per step, nearest step after a pause, no name, court or file number in mail and calendar
- [x] 2.7 `contacts.ts` with proposals and confirmation, and its test
- [x] 2.8 Pages: setup (seven questions, the last one shows `AccountSetup` of L2), list, "Das musst Du sofort melden", overview, deadlines, contacts, details with agent switch and notice
- [x] 2.9 `e2e/30-case.spec.ts`: set up a niece and a son at 390 px, leave and resume, up to the step with the accounts, enter a court date, download the calendar

## 3. L2 Accounts and ledger

- [x] 3.1 `accounts.ts` with opening balance, share, block mark, start of the ledger, closing, self-managed; `AccountSetup`; `balance-check` route and `causes.ts`
- [x] 3.2 `entries.ts`: list with running balance and filters, create, patch, delete proposal, confirm, void, correct; cash rule
- [x] 3.3 Transfers: suggestions, link, create the missing half, unlink, date note
- [x] 3.4 `periods.ts`: cut-offs, moved entry count, sums, lock state
- [x] 3.5 `cashReceipt.ts` and `selfWithdrawal.ts`
- [x] 3.6 `tests/betreuung/ledger/`: cash below zero on a past day, bank row fixed, correction chain, transfer in two totals, moved cut-off keeps every booking, each cause of design §3.4, agent writes only proposals, English problems
- [x] 3.7 Pages: account sheet with month groups, balance block with difference and causes, entry sheet, "Wofür war das?", "Zu bestätigen", periods
- [x] 3.8 `e2e/31-ledger.spec.ts`: enter income, withdrawal to cash and a handover, print the receipt, find a planted difference

## 4. L3 Data in and out

- [x] 4.1 Decoder, CSV reader, amount and date parser, importer interface; the eight samples copied to `tests/betreuung/bank-samples/`
- [x] 4.2 The eight importers; one test per format against the same six bookings, plus missing decimals, thousands dots, pending and zero rows, broken row refuses the file, XML with DTD refused
- [x] 4.3 Fingerprint, occurrence, classification; tests: two equal withdrawals, overlapping file, voided row stays known, similar manual entry
- [x] 4.4 `imports.ts`: preview, mapping, commit with balances per month end and cut-off, undo, discard; tests: cut-off inside the file, wrong account, outdated preview, locked period, gap to the last import, two commits at once
- [x] 4.5 `exportJob.ts`, `deletion.ts`, `data.ts`; tests: every file with unchanged hash, every paper version, step-up, wrong name refused, nothing left after deletion
- [x] 4.6 Pages: import preview with side-by-side decisions, column mapping, data page (export, deletion)
- [x] 4.7 `e2e/32-import.spec.ts` (import, overlap, undo, unknown file) and `e2e/33-data.spec.ts` (export, close, delete)
- [x] 4.8 Tomorrow; XLSX and ODS through `sheet.ts` on the CSV path; tests: 1900 and 1904 days, amounts to the cent, repeated cells, zip bombs, entities, passwords, XLS

## 5. L4 Evidence and assets

- [x] 5.1 `receipts.ts`, `images.ts` and `EntryReceipts` (type by content, size limit, rotation); linking, whole-year receipt, reasons
- [x] 5.2 `statements.ts` and `coverage.ts`; typed balances and cash counts
- [x] 5.3 `assets.ts`: assets, debts, values, found later, regular items with monthly sums
- [x] 5.4 `tests/betreuung/evidence/`: file of another guardianship refused, statement bytes identical, missing March named, value at a day, found later leaves the opening alone, locked period refuses, disguised file type refused
- [x] 5.5 Pages: receipts (camera, unlinked, open bookings), statements per account with gaps, assets by group with share and total, regular items
- [x] 5.6 `e2e/34-evidence.spec.ts`: photo to a booking at 390 px, statement upload with a gap, half a house

## 6. L5 Papers for the court

- [x] 6.1 `src/shared/betreuung/filings.ts`: content schema per paper; `papers/figures.ts` builds the figures of a paper from ledger, assets and predecessor
- [x] 6.2 `papers/checks.ts` with every blocker and warning of design §3.5, one test each
- [x] 6.3 `filings.ts`: create, patch, delete, finalise, reopen, submit, proof, correct, `outdated`, download of the folder
- [x] 6.4 `src/server/pdf/papers/`: the eight papers of design §3.8 with fixed sentences, carry-over, draft mark
- [x] 6.5 Pack job and XLSX
- [x] 6.6 `tests/betreuung/papers/`: one cent blocks, order of periods, snapshot renders the same PDF text, version 2 keeps version 1, later year outdated, text of each PDF (pdf text extraction), 400 bookings over many pages, bank PDF hash inside the ZIP, protected receipt, reader without birth date refused, agent may draft but not finalise
- [x] 6.7 Pages: list by period, report editor with fixed headings and contact summary, check list with links, preview, hand-in, versions
- [x] 6.8 `e2e/35-papers.spec.ts`: draft with a difference, solve it, finalise, hand in, start a correction

## 7. L6 Integration (alone, last)

- [x] 7.1 Merge L1 to L5, apply the `HANDOFF-*.md` files, remove the 501 stubs (a test finds none left)
- [x] 7.2 `tests/betreuung/acceptance.test.ts`: the whole Lower Saxony example through the API, from setup to the final PDF: 113,975.00 + 4,009.00 − 3,573.00 = 114,411.00; the two slips of the handbook are handled as design §8 says
- [x] 7.3 Demo seed with both guardianships and the prepared import; locked demo paths; `tests/demo.test.ts`
- [x] 7.4 Landing page in both languages from `DESIGN.md`; test for forbidden claims
- [x] 7.5 `productGuide`, plugin with three skills, `tests/plugin.test.ts`; `docs/` and `README.md` (backup with `DATA_KEY`, volume encryption, bank formats and how to add one)
- [x] 7.6 `e2e/39-year.spec.ts`: a full year from setup to hand-in at 390, 768 and 1280 px; axe on every route in both themes
- [x] 7.7 Every legal text checked against `legal.md` and its source; every importer tested with one real export or marked "ungeprüft" in the format list
  - Texts: read against the statutes at gesetze-im-internet.de on 28 December 2026, every paper type rendered from the demo; six findings fixed (landing table and § 1872 (2) BGB, reminder for itemised expenses, retention table, "Ende des Amtes" after a change of guardian, citation for acquired assets, one English line). Table with source and verdict: `research/openbetreuung/legal-check.md`. Not verified there: case law on the 30 June reading of § 1878 (4) BGB, which rests on the statute and the leaflets of NRW and Niedersachsen.
  - Importers: Tomorrow (XLSX) was tested with a real export on 28 December 2026; all other formats are marked "ungeprüft", because no real export was available.
- [x] 7.8 Full suite, `npm audit`, image starts with an empty volume, `openspec validate --all --strict`

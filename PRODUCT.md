# Product

<!-- impeccable:product-schema 1 -->

Facts come from the product brief, `../product.md`, `../legal.md` and `../competition/`. No live interview was possible in this run. Inferred points are marked.

## Platform

web

## Users

- **Volunteer guardian** (primary): a relative, neighbour or friend whom a German Betreuungsgericht has appointed. A lay person, often older, often tired, doing this next to a job, usually for one person. Opens the app after a letter from the bank or the court.
- **Rechtspfleger at the court**: never signs in. Reads the printed papers and compares them with last year's balance and the bank statements.
- **The person under guardianship**: does not use the app as a rule, but every page is about them. They may read it, and their view belongs in the yearly report.

Not for: professional guardians and their fee claims, offices of Betreuungsvereine.

## Product Purpose

OpenBetreuung keeps the money ledger and the deadlines of a guardianship and produces the papers the court asks for: Vermögensverzeichnis, Anfangsbericht, Jahresbericht, Rechnungslegung or, for exempt guardians, Vermögensübersicht, and the closing papers. Success: opening balance plus income minus expenses equals the balance on the bank statement, every receipt is in its place, and the paper is ready to sign before the court's date.

## Positioning

Open source (AGPL-3.0-only), self-hostable, in German and English, written for one guardianship and a lay reader. The products reviewed speak mainly to professional guardians with many clients. Free offers exist, so "the only free one" would be false.

## Operating Context

- Laptop or tablet at the kitchen table in the evening, phone for receipts (inferred).
- Paper everywhere: statements, receipts, court letters. The output is paper too, signed by hand.
- Long gaps between visits. Every screen has to say where things stand without memory of the last time.

## Capabilities and Constraints

- Built on the OpenApp chassis (Fastify, React, Vite, plain CSS with tokens). Brand lives in `tokens.css` and `brand.ts`.
- German with "Du", English as second language. German court terms stay in the English text.
- Body text 18 px in the app (never under 17), touch targets at least 48 px, WCAG AA, state never by colour alone.
- Light and dark theme; print and PDF always light, e-mail follows the reader's theme.
- Fonts self-hosted, no external requests.
- The app's list is never a receipt. The bank's own statements are always part of the pack.
- Dates the court sets are entered, not computed. Suggestions are marked as suggestions.
- Version 1 has no live bank connection, no electronic filing, no billing. A hosted edition may follow in a private fork; until `HOSTED_SIGNUP_URL` is set the landing page only offers a contact link.

## Brand Commitments

- Name: OpenBetreuung. Own identity, not the KI Katapult house style and not OpenHACCP.
- Signature: the double stroke under a sum that matches the bank statement.
- No crest, no court look, no official form number.

## Evidence on Hand

None: no customers, testimonials, statistics or endorsements. Do not invent any. All names, amounts and file numbers in screens are invented and say so.

## Product Principles

1. The sum comes first: say what matches, what is missing and how much.
2. Only what the bank or a count confirms is shown as confirmed.
3. Ask, never guess silently: nothing is deleted or merged without a yes.
4. One next step per screen.
5. Reminders with source, never a verdict on a single case.
6. The person under guardianship is a person with a name and a view.

## Accessibility & Inclusion

WCAG 2.1 AA as the floor; ink, secondary ink and action text reach AAA on the page ground in both themes. Large type and controls for older readers, plain short German, icon plus word for every state, reduced motion respected.

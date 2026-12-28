---
name: OpenBetreuung
description: Konten, Fristen und Papiere einer ehrenamtlichen Betreuung
colors:
  dove-field: "#b3c7da"
  dove-raised: "#d0dde9"
  field-ink: "#121d2a"
  field-ink-muted: "#2f4256"
  ground: "#eff3f7"
  sheet: "#fcfdfe"
  sunk: "#dfe7ef"
  blue-black-ink: "#121d2a"
  ink-secondary: "#3a4a5b"
  ink-meta: "#4f6072"
  hairline: "#cbd6e0"
  control-border: "#6d7f91"
  ink-blue: "#164a7a"
  ink-blue-hover: "#0e365c"
  ink-blue-soft: "#dbe8f4"
  ok-green: "#24613c"
  ok-soft: "#dff0e5"
  open-amber: "#8a4100"
  open-soft: "#fce9d4"
  error-red: "#a8221c"
  error-soft: "#fae5e3"
  demo-lilac: "#e6d9f0"
  dark-dove-field: "#22384d"
  dark-dove-raised: "#314c66"
  dark-field-ink-muted: "#bccddd"
  dark-ground: "#111922"
  dark-sheet: "#1a2530"
  dark-sunk: "#263442"
  dark-ink: "#ebf1f7"
  dark-ink-secondary: "#c0ccd8"
  dark-ink-meta: "#a3b3c2"
  dark-hairline: "#34465a"
  dark-control-border: "#7f93a7"
  dark-ink-blue: "#9fc8ec"
  dark-ink-blue-hover: "#c2def5"
  dark-ink-blue-ink: "#0c2238"
  dark-ink-blue-soft: "#203d58"
  dark-ok-green: "#8ad0a2"
  dark-open-amber: "#f5b36b"
  dark-error-red: "#ff9385"
typography:
  poster:
    fontFamily: "Besley Variable, Besley, Georgia, serif"
    fontSize: "clamp(2.25rem, 4.8vw, 4.25rem)"
    fontWeight: 600
    lineHeight: 1.1
    letterSpacing: "-0.02em"
  display:
    fontFamily: "Besley Variable, Besley, Georgia, serif"
    fontSize: "2.5rem"
    fontWeight: 600
    lineHeight: 1.15
    letterSpacing: "-0.01em"
  headline:
    fontFamily: "Besley Variable, Besley, Georgia, serif"
    fontSize: "1.5rem"
    fontWeight: 600
    lineHeight: 1.15
  sum:
    fontFamily: "Besley Variable, Besley, Georgia, serif"
    fontSize: "clamp(1.75rem, 1.2rem + 1.8vw, 2.5rem)"
    fontWeight: 600
    lineHeight: 1.15
    fontFeature: "normal"
  body:
    fontFamily: "IBM Plex Sans Variable, IBM Plex Sans, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "IBM Plex Sans Variable, IBM Plex Sans, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
    lineHeight: 1.3
rounded:
  base: "3px"
spacing:
  s-1: "4px"
  s-2: "8px"
  s-3: "12px"
  s-4: "16px"
  s-5: "24px"
  s-6: "32px"
  s-7: "48px"
  s-8: "64px"
components:
  button:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.blue-black-ink}"
    rounded: "{rounded.base}"
    height: "48px"
    padding: "0 24px"
  button-primary:
    backgroundColor: "{colors.ink-blue}"
    textColor: "{colors.sheet}"
    rounded: "{rounded.base}"
    height: "48px"
  button-primary-hover:
    backgroundColor: "{colors.ink-blue-hover}"
  proven-sum:
    typography: "{typography.sum}"
    textColor: "{colors.blue-black-ink}"
  input:
    backgroundColor: "{colors.sheet}"
    textColor: "{colors.blue-black-ink}"
    rounded: "{rounded.base}"
    height: "48px"
---

# Design System: OpenBetreuung

## Overview

**Creative North Star: "Der Doppelstrich" (the double stroke)**

In German bookkeeping a sum is underlined once when it has been worked out, and twice when the account is closed. OpenBetreuung gives that habit one strict meaning: **one stroke is calculated, two strokes match the bank's own statement** (or, for the cash box, the counted money). That is the signature. It is the only ornament, and it has to be earned: the server's balance check sets it, never a designer.

The look starts from what the field has taught guardians to trust: a light calm ground, dark text, blue, the court's own words. It then changes the jobs. Blue is not a button on white but the field the sheets lie on and the ink everything is written in. Headlines are set in a sturdy bookkeeping slab instead of an office sans. There is no laptop, no smiling professional, no caseload.

**Key characteristics**
- Sums set as additions: label left, amount right, stroke, result.
- One year of one person, not a list of clients.
- Dove-blue field, white sheets, blue-black ink. Burnt orange appears only where money is unexplained.
- 18 px text, 48 px controls, state always as icon plus word.
- The person under guardianship is named with respect (Frau Brinkmann) and never described as a case.

## Colors

### Field and ground
- **Dove field** (#b3c7da): app rail, phone top and bottom bar, landing hero and paper section. Ink on it is 9.7:1, muted ink (#2f4256) 5.9:1. **Dove raised** (#d0dde9): current rail entry, 12.3:1.
- **Ground** (#eff3f7), **sheet** (#fcfdfe) for the one thing to work on, inputs and the months, **sunk** (#dfe7ef) for hover and skeletons.

### Ink
- **Blue-black ink** (#121d2a): 15.2:1 on ground, 16.6:1 on sheet. **Secondary** (#3a4a5b): 8.1:1. **Meta** (#4f6072): 5.7:1.
- **Hairline** (#cbd6e0) between rows, **control border** (#6d7f91): 3.6:1 on ground.

### Action
- **Ink blue** (#164a7a): primary button, links (always underlined), focus ring. 8.2:1 on ground, 5.2:1 on the dove field; text on it 8.9:1.

### State
- **Green** (#24613c, 6.6:1 on ground): matches, done. **Burnt orange** (#8a4100, 6.6:1): an open difference. **Red** (#a8221c, 6.4:1): an error in the app or in an entry. **Demo lilac** (#e6d9f0): the demo banner and nothing else.

### Dark theme
Its own palette, not an inversion: a deep blue-black ground (#111922), sheets one step lighter (#1a2530), the dove field as a dark slate blue (#22384d). The action colour becomes light blue (#9fc8ec) with dark ink on it (#0c2238, 9.1:1). Ink 15.5:1 on ground, secondary 10.8:1, meta 8.2:1; green 9.8:1, orange 9.7:1, red 8.2:1. The paper preview, the signature field and QR codes stay a white plate, because paper is white.

All figures come from `node docs/design/contrast.mjs`, which checks the pairs of the chassis `tokens.test.ts` plus the pairs on the field: all pass in both themes, the lowest text pair is 5.1:1 (meta on sunk, light).

**How it switches.** Each colour is `light-dark(light, dark)`; the system decides, `data-theme="light|dark"` on `<html>` overrides. Printing and PDF are always light; e-mail follows the theme of the reader (`src/server/mail/html.ts`).

**The one orange rule.** Orange means "this amount is not explained yet". A screen where everything matches has no orange on it.

**The word rule.** No state is colour alone. Strokes differ in number, and a word stands beside them: geprüft, stimmt, 12,50 € offen.

## Typography

- **Besley** (variable, 600; 400 for the plain amounts and statements on the landing page): titles, section heads, closing sums, wordmark. A Clarendon, the kind of slab used for emphasis in reference books and forms.
- **IBM Plex Sans** (variable, 400 and 600): everything else. Chosen because I, l and 1 differ clearly and all its digits have one width, which matters for IBANs and columns of amounts.

Both are SIL Open Font License 1.1, self-hosted through `@fontsource-variable/besley` 6.0.0 and `@fontsource-variable/ibm-plex-sans` 6.0.1. No external requests.

**Figures:** columns are always Plex. Never switch on `tabular-nums` with Besley: its tabular zero ignores the weight axis and looks too light. A Besley amount stands alone.

**Scale:** page title 30 to 40 px, section head 24, closing sum 28 to 40, body 18, dense labels and secondary lines 16, meta 15 (captions in the sum bar and tab bar only). Prose up to 62ch.

## The Doppelstrich

| State | Strokes | Word beside it | Set when |
|---|---|---|---|
| `offen` | one | ausgerechnet, or the missing amount in orange | the sum is calculated only, or it differs from the statement |
| `geprueft` | two | geprüft, stimmt | calculated balance equals the statement balance **and** the period has no gap |

- Markup: `<span class="ds" data-state="offen|geprueft">`. Strokes 2 px with 4 px air, 4 and 6 px at poster size, 1 and 3 px in the PDF tables. Aligned to the right edge of the amount.
- The state comes from the server. It falls back to `offen` as soon as a booking in the period changes.
- Only sums carry strokes. Never headings, links, single bookings or decoration. The wordmark and the end of the landing page are the two exceptions.
- When a sum closes, the two strokes are drawn one after the other (260 ms each, once). That is the only motion. Off with reduced motion.
- It says "matches the bank", never "accepted by the court".

**Where it appears.** App: overview, months, accounts, sum bar. PDF: closing balance and each account, with one line explaining it. Landing: the hero, whose headline and addition share four ledger lines, and the example a visitor can close.

**Logo.** A zero, which is also the O of the name, over two strokes: difference nil. `logo.svg` follows the system theme, `favicon.svg` sits on the dove field.

## Layout

8 px grid with a 4 px half step. Pages up to 1240 px wide beside a 264 px rail. **The rail needs 1081 px or more**; below that a top bar with the person's name and a 64 px bottom tab bar (the chassis switches at 860 px, which is too narrow for 18 px tables). At 700 px tables turn into rows: who and amount, purpose, date and receipt.

The person's name and file number are visible on every screen. The sum bar sticks to the bottom of the ledger.

## Elevation & Depth

Flat. Sheets differ from the ground by lightness only. Shadows exist only for things that float (sheets, menus).

## Shapes

3 px corners everywhere. Hairlines between rows, a 1.5 px ink rule under heads. No cards in rows, no pills, no coloured side stripes.

## Components

Shown in `docs/design/prototypes/`; states in `docs/design/prototypes/app-zustaende.html`.

- **Addition** (`.add`): opening, plus, minus, rule, result with strokes.
- **Next step** (`.next`): the one open thing, in words, with the only filled button on the screen.
- **Months** (`.months`): twelve closing balances, each with one or two strokes.
- **Import questions** (`.asks`): one question per line, what the app thinks and why, two answers. Nothing is deleted silently.
- **Sum bar** (`.sumbar`): the month's addition beside the statement balance.
- **State word** (`.state`): Lucide icon plus word.
- **Envelope list** (`.env`): what goes to the court and whether it is there.
- **Fields**: label above, help below, 48 px, error with icon and what to do.
- **Empty, loading, error**: a heading that says what is the case, one action. Errors say that nothing was entered.

**PDF.** A4, always light, Source Sans 3 (the chassis TTF, regular and semibold) throughout, at 11 pt (tables 10.3, notes 9.6, footer 9.2). The sample in `docs/design/prototypes/` shows Besley and Plex and counts for layout only: pdfkit cannot take weight 600 from the variable web fonts, and their Latin files lack letters of names such as Wałęsa. Own layout in the order the state forms share; no crest, no form number. Every page carries: "Geordnete Zusammenstellung nach § 1865 Abs. 3 BGB. Kein Beleg. Kontoauszüge der Bank und Belege sind beizufügen."

## For the builder

- `tokens.css` replaces `src/web/styles/tokens.css`; new names are `--text-sum`, `--rule-w`, `--rule-gap`. The pairs of `tokens.test.ts` pass; set `BRAND.themeColor` to `#b3c7da` and `themeColorDark` to `#22384d`.
- The rail is **light** in the light theme. The chassis `app.css` assumes a dark one: `.rail::before/::after` (hall floor lines), `rgb(233 239 246 / …)` borders, `rgb(255 255 255 / 0.06)` hover and `color: #fff` on the current entry must go to tokens.
- `--control-h` is 48 px on every device.
- `docs/design/prototypes/sum.css` holds the signature and can be copied. `build.mjs` shows how the example adds up to the cent; it can seed the demo.

## Do's and Don'ts

- Do show the missing amount first, then the likely cause, then the action.
- Do use the court's word plus a plain explanation: Vermögensübersicht, Rechnungslegung.
- Do write dates as date plus words: 31.01.2027, in 35 Tagen. Say who set the date.
- Do include the person's own view in the reports and on the overview.
- Don't draw two strokes under anything the bank or a count has not confirmed.
- Don't use photos of hands, wheelchairs or relatives, and no pity in the wording.
- Don't imitate a court, a crest or an official form, and don't write "gerichtsfest", "rechtssicher" or "anerkannt".
- Don't show counters, rings or greetings to someone with one guardianship.
- Don't lead with KI, "einfach" or time saved.
- Don't hard-code a colour or font outside `tokens.css` (the PDF mirror in the server is the exception).
